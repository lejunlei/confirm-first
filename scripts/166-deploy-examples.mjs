// 部署两个示例执行器（利润归集 / 熔断开关）→ 缴储备 → 登记 state
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createWalletClient, createPublicClient, http, parseAbi, parseEther, encodeDeployData } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { ROOT } from '../src/core/config.mjs';

const pk = readFileSync(path.join(ROOT, '.secrets/testnet.key'), 'utf8').trim();
const account = privateKeyToAccount(pk);
const SF = path.join(ROOT, 'data', 'deploy-state.json');
const S = JSON.parse(readFileSync(SF, 'utf8'));
const GUARD = S['lasna:WindowGuardBuy'];
const USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
const PROXY = '0xAa14d9Cd0f788Ca23d11805986C1d8bd035D23b4';
const VAULT = S['sepolia:RebalanceVault'];

const ev = createPublicClient({ chain: sepolia, transport: http('https://ethereum-sepolia.publicnode.com', { timeout: 40000 }) });
const ew = createWalletClient({ chain: sepolia, account, transport: http('https://ethereum-sepolia.publicnode.com', { timeout: 40000 }) });
const erc = parseAbi(['function balanceOf(address) view returns (uint256)', 'function approve(address,uint256) returns (bool)']);
const proxyAbi = parseAbi(['function depositTo(address) payable']);

const deploy = async (name, args) => {
  const art = JSON.parse(readFileSync(path.join(ROOT, 'build', `${name}.json`), 'utf8'));
  const data = encodeDeployData({ abi: art.abi, bytecode: art.bytecode, args });
  const est = await ev.estimateGas({ account: account.address, data });
  const h = await ew.deployContract({ abi: art.abi, bytecode: art.bytecode, args, gas: (est * 140n) / 100n });
  const rc = await ev.waitForTransactionReceipt({ hash: h });
  if (rc.status !== 'success') throw new Error(name + ' deploy failed');
  console.log(`${name} → ${rc.contractAddress}  gasUsed ${rc.gasUsed}`);
  return { addr: rc.contractAddress, abi: art.abi };
};

const reserve = async (target, label) => {
  const h = await ew.writeContract({ address: PROXY, abi: proxyAbi, functionName: 'depositTo', args: [target], value: parseEther('0.0003'), gas: 400_000n });
  const rc = await ev.waitForTransactionReceipt({ hash: h });
  console.log(`  ${label} reserves: ${rc.status}`);
};

// ① 利润归集：水位线 0，单次至少 0.01 USDC，金库地址作 treasury
const sweep = await deploy('ProfitSweeper', [PROXY, USDC, VAULT]);
const h1 = await ew.writeContract({ address: sweep.addr, abi: sweep.abi, functionName: 'setCallbackSender', args: [GUARD], gas: 300_000n });
await ev.waitForTransactionReceipt({ hash: h1 });
await ew.writeContract({ address: sweep.addr, abi: sweep.abi, functionName: 'setConfig', args: [0n, 10000n, VAULT, false], gas: 300_000n });
console.log('  sweeper 配置完成');
await reserve(sweep.addr, 'sweeper');

// ② 熔断开关：目标是金库，按下 setPaused(true)
const pause = await deploy('PauseSwitch', [PROXY, VAULT]);
const h2 = await ew.writeContract({ address: pause.addr, abi: pause.abi, functionName: 'setCallbackSender', args: [GUARD], gas: 300_000n });
await ev.waitForTransactionReceipt({ hash: h2 });
await ew.writeContract({ address: pause.addr, abi: pause.abi, functionName: 'setConfig', args: [VAULT, false, false], gas: 300_000n }); // armed=false：演示时再武装
console.log('  pauseSwitch 配置完成（未武装）');
await reserve(pause.addr, 'pauseSwitch');

S['sepolia:ProfitSweeper'] = sweep.addr;
S['sepolia:PauseSwitch'] = pause.addr;
writeFileSync(SF, JSON.stringify(S, null, 2));
console.log(`state 已登记：ProfitSweeper ${sweep.addr} / PauseSwitch ${pause.addr}`);
