// 查燃料三本账：护栏储备/欠费/余额、签名余额、用户钱包余额
import { formatEther } from 'viem';
import { pub, lasnaWallet } from '../src/lib/chain.mjs';
import { readFileSync } from 'node:fs';

const GUARD = '0x81b65db6ae4454739edcdd97b3dae345388ab009';
const SIGNER = '0x133793a2AaD2C1CE4E7E9371EbCeEbb05B754435';
const USER = '0x4e73f4fbdaF0e37960CEE6885A8F5cFDC3619449';
const SYS = '0x8888888888888888888888888888888888888888';

const sysAbi = [
  { name: 'reserves', type: 'function', stateMutability: 'view', inputs: [{ type: 'address' }], outputs: [{ type: 'uint256' }] },
  { name: 'debt', type: 'function', stateMutability: 'view', inputs: [{ type: 'address' }], outputs: [{ type: 'uint256' }] },
];

const [res, debt, gBal, sBal, uBal] = await Promise.all([
  pub.readContract({ address: SYS, abi: sysAbi, functionName: 'reserves', args: [GUARD] }),
  pub.readContract({ address: SYS, abi: sysAbi, functionName: 'debt', args: [GUARD] }),
  pub.getBalance({ address: GUARD }),
  pub.getBalance({ address: SIGNER }),
  pub.getBalance({ address: USER }),
]);

const n = (v) => Number(formatEther(v)).toFixed(4);
console.log('护栏      reserves', n(res), '| debt', n(debt), '| 合约余额', n(gBal));
console.log('签名地址  ', SIGNER, n(sBal));
console.log('用户钱包  ', USER, n(uBal));
console.log('head', Number(await pub.getBlockNumber()));

// keeper 日志尾巴
try {
  const lines = readFileSync('D:\\2026\\11\\window\\data\\keeper.jsonl', 'utf8').trim().split('\n');
  console.log('\nkeeper 最近 5 条:');
  for (const l of lines.slice(-5)) {
    const j = JSON.parse(l);
    console.log(' ', j.t ?? j.at ?? '', 'reserves', j.reserves, 'debt', j.debt, 'bal', j.balance, j.action ?? j.note ?? '');
  }
  const last = JSON.parse(lines.at(-1));
  const ageMin = (Date.now() - new Date(last.t ?? last.at).getTime()) / 60000;
  console.log(`  最后一条距今 ${ageMin.toFixed(0)} 分钟`);
} catch (e) { console.log('keeper 日志读取失败:', e.message); }
