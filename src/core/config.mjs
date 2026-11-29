import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export async function loadConfig(file = path.join(ROOT, 'config.json')) {
  let text = await readFile(file, 'utf8');
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1); // Windows 工具写出的 UTF-8 BOM 会让 JSON.parse 直接炸
  const cfg = JSON.parse(text);
  cfg.__file = file;
  cfg.__hash = createHash('sha256').update(JSON.stringify(cfg)).digest('hex').slice(0, 12);
  return cfg;
}

/** 计算口径版本号：算法/事件解释一旦改动就 +1，旧数据可用它区分 */
export const CALC_VERSION = 'calc-1';

export function sourceById(cfg, id) {
  const s = cfg.sources.find((x) => x.id === id);
  if (!s) throw new Error(`配置里没有 source: ${id}`);
  return s;
}
