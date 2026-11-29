import { encodeFunctionData, parseAbi } from "viem";
import { loadConfig } from "../src/core/config.mjs";
import { makeClient } from "../src/core/rpc.mjs";
const cfg = await loadConfig(); const c = makeClient(cfg);
const abi = parseAbi(["function getPool(address,address,uint24) view returns (address)"]);
const F="0x33128a8fC17869897dcE68Ed026d694621f6FDfD";
const WETH="0x4200000000000000000000000000000000000006", USDC="0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const head=Number(BigInt(await c.request("eth_blockNumber",[])));
const w=(h,i)=>BigInt("0x"+h.slice(i*64,(i+1)*64));
for (const fee of [100,500,3000,10000]) {
  const raw=await c.request("eth_call",[{to:F,data:encodeFunctionData({abi,functionName:"getPool",args:[WETH,USDC,fee]})},"latest"]);
  const pool="0x"+raw.slice(-40);
  if (/^0x0{40}$/.test(pool)) { console.log(`fee ${fee}: 无池`); continue; }
  const s0=await c.request("eth_call",[{to:pool,data:"0x3850c7bd"},"latest"]);
  const Lh=await c.request("eth_call",[{to:pool,data:"0x1a686502"},"latest"]);
  const sqrtP=Number(w(s0.slice(2),0))/2**96, L=Number(w(Lh.slice(2),0));
  const logs=await c.request("eth_getLogs",[{address:pool,topics:["0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67"],fromBlock:"0x"+(head-2000).toString(16),toBlock:"0x"+head.toString(16)}],{retries:1});
  const impact=((sqrtP+ (0.9995*1e10)/L)-sqrtP)/sqrtP*1e4; // 粗略：$10k 的 sqrtP 变化率
  console.log(`fee ${fee}: ${pool}  L=${L.toExponential(3)}  swap/2000块=${logs.length}  $10k≈${(impact/2).toFixed(0)}bps`);
}
