// 共享前置检查（幂等）：跑任何演示前，先把两个"会静默失败"的前提补齐。
//
//   ① 三本账：debt / reserves / balance。跑批会把储备吃干 → 欠费 → 被拉黑 → 网络停止服务，
//      而 react() 不再被调用时**链上不会报任何错**，看起来就像"合约没反应"。
//   ② 池子预热：订阅是在构造函数里建立的，部署时的 seed 它永远看不到；
//      合约要求 poolA.seen && poolB.seen 才算得出价差，只打一个池子会让 react() 永远早退。
//
// 两个坑都已经各踩过一次，所以做成统一入口 ensureReady()，任何驱动脚本第一步调它。
// 读取一律走裸 eth_call + 手切字（结构体 getter 用 viem 解码不稳）。
import { createWalletClient, createPublicClient, http, keccak256, toBytes, parseEther } from 'viem';
import { sepolia } from 'viem/chains';

const SEP = 'https://ethereum-sepolia.publicnode.com';
const LAS = 'https://lasna-rpc.rnk.dev/';
const SYSTEM = '0x8888888888888888888888888888888888888888';

const sel = (sig) => keccak256(toBytes(sig)).slice(0, 10);

async function ethCall(rpc, to, sig, arg) {
  let data = sel(sig);
  if (arg) data += arg.toLowerCase().replace(/^0x/, '').padStart(64, '0');
  const r = await fetch(rpc, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to, data }, 'latest'] }),
    signal: AbortSignal.timeout(20000),
  });
  const j = await r.json();
  if (j.error) throw new Error(`${sig}: ${j.error.message}`);
  return (j.result.slice(2).match(/.{64}/g) ?? []).map((w) => BigInt('0x' + w));
}

/** 护栏状态：池子是否预热 + 漏斗计数 + 三本账 */
export async function readGuardState(guard) {
  const [a, b, cand, fired, expired, debt, reserves] = await Promise.all([
    ethCall(LAS, guard, 'poolA()'),
    ethCall(LAS, guard, 'poolB()'),
    ethCall(LAS, guard, 'candidateCount()'),
    ethCall(LAS, guard, 'firedCount()'),
    ethCall(LAS, guard, 'expiredCount()'),
    ethCall(LAS, SYSTEM, 'debt(address)', guard),
    ethCall(LAS, SYSTEM, 'reserves(address)', guard),
  ]);
  return {
    poolASeen: a[3] === 1n,
    poolBSeen: b[3] === 1n,
    candidates: Number(cand[0]),
    fired: Number(fired[0]),
    expired: Number(expired[0]),
    debt: Number(debt[0]) / 1e18,
    reserves: Number(reserves[0]) / 1e18,
  };
}

const lasnaClient = () =>
  createPublicClient({
    chain: {
      id: 5318007,
      name: 'Reactive Lasna',
      nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 },
      rpcUrls: { default: { http: [LAS] } },
    },
    transport: http(LAS, { timeout: 30000 }),
  });

/** 补足储备（顺带清债）：depositTo 充的是 reserves，直转无效 */
export async function ensureFunded({ account, guard, minReserves = 0.08, log = console.log }) {
  const pub = lasnaClient();
  const chain = { id: 5318007, name: 'Reactive Lasna', nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 }, rpcUrls: { default: { http: [LAS] } } };
  const wal = createWalletClient({ chain, account, transport: http(LAS, { timeout: 30000 }) });

  for (let attempt = 0; attempt < 3; attempt++) {
    const s = await readGuardState(guard);
    log(`  三本账：debt ${s.debt.toExponential(2)}  reserves ${s.reserves.toFixed(4)}  (要求 ≥${minReserves})`);
    if (s.debt === 0 && s.reserves >= minReserves) return s;
    const need = Math.max(0, s.debt) + minReserves - s.reserves;
    const amount = need + 0.005; // 留一点余量
    log(`  → depositTo ${amount.toFixed(4)} lREACT（清债 + 补储备）`);
    const h = await wal.writeContract({
      address: SYSTEM,
      abi: [{ name: 'depositTo', type: 'function', stateMutability: 'payable', inputs: [{ name: 'recipient', type: 'address' }], outputs: [] }],
      functionName: 'depositTo',
      args: [guard],
      value: parseEther(amount.toFixed(6)),
      gasPrice: 110_000_000_000n,
      gas: 90_000n,
    });
    await pub.waitForTransactionReceipt({ hash: h });
    log(`  depositTo tx ${h.slice(0, 12)}…`);
    await new Promise((r) => setTimeout(r, 5000));
  }
  throw new Error('补储备失败');
}

/** 预热两个池子：缺哪个补哪笔，直到 poolA.seen && poolB.seen */
export async function ensurePoolsSeen({ account, guard, pairA, pairB, pairAbi, log = console.log }) {
  const pub = createPublicClient({ chain: sepolia, transport: http(SEP, { timeout: 30000 }) });
  const wal = createWalletClient({ chain: sepolia, account, transport: http(SEP, { timeout: 30000 }) });

  const swap = async (pair, useA) => {
    const hash = useA
      ? await wal.writeContract({ address: pair, abi: pairAbi, functionName: 'swap0for1', args: [1_000n * 10n ** 6n], gas: 150_000n })
      : await wal.writeContract({ address: pair, abi: pairAbi, functionName: 'swap1for0', args: [10n ** 17n], gas: 150_000n });
    const rc = await pub.waitForTransactionReceipt({ hash });
    log(`  prime ${useA ? 'pairA' : 'pairB'} 落块 ${rc.blockNumber}  tx ${hash.slice(0, 12)}…`);
  };

  for (let attempt = 0; attempt < 6; attempt++) {
    const s = await readGuardState(guard);
    log(`  预热：poolA.seen=${s.poolASeen}  poolB.seen=${s.poolBSeen}`);
    if (s.poolASeen && s.poolBSeen) return s;
    if (!s.poolASeen) await swap(pairA, true);
    if (!s.poolBSeen) await swap(pairB, false);
    await new Promise((r) => setTimeout(r, 15000));
  }
  throw new Error('池子预热失败');
}

/** 目标链记录合约的 callbackSender 必须指向当前 RC，否则回调会被身份校验拒掉（静默失败） */
export async function ensureRecorderBinding({ account, recorder, guard, log = console.log }) {
  const pub = createPublicClient({ chain: sepolia, transport: http(SEP, { timeout: 30000 }) });
  const wal = createWalletClient({ chain: sepolia, account, transport: http(SEP, { timeout: 30000 }) });
  const abi = [
    { name: 'callbackSender', type: 'function', stateMutability: 'view', inputs: [], outputs: [{ type: 'address' }] },
    { name: 'setCallbackSender', type: 'function', stateMutability: 'nonpayable', inputs: [{ name: 'sender_', type: 'address' }], outputs: [] },
  ];
  const cur = await pub.readContract({ address: recorder, abi, functionName: 'callbackSender' });
  if (cur.toLowerCase() === guard.toLowerCase()) {
    log(`  记录合约绑定：✅ 已指向 ${guard.slice(0, 10)}…`);
    return;
  }
  log(`  记录合约绑定：❌ 指向 ${cur} → 改为护栏 ${guard.slice(0, 10)}…`);
  const h = await wal.writeContract({ address: recorder, abi, functionName: 'setCallbackSender', args: [guard] });
  await pub.waitForTransactionReceipt({ hash: h });
  log(`  setCallbackSender tx ${h.slice(0, 12)}…`);
}

/** 一把梭：先补钱（否则被拉黑）、再预热池子、最后回读状态 */
export async function ensureReady({ account, guard, pairA, pairB, pairAbi, recorder, minReserves = 0.08, log = console.log }) {
  log('前置检查（三本账 → 池子预热 → 回调绑定）…');
  await ensureFunded({ account, guard, minReserves, log });
  const s = await ensurePoolsSeen({ account, guard, pairA, pairB, pairAbi, log });
  if (recorder) await ensureRecorderBinding({ account, recorder, guard, log });
  log(`  就绪：candidates=${s.candidates} fired=${s.fired} expired=${s.expired}`);
  return s;
}
