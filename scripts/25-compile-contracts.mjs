// 本地编译：把所有 .sol 收进 sources 映射，交给 solc 解析相对 import（不需要 import callback）。
import { readFileSync, readdirSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import solc from 'solc';
import { ROOT } from '../src/core/config.mjs';

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (p.endsWith('.sol')) out.push(p);
  }
  return out;
}

const files = walk(path.join(ROOT, 'contracts'));
const sources = {};
for (const f of files) {
  const rel = path.relative(ROOT, f).split(path.sep).join('/');
  sources[rel] = { content: readFileSync(f, 'utf8') };
}
console.log(`源文件 ${files.length} 个，solc ${solc.version()}`);

const input = {
  language: 'Solidity',
  sources,
  settings: {
    optimizer: { enabled: true, runs: 200 },
    outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object', 'evm.deployedBytecode.object'] } },
  },
};

const out = JSON.parse(solc.compile(JSON.stringify(input)));
const errors = (out.errors ?? []).filter((e) => e.severity === 'error');
for (const e of out.errors ?? []) {
  const head = e.formattedMessage.split('\n')[0];
  console.log(`[${e.severity}] ${head}`);
}
if (errors.length) {
  console.log(`\n❌ 编译失败：${errors.length} 个错误`);
  process.exit(1);
}

mkdirSync(path.join(ROOT, 'build'), { recursive: true });
for (const [file, contracts] of Object.entries(out.contracts ?? {})) {
  for (const [name, c] of Object.entries(contracts)) {
    const bytecode = c.evm?.bytecode?.object ?? '';
    const size = bytecode.length / 2;
    console.log(`✅ ${name.padEnd(20)} ${file}  bytecode ${size}B`);
    writeFileSync(
      path.join(ROOT, 'build', `${name}.json`),
      JSON.stringify({ contractName: name, abi: c.abi, bytecode: '0x' + bytecode, deployed: '0x' + (c.evm?.deployedBytecode?.object ?? '') }, null, 2)
    );
  }
}
console.log('\n产物写入 build/*.json');
