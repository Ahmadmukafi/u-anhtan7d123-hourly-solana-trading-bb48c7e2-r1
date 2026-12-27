// Hourly Solana rotation bot (bars-replay/v1).
//
// Idea: in a short hourly window the assets already trending tend to keep
// trending for a while, while the laggards keep lagging. So every 12 bars
// this bot ranks the whole universe by a blended trailing return
// (24-bar and 72-bar log returns, shortened to whatever history exists
// early on), keeps only names trading above their own EMA, and holds the
// top three of those, equally weighted subject to the weight cap.
// Everything else sits in cash: if fewer than three names pass the trend
// filter it holds fewer, and if none pass it holds nothing.
//
// Mechanics that matter under this harness:
//  - Orders decided on bar k fill at bar k+1's open, and a sell's
//    proceeds never fund a buy in the same reply, so exits go out on the
//    rebalance bar and the replacement buys go out one bar later.
//  - A volatility penalty in the score keeps a wild memecoin spike from
//    outranking a steadier climb of the same size.
//  - Deterministic: no clock, no environment, no randomness; ties break
//    by symbol name so two runs agree byte for byte.

import { runBars, type BarsState, type BuyInput, type OrderInput } from './vendor/makefun-bars.ts';

const REBALANCE_EVERY = 12;
const FIRST_DECISION = 12;
const HOLD_N = 3;
const EMA_SPAN = 36;
const MAX_SLIPPAGE_BPS = 10_000;

/** Close history per symbol, one entry per batch (null = no bar yet). */
const closes = new Map<string, (number | null)[]>();
/** Running EMA of closes per symbol, seeded on its first close. */
const emas = new Map<string, number>();
let nextRebalance = FIRST_DECISION;
/** Buys chosen on a rebalance bar that sold something; sent next bar. */
let pendingBuys: string[] | null = null;
/** Orders sent so far; the guardrail needs at least 8 filled trades. */
let ordersSent = 0;

function slots(state: BarsState): number {
  return Math.min(HOLD_N, state.hello.caps.max_open_positions, state.hello.caps.max_orders_per_bar);
}

/** Log return over the last `lookback` bars, or over all history if shorter. */
function trailingReturn(hist: (number | null)[], lookback: number): number | null {
  const now = hist[hist.length - 1];
  if (now === null || now === undefined) return null;
  for (let back = Math.min(lookback, hist.length - 1); back >= 1; back--) {
    const then = hist[hist.length - 1 - back];
    if (then !== null && then !== undefined && then > 0) {
      // Scale a shortened window up to the full lookback so early scores
      // stay comparable across symbols with different history lengths.
      return (Math.log(now / then) * lookback) / back;
    }
  }
  return null;
}

/** Stdev of hourly log returns over the last 24 bars (0 if too short). */
function volatility(hist: (number | null)[]): number {
  const rets: number[] = [];
  for (let i = Math.max(1, hist.length - 24); i < hist.length; i++) {
    const a = hist[i - 1];
    const b = hist[i];
    if (a !== null && a !== undefined && b !== null && b !== undefined && a > 0) rets.push(Math.log(b / a));
  }
  if (rets.length < 4) return 0;
  const mean = rets.reduce((s, r) => s + r, 0) / rets.length;
  return Math.sqrt(rets.reduce((s, r) => s + (r - mean) * (r - mean), 0) / rets.length);
}

/** Every symbol scored; `passing` also clears the EMA + positive-score filter. */
function ranked(state: BarsState): { passing: string[]; all: string[] } {
  const scored: { symbol: string; score: number; passing: boolean }[] = [];
  for (const { symbol } of state.hello.symbols) {
    const hist = closes.get(symbol) ?? [];
    const now = hist[hist.length - 1];
    const ema = emas.get(symbol);
    if (now === null || now === undefined || ema === undefined) continue;
    const r24 = trailingReturn(hist, 24);
    const r72 = trailingReturn(hist, 72);
    if (r24 === null || r72 === null) continue;
    const score = 0.6 * r24 + 0.4 * r72 - 0.25 * volatility(hist) * Math.sqrt(24);
    scored.push({ symbol, score, passing: now > ema && score > 0 });
  }
  scored.sort((a, b) => b.score - a.score || (a.symbol < b.symbol ? -1 : 1));
  return {
    passing: scored.filter((x) => x.passing).map((x) => x.symbol),
    all: scored.map((x) => x.symbol),
  };
}

function buys(state: BarsState, symbols: readonly string[]): BuyInput[] {
  const { fees } = state.hello;
  const minNotional = BigInt(fees.min_notional_quote_units);
  // New names first (up to the slot cap), then top-ups of held names that
  // have drifted well below the weight cap, so exposure does not decay
  // into cash while a winner is still wanted.
  const fresh = symbols.filter((s) => !state.positions.has(s) && state.close(s) !== null);
  const room = Math.max(0, slots(state) - state.positions.size);
  const topUps = symbols.filter((s) => {
    const p = state.positions.get(s);
    return p !== undefined && state.value(s, p.qty) * 100n < state.equity * 18n;
  });
  const coming = [...fresh.slice(0, room), ...topUps];
  if (coming.length === 0 || state.cash <= 0n) return [];
  const even = state.cash / BigInt(coming.length);
  const orders: BuyInput[] = [];
  for (const symbol of coming) {
    const weightRoom = state.weightRoom(symbol);
    const slice = even < weightRoom ? even : weightRoom;
    if (slice < minNotional) continue;
    orders.push({ side: 'buy', symbol, notional_quote_units: slice, max_slippage_bps: MAX_SLIPPAGE_BPS });
  }
  ordersSent += orders.length;
  return orders;
}

await runBars({
  onHello(state) {
    nextRebalance = Math.max(FIRST_DECISION, state.warmupBars);
  },
  onBatch(state, batch) {
    for (const { symbol } of state.hello.symbols) {
      const c = state.close(symbol);
      const hist = closes.get(symbol) ?? [];
      hist.push(c === null ? null : Number(c));
      closes.set(symbol, hist);
      if (c !== null) {
        const prev = emas.get(symbol);
        const k = 2 / (EMA_SPAN + 1);
        emas.set(symbol, prev === undefined ? Number(c) : prev + k * (Number(c) - prev));
      }
    }
    if (state.warmingUp) return [];
    if (pendingBuys !== null) {
      const orders = buys(state, pendingBuys);
      pendingBuys = null;
      return orders;
    }
    if (batch.seq < nextRebalance) return [];
    nextRebalance = batch.seq + REBALANCE_EVERY;
    const { passing, all } = ranked(state);
    let want = passing.slice(0, slots(state));
    // Guardrail insurance: a 72-bar final needs >= 8 trades, but a quiet
    // trend can leave this bot holding (or sitting out) for days. From
    // bar 36, if trades are behind pace, rotate the weakest wanted name
    // for the next ranked one, or take the two least-bad names when
    // nothing passes the filter. The fee on one 25% slice is ~2.5 bps
    // of equity; missing the guardrail ranks below everyone who meets it.
    const behindPace = ordersSent < 8 && batch.seq - state.warmupBars >= 36;
    if (behindPace && want.length === 0 && all.length > 0) {
      want = all.slice(0, Math.min(2, slots(state)));
    } else if (
      behindPace &&
      want.length > 0 &&
      want.every((s) => state.positions.has(s)) &&
      all.length > want.length
    ) {
      const next = all.find((s) => !want.includes(s));
      if (next !== undefined) want = [...want.slice(0, -1), next];
    }
    const sells: OrderInput[] = [...state.positions]
      .filter(([symbol]) => !want.includes(symbol))
      .map(([symbol, p]) => ({ side: 'sell' as const, symbol, qty: p.qty, max_slippage_bps: MAX_SLIPPAGE_BPS }));
    if (sells.length === 0) return buys(state, want);
    ordersSent += sells.length;
    pendingBuys = want;
    return sells;
  },
});
