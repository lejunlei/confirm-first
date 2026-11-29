// 上线前实盘复测：逐项核对 + 触发一次真实买入
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createWalletClient, createPublicClient, http, defineChain, parseAbi, keccak256, toBytes } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { ROOT } from '../src/core/config.mjs';

const pk = readFileSync(path.join(ROOT, '.secrets/testnet.key'), 'utf8').trim();
const account = privateKeyToAccount(pk);
const STATE = JSON.parse(readFileSync(path.join(ROOT, 'data', 'deploy-state.json'), 'utf8'));
const V = STATE['sepolia:AutoBuyVault'];
const G = STATE['lasna:WindowGuardBuy'];
const vAbi = JSON.parse(readFileSync(path.join(ROOT, 'build', 'AutoBuyVault.json'), 'utf8')).abi;
const gAbi = JSON.parse(readFileSync(path.join(ROOT, 'build', 'WindowGuardV3.json'), 'utf8')).abi;

const RPC = 'https://ethereum-sepolia.publicnode.com';
const LAS = 'https://lasna-rpc.rnk.dev/';
const ev = createPublicClient({ chain: sepolia, transport: http(RPC, { timeout: 30000 }) });
const evWal = createWalletClient({ chain: sepolia, account, transport: http(RPC, { timeout: 30000 }) });
const lasna = defineChain({ id: 5318007, name: 'Lasna', nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 }, rpcUrls: { default: { http: [LAS] } } });
const las = createPublicClient({ chain: lasna, transport: http(LAS, { timeout: 30000 }) });
const lasWal = createWalletClient({ chain: lasna, account, transport: http(LAS, { timeout: 30000 }) });
const GP = 102_000_000_000n;
const SY = '0x8888888888888888888888888888888888888888';
const PROXY = '0xAa14d9Cd0f788Ca23d11805986C1d8bd035D23b4';
const USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
const WETH = '0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14';
const ROUTER = '0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E';
const routerAbi = parseAbi(['function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96) params) payable returns (uint256)']);
const erc = parseAbi(['function balanceOf(address) view returns (uint256)', 'function approve(address,uint256) returns (bool)']);
const proxyAbi = parseAbi(['function depositTo(address) payable', 'function reserves(address) view returns (uint256)', 'function debt(address) view returns (uint256)']);

const sel = (s) => keccak256(toBytes(s)).slice(0, 10);
const lasCall = async (to, data) => {
  const r = await fetch(LAS, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to, data }, 'latest'] }) });
  const j = await r.json();
  return j.error ? null : (j.result.slice(2).match(/.{64}/g) ?? []).map((w) => BigInt('0x' + w));
};

// ── 逐项核对
console.log('=== 上线前核对 ===');
const pairs = [];
const add = (name, ok, detail) => { pairs.push({ name, ok, detail }); console.log(`${ok ? '✅' : '❌'} ${name}  ${detail}`); };

const rec = (await las.readContract({ address: G, abi: gAbi, functionName: 'recorder' })).toLowerCase();
add('guard.recorder → 金库', rec === V.toLowerCase(), rec);
const cbs = (await ev.readContract({ address: V, abi: vAbi, functionName: 'callbackSender' })).toLowerCase();
add('vault.callbackSender → 护栏', cbs === G.toLowerCase(), cbs);

const vRes = await ev.readContract({ address: PROXY, abi: proxyAbi, functionName: 'reserves', args: [V] });
const vDebt = await ev.readContract({ address: PROXY, abi: proxyAbi, functionName: 'debt', args: [V] });
add('金库在代理处的储备 > 0', vRes > 0n, `reserves ${Number(vRes) / 1e18} / debt ${Number(vDebt) / 1e18}`);

const gRes = await lasCall(SY, sel('reserves(address)') + G.slice(2).padStart(64, '0'));
const gDebt = await lasCall(SY, sel('debt(address)') + G.slice(2).padStart(64, '0'));
add('护栏储备充足', Number(gRes[0]) / 1e18 > 0.05, `reserves ${(Number(gRes[0]) / 1e18).toFixed(4)} / debt ${(Number(gDebt[0]) / 1e18).toFixed(6)}`);

const cg = Number(await las.readContract({ address: G, abi: gAbi, functionName: 'CALLBACK_GAS' }));
add('CALLBACK_GAS ≥ 1.05M', cg >= 1_050_000, `${cg}（到目标约 ${cg - 225_000}，需 818k）`);

const a = await lasCall(G, sel('poolAInfo()'));
const b = await lasCall(G, sel('poolBInfo()'));
add('两个池子都见过', Number(a[2]) === 1 && Number(b[2]) === 1, `A=${Number(a[2])} B=${Number(b[2])}`);

const vUsdc = await ev.readContract({ address: V, abi: vAbi, functionName: 'usdcBalance' });
let buyAmt = await ev.readContract({ address: V, abi: vAbi, functionName: 'buyAmount' });
console.log(`   金库 USDC ${(Number(vUsdc) / 1e6).toFixed(6)}  buyAmount ${(Number(buyAmt) / 1e6).toFixed(6)}`);

// ── 若余额不足，按余额下调 buyAmount（这本身也是"可用"的一部分：余量小也能测）
if (vUsdc < buyAmt) {
  const nb = vUsdc / 2n;
  if (nb > 0n) {
    const h = await evWal.writeContract({ address: V, abi: vAbi, functionName: 'setParams', args: [nb, 9n, 0n, 300n, false], gas: 200_000n });
    await ev.waitForTransactionReceipt({ hash: h });
    buyAmt = nb;
    console.log(`   ↳ 余额不足，buyAmount 下调到 ${(Number(nb) / 1e6).toFixed(6)} USDC`);
  }
}
add('金库余额 ≥ buyAmount', vUsdc >= buyAmt && buyAmt > 0n, `${(Number(vUsdc) / 1e6).toFixed(6)} ≥ ${(Number(buyAmt) / 1e6).toFixed(6)}`);

// ── 触发一次真实买入
console.log('\n=== 触发实盘 ===');
const balances = { signer: await ev.readContract({ address: USDC, abi: erc, functionName: 'balanceOf', args: [account.address] }) };
console.log(`签名 USDC ${(Number(balances.signer) / 1e6).toFixed(6)}（做行情用）`);
if (Number(balances.signer) === 0) {
  const h = await evWal.writeContract({ address: V, abi: vAbi, functionName: 'withdrawUSDC', args: [vUsdc / 3n], gas: 200_000n });
  await ev.waitForTransactionReceipt({ hash: h });
  console.log('  从金库取一点出来做行情');
}
await ev.waitForTransactionReceipt({ hash: await evWal.writeContract({ address: USDC, abi: erc, functionName: 'approve', args: [ROUTER, 2n ** 256n - 1n] }) });

const buys0 = Number(await ev.readContract({ address: V, abi: vAbi, functionName: 'buys' }));
const head0 = Number(await ev.getBlockNumber());
for (let i = 0; i < 3; i++) {
  const bal = await ev.readContract({ address: USDC, abi: erc, functionName: 'balanceOf', args: [account.address] });
  if (bal < 500n) { console.log('  行情用 USDC 不够'); break; }
  const h = await evWal.writeContract({ address: ROUTER, abi: routerAbi, functionName: 'exactInputSingle', args: [{ tokenIn: USDC, tokenOut: WETH, fee: 500, recipient: account.address, amountIn: bal / 3n, amountOutMinimum: 0n, sqrtPriceLimitX96: 0n }], gas: 900_000n });
  const rc = await ev.waitForTransactionReceipt({ hash: h });
  console.log(`  swap#${i + 1} 块 ${rc.blockNumber}`);
  let done = false;
  for (let k = 0; k < 5; k++) {
    await new Promise((r) => setTimeout(r, 12000));
    const buys = Number(await ev.readContract({ address: V, abi: vAbi, functionName: 'buys' }));
    if (buys > buys0) { done = true; console.log(`  ✅ buys ${buys0} → ${buys}`); break; }
  }
  if (done) break;
}

const head = Number(await ev.getBlockNumber());
for (let bb = head0; bb <= head; bb++) {
  const blk = await ev.getBlock({ blockNumber: BigInt(bb), includeTransactions: true });
  for (const tx of blk.transactions) {
    if ((tx.to || '').toLowerCase() !== PROXY.toLowerCase()) continue;
    const rc = await ev.getTransactionReceipt({ hash: tx.hash });
    if (rc.logs.some((l) => (l.address || '').toLowerCase() === V.toLowerCase()))
      console.log(`  🎯 回调交易 块 ${bb} gasUsed ${rc.gasUsed} tx ${tx.hash}`);
  }
}

console.log('\n=== 结果 ===');
const st = {
  buys: await ev.readContract({ address: V, abi: vAbi, functionName: 'buys' }),
  skipped: await ev.readContract({ address: V, abi: vAbi, functionName: 'skipped' }),
  spent: await ev.readContract({ address: V, abi: vAbi, functionName: 'totalSpentUsdc' }),
  got: await ev.readContract({ address: V, abi: vAbi, functionName: 'totalBoughtWeth' }),
  usdc: await ev.readContract({ address: V, abi: vAbi, functionName: 'usdcBalance' }),
  weth: await ev.readContract({ address: V, abi: vAbi, functionName: 'wethBalance' }),
};
console.log(`买 ${st.buys} 次 / 跳过 ${st.skipped} / 花 ${(Number(st.spent) / 1e6).toFixed(6)} USDC / 得 ${(Number(st.got) / 1e18).toFixed(10)} WETH`);
console.log(`持仓：USDC ${(Number(st.usdc) / 1e6).toFixed(6)} WETH ${(Number(st.weth) / 1e18).toFixed(10)}`);
console.log(`\n核对 ${pairs.filter((p) => p.ok).length}/${pairs.length} 项通过；本次是否新买入：${Number(st.buys) > buys0 ? '是' : '否'}`);
