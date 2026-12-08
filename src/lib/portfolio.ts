// Share portfolio (private, Me → Portfolio): everything is worked out from the
// transactions and the price history (migration 0037). No three.js, no
// Supabase: shared by the page and the connector.
//
// Cost basis uses the average cost method (genomsnittsmetoden, the one the
// Swedish tax office uses): a buy adds what was paid, fee included, to the
// pile; a sell takes out its share of the average and the difference is the
// realised gain.

export type TxKind = "buy" | "sell" | "dividend" | "deposit" | "withdrawal" | "fee";

export const TX_KINDS: { id: TxKind; label: string }[] = [
  { id: "buy", label: "Buy" },
  { id: "sell", label: "Sell" },
  { id: "dividend", label: "Dividend" },
  { id: "deposit", label: "Deposit" },
  { id: "withdrawal", label: "Withdrawal" },
  { id: "fee", label: "Fee" },
];
export const TX_KIND_IDS = TX_KINDS.map((k) => k.id) as [TxKind, ...TxKind[]];

// The account currency: amounts and values are in it.
export const BASE_CURRENCY = "SEK";

export type PortfolioTx = {
  id: string;
  traded_on: string; // YYYY-MM-DD
  kind: TxKind;
  symbol: string | null;
  name: string | null;
  isin: string | null;
  quantity: number | null;
  price: number | null;
  currency: string;
  amount: number;
  fee: number;
  account: string | null;
  note: string | null;
  external_id: string | null;
  created_at: string;
};

export type PortfolioPrice = { id: string; symbol: string; price_on: string; price: number; currency: string; fx: number };

export type Holding = {
  symbol: string;
  name: string | null;
  quantity: number;
  cost: number; // what the shares still held cost, in the base currency
  avgCost: number; // per share
  realized: number; // gains (or losses) on what was sold
  dividends: number;
  price: PortfolioPrice | null; // latest quote
  value: number | null; // null = no quote yet
  gain: number | null; // value - cost
  gainPct: number | null;
  weight: number | null; // share of the portfolio's known value
};

export type Summary = {
  holdings: Holding[]; // still held, biggest first
  closed: Holding[]; // fully sold
  value: number; // known value (+ cost of holdings without a quote)
  unpriced: string[]; // held, no quote yet: counted at cost in value
  cost: number;
  unrealized: number;
  realized: number;
  dividends: number;
  fees: number; // account fees (fee transactions; trade fees are in the cost)
  totalReturn: number; // unrealized + realized + dividends - fees
  cash: number | null; // only when deposits are logged
  lastPriceOn: string | null; // oldest of the latest quotes of what is held
};

const n = (v: unknown) => (v === null || v === undefined || v === "" ? 0 : Number(v));

export const normSymbol = (s: string) => s.trim().replace(/\s+/g, " ").toUpperCase();

// Oldest first; on the same day, buys before sells (a sell can't come before
// the buy it sells, whatever order they were typed in).
const ORDER: Record<TxKind, number> = { deposit: 0, buy: 1, dividend: 2, sell: 3, fee: 4, withdrawal: 5 };
export function sortTx(txs: PortfolioTx[]) {
  return [...txs].sort((a, b) => a.traded_on.localeCompare(b.traded_on) || ORDER[a.kind] - ORDER[b.kind] || a.created_at.localeCompare(b.created_at));
}

type Pile = { symbol: string; name: string | null; quantity: number; cost: number; realized: number; dividends: number };

// Replays transactions into piles per instrument. Selling more than is held
// sells what there is (an import that starts mid-history).
function replay(txs: PortfolioTx[], piles = new Map<string, Pile>(), totals = { fees: 0, cash: 0 }) {
  for (const t of txs) {
    const amount = n(t.amount);
    if (t.kind === "deposit") totals.cash += amount;
    else if (t.kind === "withdrawal") totals.cash -= amount;
    else if (t.kind === "fee") {
      totals.fees += amount;
      totals.cash -= amount;
    }
    if (!t.symbol) continue;
    const key = normSymbol(t.symbol);
    const p = piles.get(key) ?? { symbol: key, name: null, quantity: 0, cost: 0, realized: 0, dividends: 0 };
    if (t.name) p.name = t.name;
    const q = n(t.quantity);
    if (t.kind === "buy") {
      p.quantity += q;
      p.cost += amount;
      totals.cash -= amount;
    } else if (t.kind === "sell") {
      const sold = Math.min(q, p.quantity);
      const out = p.quantity > 0 ? (p.cost / p.quantity) * sold : 0;
      p.realized += amount - out;
      p.cost -= out;
      p.quantity -= sold;
      if (p.quantity < 1e-9) {
        p.quantity = 0;
        p.cost = 0;
      }
      totals.cash += amount;
    } else if (t.kind === "dividend") {
      p.dividends += amount;
      totals.cash += amount;
    }
    piles.set(key, p);
  }
  return { piles, totals };
}

// Latest quote per symbol, on or before a day (all of them when no day).
export function latestPrices(prices: PortfolioPrice[], on?: string) {
  const out = new Map<string, PortfolioPrice>();
  for (const p of prices) {
    if (on && p.price_on > on) continue;
    const key = normSymbol(p.symbol);
    const cur = out.get(key);
    if (!cur || p.price_on > cur.price_on) out.set(key, p);
  }
  return out;
}

export const valueOf = (quantity: number, p: PortfolioPrice) => quantity * n(p.price) * n(p.fx || 1);

export function summarize(txs: PortfolioTx[], prices: PortfolioPrice[]): Summary {
  const { piles, totals } = replay(sortTx(txs));
  const latest = latestPrices(prices);
  const all: Holding[] = [...piles.values()].map((p) => {
    const price = latest.get(p.symbol) ?? null;
    const value = p.quantity > 0 && price ? valueOf(p.quantity, price) : null;
    const gain = value === null ? null : value - p.cost;
    return {
      ...p,
      avgCost: p.quantity > 0 ? p.cost / p.quantity : 0,
      price,
      value,
      gain,
      gainPct: gain === null || p.cost <= 0 ? null : gain / p.cost,
      weight: null,
    };
  });
  const holdings = all.filter((h) => h.quantity > 0);
  const closed = all.filter((h) => h.quantity === 0).sort((a, b) => a.symbol.localeCompare(b.symbol));
  const value = holdings.reduce((s, h) => s + (h.value ?? h.cost), 0);
  for (const h of holdings) h.weight = value > 0 ? (h.value ?? h.cost) / value : null;
  holdings.sort((a, b) => (b.value ?? b.cost) - (a.value ?? a.cost));
  const cost = holdings.reduce((s, h) => s + h.cost, 0);
  const unrealized = holdings.reduce((s, h) => s + (h.gain ?? 0), 0);
  const realized = all.reduce((s, h) => s + h.realized, 0);
  const dividends = all.reduce((s, h) => s + h.dividends, 0);
  const priced = holdings.filter((h) => h.price).map((h) => h.price!.price_on);
  return {
    holdings,
    closed,
    value,
    unpriced: holdings.filter((h) => !h.price).map((h) => h.symbol),
    cost,
    unrealized,
    realized,
    dividends,
    fees: totals.fees,
    totalReturn: unrealized + realized + dividends - totals.fees,
    cash: txs.some((t) => t.kind === "deposit") ? totals.cash : null,
    lastPriceOn: priced.length ? priced.sort()[0] : null,
  };
}

// earned = realised gains + dividends so far, so selling or cashing a dividend
// doesn't look like a loss on the line.
export type EvolutionPoint = { date: string; value: number; cost: number; earned: number };

// Value and cost of what was held, day by day where something happened (a
// trade or a quote), from the first transaction to `today`. Before its first
// quote a holding counts at cost, so the line starts flat rather than at zero.
export function evolution(txs: PortfolioTx[], prices: PortfolioPrice[], today: string): EvolutionPoint[] {
  const sorted = sortTx(txs).filter((t) => t.kind === "buy" || t.kind === "sell" || t.kind === "dividend");
  const first = sorted.find((t) => t.kind === "buy");
  if (!first) return [];
  const start = first.traded_on;
  const days = [...new Set([...sorted.map((t) => t.traded_on), ...prices.map((p) => p.price_on).filter((d) => d >= start && d <= today), today])].sort();
  const byDay = [...prices].sort((a, b) => a.price_on.localeCompare(b.price_on));
  const piles = new Map<string, Pile>();
  const last = new Map<string, PortfolioPrice>();
  const out: EvolutionPoint[] = [];
  let ti = 0;
  let pi = 0;
  for (const day of days) {
    const batch: PortfolioTx[] = [];
    while (ti < sorted.length && sorted[ti].traded_on <= day) batch.push(sorted[ti++]);
    replay(batch, piles);
    while (pi < byDay.length && byDay[pi].price_on <= day) {
      last.set(normSymbol(byDay[pi].symbol), byDay[pi]);
      pi++;
    }
    let value = 0;
    let cost = 0;
    let earned = 0;
    for (const p of piles.values()) {
      earned += p.realized + p.dividends;
      if (p.quantity <= 0) continue;
      const q = last.get(p.symbol);
      value += q ? valueOf(p.quantity, q) : p.cost;
      cost += p.cost;
    }
    out.push({ date: day, value, cost, earned });
  }
  return out;
}

// Points from a day on (a period: 1M, 1Y…), starting with the state that day.
export function since(points: EvolutionPoint[], from: string | null) {
  if (!from) return points;
  const before = points.filter((p) => p.date < from).at(-1);
  const after = points.filter((p) => p.date >= from);
  return before ? [{ ...before, date: from }, ...after] : after;
}

// What was gained over a period (value, realised gains and dividends), so new
// money put in doesn't count as a gain. The percentage is a simple Dietz
// return: the money added or taken out over the period counts for half.
export function periodChange(points: EvolutionPoint[]) {
  if (points.length < 2) return null;
  const a = points[0];
  const b = points[points.length - 1];
  const gains = (p: EvolutionPoint) => p.value - p.cost + p.earned;
  const change = gains(b) - gains(a);
  const base = a.value + (b.cost - a.cost) / 2;
  return { change, pct: base > 0 ? change / base : null };
}

// A key that recognises the same transaction imported twice (when the broker
// gives no reference of its own).
export function txKey(t: { traded_on: string; kind: string; symbol?: string | null; quantity?: number | null; amount: number; account?: string | null }) {
  return [t.traded_on, t.kind, t.symbol ? normSymbol(t.symbol) : "", t.quantity ?? "", Math.round(n(t.amount) * 100), t.account ?? ""].join("|");
}
