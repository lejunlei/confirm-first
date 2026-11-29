// 生成一把一次性测试网专用私钥（只用于 Base Sepolia + Lasna），并查余额。
// 私钥写在 .secrets/testnet.key（不提交），地址会打印出来供充值。
import { randomBytes } from 'node:crypto';
import { privateKeyToAccount } from 'viem/accounts';
import { mkdirSync, existsSync, writeFileSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from '../src/core/config.mjs';

const keyFile = path.join(ROOT, '.secrets', 'testnet.key');
mkdirSync(path.dirname(keyFile), { recursive: true });

let pk;
if (existsSync(keyFile) && !process.argv.includes('--new')) {
  pk = readFileSync(keyFile, 'utf8').trim();
  console.log('复用已有测试网私钥（--new 可重新生成）');
} else {
  pk = '0x' + randomBytes(32).toString('hex');
  writeFileSync(keyFile, pk + '\n', { mode: 0o600 });
  console.log('已生成新的测试网私钥 → .secrets/testnet.key（勿提交、勿用于主网）');
}

const account = privateKeyToAccount(pk);
console.log('地址:', account.address);

const RPC = {
  baseSepolia: 'https://sepolia.base.org',
  lasna: 'https://lasna-rpc.rnk.dev/',
};

for (const [name, url] of Object.entries(RPC)) {
  try {
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_getBalance', params: [account.address, 'latest'] }),
      signal: AbortSignal.timeout(20000),
    });
    const j = await r.json();
    const wei = j.result ? BigInt(j.result) : 0n;
    const eth = Number(wei) / 1e18;
    console.log(`${name.padEnd(12)} ${eth.toFixed(6)}`);
  } catch (e) {
    console.log(`${name.padEnd(12)} 查询失败: ${e.message}`);
  }
}
