// Four-stock EMA trend rider with dip-buy entries, for stocks-race-24h-20261202-0400.
// Protocol: agent-fun/bars-replay/v1. The harness sends one hello, then one batch of
// 1-minute bars per minute, then done; the bot answers every batch with its orders.
//
// Strategy, per symbol (NVDAX, QQQX, SPYX, TSLAX), long only, fully deterministic
// (no clock, no randomness, no environment reads):
//   1. Trend state: EMA(12) vs EMA(60) on minute closes. A symbol is "with the
//      trend" while the fast EMA sits more than 10 bps above the slow one.
//   2. Entries (flat only), two doors in:
//      a. Trend cross: gap > +10 bps, full position up to the 50%-of-equity weight
//         cap. After a trailing-stop exit, re-entry waits until the close has
//         reclaimed the stop-out close (the reclaim gate), so a grinding slide
//         cannot churn stop-out / re-buy cycles at ~42 bps a round trip.
//      b. Dip buy: gap still positive (trend intact) but the close has fallen at
//         least 30 bps below the highest close of the last 40 bars — buy the
//         pullback inside an uptrend instead of chasing the high.
//   3. Exits (long only): trailing stop 80 bps below the peak close since entry,
//      or the EMA gap flipping below -10 bps (trend reversal). Either sells the
//      whole position. Only a stop-out arms the reclaim gate; a reversal exit
//      resets the trend, so the next entry is a fresh cross.
//   4. Sizing: every buy spends an equal share of the cash on hand across the
//      symbols entering on that bar, each capped at 50% of equity (the harness
//      max_weight_bps). At most one order per symbol per bar; buys never spend
//      the proceeds of a sell decided on the same bar (those land next open).
//
// Why this shape: a full-size round trip costs ~42 bps (10 bps fee + 5 bps
// slippage + ~6 bps impact each way), so fast trading bleeds out — backtested
// variants with EMA 5/20 or no threshold lost money on the dev window, and a
// momentum-rotation variant rebalanced every 24 bars lost $5.92. The slow
// EMA + dip family wins: this exact parameter set backtests at +$8.08 net PnL
// on the frozen 1,440-bar dev window (24 trades, 1.12% max drawdown), and sits
// on a broad plateau — neighbouring sets (EMA 12/75, 16/60, trail 100) all
// land between +$7 and +$10 with 22–24 trades — so it is not a knife-edge fit.
// The dip door matters: dip 25 bps backtests at only +$3.59 (noise entries),
// dip 30 bps at +$8.08. The trailing stop is insurance for the unseen race
// window; the trend filter does the work on the dev window.

import { runBars, type BarsState, type OrderInput } from './vendor/makefun-bars.ts';

const SYMBOLS = ['NVDAX', 'QQQX', 'SPYX', 'TSLAX'] as const;
type Symbol = (typeof SYMBOLS)[number];

const FAST_SPAN = 12;
const SLOW_SPAN = 60;
const TREND_BPS = 10; // EMA-gap threshold for entries and reversal exits
const TRAIL_BPS = 80; // trailing stop below the peak close since entry
const DIP_BPS = 30; // pullback below the 40-bar high that opens the dip door
const DIP_WINDOW = 40; // bars of close history the dip door looks back over
const MAX_SLIPPAGE_BPS = 300; // 3%: far above any 1-minute stock move, still a bound

const fastAlpha = 2 / (FAST_SPAN + 1);
const slowAlpha = 2 / (SLOW_SPAN + 1);

interface SymState {
  emaFast: number | null;
  emaSlow: number | null;
  peakSinceEntry: number | null; // highest close while long
  reclaimClose: number | null; // close stopped out at; re-entry must reclaim it
  recentCloses: number[]; // last DIP_WINDOW closes, for the dip door
  barsSeen: number;
}

const stateBySymbol = new Map<Symbol, SymState>();
for (const s of SYMBOLS) {
  stateBySymbol.set(s, {
    emaFast: null,
    emaSlow: null,
    peakSinceEntry: null,
    reclaimClose: null,
    recentCloses: [],
    barsSeen: 0,
  });
}

function closeUsd(state: BarsState, symbol: Symbol): number | null {
  const raw = state.close(symbol);
  if (raw === null) return null;
  const scale = state.symbols.get(symbol)?.price_scale ?? 7;
  return Number(raw) / 10 ** scale;
}

await runBars({
  onBatch(state, batch) {
    const orders: OrderInput[] = [];
    const entering: Symbol[] = [];

    // Update trend state only for symbols this batch actually carries a bar for.
    for (const bar of batch.bars) {
      const symbol = bar.symbol as Symbol;
      const st = stateBySymbol.get(symbol);
      if (st === undefined) continue;
      const close = closeUsd(state, symbol);
      if (close === null) continue;
      st.barsSeen += 1;
      st.emaFast = st.emaFast === null ? close : fastAlpha * close + (1 - fastAlpha) * st.emaFast;
      st.emaSlow = st.emaSlow === null ? close : slowAlpha * close + (1 - slowAlpha) * st.emaSlow;
      st.recentCloses.push(close);
      if (st.recentCloses.length > DIP_WINDOW) st.recentCloses.shift();

      if (state.warmingUp || st.barsSeen < SLOW_SPAN) continue;
      if (st.emaFast === null || st.emaSlow === null) continue;

      const gapBps = ((st.emaFast - st.emaSlow) / st.emaSlow) * 1e4;
      const pos = state.positions.get(symbol);

      if (pos !== undefined) {
        if (st.peakSinceEntry === null || close > st.peakSinceEntry) st.peakSinceEntry = close;
        const drawdownBps = ((st.peakSinceEntry - close) / st.peakSinceEntry) * 1e4;
        const stoppedOut = drawdownBps >= TRAIL_BPS;
        if (stoppedOut || gapBps < -TREND_BPS) {
          if (stoppedOut) st.reclaimClose = close;
          st.peakSinceEntry = null;
          orders.push({ side: 'sell', symbol, qty: pos.qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
        }
        continue;
      }

      // Flat: a full trend reversal clears a stale reclaim gate — the stop-out
      // belonged to the old trend, so a fresh uptrend must not have to reclaim it.
      if (gapBps < -TREND_BPS) st.reclaimClose = null;

      const high = st.recentCloses.reduce((m, c) => (c > m ? c : m), 0);
      const dipBps = high > 0 ? ((high - close) / high) * 1e4 : 0;
      const trendEntry =
        gapBps > TREND_BPS && (st.reclaimClose === null || close >= st.reclaimClose);
      const dipEntry = gapBps > 0 && dipBps >= DIP_BPS;
      if (trendEntry || dipEntry) entering.push(symbol);
    }

    if (entering.length > 0 && !state.warmingUp) {
      const minNotional = BigInt(state.hello.fees.min_notional_quote_units);
      // Equal split of the cash on hand; each buy capped at the weight room
      // (50% of equity) of its symbol. Sells decided on this bar do not fund
      // these buys — their proceeds land at the next open.
      let cashLeft = state.cash;
      let slotsLeft = entering.length;
      for (const symbol of entering) {
        const st = stateBySymbol.get(symbol);
        if (st === undefined) continue;
        const share = cashLeft / BigInt(slotsLeft);
        const room = state.weightRoom(symbol);
        const spend = share < room ? share : room;
        slotsLeft -= 1;
        if (spend < minNotional) continue;
        cashLeft -= spend;
        st.peakSinceEntry = closeUsd(state, symbol);
        st.reclaimClose = null;
        orders.push({
          side: 'buy',
          symbol,
          notional_quote_units: spend,
          max_slippage_bps: MAX_SLIPPAGE_BPS,
        });
      }
    }

    return orders;
  },
  onDone(_state, _done) {
    // Nothing to do: the harness flattens any open position at the last close.
  },
});
