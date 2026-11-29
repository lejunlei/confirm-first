// 验证自给自足：触发真实 Swap → react() 自动划转 → 检查 topUpCount/reserves
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createWalletClient, createPublicClient, http, defineChain, parseEther, parseAbi, parseAbiItem } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { ROOT } from '../src/core/config.mjs';

const pk = readFileSync(path.join(ROOT, '.secrets', 'testnet.key'), 'utf8').trim();
const account = privateKeyToAccount(pk);
const STATE = JSON.parse(readFileSync(path.join(ROOT, 'data', 'deploy-state.json'), 'utf8'));
const GUARD = STATE['lasna:WindowGuardSelfFund'];
const REC = STATE['sepolia:LoopRecorderV3'];
const art = (n) => JSON.parse(readFileSync(path.join(ROOT, 'build', `${n}.json`), 'utf8'));

const lasna = defineChain({ id: 5318007, name: 'Lasna', nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 }, rpcUrls: { default: { http: ['https://lasna-rpc.rnk.dev/'] } } });
const RPC = 'https://ethereum-sepolia.publicnode.com';
const LAS = 'https://lasna-rpc.rnk.dev/';
const evPub = createPublicClient({ chain: sepolia, transport: http(RPC, { timeout: 30000 }) });
const evWal = createWalletClient({ chain: sepolia, account, transport: http(RPC, { timeout: 30000 }) });
const lasPub = createPublicClient({ chain: lasna, transport: http(LAS, { timeout: 30000 }) });
const lasWal = createWalletClient({ chain: lasna, account, transport: http(LAS, { timeout: 30000 }) });

const WETH = '0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14';
const USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
const ROUTER = '0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E';
const gabi = art('WindowGuardV3').abi;
const recAbi = art('LoopRecorderLite').abi;

// 1) 记录合约认新护栏
const setCb = await evWal.writeContract({ address: REC, abi: recAbi, functionName: 'setCallbackSender', args: [GUARD] });
const rcCb = await evPub.waitForTransactionReceipt({ hash: setCb });
console.log(`记录合约指向新护栏：${rcCb.status}`);

const snap = async (label) => {
  const [bal, res, cnt, tot, debt] = await Promise.all([
    evPub.getBalance ? lasPub.getBalance({ address: GUARD }) : 0n,
    lasPub.readContract({ address: GUARD, abi: gabi, functionName: 'topUpCount' }),
    lasPub.readContract({ address: GUARD, abi: gabi, functionName: 'topUpTotal' }),
    lasPub.readContract({ address: GUARD, abi: gabi, functionName: 'candidateCount' }),
    lasPub.readContract({ address: GUARD, abi: gabi, functionName: 'firedCount' }),
  ]);
  const balN = Number(await lasPub.getBalance({ address: GUARD })) / 1e18;
  const reserves = await (async () => {
    const r = await fetch(LAS, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to: '0x8888888888888888888888888888888888888888', data: '0x' + 'd41e3d5b' }, 'latest'] }) }).catch(() => null);
    return null;
  })();
  void reserves;
  console.log(`${label}: 自己余额 ${balN.toFixed(4)}  补给次数 ${cnt}  累计补充 ${(Number(tot) / 1e18).toFixed(4)}  候选 ${cnt === cnt ? candidateCount : ''}`);
};
let candidateCount = '';

const show = async (label) => {
  const bal = Number(await lasPub.getBalance({ address: GUARD })) / 1e18;
  const topUps = Number(await lasPub.readContract({ address: GUARD, abi: gabi, functionName: 'topUpCount' }));
  const topTot = Number(await lasPub.readContract({ address: GUARD, abi: gabi, functionName: 'topUpTotal' })) / 1e18;
  const cands = Number(await lasPub.readContract({ address: GUARD, abi: gabi, functionName: 'candidateCount' }));
  const fired = Number(await lasPub.readContract({ address: GUARD, abi: gabi, functionName: 'firedCount' }));
  console.log(`${label}\n  自己余额 ${bal.toFixed(4)} lREACT · 自动补给 ${topUps} 次（累计 ${topTot.toFixed(4)}）· 候选 ${cands} · 开火 ${fired}`);
  return { bal, topUps, topTot, cands, fired };
};

const before = await show('【触发前】');

// 2) 打一笔真实 Swap（0.05% 池），让护栏收到事件
const routerAbi = parseAbi(['function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96) params) payable returns (uint256)']);
const wethAbi = parseAbi(['function balanceOf(address) view returns (uint256)']);
const wbal = await evPub.readContract({ address: WETH, abi: wethAbi, functionName: 'balanceOf', args: [account.address] });
const amount = wbal > parseEther('0.0003') ? parseEther('0.0003') : wbal / 3n;
const swapHash = await evWal.writeContract({
  address: ROUTER, abi: routerAbi, functionName: 'exactInputSingle',
  args: [{ tokenIn: WETH, tokenOut: USDC, fee: 500, recipient: account.address, amountIn: amount, amountOutMinimum: 0n, sqrtPriceLimitX96: 0n }],
  gas: 350_000n,
});
const rcSwap = await evPub.waitForTransactionReceipt({ hash: swapHash });
console.log(`真实 swap（0.05% 池）状态 ${rcSwap.status}  块 ${rcSwap.blockNumber}  tx ${swapHash.slice(0, 14)}…`);

// 3) 等 react 执行
for (let i = 1; i <= 10; i++) {
  await new Promise((r) => setTimeout(r, 6000));
  const s = await show(`【+${i * 6}s】`);
  if (s.topUps > before.topUps) {
    console.log('\n✅ 自给自足成立：react() 把自己的余额划进了储备，全程没有任何链下进程参与。');
    break;
  }
  if (i === 10) console.log('\n⚠️ 30 秒内未见自动补给（可能事件还没被摄入，或储备仍高于地板）');
}
