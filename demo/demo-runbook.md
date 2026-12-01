# Demo runbook v5 — 2:45, wick-first

Narration is **word-for-word `demo/vo.txt`** (10 blocks, 300 words, ~120 wpm with pauses).
The spine is the thing we actually found: **a wick** — a gap that flashes between two pools and dies in one block. Every act answers it.

**[REAL]** = on-chain and clickable. **[SIM]** = staged, must be labelled on screen.

Total: 164 s of speech + 9 × 1.5 s + 3 s lead/tail = **≈ 2:47**.

---

## 1. The spine

| Act | Blocks | Job |
|---|---|---|
| What a wick is | 1–2 | name it, then show it in 297,000 swaps: 96% die in one block |
| What we do about it | 3–4 | a wick must prove itself; that is why you can forget it |
| Proof | 5–8 | it ran alone · the action is swappable · money is fenced · the books + the real tx |
| Objection | 9 | two things it can't do — short, no defending |
| Outlook | 10 | what you get back |

The word **wick** appears four times on purpose: it is the product's reason to exist, not a metaphor.

---

## 2. Setup

| Item | Setting |
|---|---|
| Window | 1920×1080, browser 100% zoom, bookmarks hidden |
| Tabs | 1 `/` landing · 2 `/console` · 3 etherscan **source** · 4 etherscan **callback** · 5 reactscan **guard** |
| Overlay tags | `REAL — on-chain` / `SIM — demo target` / `SIM — parameters lowered` |
| Mouse | one action per sentence; never scroll while a number is being said |

---

## 3. Shot list

| Time | Block | Screen | Action |
|---|---|---|---|
| 0:00–0:19 | 1 | Slide 2 (a wick) | static |
| 0:21–0:41 | 2 | Slide 3 (wick, measured) | land 96% → 12 / 4 / 0 |
| 0:43–0:55 | 3 | `/console` counters | hover "signals found", then "executed" |
| 0:57–1:12 | 4 | `/console` header + vault | point at `subscriptions 2/2`, then "auto · idle" |
| 1:13–1:27 | 5 | `/console` counters | hover "executed 30" **[REAL]** |
| 1:29–1:43 | 6 | STRATEGY SLOT | click **Use this** on *Circuit breaker* **[REAL]** |
| 1:44–1:58 | 7 | `/console` vault block | point at outflow caps |
| 2:00–2:13 | 8 | etherscan source → callback | show both hashes, then block numbers **[REAL]** |
| 2:15–2:25 | 9 | Slide 11 (limits) | static — **do not apologise** |
| 2:27–2:45 | 10 | Slide 12 (outlook) | static, end on the sentence |

---

## 4. Narration (verbatim)

**1 · 0:00–0:19**
> Three in the morning. Your bot spots a gap between two pools and takes it. By the time the trade lands, the gap is gone. That flash is a wick, and wicks are where your money goes missing.

**2 · 0:21–0:41**
> So we counted them. Seventy-four hours on Base mainnet, close to three hundred thousand swaps. A hundred and twenty-two were worth trading at a thousand. Ninety-six percent died inside one block; four percent made it to the second. That's a wick.

**3 · 0:43–0:55**
> So now it doesn't fire on sight. A wick has to prove it's real: it opens a candidate, waits, and only then acts, once, atomically.

**4 · 0:57–1:12**
> Which is why you can forget about it. There's no process to keep alive, no gas to top up, no books to check. Nothing on your side can quietly break.

**5 · 1:13–1:27**
> Last night it fired thirty times with nobody watching. And if it ever stops, the money's capped and frozen. Forgetting it is not the same as losing it.

**6 · 1:29–1:43**
> The action is a separate contract. Point the guard somewhere else and the same rule runs a rebalance, a profit sweep, or a circuit breaker. That's one transaction.

**7 · 1:44–1:58**
> And because you'll leave it alone, the money is fenced. If a round can't clear break-even, the whole trade reverts. Withdrawals are capped per transaction and per window.

**8 · 2:00–2:13**
> The books are the product. Thirty fires, three refusals, nine rounds, one USDC, two switch transactions. And one real swap reached the callback in the next block.

**9 · 2:15–2:25 — the objection**
> Two things it can't do: fast chains only, and it won't touch a move that lasts one block. That's the trade.

**10 · 2:27–2:45 — the outlook**
> What you get back is the watching. Automation shouldn't need a babysitter: set the numbers, point it at the job, and it keeps its own books while you do something else. Then stop watching.

---

## 5. Tags that must appear

| When | Overlay |
|---|---|
| 1:13 counters | `REAL — contract counters` |
| 1:29 strategy switch | `REAL — Lasna tx` |
| 1:36 breaker tripping | `SIM — demo target (public pause)` |
| 2:00 tx pair | `REAL — source → callback, 1 block` |
| 2:27 outlook slide | `SIMULATED` line printed on the slide |

---

## 6. Paste-ready evidence

```
repo        https://github.com/lejunlei/confirm-first
guard       0x81b65db6ae4454739edcdd97b3dae345388ab009   Lasna 5318007
vault       0xdd22f747ba50dc9cc0e2a4793b17d5c5ad351578   Sepolia 11155111
sweeper     0x48dae23e6c299f9bd0ce3fc333088c363d678f31
breaker     0x895eb804b8255386011cc45055117afc1bef37f5
demo target 0xbb7a8eec62154b7395c16473988ff17a80cfa129   [SIM]

source      0x5cc55a5c42025dd5ba1aeb91467c4b8ca653425efad9fbcafa057c9a619305c7   Sepolia 12236672
reactive    0x5687bf862fb22f0f60b3772fcac59c98ab23519ea3617bc72aefc79b7502ceba   Lasna 9534310
callback    0x90faafe0854ab02dcca245d14d9f5b37dbfd672e137954b6c76de96f9f68ada8   Sepolia 12236673 · gas 859,318
```

---

## 7. Delivery notes

- **Say "wick" like it's a word you use**, not a term you're teaching. No definition sentence.
- Contractions everywhere: it's, that's, doesn't, won't, you'll.
- Numbers as you'd say them: "seventy-four hours", "close to three hundred thousand", "a hundred and twenty-two", "ninety-six percent".
- **Block 9 is not an apology.** Flat tone, one beat, move on.
- **Block 10 is the only place to slow down.** Land on "the watching", then "Then stop watching."
- Stop after every block — the 1.5 s gap is built into the edit.

---

## 8. If something breaks

| Symptom | Do this |
|---|---|
| console slow | open `demo/console.html` snapshot, keep the URL visible |
| chart empty | say "history needs swaps" and cut to the snapshot |
| explorer throttles | show hashes on Slide 9, open one tx only |
| switch is slow | narrate the read-back: "the guard reads back the new address" |

Never show: TTS tooling, `AutoBuyVault`, wallet balances, or the words "we could also".
