// 调试：直接 eth_call 读 poolA()/poolB() 的原始返回
import { keccak256, toBytes } from 'viem';

const LAS = 'https://lasna-rpc.rnk.dev/';
const GUARD = '0xd845667fd6abb61f0976d2067f1ded0b9dc7e63f';

const call = async (sig) => {
  const sel = keccak256(toBytes(sig)).slice(0, 10);
  const r = await fetch(LAS, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to: GUARD, data: sel }, 'latest'] }),
    signal: AbortSignal.timeout(20000),
  });
  const j = await r.json();
  return { sel, raw: j.result, err: j.error?.message };
};

for (const sig of ['poolA()', 'poolB()', 'candidateCount()', 'firedCount()', 'expiredCount()', 'minGapBps()', 'confirmBlocks()']) {
  const { sel, raw, err } = await call(sig);
  if (err) { console.log(`${sig.padEnd(18)} ${sel}  错误: ${err}`); continue; }
  const words = (raw.slice(2).match(/.{64}/g) ?? []);
  const decoded = words.map((w) => BigInt('0x' + w).toString());
  console.log(`${sig.padEnd(18)} ${sel}  words=${words.length}  ${decoded.join(' | ')}`);
}
