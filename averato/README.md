# averato_chain

**Averato Chain** is an æternity hyperchain: its validators take their ordering from a parent chain, **Averato
Clock**. This repository holds our tools to configure and run the nodes. The node software in this repository is **based on the
æternity node** (github.com/aeternity/aeternity, release v7.3.0), with our one change: validators heal
after a network partition.

| Path | What |
|---|---|
| `averato/make_configs.py` | writes each node's configuration: three validators and three clock nodes; a validator needs most clock nodes (2 of 3) to agree on a parent block |
| `averato/run_nodes.sh` | (re)creates the node containers one at a time, so the chain keeps running while nodes are upgraded |
| `averato/bootstrap.mjs` | once: the system accounts, the admin account (MultisigAuth, 2 of 3), AverToken and its pools; keys are written to `$AVER_HOME`, never to the repository |
| `averato/health.py` | checks that every node is connected and on the same top block |
| `averato/patches/hyperchain-starter-kit-f08a141.patch` | our two changes to æternity's Hyperchain starter kit, used to make the genesis: the compiler from `AVER_COMPILER_URL`, and contract sources read from a local checkout (`file://`) |

Settings come from the environment: `AVER_HOME` (the nodes' folder), `AVER_IMAGE` (the node image), `AVER_HOSTS` or
`AVER_NODES` when the nodes run on separate machines.

Licence: the æternity node and our change to it are ISC (the LICENSE at the root, unchanged); our tools in `averato/`
are Apache-2.0 (`averato/LICENSE`); see `averato/NOTICE`. Averato is not affiliated with or endorsed by the æternity
developers. Security:
SECURITY.md. Contributing: CONTRIBUTING.md. Contact: contact@averato.com.
