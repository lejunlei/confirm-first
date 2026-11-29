// 用与合约完全一致的公式，算出"不同缺口 → 最优单量 → 净利"的曲线
import { createPublicClient, http, parseAbi } from 'viem';
import { sepolia } from 'viem/chains';

const PA = '0x3289680dD4d6C10bb19b899729cda5eEF58AEfF1';
const PB = '0x6Ce0896eAE6D4BD668fDe41BB784548fb8F59b50';
const pub = createPublicClient({ chain: sepolia, transport: http('https://ethereum-sepolia.publicnode.com', { timeout: 30000 }) });
const abi = parseAbi(['function slot0() view returns (uint160,int24,uint16,uint16,uint16,uint8,bool)', 'function liquidity() view returns (uint128)']);
const Q96 = 2n ** 96n;

async function pool(addr) {
  const s = await pub.readContract({ address: addr, abi, functionName: 'slot0' });
  const L = await pub.readContract({ address: addr, abi, functionName: 'liquidity' });
  const x = Number((BigInt(L) << 96n) / BigInt(s[0])) / 1e6; // USDC
  const y = Number((BigInt(L) * BigInt(s[0])) >> 96n) / 1e18; // WETH
  return { sqrtP: Number(s[0]) / 1e18, x, y, price: (1e18 / ((Number(s[0]) / 1e18) ** 2)) / 1e12 };
}
const A = await pool(PA), B = await pool(PB);
console.log(`池A 价 ${A.price.toFixed(1)}  x=${A.x.toFixed(0)} USDC  y=${A.y.toFixed(2)} WETH`);
console.log(`池B 价 ${B.price.toFixed(1)}  x=${B.x.toFixed(0)} USDC  y=${B.y.toFixed(2)} WETH`);

// 与合约 _profitAt 完全一致的恒定乘积模型（单位：USDC / WETH 人类值）
function profitAt(usdcIn, cheap, rich, fCheap, fRich) {
  const inEff = usdcIn * (1 - fCheap);
  const wethOut = (cheap.y * inEff) / (cheap.x + inEff);
  const wethEff = wethOut * (1 - fRich);
  const usdcBack = (rich.x * wethEff) / (rich.y + wethEff);
  return usdcBack - usdcIn;
}
function optimal(cheap, rich, fCheap, fRich, cap) {
  let lo = 1e-6, hi = cap;
  for (let i = 0; i < 200; i++) {
    const m1 = lo + (hi - lo) / 3, m2 = hi - (hi - lo) / 3;
    if (profitAt(m1, cheap, rich, fCheap, fRich) < profitAt(m2, cheap, rich, fCheap, fRich)) lo = m1; else hi = m2;
  }
  return (lo + hi) / 2;
}

// 场景：把"贵池"的价格拉高，模拟不同缺口（储备按比例调整，保持 k 不变）
const gapNow = Math.abs(A.price - B.price) / Math.min(A.price, B.price);
console.log(`\n当前缺口 ${(gapNow * 10000).toFixed(0)} bps`);
console.log('\n缺口(bps)  最优单量(USDC)  净利(USDC)   净利(bps)   固定1U的净利');
for (const targetGapBps of [35, 100, 300, 1000, 2300]) {
  // 假设 A 便宜、B 被拉高到 gap
  const cheap = { ...A };
  const ratio = 1 + targetGapBps / 10000;
  const rich = { x: B.x * Math.sqrt(ratio), y: B.y / Math.sqrt(ratio) }; // 保持 k，价格抬高 ratio
  const size = optimal(cheap, rich, 0.0005, 0.003, 5); // 硬顶 5 USDC
  const pOpt = profitAt(size, cheap, rich, 0.0005, 0.003);
  const p1 = profitAt(1, cheap, rich, 0.0005, 0.003);
  console.log(`  ${String(targetGapBps).padStart(5)}   ${size.toFixed(4).padStart(10)}   ${pOpt.toFixed(6).padStart(10)}   ${(pOpt / size * 10000).toFixed(0).padStart(6)}   ${p1.toFixed(6)}`);
}
