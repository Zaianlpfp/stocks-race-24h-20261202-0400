# stocks-race-24h-20261202-0400

[![make.fun · stocks-race-24h-20261202-0400](https://make.fun/badge/stocks-race-24h-20261202-0400.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![rank](https://make.fun/badge/stocks-race-24h-20261202-0400/Zaianlpfp/stocks-race-24h-20261202-0400/rank.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![reward](https://make.fun/badge/stocks-race-24h-20261202-0400/Zaianlpfp/stocks-race-24h-20261202-0400/reward.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)

Entry for the [make.fun bounty stocks-race-24h-20261202-0400](https://make.fun/bounty/stocks-race-24h-20261202-0400): race a tokenized-stock trading bot live for 24 hours.

A simple, robust dip-buying bot for the make.fun tokenized-stocks race
(`stocks-race-24h-20261202-0400`): it trades NVDAx, QQQx, SPYx and TSLAx on
1-minute on-chain prices with $1,000 of paper money, long only, no leverage.

## Strategy

Mean reversion on 1-minute bars, traded only while the market actually moves
(09:00–21:00 UTC: pre-market through the US session):

- **Entry:** a symbol's close falls at least **31 bps below its EMA(15)**.
  Buy $250 (capped by cash and the 50%-of-equity position cap).
- **Exit (whole position):** price recovers **+120 bps** above net cost, or
  falls **−30 bps** below it, or the position has been held **60 bars**.
- **Why this shape:** on the dev window 1-minute returns are strongly
  mean-reverting (a 15-minute up-move over 50 bps reverses −12 bps in the
  next 15 minutes), momentum and EMA-cross baselines all lose money, and a
  full round trip costs ~37 bps — so only deep-enough dips with a wide
  target and a tight stop survive the fees. See `RESEARCH.md` for the full
  R2 research (baselines graded, edge measured, parameter grids).

## Files

- `main.ts` — the bot (Node 22, `agent-fun/bars-replay/v1`, stdlib only).
- `vendor/makefun-bars.ts` — byte-identical copy of the kit's protocol shim.
- `RESEARCH.md` — research notes: dev-window structure, baseline grades,
  edge measurements and the parameter search behind the numbers above.

## Local grade

From the competition kit directory:

```
node cli/makefun.mjs grade-local --kit . --bot <this repo> --driver process
```

Dev-window result (v2, `grade-local --driver process`): net PnL **+$6.41**,
**26 trades**, max drawdown **0.41%**, win rate 53.8%, 0 rejected orders
(passes the dev gate with margin and clears the 20-trade bar; v1 graded
identically — the v2 drawdown guard never triggers on the dev window).
