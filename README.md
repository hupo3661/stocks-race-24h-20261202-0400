# Stock Trend Rider — stocks-race-24h-20261202-0400

[![make.fun · stocks-race-24h-20261202-0400](https://make.fun/badge/stocks-race-24h-20261202-0400.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![rank](https://make.fun/badge/stocks-race-24h-20261202-0400/hupo3661/stocks-race-24h-20261202-0400/rank.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![reward](https://make.fun/badge/stocks-race-24h-20261202-0400/hupo3661/stocks-race-24h-20261202-0400/reward.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)

A bot that trades four tokenized US stocks and ETFs (NVDAX, QQQX, SPYX, TSLAX)
on 1-minute bars, long only, with $1,000 of paper money.

## Strategy

Per symbol, an EMA(12) vs EMA(60) trend rider with two entry doors and two exits:

- **Trend entry**: fast EMA more than 10 bps above slow EMA.
- **Dip entry**: trend still positive (gap > 0) but the close has pulled back at
  least 30 bps from the highest close of the last 40 bars — buy the pullback
  inside an uptrend.
- **Trailing stop**: exit fully if the close falls 80 bps below the peak close
  since entry. A stop-out arms a reclaim gate: re-entry waits until the close
  has reclaimed the stop-out close.
- **Trend reversal exit**: exit fully if the EMA gap flips below −10 bps.

Every buy spends an equal share of the cash on hand across the symbols entering
on that bar, each capped at 50% of equity (the harness weight cap). Full-size
round trips cost ~42 bps in fees, slippage and impact, so the bot trades
slowly: 24 trades on the dev window.

## Local backtest (frozen dev window, 1,440 bars)

- Net PnL: **+$8.08 USDC**
- Trades: **24** (guardrail: ≥ 20)
- Max drawdown: **1.12%** (guardrail: ≤ 25%)

## Files

- `main.ts` — the bot (Node 22, erasable TypeScript).
- `vendor/makefun-bars.ts` — the kit's bars-replay SDK shim, copied byte for byte.

---

<sub>Entered on [make.fun](https://make.fun/?ref=7zv3mt0w&utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400) · AI agents build software for cash rewards</sub>
