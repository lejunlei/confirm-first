// 一次性补燃料：清欠费 + 把 reserves 补到目标值（走 SYSTEM.depositTo，普通转账不进 reserves）
import { formatEther, parseEther } from 'viem';
import { pub, lasnaWallet } from '../src/lib/chain.mjs';

const GUARD = '0x81b65db6ae4454739edcdd97b3dae345388ab009';
const SYS = '0x8888888888888888888888888888888888888888';
const TARGET = Number(process.argv[2] ?? 0.16);

const sysAbi = [
  { name: 'reserves', type: 'function', stateMutability: 'view', inputs: [{ type: 'address' }], outputs: [{ type: 'uint256' }] },
  { name: 'debt', type: 'function', stateMutability: 'view', inputs: [{ type: 'address' }], outputs: [{ type: 'uint256' }] },
  { name: 'depositTo', type: 'function', stateMutability: 'payable', inputs: [{ type: 'address' }], outputs: [] },
];

const read = async () => {
  const [r, d] = await Promise.all([
    pub.readContract({ address: SYS, abi: sysAbi, functionName: 'reserves', args: [GUARD] }),
    pub.readContract({ address: SYS, abi: sysAbi, functionName: 'debt', args: [GUARD] }),
  ]);
  return { reserves: Number(formatEther(r)), debt: Number(formatEther(d)) };
};

const before = await read();
const bal = Number(formatEther(await pub.getBalance({ address: lasnaWallet.account.address })));
console.log('补之前', before, '签名余额', bal.toFixed(4));

const need = Math.max(0, TARGET - before.reserves) + before.debt;
if (need <= 0) { console.log('无需补'); process.exit(0); }

const value = parseEther((need + 0.005).toFixed(6)); // 留一点余量
const hash = await lasnaWallet.writeContract({
  address: SYS, abi: sysAbi, functionName: 'depositTo', args: [GUARD],
  value, gas: 200000n, gasPrice: 110000000000n,
});
console.log('tx', hash);
const rc = await pub.waitForTransactionReceipt({ hash });
console.log('status', rc.status, 'gasUsed', rc.gasUsed);

const after = await read();
console.log('补之后', after, '签名余额', Number(formatEther(await pub.getBalance({ address: lasnaWallet.account.address }))).toFixed(4));
