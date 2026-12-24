%%%=============================================================================
%%% @copyright 2026, Averato. Licensed under the ISC licence of the æternity node (see LICENSE).
%%% @doc
%%% Averato: should this Hyperchain validator produce now?
%%%
%%% A validator cut off from the others otherwise keeps producing blocks and
%%% holes on a fork of its own. With `sync.hc_produce_min_live_peers' set to
%%% N > 0, it produces (blocks and holes) only while at least N of its trusted
%%% peers (the configured `peers') answered a ping within the last
%%% ?LIVE_WINDOW ms. For three validators, N = 1: any two of them keep the
%%% chain going, one alone stops and waits.
%%%
%%% Connected-peer counts cannot be used: a connection whose network went away
%%% stays "connected" (seen in Averato's L1 tests for minutes), so only a fresh
%%% answer counts. Pings are sent at most every ?PROBE_INTERVAL ms and waited
%%% for at most ?PROBE_TIMEOUT ms.
%%%
%%% 0 (the default) keeps upstream behaviour.
%%% @end
%%%=============================================================================
-module(aec_hc_quorum).

-export([ can_produce/0
        , min_live_peers/0
        ]).

-define(LIVE_WINDOW, 9000).
-define(PROBE_INTERVAL, 2000).
-define(PROBE_TIMEOUT, 1500).
-define(KEY, '$averato_hc_quorum').

-spec can_produce() -> boolean().
can_produce() ->
    case min_live_peers() of
        0 -> true;
        Need ->
            Now = erlang:monotonic_time(millisecond),
            #{last_probe := LastProbe, last_ok := LastOk0, producing := Was} = St = state(),
            Due = LastProbe == never orelse Now - LastProbe >= ?PROBE_INTERVAL,
            {LastOk, Probed} = case Due of
                                   true  -> {probe(trusted_peers(), Now, LastOk0), Now};
                                   false -> {LastOk0, LastProbe}
                               end,
            Live = length([P || {P, T} <- maps:to_list(LastOk), Now - T =< ?LIVE_WINDOW]),
            Producing = Live >= Need,
            case Producing of
                Was   -> ok;
                true  -> lager:notice("Averato: ~p trusted peers answering (~p needed); producing again", [Live, Need]);
                false -> lager:warning("Averato: only ~p trusted peers answering, ~p needed; "
                                       "not producing until they return", [Live, Need])
            end,
            set_state(St#{last_probe => Probed, last_ok => LastOk, producing => Producing}),
            Producing
    end.

-spec min_live_peers() -> non_neg_integer().
min_live_peers() ->
    case aeu_env:find_config([<<"sync">>, <<"hc_produce_min_live_peers">>],
                             [user_config, schema_default, {value, 0}]) of
        {ok, N} when is_integer(N), N > 0 -> N;
        _ -> 0
    end.

%% Ping each trusted peer in parallel; keep the time of every answer.
probe(Peers, Now, LastOk) ->
    Self = self(),
    Ref = make_ref(),
    [spawn(fun() -> Self ! {Ref, P, catch aec_peer_connection:ping(P)} end) || P <- Peers],
    collect(Ref, length(Peers), Now + ?PROBE_TIMEOUT, Now, LastOk).

collect(_Ref, 0, _Deadline, _Now, LastOk) -> LastOk;
collect(Ref, N, Deadline, Now, LastOk) ->
    Wait = max(0, Deadline - erlang:monotonic_time(millisecond)),
    receive
        {Ref, P, ok} -> collect(Ref, N - 1, Deadline, Now, LastOk#{P => Now});
        {Ref, _P, _} -> collect(Ref, N - 1, Deadline, Now, LastOk)
    after Wait -> LastOk
    end.

trusted_peers() ->
    case aeu_env:user_config([<<"peers">>]) of
        {ok, Urls} ->
            [PK || U <- Urls, {ok, #{pubkey := PK}} <- [aec_peers:parse_peer_address(U)]];
        undefined -> []
    end.

state() ->
    application:get_env(aecore, ?KEY, #{last_probe => never, last_ok => #{}, producing => true}).

set_state(St) ->
    application:set_env(aecore, ?KEY, St).
