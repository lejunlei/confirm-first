// 核对 V3 Swap 日志里 sqrtPriceX96 到底在第几个 32 字节字
import { createPublicClient, http, keccak256, toBytes, parseAbi } from 'viem';
import { sepolia } from 'viem/chains';

const pub = createPublicClient({ chain: sepolia, transport: http('https://ethereum-sepolia.publicnode.com', { timeout: 30000 }) });
const POOL = '0x3289680dD4d6C10bb19b899729cda5eEF58AEfF1';
const SWAP = keccak256(toBytes('Swap(address,address,int256,int256,uint160,uint128,int24)'));

const head = await pub.getBlockNumber();
const logs = await pub.getLogs({ address: POOL, topics: [SWAP], fromBlock: head - 800n, toBlock: head });
console.log(`最近 800 块内 ${logs.length} 笔 Swap`);

const slot0Abi = parseAbi(['function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16, uint16, uint16, uint8, bool)']);
const [sqrtNow, tickNow] = await pub.readContract({ address: POOL, abi: slot0Abi, functionName: 'slot0' });
console.log(`池子当前 slot0: sqrtPriceX96=${sqrtNow}  tick=${tickNow}\n`);

const last = logs.at(-1);
if (!last) process.exit(0);
const words = last.data.slice(2).match(/.{64}/g) ?? [];
console.log(`最后一笔日志 data 共 ${words.length} 个字，块 ${Number(last.blockNumber)}：`);
words.forEach((w, i) => {
  const v = BigInt('0x' + w);
  console.log(`  [${i}] ${v}`);
});
console.log(`\n当前 sqrtPriceX96 = ${sqrtNow}`);
console.log(`→ 若某个字的数量级与它接近（约 1e32），那个字就是 sqrtPriceX96`);
