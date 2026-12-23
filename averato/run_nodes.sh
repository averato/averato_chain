#!/bin/sh
# (Re)creates the Averato Chain and Averato Clock containers on this machine
# from the configurations make_configs.py wrote. Chain data stays in each
# node's volume, so this also upgrades a node to a new image.
#
#   chain/run_nodes.sh                 # all six, one at a time
#   chain/run_nodes.sh aver-v2         # one node
#
# Env: AVER_HOME (default ~/averato/aver-chain),
#      AVER_IMAGE (default averato/aeternity-node:v7.3.0-averato.1, our fork).
# Host ports (localhost only): validators 21013, 22013, 24013; Clock 1 23013.
# Nodes are recreated one by one with a pause, so the chain keeps two
# validators and two Clock nodes running throughout.
set -eu
HOME_DIR=${AVER_HOME:-$HOME/averato/aver-chain}
IMAGE=${AVER_IMAGE:-averato/aeternity-node:v7.3.0-averato.1}
NODE=/home/aeternity/node
PAUSE=${AVER_PAUSE:-30}

docker network inspect aver-net >/dev/null 2>&1 || docker network create aver-net >/dev/null

run() {   # name config-dir host-port(or -) extra-args...
  name=$1; dir=$2; port=$3; shift 3
  docker rm -f "$name" >/dev/null 2>&1 || true
  publish=""; [ "$port" = "-" ] || publish="-p 127.0.0.1:$port:3013"
  # shellcheck disable=SC2086
  docker run -d --name "$name" --network aver-net --restart unless-stopped $publish \
    -v "$HOME_DIR/$dir/aeternity.yaml:$NODE/aeternity.yaml:ro" -v "$name-data:$NODE/data" \
    "$@" "$IMAGE" >/dev/null
  echo "$name started ($IMAGE)"
}

validator() {   # i port
  run "aver-v$1" "v$1" "$2" \
    -v "$HOME_DIR/genesis/aver_accounts.json:$NODE/data/aecore/aver_accounts.json:ro" \
    -v "$HOME_DIR/genesis/aver_contracts.json:$NODE/data/aecore/aver_contracts.json:ro"
}

one() {
  case $1 in
    aver-v1) validator 1 21013 ;;
    aver-v2) validator 2 22013 ;;
    aver-v3) validator 3 24013 ;;
    aver-clock-1) run aver-clock-1 clock-1 23013 ;;
    aver-clock-2) run aver-clock-2 clock-2 - ;;
    aver-clock-3) run aver-clock-3 clock-3 - ;;
    *) echo "unknown node $1" >&2; exit 2 ;;
  esac
}

if [ $# -gt 0 ]; then for n in "$@"; do one "$n"; done; exit 0; fi
for n in aver-clock-1 aver-clock-2 aver-clock-3 aver-v1 aver-v2 aver-v3; do
  one "$n"; sleep "$PAUSE"
done
