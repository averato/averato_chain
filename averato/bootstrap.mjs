// Bootstraps AVER on Averato Chain (docs/AVERATO_LEDGER_SPEC.md §5–§7), once:
//   system accounts (minter, registrar, fee sponsor, pools), the admin
//   account (MultisigAuth, 2 of 3), AverToken with the admin as its admin,
//   and the four pools set by the admin.
//
// Keys go to $AVER_HOME/system-keys.json (mode 600) and never into the
// repository; the deployment (addresses only) to $AVER_HOME/deployment.json.
// The three admin keys are placeholders until decision D6 names their
// holders; then they are replaced through the multisig itself (set_keys).
//
//   AVER_HOME=~/averato/aver-chain node chain/bootstrap.mjs
// Env: AVER_NODE_URL (default http://127.0.0.1:21013, validator 1),
//      AVER_COMPILER_URL (default http://127.0.0.1:3080, our own compiler).
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { AeSdk, Node, MemoryAccount, CompilerHttp, Contract, AccountGeneralized, buildAuthTxHash, MIN_GAS_PRICE,
         encode, Encoding } from '@aeternity/aepp-sdk'

const require = createRequire(import.meta.url)
const yaml = require('js-yaml')

const HOME = process.env.AVER_HOME || path.join(process.env.HOME, 'averato/aver-chain')
const NODE_URL = process.env.AVER_NODE_URL || 'http://127.0.0.1:21013'
const COMPILER_URL = process.env.AVER_COMPILER_URL || 'http://127.0.0.1:3080'
const KEYS = path.join(HOME, 'system-keys.json')
const DEPLOYMENT = path.join(HOME, 'deployment.json')
const PARTIAL = path.join(HOME, 'deployment.partial.json')     // resume after an interruption
// the contracts' sources: AVER_CONTRACTS_DIR (the contracts/ folder of averato_contracts), else ../contracts (the monorepo)
const CONTRACTS = process.env.AVER_CONTRACTS_DIR || new URL('../contracts/', import.meta.url).pathname
const contract = (n) => fs.readFileSync(path.join(CONTRACTS, `${n}.aes`), 'utf8')
const FEE = 10n ** 16n
const ANC = 10n ** 18n

if (fs.existsSync(DEPLOYMENT)) { console.log('Already bootstrapped:', DEPLOYMENT); process.exit(0) }

// The genesis faucet pays for the system accounts' network coin.
const economy = yaml.load(fs.readFileSync(path.join(HOME, 'genesis/economy-unencrypted.yaml'), 'utf8'))
const faucet = new MemoryAccount(encode(Buffer.from(economy.faucet.account.privKey, 'hex').subarray(0, 32), Encoding.AccountSecretKey))

// System keys: made once, kept.
const names = ['minter', 'registrar', 'fee_sponsor', 'pool_rewards', 'pool_ai_work', 'pool_fees', 'pool_grants',
               'admin_base', 'admin_key_1', 'admin_key_2', 'admin_key_3']
const keys = fs.existsSync(KEYS) ? JSON.parse(fs.readFileSync(KEYS)) : {}
for (const n of names) if (!keys[n]) keys[n] = MemoryAccount.generate().secretKey
fs.writeFileSync(KEYS, JSON.stringify(keys, null, 1), { mode: 0o600 })
const acc = Object.fromEntries(Object.entries(keys).map(([n, k]) => [n, new MemoryAccount(k)]))

const node = new Node(NODE_URL)
const sdk = new AeSdk({ nodes: [{ name: 'aver', instance: node }], accounts: [faucet, ...Object.values(acc)],
                        onCompiler: new CompilerHttp(COMPILER_URL) })
const status = await node.getStatus()
console.log(`Averato Chain: network ${status.networkId}, height ${status.topBlockHeight}`)
if (status.networkId !== 'aver') throw new Error('not Averato Chain')

// 1. Network coin (ANC) for the system accounts: fees, contract calls.
const funding = { fee_sponsor: 1_000_000n, minter: 10_000n, registrar: 10_000n, admin_base: 10_000n }
for (const n of names) {
  const want = (funding[n] ?? 1_000n) * ANC
  if (BigInt(await sdk.getBalance(acc[n].address)) < want) await sdk.spend(want, acc[n].address, { onAccount: faucet })
}
console.log('Funded', names.length, 'system accounts')

const partial = fs.existsSync(PARTIAL) ? JSON.parse(fs.readFileSync(PARTIAL)) : {}
const save = () => fs.writeFileSync(PARTIAL, JSON.stringify(partial, null, 1))

// Until `check' holds, every second for up to a minute (blocks come every 3 s).
async function until(what, check) {
  for (let i = 0; i < 60; i++) { if (await check()) return; await new Promise((r) => setTimeout(r, 1000)) }
  throw new Error(`${what}: not on the chain after a minute`)
}

// 2. The admin account: MultisigAuth, 2 of the 3 admin keys.
const signers = [acc.admin_key_1, acc.admin_key_2, acc.admin_key_3]
const adminAccount = await node.getAccountByPubkey(acc.admin_base.address)
if (adminAccount.kind !== 'generalized') {
  await sdk.createGeneralizedAccount('authorize', [signers.map((k) => k.address), 2n],
                                     { onAccount: acc.admin_base, sourceCode: contract('MultisigAuth') })
}
const gaContractId = (await node.getAccountByPubkey(acc.admin_base.address)).contractId
const admin = new AccountGeneralized(acc.admin_base.address)
const multisig = await Contract.initialize({ ...sdk.getContext(), sourceCode: contract('MultisigAuth'), address: gaContractId })
console.log('Admin (2 of 3):', admin.address)

// 3. AverToken, with the multisig as admin.
let token
if (partial.aver_token) {
  token = await Contract.initialize({ ...sdk.getContext(), sourceCode: contract('deployed/AverToken.l1'), address: partial.aver_token })
} else {
  token = await Contract.initialize({ ...sdk.getContext(), sourceCode: contract('deployed/AverToken.l1'), onAccount: acc.minter })
  await token.$deploy([admin.address, acc.minter.address, acc.registrar.address])
  partial.aver_token = token.$options.address; save()
}
console.log('AverToken:', token.$options.address)

// 4. The four pools, set by the admin (two signatures each).
const pools = ['pool_rewards', 'pool_ai_work', 'pool_fees', 'pool_grants']
for (const p of pools) {
  if ((await token.is_pool(acc[p].address)).decodedResult) continue
  const n = (await multisig.next_nonce()).decodedResult
  await token.set_pool(acc[p].address, true, {
    onAccount: admin,
    authData: async (tx) => {
      const h = await buildAuthTxHash(tx, { fee: FEE, gasPrice: MIN_GAS_PRICE, onNode: node })
      const sigs = await Promise.all(signers.slice(0, 2).map(async (k) => [k.address, await k.unsafeSign(h)]))
      return { sourceCode: contract('MultisigAuth'), args: [n, sigs], fee: FEE, gasPrice: MIN_GAS_PRICE }
    },
  }).catch(() => {})                       // the SDK cannot read a GA call's result; checked below
  await until(`pool ${p}`, async () => (await token.is_pool(acc[p].address)).decodedResult)
}
console.log('Pools set:', pools.join(', '))

const deployment = {
  network_id: status.networkId, at_height: (await node.getStatus()).topBlockHeight, deployed_at: new Date().toISOString(),
  aver_token: token.$options.address, admin: admin.address, admin_auth_contract: gaContractId, admin_threshold: 2,
  admin_keys_are_placeholders: true,     // until decision D6
  minter: acc.minter.address, registrar: acc.registrar.address, fee_sponsor: acc.fee_sponsor.address,
  pools: Object.fromEntries(pools.map((p) => [p.replace('_', '.'), acc[p].address])),
}
fs.writeFileSync(DEPLOYMENT, JSON.stringify(deployment, null, 1) + '\n', { mode: 0o644 })
fs.rmSync(PARTIAL, { force: true })
console.log('Deployment written to', DEPLOYMENT)
