// window 脚本的公共层：地址、客户端、发交易断言、gas 估算、只读批量读
// 新脚本一律从这里 import，不要各自重抄地址与客户端。
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import {
  createPublicClient, createWalletClient, http, defineChain,
  parseEther, formatEther, keccak256, toBytes,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { ROOT } from '../core/config.mjs';

// ── 链与 RPC ────────────────────────────────────────────────
export const LASNA = {
  id: 5318007,
  rpc: 'https://lasna-rpc.rnk.dev/',
  explorer: 'https://lasna.reactscan.net',
};
export const SEPOLIA = {
  id: 11155111,
  rpc: 'https://ethereum-sepolia.publicnode.com',
  explorer: 'https://sepolia.etherscan.io',
};
export const GAS_PRICE_LASNA = 110_000_000_000n; // Lasna 用 legacy 价，EIP-1559 会被拒

export const lasnaChain = defineChain({
  id: LASNA.id,
  name: 'Reactive Lasna',
  nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 },
  rpcUrls: { default: { http: [LASNA.rpc] } },
  blockExplorers: { default: { name: 'reactscan', url: LASNA.explorer } },
});

const t = { timeout: 40_000 };
export const pub = createPublicClient({ chain: lasnaChain, transport: http(LASNA.rpc, t) });
export const sep = createPublicClient({ chain: sepolia, transport: http(SEPOLIA.rpc, t) });

// ── 部署状态（唯一地址来源）─────────────────────────────────
const STATE_FILE = path.join(ROOT, 'data', 'deploy-state.json');
export const STATE = existsSync(STATE_FILE) ? JSON.parse(readFileSync(STATE_FILE, 'utf8')) : {};

/** 按 key 取地址；缺失直接抛，避免拿 undefined 发交易 */
export const addr = (key) => {
  const v = STATE[key];
  if (!v) throw new Error(`deploy-state 缺少 ${key}`);
  return v;
};

// 已核对的固定地址（Sepolia 真实池与代币，不随部署变化）
export const A = {
  proxy: '0xAa14d9Cd0f788Ca23d11805986C1d8bd035D23b4',
  system: '0x8888888888888888888888888888888888888888',
  usdc: '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238',
  weth: '0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14',
  router: '0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E',
  poolA: '0x3289680dD4d6C10bb19b899729cda5eEF58AEfF1', // 0.05%
  poolB: '0x6Ce0896eAE6D4BD668fDe41BB784548fb8F59b50', // 0.30%
  guard: STATE['lasna:WindowGuardBuy'],
  vault: STATE['sepolia:RebalanceVault'],
};

// ── 签名者与写入客户端 ──────────────────────────────────────
function loadKey() {
  const f = path.join(ROOT, '.secrets', 'testnet.key');
  if (!existsSync(f)) throw new Error('缺少 .secrets/testnet.key');
  return readFileSync(f, 'utf8').trim();
}
export const account = privateKeyToAccount(loadKey());
export const lasnaWallet = createWalletClient({ chain: lasnaChain, account, transport: http(LASNA.rpc, t) });
export const sepoliaWallet = createWalletClient({ chain: sepolia, account, transport: http(SEPOLIA.rpc, t) });

// ── ABI 加载 ────────────────────────────────────────────────
export const abiOf = (name) => JSON.parse(readFileSync(path.join(ROOT, 'build', `${name}.json`), 'utf8')).abi;
export const artifactOf = (name) => JSON.parse(readFileSync(path.join(ROOT, 'build', `${name}.json`), 'utf8'));

// ── gas：含 SSTORE 的调用按 estimate 的 1.8 倍给 ─────────────
/** @param {bigint} estimate  @param {number} factor  @param {bigint} floor */
export const gasWith = (estimate, factor = 1.8, floor = 120_000n) => {
  const g = BigInt(Math.ceil(Number(estimate) * factor));
  return g > floor ? g : floor;
};

// ── 发交易 + 断言回执（所有写操作都该走这里）─────────────────
/**
 * @param {Promise<`0x${string}`>} p  writeContract/deployContract 的返回值
 * @param {{label?:string, client?:any, expectFail?:boolean}} o
 */
export async function send(p, o = {}) {
  const { label = 'tx', client = sep, expectFail = false } = o;
  let hash;
  try {
    hash = await p;
  } catch (e) {
    const msg = (e.shortMessage ?? e.message ?? String(e)).slice(0, 200);
    if (expectFail) { console.log(`  ${label}: ✅ 如期被拒 — ${msg}`); return null; }
    throw new Error(`${label} 发送失败：${msg}`);
  }
  const rc = await client.waitForTransactionReceipt({ hash });
  const oog = rc.gasUsed === rc.gasLimit;
  if (rc.status !== 'success') {
    if (expectFail) { console.log(`  ${label}: ✅ 如期失败（gasUsed ${rc.gasUsed}）`); return rc; }
    throw new Error(`${label} 回执失败 ${hash}${oog ? '（gasUsed == gasLimit → OOG）' : ''}`);
  }
  console.log(`  ${label}: ok · gasUsed ${rc.gasUsed}${oog ? ' ⚠️ 正好等于上限' : ''} · block ${rc.blockNumber}`);
  return rc;
}

// ── 只读批量 ────────────────────────────────────────────────
/** 逐个读，失败返回 null 而不是整批崩 */
export async function readMany(client, address, abi, fns) {
  const out = {};
  await Promise.all(fns.map(async (fn) => {
    try { out[fn] = await client.readContract({ address, abi, functionName: fn }); }
    catch { out[fn] = null; }
  }));
  return out;
}

// ── 系统合约（reserves / debt）──────────────────────────────
const SYSTEM_ABI = [
  { type: 'function', name: 'reserves', stateMutability: 'view', inputs: [{ name: '', type: 'address' }], outputs: [{ name: '', type: 'uint256' }] },
  { type: 'function', name: 'debt', stateMutability: 'view', inputs: [{ name: '', type: 'address' }], outputs: [{ name: '', type: 'uint256' }] },
];
export async function ledger(who) {
  const [reserves, debt] = await Promise.all([
    pub.readContract({ address: A.system, abi: SYSTEM_ABI, functionName: 'reserves', args: [who] }).catch(() => 0n),
    pub.readContract({ address: A.system, abi: SYSTEM_ABI, functionName: 'debt', args: [who] }).catch(() => 0n),
  ]);
  return { reserves: Number(formatEther(reserves)), debt: Number(formatEther(debt)) };
}

// ── 日志（长跑脚本统一写 jsonl）─────────────────────────────
export const nowIso = () => new Date().toISOString();
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const short = (a) => (a ? `${a.slice(0, 8)}…${a.slice(-6)}` : '—');
export const ether = (v) => Number(formatEther(v)).toFixed(4);

// 常用选择器（省得每处手写 keccak）
export const sel = (sig) => keccak256(toBytes(sig)).slice(0, 10);
export const parse = parseEther;
