# scripts 目录约定

**新脚本一律 `import` 公共层，不要各自重抄地址与客户端。**
公共层：`src/lib/chain.mjs`

```js
import { A, addr, pub, sep, lasnaWallet, sepoliaWallet, abiOf, artifactOf,
         send, gasWith, readMany, ledger, short, sleep, nowIso } from '../src/lib/chain.mjs';
```

## 三条硬规矩（都是踩出来的）

1. **写操作必须走 `send()`**，它会 `waitForTransactionReceipt` 并断言 `status === 'success'`，
   顺带在 `gasUsed === gasLimit` 时标 ⚠️（那就是 OOG，不是逻辑 revert）。
2. **gas 不要手填"看起来够"的数**：含 SSTORE 的调用用 `gasWith(await estimateGas(...))`（默认 ×1.8，下限 12 万）。
3. **长跑脚本要有 `--once`**，先单次采样验证再开循环；`finally` 里无条件复原被临时改掉的参数（冷却、地板、recorder）。

## 编号索引

| 段 | 用途 |
|---|---|
| 01–99 | 早期探索与测量（回填、分析、出图、Deck v1–v3）。多为一次性现场记录，保留当证据 |
| 100–149 | 上线前的部署与核对：119 预检、136 部署金库、137/139/143 触发验证、140 投递对账、141 MCP trace、144 **上线七项核对** |
| 150–159 | 金库世代 v1–v5、触发与验证、157 **keeper（补燃料）**、158 面板快照、159 部署 |
| 160–169 | 160 单量曲线、161 **PPT 白色版**、162 出金护栏、163 冻结规则、164 **monitor**、165 落地页快照、166 示例执行器部署、167 文案抽取、168 **切换测试**、169 熔断 e2e |
| 170–179 | 170 熔断 e2e（后台带复原）、171 控制台 a11y、173–175 **humanizer 去 AI 味**、176 **视频冒烟** |

## 已并入公共层的旧写法

- 链定义 / `defineChain` / `privateKeyToAccount` / `createPublicClient` 三件套 → `pub`、`sep`
- `PROXY / USDC / WETH / ROUTER / POOL_A / POOL_B` 常量 → `A.proxy` 等
- 各脚本自己 `JSON.parse(readFileSync('data/deploy-state.json'))` → `addr('sepolia:RebalanceVault')`
- `await ev.waitForTransactionReceipt({ hash })` 后忘了判 status → `send()`

旧的独立脚本仍可运行（各自 import 自己的依赖），但**改动它们时顺手迁到公共层**，不要继续复制粘贴。
