// 从 Ethereum Sepolia 桥 0.01 ETH 到 Base Sepolia（官方 L1StandardBridge）
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createWalletClient, createPublicClient, http, parseEther, parseAbi, encodeFunctionData } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { ROOT } from '../src/core/config.mjs';

const AMOUNT = process.argv.find((a) => a.startsWith('--amount='))?.split('=')[1] ?? '0.01';
const pk = readFileSync(path.join(ROOT, '.secrets', 'testnet.key'), 'utf8').trim();
const account = privateKeyToAccount(pk);
const RPC = 'https://ethereum-sepolia.publicnode.com';
const pub = createPublicClient({ chain: sepolia, transport: http(RPC, { timeout: 30000 }) });
const wal = createWalletClient({ chain: sepolia, account, transport: http(RPC, { timeout: 30000 }) });

const BRIDGE = '0xfd0Bf71F60660E2f608ed56e1659C450eB113120';
const abi = parseAbi(['function depositETH(uint32 _minGasLimit, bytes _extraData) payable']);

const value = parseEther(AMOUNT);
const bal = await pub.getBalance({ address: account.address });
console.log(`账户 ${account.address}  Sepolia ETH ${(Number(bal) / 1e18).toFixed(6)}`);
if (bal < value + parseEther('0.002')) throw new Error('余额不足（需要 amount + gas 余量）');

// 先模拟
try {
  const { request } = await pub.simulateContract({
    account,
    address: BRIDGE,
    abi,
    functionName: 'depositETH',
    args: [200000, '0x'],
    value,
  });
  console.log('模拟通过 ✅');
  const hash = await wal.writeContract(request);
  console.log(`已发送 tx ${hash}`);
  const rc = await pub.waitForTransactionReceipt({ hash });
  console.log(`状态 ${rc.status}  块 ${rc.blockNumber}`);
} catch (e) {
  console.log('模拟失败：', (e.shortMessage ?? e.message).slice(0, 240));
  const data = encodeFunctionData({ abi, functionName: 'depositETH', args: [200000, '0x'] });
  console.log('将使用的 calldata:', data);
}
