// 部署 WindowGuard（护栏版）+ 接线。带 --dry 只体检不花钱。
// 依赖已有的 harness 池与轻量记录合约（data/deploy-state.json 里复用）。
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { createWalletClient, createPublicClient, http, parseEther, defineChain, keccak256, toBytes } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { ROOT } from '../src/core/config.mjs';

const DRY = process.argv.includes('--dry');
const MIN_GAP_BPS = BigInt(process.argv.find((a) => a.startsWith('--min-gap='))?.split('=')[1] ?? 50);
const CONFIRM_BLOCKS = BigInt(process.argv.find((a) => a.startsWith('--confirm='))?.split('=')[1] ?? 2);
const FUND = process.argv.find((a) => a.startsWith('--fund='))?.split('=')[1];

const pk = readFileSync(path.join(ROOT, '.secrets', 'testnet.key'), 'utf8').trim();
const account = privateKeyToAccount(pk);
const STATE_FILE = path.join(ROOT, 'data', 'deploy-state.json');
const STATE = JSON.parse(readFileSync(STATE_FILE, 'utf8'));
const art = (n) => JSON.parse(readFileSync(path.join(ROOT, 'build', `${n}.json`), 'utf8'));

const lasna = defineChain({
  id: 5318007,
  name: 'Reactive Lasna',
  nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 },
  rpcUrls: { default: { http: ['https://lasna-rpc.rnk.dev/'] } },
});
const las = createPublicClient({ chain: lasna, transport: http('https://lasna-rpc.rnk.dev/', { timeout: 30000 }) });
const lasW = createWalletClient({ chain: lasna, account, transport: http('https://lasna-rpc.rnk.dev/', { timeout: 30000 }) });
const sep = createPublicClient({ chain: sepolia, transport: http('https://ethereum-sepolia.publicnode.com', { timeout: 30000 }) });

const REC = STATE['sepolia:LoopRecorderLite'];
const pairA = STATE['sepolia:HarnessPair'];
const pairB = STATE['sepolia:HarnessPair#2'];
const SYNC_TOPIC = keccak256(toBytes('Sync(uint256,uint256)'));
const fee = { gasPrice: 110_000_000_000n, gas: 1_600_000n };

const bal = Number(await las.getBalance({ address: account.address })) / 1e18;
console.log(`签名地址 lREACT ${bal.toFixed(6)}   记录合约 ${REC}`);
console.log(`参数：minGapBps=${MIN_GAP_BPS}  confirmBlocks=${CONFIRM_BLOCKS}`);

if (DRY) {
  const need = 0.15 + (FUND ? Number(FUND) : 0);
  console.log(`\n[dry] 部署 WindowGuard 约 0.13 lREACT${FUND ? ` + 注入 ${FUND}` : ''} → 需要 ≈${need.toFixed(2)} lREACT`);
  console.log(`当前 ${bal >= need ? '✅ 够' : `❌ 差 ${(need - bal).toFixed(2)}`}`);
  process.exit(0);
}

if (bal < 0.15 + (FUND ? Number(FUND) : 0)) throw new Error(`lREACT 不足：需要 ≈${(0.15 + (FUND ? Number(FUND) : 0)).toFixed(2)}`);

const guardArt = art('WindowGuard');
const hash = await lasW.deployContract({
  abi: guardArt.abi,
  bytecode: guardArt.bytecode,
  args: [11155111n, 11155111n, pairA, pairB, BigInt(SYNC_TOPIC), REC, MIN_GAP_BPS, CONFIRM_BLOCKS],
  value: parseEther(FUND ?? '0'),
  ...fee,
});
const rc = await las.waitForTransactionReceipt({ hash });
const guard = rc.contractAddress;
console.log(`WindowGuard 部署 ${guard}  tx ${hash}`);

const h2 = await lasW.writeContract({ address: guard, abi: guardArt.abi, functionName: 'setRecorder', args: [REC], ...fee });
await las.waitForTransactionReceipt({ hash: h2 });
console.log(`setRecorder tx ${h2}`);

STATE['lasna:WindowGuard'] = guard;
writeFileSync(STATE_FILE, JSON.stringify(STATE, null, 2));
console.log(`已写入 deploy-state.json`);
console.log(`\n下一步：node scripts/54-drive-guard.mjs  （逐块打 swap，观察候选→确认→开火）`);
