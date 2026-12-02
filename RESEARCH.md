# R2 research — stocks-race-24h-20261202-0400

Dev window: 2026-12-01 04:01 → 2026-12-02 04:00 UTC, 1,440 one-minute bars
per symbol (NVDAX, QQQX, SPYX, TSLAX). All numbers below are measured on
that window unless stated otherwise. Offline backtests use a Python replica
of the harness fill model (fill at next bar open; 10 bps fee + 5 bps
slippage + constant-product impact vs the bar's open depth; flatten at the
last close); the replica was verified against `grade-local` on the real
harness (see §5).

## 1. What the dev window looks like

| symbol | total return | 1-min σ | \|\|ret\|\| > 10 bps |
|--------|-------------|---------|---------------------|
| NVDAX  | +0.15%      | 9.4 bps | 235 bars            |
| QQQX   | +0.51%      | 2.1 bps | 13 bars             |
| SPYX   | +0.22%      | 1.4 bps | 6 bars              |
| TSLAX  | +1.33%      | 5.0 bps | 71 bars             |

- Nearly flat day: equal-weight buy-and-hold ends +0.20%.
- Volatility concentrates 09:00–16:00 UTC (pre-market + US open; NVDAX
  mean |1-min ret| 15.1 bps at 14:00 UTC). Overnight is near-dead
  (QQQX/SPYX ~0.1–0.5 bps/min).
- QQQX/SPYX 1-min σ (1–2 bps) is far below the ~37 bps round-trip cost —
  they are structurally untradeable on 1-minute bars. NVDAX/TSLAX carry
  essentially all usable signals (138 of 142 dip events at D=30 bps are
  NVDAX).
- Session split of the day: pre-open (04:00–14:30 UTC) NVDAX +2.24%,
  TSLAX +1.01%; US session (14:30–21:00) QQQX +1.28%, TSLAX +1.69%,
  NVDAX −0.51%; post-session all negative (−0.4% to −1.5%).

## 2. Baselines graded on the dev window (`grade-local --driver process`)

| baseline       | net PnL | trades | max DD | fees   |
|----------------|---------|--------|--------|--------|
| buy-and-hold   | +$1.96  | 4      | 1.48%  | $2.00  |
| momentum       | −$36.40 | 75     | 3.83%  | $25.40 |
| ema-cross      | −$64.77 | 175    | 6.48%  | $43.10 |
| adx-momentum   | −$54.51 | 126    | 5.45%  | $31.67 |
| rsi-bollinger  | −$31.87 | 77     | 3.23%  | $19.26 |
| hold-cash      | $0.00   | 0      | 0%     | $0     |

Only buy-and-hold passes the dev gate (PnL > $0) — and it fails the
20-trade guardrail. Every active baseline bleeds: 1-minute trend signals
whipsaw and each round trip pays ~37–42 bps.

## 3. Edge measured (forward close-to-close returns after an event)

- **Dip below EMA(30):** after −30 bps, mean forward return +9 bps (15 min),
  +14 bps (30 min), +20 bps (60 min). After −50 bps: +18 bps (15 min),
  +32 bps (60 min). Mean reversion is real but small vs the ~37 bps
  round-trip cost — it only pays with a wide target / tight stop asymmetry.
- **Breakout:** after a 15-min return > +50 bps, forward return −12 bps
  (15 min), −3.5 bps (30 min). After > +80 bps: −34 bps (15 min).
  Momentum on 1-minute bars is a loser; breakouts revert hard.
- **Conclusion:** the only edge is dip mean-reversion with target ≫ stop,
  traded only in active hours. Overnight dips are noise (24 h trading of
  the same strategy: D=40 → +$0.17 vs +$4.55 in 09:00–21:00 UTC).

## 4. Parameter search (offline backtest, 1440 bars)

Strategy: buy $250 when close ≥ D bps below EMA(L) (09:00–21:00 UTC only);
exit whole position at +T bps vs net cost, −S bps, or after H bars.

- D=50/T=150/S=60/H=60/L=15: +$7.58, 8 trades (too few — fails the
  20-trade bar on a quiet day).
- D=40/T=150/S=30/H=60/L=15: +$4.55, 16 trades.
- D=30/T=100/S=30/H=60/L=15: +$2.10, 28 trades.
- **D=31/T=120/S=30/H=60/L=15: +$6.32, 26 trades, max DD 0.4%** ← chosen.
- D=31/T=120/S=30/H=60/L=12: +$5.56, 22 trades.
- D=30/T=120/S=35/H=60/L=10: +$6.24, 20 trades (exactly at the bar — too
  thin a buffer).

Rejected: scalp overlays on shallow dips (D=25, +$100: −$4.74 on 65
trades — shallow dips do not revert enough to cover costs); laddered
second entries (worse); 24 h trading (overnight noise); breakout entries
(all negative); trailing stops (+$6.32 → +$0.26–1.60: positions that run
to +60 bps usually go on to +120 bps, trailing cuts them early);
stop-loss cooldowns (+$6.32 → +$0.48: re-buys after a stop are
profitable — the dip keeps reverting); a long-trend filter (buy only
above EMA(120): 2 trades, −$0.30 — the money-making dips ARE the
counter-trend pullbacks); hold caps other than 60 bars (45: +$4.55,
75: +$6.05, 90: +$4.43).

Half-split robustness of the chosen config: first half (04:00–16:00 UTC)
+$5.80 / 20 trades; second half (16:00–04:00 UTC) −$0.76 / 6 trades.
The edge lives in the volatile morning; the afternoon is near-flat for
every config tested.

## 5. Harness fill model (verified from the kit's harness source)

- Buy: spend = notional × (1 − 10 bps fee); fill price = next open ×
  (1 + 5 bps slippage) × (1 + spend/depth); qty = spend / fill price.
- Sell: fill price = open × (1 − 5 bps) / (1 + value/depth);
  proceeds = gross × (1 − 10 bps fee).
- Position `cost_quote_units` in the account is the GROSS notional
  (fee included). This bot therefore tracks its own NET cost
  (notional − fee, from the fills it receives) for the target/stop math,
  so the exit thresholds match the offline backtest exactly.
- Max position 50% of equity; at most 16 orders/reply; sells never fund
  buys in the same reply; orders on the last batch are rejected
  (`after_end`); everything still held is flattened at the last close.

## 6. Final parameters (main.ts)

DIP_BPS=31, TARGET_BPS=120, STOP_BPS=30, MAX_HOLD_BARS=60, EMA_SPAN=15,
SIZE=$250, MAX_SLIPPAGE_BPS=100, trading hours 09:00–21:00 UTC.
Deterministic: no clock, no environment, no randomness; EMA seeded with
the first close; decisions only on symbols with a bar in the batch.

### v2 revision (drawdown guard)

Added in v2: new entries halt while equity is more than 500 bps (5%)
below its peak this run; exits are unaffected. The guard never triggers
on the dev window (max drawdown 0.4%), so the dev grade is unchanged;
it only caps tail risk on the race window, where a drawdown over 25%
would rank the entry below every compliant one. Verified by re-grading
v2 on the dev window (see README).
