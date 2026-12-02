// stocks-race-24h-20261202-0400: a simple dip-buying bot.
//
// Mean reversion on 1-minute bars, traded only while the market actually
// moves (09:00-21:00 UTC: pre-market through the US session).
//
//   Entry: a symbol's close falls at least DIP_BPS below its EMA(EMA_SPAN).
//          Buy SIZE_USDC (capped by cash and the 50%-of-equity position cap).
//   Exit (whole position): +TARGET_BPS above net cost, -STOP_BPS below it,
//          or held MAX_HOLD_BARS bars.
//   Risk guard (v2): new entries halt while equity is more than
//          HALT_DD_BPS below its peak this run (exits still run). On the dev
//          window the guard never triggers (max drawdown 0.4%); it only caps
//          the tail risk of a relentless down day on the race window, where
//          a drawdown over 25% would rank the entry below every compliant
//          one. A trend filter was tested and rejected: dips below the long
//          EMA are exactly the trades that make money here (the edge is
//          counter-trend at the 1-2 h scale), so filtering them out leaves
//          0-6 trades and no profit.
//
// Why: on the dev window 1-minute returns are strongly mean-reverting
// (a 15-minute up-move over 50 bps reverses -12 bps in the next 15 minutes),
// momentum / EMA-cross baselines all lose money, and a full round trip
// costs ~37 bps - so only deep-enough dips with a wide target and a tight
// stop survive the fees. Full research: RESEARCH.md.
//
// Cost basis: the harness reports a position's cost as the GROSS notional
// (fee included). This bot tracks its own NET cost (notional minus the 10
// bps fee, from the fills it receives) so the target/stop math matches the
// offline backtest exactly. Deterministic: no clock, no environment, no
// randomness; the EMA is seeded with the first close; decisions only on
// symbols with a bar in the batch.

import { BPS, runBars, type BarsState, type BuyInput, type OrderInput, type SellInput } from './vendor/makefun-bars.ts';

/** Buy when the close is at least this far below the EMA (basis points). */
const DIP_BPS = 31;
/** Exit when the position is worth this far above its net cost (basis points). */
const TARGET_BPS = 120;
/** Exit when the position is worth this far below its net cost (basis points). */
const STOP_BPS = 30;
/** Exit when the position has been held this many bars. */
const MAX_HOLD_BARS = 60;
/** The EMA span, in bars. */
const EMA_SPAN = 15;
/** Notional per buy, in micro-USDC (quote_scale 6): $250. */
const SIZE_USDC = 250_000_000n;
/** Slippage cap per order, in basis points (1% past the close decided on). */
const MAX_SLIPPAGE_BPS = 100;
/** Trading hours, UTC (bar close time): pre-market through the US session. */
const TRADE_START_HOUR = 9;
const TRADE_END_HOUR = 21;
/** Halt new entries while equity is this far below its peak (basis points). */
const HALT_DD_BPS = 500;

interface Series {
  /** The EMA of the symbol's closes, seeded with its first close. */
  ema: number | null;
  /** Net cost of the held position (notional minus fee), 0 when flat. */
  netCost: bigint;
  /** Seq of the batch whose fills confirmed the buy, -1 when flat. */
  holdSince: number;
}

const series = new Map<string, Series>();
/** Peak equity this run (micro-USDC), for the drawdown guard. */
let peakEquity = 0n;

function getSeries(symbol: string): Series {
  let s = series.get(symbol);
  if (s === undefined) {
    s = { ema: null, netCost: 0n, holdSince: -1 };
    series.set(symbol, s);
  }
  return s;
}

/** Fold a close into the EMA (seeded with the first close). */
function stepEma(s: Series, close: number): void {
  if (s.ema === null) {
    s.ema = close;
    return;
  }
  s.ema += (2 / (EMA_SPAN + 1)) * (close - s.ema);
}

await runBars({
  onBatch(state: BarsState, batch) {
    // 1. Fold the fills of the orders decided on the previous batch into the
    //    ledger: buys add their net cost, sells empty the position.
    for (const fill of batch.fills) {
      if (fill.status !== 'filled') continue;
      const s = getSeries(fill.symbol);
      if (fill.side === 'buy') {
        s.netCost += BigInt(fill.notional_quote_units) - BigInt(fill.fee_quote_units);
        s.holdSince = batch.seq;
      } else {
        s.netCost = 0n;
        s.holdSince = -1;
      }
    }

    // 2. Fold this batch's bars into the EMAs; only symbols with a bar here
    //    are decided on (a symbol with no bar cannot fill at the next open).
    const fresh = new Set<string>();
    for (const bar of batch.bars) {
      const s = getSeries(bar.symbol);
      stepEma(s, Number(bar.c));
      fresh.add(bar.symbol);
    }
    if (state.warmingUp) return [];

    // Drawdown guard: ratchet the peak, halt new entries past the halt line.
    if (state.equity > peakEquity) peakEquity = state.equity;
    const halted = peakEquity > 0n && state.equity * BPS < peakEquity * (BPS - BigInt(HALT_DD_BPS));

    const { caps, fees } = state.hello;
    const hour = new Date(batch.t).getUTCHours();
    const active = hour >= TRADE_START_HOUR && hour < TRADE_END_HOUR;
    const sells: SellInput[] = [];
    const buys: BuyInput[] = [];
    let cash = state.cash;

    for (const { symbol } of state.hello.symbols) {
      if (!fresh.has(symbol)) continue;
      const s = getSeries(symbol);
      const held = state.positions.get(symbol);
      const close = state.close(symbol);
      if (close === null) continue;

      if (held !== undefined && held.qty > 0n) {
        // Exit the whole position: target, stop, or max hold.
        // Cost basis: the tracked net cost; fall back to the reported gross
        // cost (less the fee) if the ledger ever disagrees with the account.
        const cost = s.netCost > 0n ? s.netCost : (BigInt(held.cost_quote_units) * (BPS - 10n)) / BPS;
        const value = state.value(symbol, held.qty);
        const target = value * BPS >= cost * (BPS + BigInt(TARGET_BPS));
        const stop = value * BPS <= cost * (BPS - BigInt(STOP_BPS));
        const stale = s.holdSince >= 0 && batch.seq - s.holdSince >= MAX_HOLD_BARS;
        if (target || stop || stale) {
          sells.push({ side: 'sell', symbol, qty: held.qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
        }
        continue;
      }

      // Entry: a close at least DIP_BPS below the EMA, in active hours,
      // and not halted by the drawdown guard.
      if (halted || !active || s.ema === null) continue;
      if (Number(close) >= s.ema * (1 - DIP_BPS / 10_000)) continue;
      let slice = SIZE_USDC;
      const byWeight = state.weightRoom(symbol);
      if (slice > byWeight) slice = byWeight;
      if (slice > cash) slice = cash;
      if (slice === 0n || slice < BigInt(fees.min_notional_quote_units)) continue;
      buys.push({ side: 'buy', symbol, notional_quote_units: slice, max_slippage_bps: MAX_SLIPPAGE_BPS });
      cash -= slice;
    }

    const orders: OrderInput[] = [...sells, ...buys].slice(0, caps.max_orders_per_bar);
    return orders;
  },
});
