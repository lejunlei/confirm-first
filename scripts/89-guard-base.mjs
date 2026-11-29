// 在 Base Sepolia（200ms 块）部署护栏 WindowGuard，并跑一次完整漏斗
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createWalletClient, createPublicClient, http, defineChain, parseEther, keccak256, toBytes } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { ROOT } from '../src/core/config.mjs';

const pk = readFileSync(path.join(ROOT, '.secrets', 'testnet.key'), 'utf8').trim();
const account = privateKeyToAccount(pk);
const STATE_FILE = path.join(ROOT, 'data', 'deploy-state.json');
const STATE = JSON.parse(readFileSync(STATE_FILE, 'utf8'));
const art = (n) => JSON.parse(readFileSync(path.join(ROOT, 'build', `${n}.json`), 'utf8'));

const bs = defineChain({ id: 84532, name: 'Base Sepolia', nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: ['https://sepolia.base.org'] } } });
const lasna = defineChain({ id: 5318007, name: 'Reactive Lasna', nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 }, rpcUrls: { default: { http: ['https://lasna-rpc.rnk.dev/'] } } });
const bsPub = createPublicClient({ chain: bs, transport: http('https://sepolia.base.org', { timeout: 30000 }) });
const bsWal = createWalletClient({ chain: bs, account, transport: http('https://sepolia.base.org', { timeout: 30000 }) });
const lasPub = createPublicClient({ chain: lasna, transport: http('https://lasna-rpc.rnk.dev/', { timeout: 30000 }) });
const lasWal = createWalletClient({ chain: lasna, account, transport: http('https://lasna-rpc.rnk.dev/', { timeout: 30000 }) });

const pairA = STATE['base:HarnessPair'];
const pairB = STATE['base:HarnessPair#2'];
const rec = STATE['base:LoopRecorder'];
const SYSTEM = '0x8888888888888888888888888888888888888888';
const SYNC_TOPIC = keccak256(toBytes('Sync(uint256,uint256)'));
const proxyAbi = [{ name: 'depositTo', type: 'function', stateMutability: 'payable', inputs: [{ name: 'recipient', type: 'address' }], outputs: [] }];

// 1) 部署护栏（Lasna）
const gArt = art('WindowGuard');
const h = await lasWal.deployContract({
  abi: gArt.abi, bytecode: gArt.bytecode,
  args: [84532n, 84532n, pairA, pairB, BigInt(SYNC_TOPIC), rec, 50n, 2n],
  value: parseEther('0.12'),
  gasPrice: 110_000_000_000n, gas: 1_600_000n,
});
const r = await lasPub.waitForTransactionReceipt({ hash: h });
if (r.status !== 'success') throw new Error('护栏部署失败');
const guard = r.contractAddress;
console.log(`WindowGuard(Base) ${guard}  tx ${h.slice(0, 12)}…`);

// 2) 绑定记录合约 + 充储备
await lasPub.waitForTransactionReceipt({ hash: await lasWal.writeContract({ address: guard, abi: gArt.abi, functionName: 'setRecorder', args: [rec], gasPrice: 110_000_000_000n, gas: 120_000n }) });
await bsPub.waitForTransactionReceipt({ hash: await bsWal.writeContract({ address: rec, abi: art('LoopRecorderLite').abi, functionName: 'setCallbackSender', args: [guard] }) });
await bsPub.waitForTransactionReceipt({ hash: await bsWal.writeContract({ address: '0x476F44b11F5C942c58f4c8E3d0300E5710743585', abi: proxyAbi, functionName: 'depositTo', args: [rec], value: parseEther('0.0002') }) });
await lasPub.waitForTransactionReceipt({ hash: await lasWal.writeContract({ address: SYSTEM, abi: proxyAbi, functionName: 'depositTo', args: [guard], value: parseEther('0.1'), gasPrice: 110_000_000_000n, gas: 90_000n }) });
console.log('绑定 + 充储备完成');

STATE['lasna:GuardBase'] = guard;
writeFileSync(STATE_FILE, JSON.stringify(STATE, null, 2));

const counters = async () => ({
  c: Number(await lasPub.readContract({ address: guard, abi: gArt.abi, functionName: 'candidateCount' })),
  e: Number(await lasPub.readContract({ address: guard, abi: gArt.abi, functionName: 'expiredCount' })),
  f: Number(await lasPub.readContract({ address: guard, abi: gArt.abi, functionName: 'firedCount' })),
});

// 3) 先在两边各打一笔（预热），再制造一次持续缺口
const swap = async (pair, useA, amt) => {
  const hash = useA
    ? await bsWal.writeContract({ address: pair, abi: art('HarnessPair').abi, functionName: 'swap0for1', args: [amt], gas: 300_000n })
    : await bsWal.writeContract({ address: pair, abi: art('HarnessPair').abi, functionName: 'swap1for0', args: [amt], gas: 300_000n });
  const rc = await bsPub.waitForTransactionReceipt({ hash });
  return { hash, block: Number(rc.blockNumber), status: rc.status };
};

console.log('\n预热两边…');
console.log(' ', await swap(pairA, true, 60_000n * 10n ** 6n));
await new Promise((r2) => setTimeout(r2, 2500));
console.log(' ', await swap(pairB, false, 20n * 10n ** 18n));
await new Promise((r2) => setTimeout(r2, 2500));
console.log('起始计数', await counters());

console.log('\n制造持续缺口（每 1 秒一笔，共 6 笔）…');
for (let i = 0; i < 6; i++) {
  const s = await swap(pairA, true, 5_000n * 10n ** 6n);
  console.log(`  #${i + 1} 块 ${s.block}  ${s.status}  计数 ${JSON.stringify(await counters())}`);
  await new Promise((r2) => setTimeout(r2, 1000));
}

await new Promise((r2) => setTimeout(r2, 8000));
console.log('\n最终计数', await counters());
