// 在真实池子上连续打几笔 swap，观察护栏的判定（每步断言回执）
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createWalletClient, createPublicClient, http, parseEther, parseAbi, defineChain } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { ROOT } from '../src/core/config.mjs';

const ROUNDS = Number(process.argv.find((a) => a.startsWith('--rounds='))?.split('=')[1] ?? 3);
const pk = readFileSync(path.join(ROOT, '.secrets', 'testnet.key'), 'utf8').trim();
const account = privateKeyToAccount(pk);
const STATE = JSON.parse(readFileSync(path.join(ROOT, 'data', 'deploy-state.json'), 'utf8'));
const GUARD = STATE['lasna:WindowGuardV3'];
const REC = STATE['sepolia:LoopRecorderV3'];

const RPC = 'https://ethereum-sepolia.publicnode.com';
const LAS = 'https://lasna-rpc.rnk.dev/';
const PUB = createPublicClient({ chain: sepolia, transport: http(RPC, { timeout: 30000 }) });
const WAL = createWalletClient({ chain: sepolia, account, transport: http(RPC, { timeout: 30000 }) });
const lasna = defineChain({ id: 5318007, name: 'Reactive Lasna', nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 }, rpcUrls: { default: { http: [LAS] } } });
const LASPUB = createPublicClient({ chain: lasna, transport: http(LAS, { timeout: 30000 }) });
const LASW = createWalletClient({ chain: lasna, account, transport: http(LAS, { timeout: 30000 }) });

const WETH = '0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14';
const USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
const ROUTER = '0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E';
const POOL_3000 = '0x6Ce0896eAE6D4BD668fDe41BB784548fb8F59b50';
const SYSTEM = '0x8888888888888888888888888888888888888888';

const wethAbi = parseAbi(['function deposit() payable', 'function approve(address,uint256) returns (bool)', 'function balanceOf(address) view returns (uint256)']);
const usdcAbi = parseAbi(['function balanceOf(address) view returns (uint256)']);
const routerAbi = parseAbi(['function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96) params) payable returns (uint256)']);
const guardAbi = JSON.parse(readFileSync(path.join(ROOT, 'build', 'WindowGuardV3.json'), 'utf8')).abi;

const send = async (label, fn) => {
  const hash = await fn();
  const rc = await PUB.waitForTransactionReceipt({ hash });
  if (rc.status !== 'success') throw new Error(`${label} 失败 tx ${hash}`);
  return hash;
};
const counters = async () => ({
  c: Number(await LASPUB.readContract({ address: GUARD, abi: guardAbi, functionName: 'candidateCount' })),
  e: Number(await LASPUB.readContract({ address: GUARD, abi: guardAbi, functionName: 'expiredCount' })),
  f: Number(await LASPUB.readContract({ address: GUARD, abi: guardAbi, functionName: 'firedCount' })),
});

// 储备检查
const reserves = Number(await LASPUB.readContract({ address: SYSTEM, abi: [...usdcAbi, { name: 'reserves', type: 'function', stateMutability: 'view', inputs: [{ name: '', type: 'address' }], outputs: [{ type: 'uint256' }] }], functionName: 'reserves', args: [GUARD] })) / 1e18;
console.log(`护栏储备 ${reserves.toFixed(4)} lREACT，起始计数`, await counters());
if (reserves < 0.08) {
  await send('补储备', () => LASW.writeContract({
    address: SYSTEM,
    abi: [{ name: 'depositTo', type: 'function', stateMutability: 'payable', inputs: [{ name: 'recipient', type: 'address' }], outputs: [] }],
    functionName: 'depositTo', args: [GUARD], value: parseEther('0.1'), gasPrice: 110_000_000_000n, gas: 90_000n,
  }));
  console.log('  已补 0.1 lREACT');
}

for (let i = 0; i < ROUNDS; i++) {
  const weth = await PUB.readContract({ address: WETH, abi: wethAbi, functionName: 'balanceOf', args: [account.address] });
  const usdc = await PUB.readContract({ address: USDC, abi: usdcAbi, functionName: 'balanceOf', args: [account.address] });
  const buyWithWeth = i % 2 === 0;
  let hash;
  if (buyWithWeth) {
    if (weth < parseEther('0.001')) {
      await send(' wrap', () => WAL.writeContract({ address: WETH, abi: wethAbi, functionName: 'deposit', value: parseEther('0.002') }));
      await send(' approve', () => WAL.writeContract({ address: WETH, abi: wethAbi, functionName: 'approve', args: [ROUTER, 2n ** 256n - 1n] }));
    }
    hash = await send(`#${i + 1} WETH→USDC`, () => WAL.writeContract({
      address: ROUTER, abi: routerAbi, functionName: 'exactInputSingle',
      args: [{ tokenIn: WETH, tokenOut: USDC, fee: 3000, recipient: account.address, amountIn: parseEther('0.001'), amountOutMinimum: 0n, sqrtPriceLimitX96: 0n }],
      gas: 350_000n,
    }));
  } else {
    const amount = usdc / 3n;
    if (amount < 1_000n) throw new Error('USDC 不足');
    await send(' approveUSDC', () => WAL.writeContract({ address: USDC, abi: [...usdcAbi, { name: 'approve', type: 'function', stateMutability: 'nonpayable', inputs: [{ type: 'address' }, { type: 'uint256' }], outputs: [{ type: 'bool' }] }], functionName: 'approve', args: [ROUTER, 2n ** 256n - 1n] }));
    hash = await send(`#${i + 1} USDC→WETH`, () => WAL.writeContract({
      address: ROUTER, abi: routerAbi, functionName: 'exactInputSingle',
      args: [{ tokenIn: USDC, tokenOut: WETH, fee: 3000, recipient: account.address, amountIn: amount, amountOutMinimum: 0n, sqrtPriceLimitX96: 0n }],
      gas: 350_000n,
    }));
  }
  console.log(`   tx ${hash.slice(0, 12)}… 等 14s 让下一个块落地`);
  await new Promise((r) => setTimeout(r, 14000));
  console.log('   计数', await counters());
}
console.log('\n结束计数', await counters());
console.log(`记录合约 ${REC}`);
