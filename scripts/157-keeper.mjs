// 燃料守护：定期检查护栏的债务/储备，自动清债+补足储备，并记录
// 用法：node scripts/157-keeper.mjs --interval=180 --target=0.15 --hours=12
import { readFileSync, appendFileSync } from 'node:fs';
import path from 'node:path';
import { createWalletClient, createPublicClient, http, defineChain, parseEther, keccak256, toBytes } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { ROOT } from '../src/core/config.mjs';

const arg = (k, d) => {
  const m = process.argv.find((a) => a.startsWith(`--${k}=`));
  return m ? Number(m.split('=')[1]) : d;
};
const INTERVAL = arg('interval', 180) * 1000;
const TARGET = arg('target', 0.15);
const HOURS = arg('hours', 12);

const pk = readFileSync(path.join(ROOT, '.secrets/testnet.key'), 'utf8').trim();
const account = privateKeyToAccount(pk);
const STATE = JSON.parse(readFileSync(path.join(ROOT, 'data', 'deploy-state.json'), 'utf8'));
const G = STATE['lasna:WindowGuardBuy'];
const gAbi = JSON.parse(readFileSync(path.join(ROOT, 'build', 'WindowGuardV3.json'), 'utf8')).abi;
const LOG = path.join(ROOT, 'data', 'keeper.jsonl');

const lasna = defineChain({ id: 5318007, name: 'Lasna', nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 }, rpcUrls: { default: { http: ['https://lasna-rpc.rnk.dev/'] } } });
const LAS = 'https://lasna-rpc.rnk.dev/';
const pub = createPublicClient({ chain: lasna, transport: http(LAS, { timeout: 30000 }) });
const wal = createWalletClient({ chain: lasna, account, transport: http(LAS, { timeout: 30000 }) });
const GP = 102_000_000_000n;
const SY = '0x8888888888888888888888888888888888888888';

const call = async (to, data) => {
  const r = await fetch(LAS, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to, data }, 'latest'] }) });
  const j = await r.json();
  return j.error ? [0n] : (j.result.slice(2).match(/.{64}/g) ?? []).map((w) => BigInt('0x' + w));
};
const num = async (f) => Number(await pub.readContract({ address: G, abi: gAbi, functionName: f }));
const bal = async (a) => Number(await pub.getBalance({ address: a })) / 1e18;
const state = async () => {
  const [r, d] = await Promise.all([call(SY, keccak256(toBytes('reserves(address)')).slice(0, 10) + G.slice(2).padStart(64, '0')), call(SY, keccak256(toBytes('debt(address)')).slice(0, 10) + G.slice(2).padStart(64, '0'))]);
  return { reserves: Number(r[0]) / 1e18, debt: Number(d[0]) / 1e18 };
};

const log = (o) => { const line = JSON.stringify({ at: new Date().toISOString(), ...o }); appendFileSync(LOG, line + '\n'); console.log(`[${new Date().toISOString().slice(11, 19)}] 储备 ${o.reserves.toFixed(4)} 欠费 ${o.debt.toFixed(6)} 护栏 ${o.guardBal.toFixed(4)} 签名 ${o.signerBal.toFixed(4)} ${o.action}`); };

const deadline = Date.now() + HOURS * 3600_000;
console.log(`燃料守护启动：每 ${INTERVAL / 1000}s 检查，目标储备 ${TARGET}，跑 ${HOURS} 小时`);
console.log(`护栏 ${G}`);

while (Date.now() < deadline) {
  try {
    const s = await state();
    let g = await bal(G);
    let signer = await bal(account.address);
    let action = '无需动作';
    const GAS_FLOOR = 0.013;

    // ① 护栏自己余额有钱 → 让它自己划进储备（这一步会顺带清欠费）
    if (g > 0.015 && (s.debt > 0 || s.reserves < TARGET)) {
      const h = await wal.writeContract({ address: G, abi: gAbi, functionName: 'selfFund', args: [], gasPrice: GP, gas: 200_000n });
      const rc = await pub.waitForTransactionReceipt({ hash: h });
      action = `selfFund() ${rc.status}`;
      g = await bal(G);
      signer = await bal(account.address);
    }

    // ② 还缺 → 从签名直接 depositTo 进护栏的 reserves（普通转账只加余额，不进 reserves！）
    const s2 = await state();
    const need = Math.max(0, TARGET - s2.reserves) + s2.debt;
    if (need > 0.005 && signer > need + GAS_FLOOR) {
      const give = Math.min(need + 0.02, signer - GAS_FLOOR);
      const h = await wal.writeContract({ address: SY, abi: [{ name: 'depositTo', type: 'function', stateMutability: 'payable', inputs: [{ name: 'r', type: 'address' }], outputs: [] }], functionName: 'depositTo', args: [G], value: parseEther(give.toFixed(4)), gasPrice: GP, gas: 120_000n });
      await pub.waitForTransactionReceipt({ hash: h });
      action = `depositTo ${give.toFixed(4)}`;
    } else if (need > 0.005) {
      action = `需要 ${need.toFixed(4)}，签名只剩 ${signer.toFixed(4)} —— 补不了`;
    }

    const after = await state();
    log({ reserves: after.reserves, debt: after.debt, guardBal: await bal(G), signerBal: await bal(account.address), fired: await num('firedCount'), action });
  } catch (e) {
    log({ reserves: 0, debt: 0, guardBal: 0, signerBal: 0, action: '出错: ' + (e.shortMessage ?? e.message).slice(0, 80) });
  }
  await new Promise((r) => setTimeout(r, INTERVAL));
}
console.log('燃料守护结束');
