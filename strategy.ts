// Steady-momentum paper bot for the Pump.fun Sharpe Sprint.
// Own design from the competition brief: rank is by HOURLY SHARPE, not by wildest PnL,
// so the bot hunts small, repeatable, controlled wins and cuts losers fast —
// many similar-sized round trips, never one lucky moonshot.
//
// What the dev-window data actually says (measured on all 128k events, not guessed):
// unconditional entries lose at every (TP, SL) — win rates sit at 30-46% and fees eat
// the rest. The positive-expectancy shape is a YOUNG coin already up from its FIRST
// trade on BROAD buying (8+ distinct buyers in the window), entered while it has
// 10-15 trades, exited at +15% / -6% against its real fill cost, with a trailing stop
// (+30% arm, 10pp give-back) and a 24-minute time-out. First-passage EV on that
// filter is positive after ~3% round-trip costs; every symmetric TP/SL is negative,
// rolling-momentum entries buy the top (deeply negative in backtest), and late entries
// (trades 20-40) are negative too. Small-cap coins (thin real reserves, buys under
// 0.1 SOL) are noise-dominated and only taken on a much stronger signal (+30% from
// the first trade, 9+ buyers). One entry per mint spreads the bot across the 20+
// distinct coins the guardrails demand, and fixed sizing keeps every round trip a
// similar weight in the equity curve — which is exactly what Sharpe rewards.
//
// Deterministic: every decision comes from slot numbers and event data only.
// No clock, no environment, no randomness. Stdlib-only (node built-ins via the shim).

import type { Batch, Bot, BotState } from './vendor/makefun-bot.ts';

export interface Params {
  /** SOL (lamports) staked per buy, before fees. */
  stakeLamports: bigint;
  /** Entry mode: chase a proven climb, buy a dip that buyers are catching, catch a coin right after creation, or buy at a fixed trade count. */
  entryMode: 'momentum' | 'dip' | 'early' | 'atTrade';
  /** atTrade mode: enter on the first batch where the coin has at least this many trades. */
  entryTradeN: number;
  /** Price rise, in bps, over the last `windowTrades` trades that triggers a buy. */
  entryMomentumBps: bigint;
  /** Dip mode: enter when the window return is at or below minus this, in bps. */
  dipBps: bigint;
  /** Dip mode: the last 3 trades must already have bounced by at least this, in bps. */
  bounceBps: bigint;
  /** Early mode: enter only while the coin has at most this many trades. */
  earlyMaxTrades: number;
  /** Early mode: |window return| must be within this, in bps. */
  earlyMomBps: bigint;
  /** Trades looked back for the momentum + buy-flow window. */
  windowTrades: number;
  /** Momentum mode: 'fromStart' (return since the first trade) or 'rolling' (return over the last windowTrades trades). */
  momentumBasis: 'fromStart' | 'rolling';
  /** Minimum buy share of SOL volume in the window, in bps (5000 = 50%). */
  minBuyShareBps: bigint;
  /** Momentum mode: enter only while the coin has at most this many trades. */
  maxEntryTrades: number;
  /** Late-riser cohort: a second entry window (trades, momentum) for coins that pump later. */
  lateMinTrades: number;
  lateMaxTrades: number;
  lateMomentumBps: bigint;
  /** Ultrafast cohort: coins that pump hard in their first few trades. */
  fastMaxTrades: number;
  fastMomentumBps: bigint;
  /** Momentum mode: distinct buyers over the window must be at least this many. */
  minDistinctUsers: number;
  /** A coin older than this (slots since creation) is never entered. */
  maxAgeSlots: number;
  /** Sell when the position is up this much, in bps. */
  takeProfitBps: bigint;
  /** Sell when the position is down this much, in bps. */
  stopLossBps: bigint;
  /** Sell after this many slots held when the gain is below `timeExitMaxBps`. */
  timeExitSlots: number;
  /** Gain ceiling (bps) for the time exit: stale winners below this get recycled. */
  timeExitMaxBps: bigint;
  /** Peak gain (bps) at which the trailing exit arms. */
  trailPeakBps: bigint;
  /** Give-back (bps) from the peak that triggers the trailing exit. */
  trailGivebackBps: bigint;
  /** Hard cap on open positions (mirrors the harness cap of 5). */
  maxPositions: number;
  /** Smallest buy the bot will place (lamports); below this the size cap makes it pointless. */
  minBuyLamports: bigint;
  /** Small-cap strict tier: minimum from-start momentum (bps) for buys under 0.1 SOL. */
  smallCapMomentumBps: bigint;
  /** Small-cap strict tier: minimum distinct buyers for buys under 0.1 SOL. */
  smallCapUsers: number;
  /** Max slippage on buys, in bps. Tight = never chase a spike (rejected buys retry later). */
  buySlippageBps: number;
  /** Max slippage on sells, in bps. Wide = always get out of a crashing coin. */
  sellSlippageBps: number;
}

export const DEFAULT_PARAMS: Params = {
  stakeLamports: 400_000_000n, // 0.4 SOL
  entryMode: 'momentum',
  entryTradeN: 5,
  entryMomentumBps: 800n, // +8% from the first trade (lottery-ticket filter)
  dipBps: 800n, // -8% over the window
  bounceBps: 0n, // no bounce required by default
  earlyMaxTrades: 12,
  earlyMomBps: 400n, // |return| <= 4% over the window at entry
  windowTrades: 10,
  momentumBasis: 'fromStart',
  minBuyShareBps: 5000n, // buys >= 50% of window volume
  maxEntryTrades: 15, // enter while the coin has 10-15 trades (the grid's entry point)
  lateMinTrades: 1000000000, // DISABLED: late entries (trades 20-40) were -EV in backtest (-0.36 SOL / 99 trips) — buying the top
  lateMaxTrades: 40,
  lateMomentumBps: 1500n, // +15% from the first trade (stricter: more of the move is done)
  fastMaxTrades: 9, // ultrafast: pump hard in the first 5-9 trades
  fastMomentumBps: 1500n, // +15% from the first trade
  minDistinctUsers: 8, // broad participation: 8+ distinct buyers in the window
  maxAgeSlots: 7200, // ~48 min at ~0.4 s/slot
  takeProfitBps: 1500n, // +15%: bank the runner's first leg, don't wait for +100%
  stopLossBps: 600n, // -6%: cut losers before they bleed
  timeExitSlots: 3600, // ~24 min
  timeExitMaxBps: 300n, // recycle if under +3% after the time exit
  trailPeakBps: 3000n, // trailing arms at +30%
  trailGivebackBps: 1000n, // sell after giving back 10pp from the peak
  maxPositions: 5,
  minBuyLamports: 20_000_000n, // 0.02 SOL: small-cap coins may enter, but only on a strict signal (see below)
  smallCapMomentumBps: 3000n, // +30% from the first trade for sub-0.1 SOL buys
  smallCapUsers: 9, // 9+ distinct buyers for sub-0.1 SOL buys
  buySlippageBps: 10000, // wide by default: never miss a fill
  sellSlippageBps: 2000, // wide: always get out
};

interface Snap {
  vq: bigint;
  vt: bigint;
  buySol: bigint;
  totalSol: bigint;
  user: string;
}

interface CoinTrack {
  createdSlot: number;
  snaps: Snap[];
  trades: number;
  /** Price at the coin's first trade (the reference the grid analysis used). */
  firstVq: bigint;
  firstVt: bigint;
  /** Peak cost-based return (bps) seen while holding; -10000n when flat. */
  peakBps: bigint;
  entrySlot: number;
}

const BPS = 10_000n;

/** Return of price b vs price a, in bps: (b - a) / a * 10000. Negative when b < a. */
function returnBps(nowVq: bigint, nowVt: bigint, thenVq: bigint, thenVt: bigint): bigint {
  const num = nowVq * thenVt - thenVq * nowVt;
  const den = thenVq * nowVt;
  if (den === 0n) return 0n;
  return (num * BPS) / den;
}

export function createStrategy(params: Params = DEFAULT_PARAMS): Bot {
  const tracks = new Map<string, CoinTrack>();
  const entered = new Set<string>();
  /** Mints with a sell order already in flight: never stack a second sell on them. */
  const pendingSell = new Set<string>();

  function track(mint: string, slot: number): CoinTrack {
    let t = tracks.get(mint);
    if (t === undefined) {
      t = { createdSlot: slot, snaps: [], trades: 0, firstVq: 0n, firstVt: 0n, peakBps: -BPS, entrySlot: -1 };
      tracks.set(mint, t);
    }
    return t;
  }

  return {
    onBatch(state: BotState, batch: Batch) {
      // --- 0. fold fills in: a rejected buy frees the mint for a retry; a filled
      // sell clears the entry tracking; a rejected sell frees it for another try.
      // (Clearing entry tracking at DECISION time orphaned positions whose sell was
      // rejected for slippage — they then sat until the flatten at a huge loss.)
      for (const f of batch.fills) {
        if (f.side === 'buy' && f.status !== 'filled') {
          entered.delete(f.mint);
          const t = tracks.get(f.mint);
          if (t !== undefined && !state.positions.has(f.mint)) {
            t.entrySlot = -1;
            t.peakBps = -BPS;
          }
        } else if (f.side === 'sell') {
          pendingSell.delete(f.mint);
          if (f.status === 'filled') {
            const t = tracks.get(f.mint);
            if (t !== undefined) {
              t.entrySlot = -1;
              t.peakBps = -BPS;
            }
          }
        }
      }

      // --- 1. fold this batch's events into per-coin tracks ---
      for (const e of batch.events) {
        if (e.event === 'CreateEvent') {
          const t = track(e.mint, e.slot);
          t.createdSlot = e.slot;
        } else if (e.event === 'TradeEvent') {
          const t = track(e.mint, e.slot);
          const sol = BigInt(e.sol_amount);
          t.trades += 1;
          if (t.trades === 1) {
            t.firstVq = BigInt(e.virtual_quote_reserves);
            t.firstVt = BigInt(e.virtual_token_reserves);
          }
          t.snaps.push({
            vq: BigInt(e.virtual_quote_reserves),
            vt: BigInt(e.virtual_token_reserves),
            buySol: e.is_buy ? sol : 0n,
            totalSol: sol,
            user: e.user,
          });
          if (t.snaps.length > params.windowTrades) t.snaps.shift();
        } else {
          // CompleteEvent: the curve is done; forget it so it can never be re-entered.
          tracks.delete(e.mint);
        }
      }

      const out: { side: 'buy' | 'sell'; mint: string; quote_lamports?: bigint; token_amount?: bigint; max_slippage_bps: number }[] = [];

      // --- 2. exits first: free slots (and cash) before looking for entries ---
      // Gains are measured against the position's ACTUAL cost (what the fill paid,
      // fees included), not the decision-time price: with 2-slot latency the fill
      // can land several percent away, and exits keyed to the decision price were
      // systematically miscalibrated (a +25% "take-profit" was really +14%).
      for (const [mint, holding] of state.positions) {
        const curve = state.curves.get(mint);
        const t = tracks.get(mint);
        if (curve === undefined || t === undefined || t.entrySlot < 0) continue;
        if (pendingSell.has(mint)) continue;
        const cost = holding.cost_lamports;
        if (cost === 0n || curve.virtual_token_reserves === 0n) continue;
        const value = (holding.token_amount * curve.virtual_quote_reserves) / curve.virtual_token_reserves;
        const gain = ((value - cost) * BPS) / cost;
        if (gain > t.peakBps) t.peakBps = gain;
        const heldSlots = batch.slot - t.entrySlot;
        const takeProfit = gain >= params.takeProfitBps;
        const stopLoss = gain <= -params.stopLossBps;
        const stale = heldSlots >= params.timeExitSlots && gain < params.timeExitMaxBps;
        const trailing = t.peakBps >= params.trailPeakBps && gain <= t.peakBps - params.trailGivebackBps;
        if (takeProfit || stopLoss || stale || trailing) {
          // Wide slippage on exits: on a crashing coin a tight cap rejects the sell
          // batch after batch while the price keeps falling. Getting out matters more.
          out.push({ side: 'sell', mint, token_amount: holding.token_amount, max_slippage_bps: params.sellSlippageBps });
          pendingSell.add(mint);
        }
      }

      // --- 3. entries: strongest momentum first, deterministic order ---
      const openAfterExits = state.committedPositionCount() - out.filter((o) => o.side === 'sell').length;
      const freeSlots = params.maxPositions - openAfterExits;
      if (freeSlots > 0) {
        const candidates: { mint: string; mom: bigint }[] = [];
        for (const [mint, curve] of state.curves) {
          if (curve.complete) continue;
          if (entered.has(mint)) continue;
          if (state.positions.has(mint)) continue;
          if (batch.slot - track(mint, batch.slot).createdSlot > params.maxAgeSlots) continue;
          const t = tracks.get(mint)!;
          if (t.snaps.length < params.windowTrades) continue;
          const first = t.snaps[0]!;
          const last = t.snaps[t.snaps.length - 1]!;
          const mom = returnBps(last.vq, last.vt, first.vq, first.vt);
          let buySol = 0n;
          let totalSol = 0n;
          for (const s of t.snaps) {
            buySol += s.buySol;
            totalSol += s.totalSol;
          }
          if (totalSol === 0n) continue;
          // Buy-flow over the most recent trades matters most for a dip catch:
          // sellers exhausted, buyers stepping back in.
          const recent = t.snaps.slice(-3);
          let rBuy = 0n;
          let rTot = 0n;
          for (const s of recent) {
            rBuy += s.buySol;
            rTot += s.totalSol;
          }
          const buyShare = (buySol * BPS) / totalSol;
          const recentBuyShare = rTot === 0n ? 0n : (rBuy * BPS) / rTot;
          const ageSlots = batch.slot - t.createdSlot;
          let ok = false;
          if (params.entryMode === 'momentum') {
            // Lottery-ticket entry, measured EXACTLY as the grid analysis did it:
            // the return from the coin's FIRST trade to now, evaluated while the
            // coin has 10-12 trades. A rolling window lets late pumpers in after
            // their move already happened; the first-trade reference does not.
            const users = new Set<string>();
            for (const s of t.snaps) users.add(s.user);
            const fromStart = t.firstVt === 0n ? 0n : returnBps(last.vq, last.vt, t.firstVq, t.firstVt);
            // The momentum signal: from the first trade (the grid's reference — the
            // edge lives in the first 10-15 trades) or over the rolling window.
            const signal = params.momentumBasis === 'rolling' ? mom : fromStart;
            const earlyWindow = t.trades >= params.windowTrades && t.trades <= params.maxEntryTrades;
            const lateWindow = t.trades >= params.lateMinTrades && t.trades <= params.lateMaxTrades;
            const fastWindow = t.trades >= 5 && t.trades <= params.fastMaxTrades;
            const momOk =
              (earlyWindow && signal >= params.entryMomentumBps && signal <= 5000n) ||
              (lateWindow && signal >= params.lateMomentumBps && signal <= 8000n) ||
              (fastWindow && signal >= params.fastMomentumBps && signal <= 5000n);
            ok =
              momOk &&
              buyShare >= params.minBuyShareBps &&
              users.size >= params.minDistinctUsers &&
              ageSlots <= params.maxAgeSlots;
          } else if (params.entryMode === 'dip') {
            const r3 = t.snaps.slice(-3);
            const bounce = returnBps(r3[r3.length - 1]!.vq, r3[r3.length - 1]!.vt, r3[0]!.vq, r3[0]!.vt);
            ok = mom <= -params.dipBps && recentBuyShare >= params.minBuyShareBps && bounce >= params.bounceBps && ageSlots <= params.maxAgeSlots;
          } else if (params.entryMode === 'atTrade') {
            // Buy the coin young, whatever the tape says: the edge is the entry price,
            // not the signal. Wide stops let the few runners pay for the many deaths.
            ok = t.trades >= params.entryTradeN && ageSlots <= params.maxAgeSlots;
          } else {
            // early: a newborn coin, price still near its start, buyers already active.
            ok =
              t.trades <= params.earlyMaxTrades &&
              mom >= -params.earlyMomBps &&
              mom <= params.earlyMomBps &&
              buyShare >= params.minBuyShareBps &&
              ageSlots <= params.maxAgeSlots;
          }
          if (!ok) continue;
          candidates.push({ mint, mom });
        }
        // Strongest momentum first; mint string breaks ties so the order is stable.
        // atTrade mode instead takes the youngest coins first (fewest trades).
        if (params.entryMode === 'atTrade') {
          candidates.sort((a, b) => {
            const ta = tracks.get(a.mint)!.trades;
            const tb = tracks.get(b.mint)!.trades;
            return ta !== tb ? ta - tb : a.mint < b.mint ? -1 : 1;
          });
        } else {
          candidates.sort((a, b) => (a.mom > b.mom ? -1 : a.mom < b.mom ? 1 : a.mint < b.mint ? -1 : 1));
        }
        for (const c of candidates.slice(0, freeSlots)) {
          const cap = state.maxBuyLamports(c.mint);
          const size = params.stakeLamports < cap ? params.stakeLamports : cap;
          if (size < params.minBuyLamports) continue;
          // Small-cap coins (thin real reserves) are noise-dominated: only take them
          // on a much stronger signal, otherwise they bleed the PnL away.
          if (size < 100_000_000n) {
            const t = tracks.get(c.mint)!;
            const lastSnap = t.snaps[t.snaps.length - 1]!;
            const fromStart = t.firstVt === 0n ? 0n : returnBps(lastSnap.vq, lastSnap.vt, t.firstVq, t.firstVt);
            const users = new Set<string>();
            for (const s of t.snaps) users.add(s.user);
            if (fromStart < params.smallCapMomentumBps || users.size < params.smallCapUsers) continue;
          }
          if (state.freeCashLamports() < size + state.txFeeLamports()) continue;
          out.push({ side: 'buy', mint: c.mint, quote_lamports: size, max_slippage_bps: params.buySlippageBps });
          entered.add(c.mint);
          const t = tracks.get(c.mint)!;
          t.entrySlot = batch.slot;
          t.peakBps = 0n;
        }
      }

      return out;
    },
  };
}
