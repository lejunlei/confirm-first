// 调整 V3 护栏参数（地板 50bps / 确认 2 块），为长期运行降本
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createWalletClient, createPublicClient, http, defineChain } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { ROOT } from '../src/core/config.mjs';

const MIN_GAP = BigInt(process.argv.find((a) => a.startsWith('--min-gap='))?.split('=')[1] ?? 50);
const CONFIRM = BigInt(process.argv.find((a) => a.startsWith('--confirm='))?.split('=')[1] ?? 2);

const pk = readFileSync(path.join(ROOT, '.secrets', 'testnet.key'), 'utf8').trim();
const account = privateKeyToAccount(pk);
const STATE = JSON.parse(readFileSync(path.join(ROOT, 'data', 'deploy-state.json'), 'utf8'));
const GUARD = STATE['lasna:WindowGuardV3'];
const abi = JSON.parse(readFileSync(path.join(ROOT, 'build', 'WindowGuardV3.json'), 'utf8')).abi;

const lasna = defineChain({ id: 5318007, name: 'Reactive Lasna', nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 }, rpcUrls: { default: { http: ['https://lasna-rpc.rnk.dev/'] } } });
const pub = createPublicClient({ chain: lasna, transport: http('https://lasna-rpc.rnk.dev/', { timeout: 30000 }) });
const wal = createWalletClient({ chain: lasna, account, transport: http('https://lasna-rpc.rnk.dev/', { timeout: 30000 }) });

console.log(`护栏 ${GUARD}`);
console.log(`旧参数：minGap=${await pub.readContract({ address: GUARD, abi, functionName: 'minGapBps' })} confirm=${await pub.readContract({ address: GUARD, abi, functionName: 'confirmBlocks' })}`);
const hash = await wal.writeContract({
  address: GUARD, abi, functionName: 'setParams', args: [MIN_GAP, CONFIRM],
  gasPrice: 110_000_000_000n, gas: 120_000n,
});
const rc = await pub.waitForTransactionReceipt({ hash });
if (rc.status !== 'success') throw new Error('setParams 失败');
console.log(`新参数：minGap=${await pub.readContract({ address: GUARD, abi, functionName: 'minGapBps' })} confirm=${await pub.readContract({ address: GUARD, abi, functionName: 'confirmBlocks' })}  tx ${hash.slice(0, 12)}…`);
