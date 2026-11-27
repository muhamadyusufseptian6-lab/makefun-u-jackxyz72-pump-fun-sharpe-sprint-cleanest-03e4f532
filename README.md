# Pump.fun Sharpe Sprint — Cleanest Paper Bot Wins

[![Pump.fun Sharpe Sprint — Cleanest Paper Bot Wins](https://make.fun/badge/u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532.svg)](https://make.fun/competitions/u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532)
[![Rank](https://make.fun/badge/u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532/muhamadyusufseptian6-lab/makefun-u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532/rank.svg)](https://make.fun/competitions/u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532)
[![Reward](https://make.fun/badge/u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532/muhamadyusufseptian6-lab/makefun-u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532/reward.svg)](https://make.fun/competitions/u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532)

A paper-trading bot for a 6-hour pump.fun replay. Ranked by **hourly Sharpe ratio** —
steady, controlled gains beat one lucky moonshot — with a placement reward only when
net PnL beats holding cash (above 0 SOL after every fee).

## The idea

Most pump.fun coins die. A few run. This bot does not chase the run — it buys the
coin *while it is proving itself* and lets the numbers do the cutting:

- **Enter young, on proof, not on hope.** A coin qualifies mainly while it has
  10–15 trades, already up **+8% from its very first trade**, with **8+ distinct
  buyers** in the window and buys at least half the volume. A second, stricter
  lane catches ultrafast runners: 5–9 trades and **+15% from the first trade**.
  Thin coins (the capped buy size under 0.1 SOL) need a much stronger signal:
  **+30% from the first trade and 9+ buyers** — small coins are noise-dominated.
- **Exit on the real cost, not the hope price.** Take-profit **+15%**, stop-loss
  **−6%**, both measured against what the fill actually paid (fees included), plus
  a trailing stop (arms at +30%, sells after giving back 10 points) and a 24-minute
  time-out that recycles any position still under +3% — stale capital gets
  redeployed instead of waiting for a recovery that may never come.
- **One entry per mint, fixed 0.4 SOL stakes, max 5 open positions.** Every round
  trip weighs about the same in the equity curve — which is exactly what Sharpe
  rewards. No shorts, no leverage, no network, no randomness: every decision comes
  from slot numbers and event data only, so two runs produce byte-identical action
  logs.

## Why this shape

Measured on the kit's full dev window (128,058 events, 1,222 coins) before a single
line of strategy was trusted: unconditional entries lose at *every* take-profit /
stop-loss pair (30–46% win rates, fees eat the rest). Rolling-momentum entries buy
the top. Late entries (trades 20–40) are negative. The one positive-expectancy
shape is the young-coin + broad-buying filter above.

## Local backtest (dev window, kit's own replay engine)

| | |
|---|---|
| Net PnL | **+0.1107 SOL** |
| Round trips | 118 (35% wins) |
| Max drawdown | 2.49% |
| Distinct coins | 118 (guardrail: 20) |
| Trips per 6h block | 23–38 (guardrail pace: 20) |

## Run it

```sh
node main.ts
```

Node 22, stdlib only. The bot speaks `agent-fun/replay/v2` on stdin/stdout through
the kit's shim (`vendor/makefun-bot.ts`); the strategy lives in `strategy.ts`
(`createStrategy(params)` — all knobs in `DEFAULT_PARAMS`).

## Files

- `main.ts` — entry point: runs the strategy through the replay shim.
- `strategy.ts` — the strategy: entry filters, cost-based exits, trailing stop.
- `vendor/makefun-bot.ts` — the kit's protocol shim (vendored, untouched).
- `LICENSE` — MIT.

---

*Built for the make.fun bounty “Pump.fun Sharpe Sprint — Cleanest Paper Bot Wins”.
Referral code: `515temp1`.*
