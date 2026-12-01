# 稳一手 / Confirm First

**Reactive Omni Buildathon · Track 2（Set It and Forget It）**

> 你的自动化看到信号就动手。它先问一句：**这个信号撑得住吗？**

---

## 一个所有人都遇到、但很少有人量过的问题

个人自动化最常见的死法不是"没触发"，是**被假信号触发**：价格闪一下、某个池子被一笔大单推动、余额瞬间异常——等你 10 秒后反应过来，它已经回去了。

我们把它量了出来。Base 主网 **74.5 小时、29.7 万条** Uniswap V3 事件，扣完两边手续费与滑点后**真正有利可图的机会**（$1,000 规模）只有 **122 个**：

| | 数值 |
|---|---|
| 寿命中位数 | **0 ms** |
| 活过 1 个块 | 12% |
| **活过 2 个块** | **4%** |
| 活过 3 个块 | 0% |

**88% 的机会连第一个块都撑不过（活过 1 块只有 12%）。** 也就是说，"看到就动手"的自动化，88% 的子弹打在已经不在的靶子上。

更关键的是**迟到的代价**（同上数据重放，122 个机会）：

| 晚几个块才动手 | 0 | 1 | 2 | 3 | 5 | 10 | 20 |
|---|---|---|---|---|---|---|---|
| 仍然有利可图的比例 | **80%** | 66% | 52% | 50% | 52% | 48% | **37%** |
| 净边际中位数 (bps) | +2.05 | +1.05 | +0.05 | +0.05 | +0.05 | −0.95 | −0.95 |

> 在 Base 上 1 个块 = 0.2 秒。所以这张表翻译过来是：**晚 0.2 秒，赚钱概率从 80% 掉到 66%；晚 0.4 秒只剩一半；晚 2 秒，中位数已经转负。**

**这张表就是"该等多久"的依据**——它不是一个偏好，是一条可复算的曲线。

---

## What it does

`WindowGuard` 是一个驻在 Reactive Lasna 的合约，替你的自动化做一件事：**要求条件持续存在**。

```
条件出现（≥ minGapBps）  →  开「候选」，只记账，不执行
      ↓ 下一个源块，条件仍然成立
   仍然活着             →  继续等（CandidatePersisting）
      ↓ 撑满 confirmBlocks 个源块
   确认                →  执行一次（Fired）
      ↓ 中途掉回地板以下
   假信号              →  作废（CandidateExpired），一分钱没花
```

两种参数都由数据决定，不是一个感觉：

- **`minGapBps`（地板）**：低于它的波动**根本不是机会**——两池费率差就是套利成本，跨不过去；
- **`confirmBlocks`（确认块数）**：取「仍然有利可图的比例 ≥ 你的目标命中率」的最大延迟。要 80% 命中率就别等；接受 52% 可以等 2 个块；等 10 个块，中位数已经亏。

链上三个计数器 `candidateCount / expiredCount / firedCount` 就是产品的账本。

---

## Proof it runs

**护栏版闭环三段（Ethereum Sepolia → Reactive Lasna → Ethereum Sepolia）**

| 段 | 交易 |
|---|---|
| ① 源事件（块 12227277） | [`0x99b2c34e…`](https://sepolia.etherscan.io/tx/0x99b2c34eada26866f542d9b22a7cd6029e56fec02b0e2e1eff04685baf84fdc5) |
| ② Reactive 处理（Lasna 块 9423258，gas 128,405） | [`0x82eeb7bf…`](https://lasna.reactscan.net/tx/0x82eeb7bfae142ada2631207717cecb2d2b14fafc225c93dfaba1cfc1978f4e77) |
| ③ 回调落地（gap 262bps，延迟 12s） | [`0x1f5577a3…`](https://sepolia.etherscan.io/tx/0x1f5577a374c239301ee4463a4241bbc0dec749a8c191ef89b17d9303aac6d86d) |

**部署地址**

| 合约 | 地址 |
|---|---|
| **`WindowGuard`（Lasna）** | **`0xd845667fd6abb61f0976d2067f1ded0b9dc7e63f`** |
| `WindowWatcher`（基础版，Lasna） | `0xad550613d07d3fbc459c7ef47cd5dd4d4e95b2f2` |
| `LoopRecorderLite`（记录，Sepolia） | `0x5b9f995eb602b4cde0712515f46237c26edc0e3f` |
| 回调代理（Sepolia） | `0xAa14d9Cd0f788Ca23d11805986C1d8bd035D23b4` |

**账本（链上计数器实读，2026-11-28）**

```
发现信号 16    替你挡掉的假信号 6（38%）    真正执行 10
```

**正面对照实验**（同样大小的缺口，只差"撑不撑得住"）：

| 场景 | 过程 | 结果 |
|---|---|---|
| A 假信号 | 缺口拉到 300bps → 下一块抹平到 10bps | **CandidateExpired，不执行** |
| B 真信号 | 缺口拉到 200bps → 连续维持到 240bps | **Fired，执行** |

![账本](data/guard-ledger.png)

---

## 参数不是拍的：现在可以这样回答"该等几个块"

```bash
node scripts/62-delay-curve-v2.mjs          # 重放 74.5h，算出 延迟 → 命中率 曲线
node scripts/66-recommend-params.mjs --target=0.6   # 给定目标命中率，反推 confirmBlocks
```

曲线告诉我们：**要 80% 命中率，就只能等 0 个块**（也就是不能等）；接受 52% 可以等 2 个块；等 10 个块，中位数已经亏。所以"等 2 个块"不是保守，是这条曲线上的取舍点。

---

## 它为什么是"设一次，然后忘掉"

- 参数设一次（地板 + 确认块数），之后不用管；
- 不需要懂合约：打开账本就知道它今天替你挡了几次；
- 三个计数器全在链上，谁都能核；
- 它自己会做取舍，不需要你盯盘。

## 和赛道里其他作品的差别

同一批提交里，多数是"看到信号就动手"的自动化（止损、限价单、跨链价差）。**我们做的是"看清楚再动手"**——而"看清楚需要多久"是量出来的，不是拍的。

---

## 复现

```bash
node scripts/25-compile-contracts.mjs                      # 编译（含 WindowGuard）
node scripts/53-deploy-guard.mjs --min-gap=50 --confirm=2  # 部署护栏
node scripts/63-demo-flash-vs-persist.mjs                  # 假信号 vs 真信号 正面对照
node scripts/65-flash-rounds.mjs --rounds=3                # 批量造假信号，攒账本
node scripts/64-build-ledger.mjs                           # 生成账本页 web/guard.html
node scripts/62-delay-curve-v2.mjs                         # 延迟代价曲线
node scripts/59-guard-callbacks.mjs                        # 回调落地核验
```

前置检查已统一到 `src/testnet/ensure-ready.mjs`：跑任何演示前会先查 **三本账（debt/reserves）+ 池子预热 + 回调绑定**，缺什么补什么——这四类失败在链上都是静默的。

---

## 边界与诚实说明

1. **演示跑在自建的受控测试池上**（mock 代币 + 极小恒定乘积池）。测试网真实 DEX 池几乎没有成交，等不到事件。这是实验台，不是真实市场。
2. **证据与展品不在同一个市场**：122 个机会、延迟代价曲线来自 Base 主网 74.5 小时的真实数据；链上演示用的是 mock 池。前者用于定参数，后者用于证明机制能跑通。
3. **目标链是 Ethereum Sepolia（12 秒块）**，因为 Base Sepolia 的测试币受限于地域与 faucet 门槛。合约与链路是链无关的，换 chainId 与池地址即可迁到 200ms 块的链。
4. **账本上的 38% 是我们人为制造的假信号比例**，不代表真实市场；真实市场的挡掉率来自上面那张曲线（80% → 37%）。
5. 延迟样本 n=15、机会样本 n=122（$1k）。我们只报存在的量级，不声称更细的分位数。
