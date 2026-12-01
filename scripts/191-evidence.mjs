// 采集"源事件 → Reactive → 回调"三段真实证据 + 合约地址清单
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseAbiItem } from 'viem';
import { ROOT } from '../src/core/config.mjs';
import { A, addr, pub, sep, abiOf, short } from '../src/lib/chain.mjs';

const gAbi = abiOf('WindowGuardV3');
const G = A.guard;
const PROXY = A.proxy;

const firedEv = gAbi.find((x) => x.type === 'event' && x.name === 'Fired');
const firedSig = 'event Fired(' + firedEv.inputs.map((i) => i.type + (i.indexed ? ' indexed' : '') + ' ' + i.name).join(',') + ')';
const item = parseAbiItem(firedSig);

const head = Number(await pub.getBlockNumber());
console.log('Lasna head', head);

const fired = [];
const CHUNK = 8000;
for (let from = head - 80000; from < head; from += CHUNK) {
  try {
    const logs = await pub.getLogs({ address: G, event: item, fromBlock: BigInt(from), toBlock: BigInt(Math.min(from + CHUNK - 1, head)) });
    for (const l of logs) fired.push({ lasnaBlock: Number(l.blockNumber), tx: l.transactionHash, args: l.args });
  } catch (e) {
    console.log('  分片失败', from, (e.shortMessage ?? e.message).slice(0, 60));
  }
}
fired.sort((a, b) => b.lasnaBlock - a.lasnaBlock);
console.log('最近 Fired 事件', fired.length, '条');

const targets = [A.vault, addr('sepolia:ProfitSweeper'), addr('sepolia:PauseSwitch')].filter(Boolean).map((x) => x.toLowerCase());

const evidence = [];
for (const f of fired.slice(0, 3)) {
  const originBlock = Number(f.args.originBlock);
  const gapBps = Number(f.args.gapBps);
  const rec = { lasnaBlock: f.lasnaBlock, reactiveTx: f.tx, originBlock, gapBps };

  try {
    const blk = await sep.getBlock({ blockNumber: BigInt(originBlock), includeTransactions: true });
    // 源事件：池子发出的 Swap 日志（交易 to 多为 router，所以查回执日志）
    const poolSet = new Set([A.poolA.toLowerCase(), A.poolB.toLowerCase()]);
    rec.sourceTx = null;
    rec.sourcePool = null;
    for (const t of blk.transactions) {
      const rc = await sep.getTransactionReceipt({ hash: t.hash });
      const hit = rc.logs.find((l) => poolSet.has(l.address.toLowerCase()));
      if (hit) { rec.sourceTx = t.hash; rec.sourcePool = hit.address; break; }
    }

    // 回调：从源块起 5 个块内、发往回调代理、且日志触达目标合约
    rec.callbackTx = null;
    rec.callbackGas = null;
    rec.callbackTarget = null;
    for (let b = originBlock; b <= originBlock + 4 && !rec.callbackTx; b++) {
      const bb = await sep.getBlock({ blockNumber: BigInt(b), includeTransactions: true });
      const proxTxs = bb.transactions.filter((t) => (t.to || '').toLowerCase() === PROXY.toLowerCase());
      for (const t of proxTxs) {
        const rc = await sep.getTransactionReceipt({ hash: t.hash });
        const hit = rc.logs.find((l) => targets.includes(l.address.toLowerCase()));
        if (hit) {
          rec.callbackTx = t.hash; rec.callbackGas = Number(rc.gasUsed);
          rec.callbackTarget = hit.address; rec.callbackBlock = b;
          break;
        }
      }
    }
  } catch (e) {
    rec.error = String(e.message).slice(0, 120);
  }
  evidence.push(rec);
  console.log(`  Lasna ${f.lasnaBlock} · origin ${originBlock} · gap ${gapBps}bps → source ${short(rec.sourceTx)} / callback ${short(rec.callbackTx)} (gas ${rec.callbackGas})`);
}

const addresses = {
  guard: { addr: G, chain: 'Reactive Lasna 5318007', explorer: 'https://lasna.reactscan.net/address/' + G },
  vault: { addr: A.vault, chain: 'Ethereum Sepolia 11155111', explorer: 'https://sepolia.etherscan.io/address/' + A.vault },
  profitSweeper: { addr: addr('sepolia:ProfitSweeper'), explorer: 'https://sepolia.etherscan.io/address/' + addr('sepolia:ProfitSweeper') },
  pauseSwitch: { addr: addr('sepolia:PauseSwitch'), explorer: 'https://sepolia.etherscan.io/address/' + addr('sepolia:PauseSwitch') },
  demoMachine: { addr: addr('sepolia:DemoMachine'), explorer: 'https://sepolia.etherscan.io/address/' + addr('sepolia:DemoMachine') },
  callbackProxy: { addr: PROXY },
  poolA: { addr: A.poolA, label: 'Uniswap V3 0.05% WETH/USDC' },
  poolB: { addr: A.poolB, label: 'Uniswap V3 0.30% WETH/USDC' },
};

const switchTest = JSON.parse(readFileSync(path.join(ROOT, 'data', 'switch-test.json'), 'utf8'));
const breaker = JSON.parse(readFileSync(path.join(ROOT, 'data', 'breaker-test.json'), 'utf8'));

writeFileSync(path.join(ROOT, 'demo', 'evidence.json'), JSON.stringify({
  at: new Date().toISOString(),
  repo: 'https://github.com/lejunlei/confirm-first',
  addresses, callbacks: evidence,
  strategySwitch: switchTest.steps,
  breakerE2E: breaker,
}, null, 2));
console.log('\n写出 demo/evidence.json');
