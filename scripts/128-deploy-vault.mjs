// 部署 AutoBuyVault 并接到护栏上（改 recorder 指向金库），然后充 USDC
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createWalletClient, createPublicClient, http, defineChain, parseAbi } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { ROOT } from '../src/core/config.mjs';

const pk = readFileSync(path.join(ROOT, '.secrets', 'testnet.key'), 'utf8').trim();
const account = privateKeyToAccount(pk);
const STATE_FILE = path.join(ROOT, 'data', 'deploy-state.json');
const STATE = JSON.parse(readFileSync(STATE_FILE, 'utf8'));
const art = JSON.parse(readFileSync(path.join(ROOT, 'build', 'AutoBuyVault.json'), 'utf8'));
const lasGabi = JSON.parse(readFileSync(path.join(ROOT, 'build', 'WindowGuardV3.json'), 'utf8')).abi;

const GUARD = STATE['lasna:WindowGuardThrottled'];
const RPC = 'https://ethereum-sepolia.publicnode.com';
const LAS = 'https://lasna-rpc.rnk.dev/';
const USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
const WETH = '0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14';
const ROUTER = '0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E';
const QUOTER = '0xEd1f6473345F45b75F8179591dd5bA1888cf2FB3';
const PROXY = '0xAa14d9Cd0f788Ca23d11805986C1d8bd035D23b4';

const ev = createPublicClient({ chain: sepolia, transport: http(RPC, { timeout: 30000 }) });
const evWal = createWalletClient({ chain: sepolia, account, transport: http(RPC, { timeout: 30000 }) });
const lasna = defineChain({ id: 5318007, name: 'Lasna', nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 }, rpcUrls: { default: { http: [LAS] } } });
const las = createPublicClient({ chain: lasna, transport: http(LAS, { timeout: 30000 }) });
const lasWal = createWalletClient({ chain: lasna, account, transport: http(LAS, { timeout: 30000 }) });

const erc = parseAbi(['function balanceOf(address) view returns (uint256)', 'function approve(address,uint256) returns (bool)']);

console.log(`签名 Sepolia ETH ${(Number(await ev.getBalance({ address: account.address })) / 1e18).toFixed(4)}`);
console.log(`签名 USDC ${(Number(await ev.readContract({ address: USDC, abi: erc, functionName: 'balanceOf', args: [account.address] })) / 1e6).toFixed(2)}`);

const h = await evWal.deployContract({
  abi: art.abi, bytecode: art.bytecode,
  args: [PROXY, USDC, WETH, ROUTER, QUOTER, 500], // fee 500 = 0.05% 池
  gas: 11_000_000n,
});
const rc = await ev.waitForTransactionReceipt({ hash: h });
if (rc.status !== 'success') throw new Error('部署失败');
const vault = rc.contractAddress;
console.log(`AutoBuyVault ${vault}  gasUsed ${rc.gasUsed}  tx ${h.slice(0, 14)}…`);

// 授权 + 充值（账上 USDC 很少，按余额的 80% 存）
const bal = await ev.readContract({ address: USDC, abi: erc, functionName: 'balanceOf', args: [account.address] });
const fund = (bal * 8n) / 10n;
if (fund > 500_000n) {
  const ap = await evWal.writeContract({ address: USDC, abi: erc, functionName: 'approve', args: [vault, fund] });
  await ev.waitForTransactionReceipt({ hash: ap });
  const dp = await evWal.writeContract({ address: vault, abi: art.abi, functionName: 'deposit', args: [fund], gas: 200_000n });
  const rcD = await ev.waitForTransactionReceipt({ hash: dp });
  console.log(`存入 ${Number(fund) / 1e6} USDC  状态 ${rcD.status}`);
}

// 每次买 1 USDC、最多 3 次、冷却 50 块
await ev.waitForTransactionReceipt({
  hash: await evWal.writeContract({ address: vault, abi: art.abi, functionName: 'setParams', args: [1_000_000n, 3n, 50n, 200n, false], gas: 200_000n }),
});
console.log('参数：每次 1 USDC / 最多 3 次 / 冷却 50 块 / 滑点 2%');

// 金库认这个护栏；护栏把回调目标改成金库
const vAbi = art.abi;
await ev.waitForTransactionReceipt({ hash: await evWal.writeContract({ address: vault, abi: vAbi, functionName: 'setCallbackSender', args: [GUARD], gas: 120_000n }) });
await las.waitForTransactionReceipt({ hash: await lasWal.writeContract({ address: GUARD, abi: lasGabi, functionName: 'setRecorder', args: [vault], gasPrice: 102_000_000_000n, gas: 120_000n }) });
console.log('已绑定：金库.callbackSender = 护栏；护栏.recorder = 金库');

const read = async (fn) => await ev.readContract({ address: vault, abi: vAbi, functionName: fn });
console.log(`金库状态：USDC ${(Number(await read('usdcBalance')) / 1e6).toFixed(2)}  已买 ${await read('buys')} 次  上限 ${await read('maxBuys')}  冷却 ${await read('cooldownBlocks')} 块  滑点 ${await read('slippageBps')}bps`);

STATE['sepolia:AutoBuyVault'] = vault;
writeFileSync(STATE_FILE, JSON.stringify(STATE, null, 2));
console.log('已写入 deploy-state.json（sepolia:AutoBuyVault）');
