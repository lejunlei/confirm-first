# Video script v6 — 2:31, rebuilt on the review

Narration: `demo/vo.txt`, 8 blocks, **278 words**, ≈2:31 at 120 wpm (2:42 at 110).
Everything below answered the four findings from the review of v3.

---

## 0. What changed, and why

| Review finding | Fix in this version |
|---|---|
| 0:00–0:39 waits ~40 s before the mechanism appears | **Block 1 now opens on a result**: the guard refusing a trade (gap 218 bps, lasted 0 blocks). The 88% explains *why* that refusal is right, instead of introducing the problem first. |
| 0:39–0:53 narration describes open → wait → fire, but the screen shows a scroll then a static log; you cannot tell which lines belong to the same opportunity | **Block 3 is now a continuous replay** of one candidate on screen: `CandidateOpened 9534033 · 9 bps` → holds 24 blocks → `Fired 9534310 · age 24`. A second row (`gap 1,926 bps → Fired · age 2`) shows the same rule firing sooner, and an `EXPIRED · 0 blocks` row is the contrast. |
| 1:18–1:31 highlights "Circuit breaker" but the panel still reads "Atomic rebalance in use" | **Block 6 now narrates the switch**, and the screen shows three states instead of one: before (rebalancer in use) → the switch tx → after (breaker in use, guard unchanged). |
| 1:53–2:05 the screen says "two Base Flashblocks", the narration says two blocks | **No "flashblock" anywhere.** Narration and any caption both say **"two blocks is four tenths of a second"** on Base, and the footer states **"console shown is a Sepolia demo"** so the chain mismatch is never a surprise. |

---

## 1. Timeline (maps 1:1 to `vo.txt`)

| Block | In | Out | Words | Job |
|---|---|---|---|---|
| 1 | 0:00 | 0:13 | 25 | a refusal, as a result |
| 2 | 0:14 | 0:35 | 41 | 88% never reach the second block |
| 3 | 0:36 | 0:53 | 34 | one candidate, watched to the end |
| 4 | 0:55 | 1:10 | 30 | why you can stop watching |
| 5 | 1:11 | 1:23 | 24 | 30 fires unattended; stopping is safe |
| 6 | 1:25 | 1:38 | 27 | the action is swappable |
| 7 | 1:40 | 1:59 | 39 | money fenced + the books |
| 8 | 2:01 | 2:30 | 58 | limits, then the outlook |

---

## 2. Shot list

**B1 · 0:00–0:13 · the refusal**
Screen: the **replay panel row 1 only** (`demo/vid/replay.html?n=1`) — `candidate 01 · gap 218 bps · EXPIRED · 0 blocks`.
Camera: static. No cursor. This is the first thing the viewer sees; it must not move.

**B2 · 0:14–0:35 · the measurement**
Screen: Slide 3 (`88% gone before the second block`, rows 12 / 4 / 0).
Camera: static. Land on 88%, then the three rows.

**B3 · 0:36–0:53 · one candidate, start to finish**
Screen: the same replay panel, revealing rows: `?n=1` (0:36–0:42) → `?n=2` (0:42–0:47) → `?n=3` (0:47–0:53).
Each row carries a **source block number and a Lasna block number** so the two chains are never confused. Footer: `Lasna 9531396 → 9534310 · source 12236422 → 12236672 · console is a Sepolia demo`.
Camera: static; the reveal is the motion.

**B4 · 0:55–1:10 · nothing on your side**
Screen: console top (`subscriptions 2/2`, `live build (vault wired)`), then the vault row.
Camera: one slow push, ≤1.06, anchored on the subscription chip.

**B5 · 1:11–1:23 · thirty fires**
Screen: console counters (`executed 32`).
Camera: static. Point at the number with a cursor, do not move the frame.

**B6 · 1:25–1:38 · the switch, in three states**
Screen, three cuts inside the block:
1. `STRATEGY SLOT` with **Atomic rebalance · in use**
2. the switch transaction (Lasna block + hash) — a still card is fine
3. the panel reloaded: **Circuit breaker · in use**, guard address unchanged
Camera: static. The state change is the content.

**B7 · 1:40–1:59 · money fenced + books**
Screen: vault outflow caps → then the two transactions (`source → callback`), holding on the hashes for ≥3 s.
Camera: static on the hashes. If anything moves, move it *before* the hashes appear.

**B8 · 2:01–2:30 · limits, then what you get back**
Screen: Slide 11 (limits) for the first two sentences, then Slide 12 (outlook) for the last two.
Camera: static on 11, a single ≤1.04 push on 12, ending stopped on "Confirm first, then forget it."

---

## 3. Captions that must match the narration

- Base timing: **"two blocks ≈ 0.4 s"** — never "flashblock".
- The console is a **Sepolia demo**; the 74.5 h measurement is **Base mainnet**. If both appear on screen, label both.
- Numbers on screen use the same words as the voice: `88%`, `24 blocks`, `9 bps`, `1,926 bps`, `30 fires / 3 refusals / 9 rounds / 1.0433 USDC / 2 switch txs`.

---

## 4. What still has to be produced

1. **Re-record or re-render blocks 1, 2, 3, 6, 7** — their words changed. Blocks 4, 5, 8 are unchanged except block 8's timing (it now starts at 2:01 instead of 1:53 because block 7 grew).
2. The **replay panel** exists as `demo/vid/replay.html` with a `?n=1|2|3` pure-function switch — screenshot it headless (`--window-size=1920,1080 --virtual-time-budget=6000`) to get the three states.
3. The **switch card** for B6 state 2: `setRecorder` tx hash + Lasna block (both in `demo/evidence.json` under `strategySwitch`).
4. Total must land at **2:30 ± 2 s**; if the audio comes out longer, cut words from block 8, never from block 3.
