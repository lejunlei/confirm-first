// 扫一遍 Base 上可能的 V2 型 WETH/USDC 池子，看流动性与活跃度。
import { makeClient } from '../src/core/rpc.mjs';
import { loadConfig } from '../src/core/config.mjs';

const cfg = await loadConfig();
const client = makeClient(cfg);
const WETH = '0x4200000000000000000000000000000000000006';
const USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';

const FACTORIES = [
  { name: 'uniswap-v2', addr: '0x8909Dc15e40173Ff4699343b6eB8132c65e18eC6', amm: 'v2' },
  { name: 'sushi-v2', addr: '0x71524B4f93c58fcbF659783284E38825f0622859', amm: 'v2' },
  { name: 'baseswap-v2', addr: '0xFDa619b6d20975be80A10332cD39b9a4b0FAa8BB', amm: 'v2' },
  { name: 'pancake-v2', addr: '0x02a84c1b3BBD7401a5f7fa98a384EBC70bB5749E', amm: 'v2' },
  { name: 'alienbase-v2', addr: '0x3E84D913803b02A4a7f027165E8cA42C14C0FdE7', amm: 'v2' },
  { name: 'swapbased-v2', addr: '0x04C9f118d21e8B767D2e50C946f0cC9F6C367300', amm: 'v2' },
  { name: 'aerodrome-vol', addr: '0x420DD381b31aEf6683db6B902084cB0FFECe40Da', amm: 'solidly' },
];

const head = Number(BigInt(await client.request('eth_blockNumber', [])));
const from = head - 3000; // ~10 分钟

for (const f of FACTORIES) {
  let pool;
  try {
    if (f.amm === 'v2') {
      const data =
        '0xe6a43905' +
        WETH.slice(2).toLowerCase().padStart(64, '0') +
        USDC.slice(2).toLowerCase().padStart(64, '0');
      const r = await client.request('eth_call', [{ to: f.addr, data }, 'latest']);
      pool = r && r !== '0x' ? '0x' + r.slice(-40) : null;
    } else {
      const data =
        '0x5e1e6325' +
        WETH.slice(2).toLowerCase().padStart(64, '0') +
        USDC.slice(2).toLowerCase().padStart(64, '0') +
        '0'.padStart(64, '0');
      const r = await client.request('eth_call', [{ to: f.addr, data }, 'latest']);
      pool = r && r !== '0x' ? '0x' + r.slice(-40) : null;
    }
  } catch (e) {
    console.log(`${f.name.padEnd(14)} factory 失败: ${e.message.slice(0, 60)}`);
    continue;
  }
  if (!pool || /^0x0+$/.test(pool)) {
    console.log(`${f.name.padEnd(14)} 无 WETH/USDC 池`);
    continue;
  }
  let reserves = '?';
  let syncs = '?';
  try {
    const r = await client.request('eth_call', [{ to: pool, data: '0x0902f1ac' }, 'latest']);
    if (r && r.length > 130) {
      const r0 = BigInt('0x' + r.slice(2, 66));
      const r1 = BigInt('0x' + r.slice(66, 130));
      reserves = `${(Number(r0) / 1e18).toFixed(2)} WETH / ${(Number(r1) / 1e6).toFixed(0)} USDC @ ${(
        Number(r1) / 1e6 / (Number(r0) / 1e18)
      ).toFixed(2)}`;
    }
  } catch {
    reserves = 'N/A';
  }
  try {
    const t = f.amm === 'v2' ? '0x1c411e9a96e071241c2f21f7726b17ae89e3cab4c78be50e062b03a9fffbbad1' : '0xcf2aa50876cdfbb541206f89af0ee78d44a2abf8d328e37fa4917f982149848a';
    const logs = await client.request('eth_getLogs', [
      { address: pool, topics: [t], fromBlock: '0x' + from.toString(16), toBlock: '0x' + head.toString(16) },
    ]);
    syncs = `${logs.length}/10min`;
  } catch (e) {
    syncs = 'ERR ' + e.message.slice(0, 30);
  }
  console.log(`${f.name.padEnd(14)} ${pool}  ${reserves}  Sync=${syncs}`);
}
