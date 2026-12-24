#!/usr/bin/env python3
"""Health of Averato Chain and Averato Clock: are all nodes on one chain and
really connected?

    python3 chain/health.py        # exit 0 healthy, 1 not

Checks, for the three validators and the three clock nodes:
- each answers;
- each has live connections to its two peers. The status's `peer_count' is
  the peers it knows, not the ones it talks to: a node refused by its peers
  (L1: "trusted peer address changed … rejecting connection") still shows 2,
  so only `peer_connections' counts;
- all nodes of a chain are on the same top block, allowing one block of lag.

Runs where `docker exec' reaches the containers; when the nodes move to
separate DGX machines, set AVER_NODES (JSON) to {"aver-v1": "http://192.0.2.11:21013", …}.
"""
import json
import os
import subprocess
import sys
import urllib.request

GROUPS = {"Averato Chain": ["aver-v1", "aver-v2", "aver-v3"],
          "Averato Clock": ["aver-clock-1", "aver-clock-2", "aver-clock-3"]}
NODES = json.loads(os.environ.get("AVER_NODES", "{}"))


def status(name):
    try:
        if name in NODES:
            return json.load(urllib.request.urlopen(NODES[name] + "/v3/status", timeout=3))
        out = subprocess.run(["docker", "exec", name, "curl", "-s", "-m", "3", "http://127.0.0.1:3013/v3/status"],
                             capture_output=True, text=True, timeout=10).stdout
        return json.loads(out)
    except Exception:
        return None


healthy = True
for group, names in GROUPS.items():
    tops = {}
    for n in names:
        s = status(n)
        if s is None:
            print(f"{group}: {n} DOWN"); healthy = False; continue
        c = s["peer_connections"]
        live = c["inbound"] + c["outbound"]
        tops[n] = (s["top_block_height"], s["top_key_block_hash"])
        flag = "" if live >= len(names) - 1 else f"  ALONE? live connections {live} (peer_count {s['peer_count']})"
        healthy &= not flag
        print(f"{group}: {n} height {s['top_block_height']} {s['top_key_block_hash'][3:11]}{flag}")
    if tops:
        hi = max(h for h, _ in tops.values())
        on_top = {k for h, k in tops.values() if h == hi}
        lagging = [n for n, (h, _) in tops.items() if h < hi - 1]
        if len(on_top) > 1 or lagging:
            print(f"{group}: SPLIT: different blocks at the top, or nodes behind: {lagging}"); healthy = False
print("healthy" if healthy else "NOT HEALTHY")
sys.exit(0 if healthy else 1)
