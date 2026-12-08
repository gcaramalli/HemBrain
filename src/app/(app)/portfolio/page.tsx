"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useFamily } from "@/components/family-context";
import { PageHeader } from "@/components/page-header";
import { PinGate } from "@/components/pin-lock";
import { Sheet } from "@/components/sheet";
import { useToast } from "@/components/toast";
import { fmtDate } from "@/lib/dates";
import { BCP47 } from "@/lib/i18n";
import {
  BASE_CURRENCY,
  evolution,
  normSymbol,
  periodChange,
  since,
  sortTx,
  summarize,
  TX_KINDS,
  type EvolutionPoint,
  type Holding,
  type PortfolioPrice,
  type PortfolioTx,
  type TxKind,
} from "@/lib/portfolio";

// My share portfolio, private: holdings worked out from my transactions, the
// value over time, and every buy / sell / dividend. My own Claude can read it
// and log trades or quotes through my connector link (src/lib/mcp/tools.ts),
// so nothing has to be exported from the broker by hand.

type Tab = "holdings" | "evolution" | "transactions";
type Period = "1m" | "3m" | "ytd" | "1y" | "all";

const todayKey = () => new Date().toLocaleDateString("sv");

// The Portfolio tile can be locked behind my code (Me → Private → lock).
export default function PortfolioPage() {
  const { supabase } = useFamily();
  const [locked, setLocked] = useState<boolean | null>(null);
  useEffect(() => {
    supabase
      .from("private_boards")
      .select("id", { count: "exact", head: true })
      .eq("kind", "portfolio")
      .eq("locked", true)
      .then(({ count }) => setLocked((count ?? 0) > 0));
  }, [supabase]);
  if (locked === null) return null;
  return (
    <PinGate locked={locked}>
      <PortfolioSpace />
    </PinGate>
  );
}

function useMoney() {
  const { locale } = useFamily();
  return useMemo(() => {
    const tag = BCP47[locale];
    const whole = new Intl.NumberFormat(tag, { style: "currency", currency: BASE_CURRENCY, maximumFractionDigits: 0 });
    const pct = new Intl.NumberFormat(tag, { style: "percent", maximumFractionDigits: 1, signDisplay: "exceptZero" });
    const num = new Intl.NumberFormat(tag, { maximumFractionDigits: 4 });
    return {
      money: (v: number) => whole.format(v),
      signed: (v: number) => (v > 0.5 ? "+" : "") + whole.format(v),
      pct: (v: number) => pct.format(v),
      num: (v: number) => num.format(v),
      price: (v: number, currency: string) => new Intl.NumberFormat(tag, { style: "currency", currency, maximumFractionDigits: 2 }).format(v),
    };
  }, [locale]);
}

function PortfolioSpace() {
  const { supabase, t } = useFamily();
  const toast = useToast();
  const fmt = useMoney();
  const [txs, setTxs] = useState<PortfolioTx[] | null>(null);
  const [prices, setPrices] = useState<PortfolioPrice[]>([]);
  const [tab, setTab] = useState<Tab>("holdings");
  const [trade, setTrade] = useState<Draft | null>(null);
  const [openSymbol, setOpenSymbol] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [a, b] = await Promise.all([
      supabase.from("portfolio_transactions").select("*").order("traded_on", { ascending: false }).order("created_at", { ascending: false }),
      supabase.from("portfolio_prices").select("id, symbol, price_on, price, currency, fx").order("price_on"),
    ]);
    setTxs((a.data ?? []) as PortfolioTx[]);
    setPrices((b.data ?? []) as PortfolioPrice[]);
  }, [supabase]);

  useEffect(() => {
    load();
  }, [load]);

  const sum = useMemo(() => summarize(txs ?? [], prices), [txs, prices]);
  const open = openSymbol ? [...sum.holdings, ...sum.closed].find((h) => h.symbol === openSymbol) ?? null : null;
  const symbols = useMemo(() => [...sum.holdings, ...sum.closed].map((h) => ({ symbol: h.symbol, name: h.name })), [sum]);

  async function removeTx(tx: PortfolioTx) {
    await supabase.from("portfolio_transactions").delete().eq("id", tx.id);
    setTrade(null);
    load();
    toast(t("Transaction deleted"), async () => {
      await supabase.from("portfolio_transactions").insert(tx);
      load();
    });
  }

  const empty = txs !== null && txs.length === 0;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        module="portfolio"
        back="/me"
        title={t("Portfolio")}
        action={<button className="btn" onClick={() => setTrade(blankDraft("buy"))}>+ {t("Trade")}</button>}
      />

      {txs && !empty && (
        <section className="card flex flex-col gap-1">
          <span className="eyebrow">{t("Value")}</span>
          <span className="text-3xl font-bold tabular-nums">{sum.unpriced.length ? "≈ " : ""}{fmt.money(sum.value)}</span>
          <span className={`text-sm tabular-nums ${sum.totalReturn < 0 ? "text-danger" : ""}`}>
            {fmt.signed(sum.totalReturn)} {t("total return")}
            {sum.cost > 0 && sum.unpriced.length === 0 && <> · {fmt.pct(sum.unrealized / sum.cost)} {t("on what I hold")}</>}
          </span>
          <span className="text-xs text-muted">
            {sum.lastPriceOn && t("Prices as of {date}", { date: fmtDate(sum.lastPriceOn, { day: "numeric", month: "short" }) })}
            {sum.unpriced.length > 0 && <> · {t("No price yet for {list}: counted at cost.", { list: sum.unpriced.join(", ") })}</>}
          </span>
        </section>
      )}

      {empty && (
        <section className="card flex flex-col gap-2 text-sm">
          <p className="font-semibold">{t("Your portfolio, in your own database.")}</p>
          <p className="text-muted">
            {t("Log a buy here, or ask Hem through Claude: “I bought 10 Investor B at 285 kr”, or give Claude your broker's transaction export and it files every line. Hem can also update the prices.")}
          </p>
        </section>
      )}

      {!empty && (
        <div className="grid grid-cols-3 rounded-full bg-accent-soft p-1 text-sm">
          {(["holdings", "evolution", "transactions"] as const).map((x) => (
            <button key={x} onClick={() => setTab(x)} className={`min-h-9 truncate rounded-full px-1 ${tab === x ? "bg-[var(--pill)] font-semibold shadow-sm" : "text-muted"}`}>
              {x === "holdings" ? t("Holdings") : x === "evolution" ? t("Evolution") : t("Transactions")}
            </button>
          ))}
        </div>
      )}

      {txs && !empty && tab === "holdings" && <Holdings sum={sum} onOpen={(h) => setOpenSymbol(h.symbol)} />}
      {txs && !empty && tab === "evolution" && <Evolution txs={txs} prices={prices} dividends={sum.dividends} realized={sum.realized} />}
      {txs && !empty && tab === "transactions" && <TxList txs={txs} onOpen={(tx) => setTrade(draftOf(tx))} />}

      <Sheet open={!!trade} onClose={() => setTrade(null)} title={trade?.id ? t("Edit transaction") : t("New transaction")}>
        {trade && (
          <TradeForm
            draft={trade}
            symbols={symbols}
            held={(s) => sum.holdings.find((h) => h.symbol === normSymbol(s))?.quantity ?? 0}
            onSaved={() => {
              setTrade(null);
              load();
            }}
            onDelete={trade.id ? () => removeTx((txs ?? []).find((x) => x.id === trade.id)!) : undefined}
          />
        )}
      </Sheet>

      <Sheet open={!!open} onClose={() => setOpenSymbol(null)} title={open ? open.name || open.symbol : ""}>
        {open && (
          <HoldingSheet
            key={open.symbol}
            h={open}
            txs={(txs ?? []).filter((x) => x.symbol && normSymbol(x.symbol) === open.symbol)}
            prices={prices.filter((p) => normSymbol(p.symbol) === open.symbol)}
            onChanged={load}
            onTrade={(kind) => {
              setOpenSymbol(null);
              setTrade({ ...blankDraft(kind), symbol: open.symbol, name: open.name ?? "", currency: open.price?.currency ?? BASE_CURRENCY });
            }}
            onOpenTx={(tx) => {
              setOpenSymbol(null);
              setTrade(draftOf(tx));
            }}
          />
        )}
      </Sheet>
    </div>
  );
}

function Holdings({ sum, onOpen }: { sum: ReturnType<typeof summarize>; onOpen: (h: Holding) => void }) {
  const { t } = useFamily();
  const fmt = useMoney();
  const [showClosed, setShowClosed] = useState(false);
  return (
    <div className="flex flex-col gap-3">
      <ul className="grid gap-2">
        {sum.holdings.map((h) => (
          <li key={h.symbol}>
            <button className="card flex w-full items-center gap-3 text-left" onClick={() => onOpen(h)}>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold">{h.name || h.symbol}</span>
                <span className="block truncate text-sm text-muted tabular-nums">
                  {fmt.num(h.quantity)} × {h.price ? fmt.price(h.price.price, h.price.currency) : t("no price")}
                  {h.weight !== null && <> · {fmt.pct(h.weight).replace("+", "")}</>}
                </span>
              </span>
              <span className="shrink-0 text-right tabular-nums">
                <span className="block font-semibold">{fmt.money(h.value ?? h.cost)}</span>
                <span className={`block text-sm ${h.gain !== null && h.gain < 0 ? "text-danger" : "text-muted"}`}>
                  {h.gainPct !== null ? fmt.pct(h.gainPct) : "—"}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      <dl className="card grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
        <Stat label={t("Invested (still held)")} value={fmt.money(sum.cost)} />
        <Stat label={t("Unrealised gain")} value={fmt.signed(sum.unrealized)} bad={sum.unrealized < 0} />
        <Stat label={t("Realised gain")} value={fmt.signed(sum.realized)} bad={sum.realized < 0} />
        <Stat label={t("Dividends")} value={fmt.money(sum.dividends)} />
        {sum.fees > 0 && <Stat label={t("Fees")} value={fmt.money(sum.fees)} />}
        {sum.cash !== null && <Stat label={t("Cash")} value={fmt.money(sum.cash)} />}
      </dl>
      {sum.closed.length > 0 && (
        <button className="self-start text-sm text-muted" onClick={() => setShowClosed(!showClosed)}>
          {showClosed ? "▾" : "▸"} {t("Sold ({n})", { n: sum.closed.length })}
        </button>
      )}
      {showClosed && (
        <ul className="grid gap-2">
          {sum.closed.map((h) => (
            <li key={h.symbol}>
              <button className="card flex w-full items-center justify-between gap-3 text-left text-sm" onClick={() => onOpen(h)}>
                <span className="truncate">{h.name || h.symbol}</span>
                <span className={`tabular-nums ${h.realized < 0 ? "text-danger" : "text-muted"}`}>{fmt.signed(h.realized + h.dividends)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Stat({ label, value, bad }: { label: string; value: string; bad?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="truncate text-muted">{label}</dt>
      <dd className={`font-semibold tabular-nums ${bad ? "text-danger" : ""}`}>{value}</dd>
    </div>
  );
}

const PERIODS: { id: Period; label: string }[] = [
  { id: "1m", label: "1M" },
  { id: "3m", label: "3M" },
  { id: "ytd", label: "YTD" },
  { id: "1y", label: "1Y" },
  { id: "all", label: "All" },
];

function periodStart(p: Period, today: string) {
  if (p === "all") return null;
  if (p === "ytd") return `${today.slice(0, 4)}-01-01`;
  const d = new Date(`${today}T12:00:00`);
  d.setMonth(d.getMonth() - (p === "1m" ? 1 : p === "3m" ? 3 : 12));
  return d.toLocaleDateString("sv");
}

function Evolution({ txs, prices, dividends, realized }: { txs: PortfolioTx[]; prices: PortfolioPrice[]; dividends: number; realized: number }) {
  const { t } = useFamily();
  const fmt = useMoney();
  const [period, setPeriod] = useState<Period>("1y");
  const today = todayKey();
  const all = useMemo(() => evolution(txs, prices, today), [txs, prices, today]);
  const points = since(all, periodStart(period, today));
  const change = periodChange(points);
  const byYear = useMemo(() => {
    const m = new Map<string, number>();
    for (const x of txs) if (x.kind === "dividend") m.set(x.traded_on.slice(0, 4), (m.get(x.traded_on.slice(0, 4)) ?? 0) + Number(x.amount));
    return [...m.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  }, [txs]);
  const quotes = new Set(prices.map((p) => p.price_on)).size;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex gap-2 overflow-x-auto text-sm">
        {PERIODS.map((p) => (
          <button key={p.id} onClick={() => setPeriod(p.id)} className={`chip-toggle ${period === p.id ? "chip-on" : ""}`}>
            {p.id === "all" ? t("All") : p.label}
          </button>
        ))}
      </div>
      <section className="card flex flex-col gap-2">
        {change && (
          <p className="text-sm">
            <span className={`font-semibold tabular-nums ${change.change < 0 ? "text-danger" : ""}`}>{fmt.signed(change.change)}</span>
            {change.pct !== null && <span className="text-muted tabular-nums"> ({fmt.pct(change.pct)})</span>}
            <span className="text-muted"> {t("over the period, new money left out")}</span>
          </p>
        )}
        <Chart points={points} />
        <div className="flex gap-4 text-xs text-muted">
          <span className="flex items-center gap-1.5"><span className="h-0.5 w-4 rounded bg-[var(--chart-value)]" />{t("Value")}</span>
          <span className="flex items-center gap-1.5"><span className="w-4 border-t-2 border-dashed border-muted" />{t("Invested")}</span>
        </div>
        {quotes < 3 && <p className="text-xs text-muted">{t("The line fills in as prices are logged: ask Hem to update them, e.g. every week.")}</p>}
      </section>
      <dl className="card grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
        <Stat label={t("Realised gain")} value={fmt.signed(realized)} bad={realized < 0} />
        <Stat label={t("Dividends")} value={fmt.money(dividends)} />
        {byYear.map(([y, v]) => (
          <Stat key={y} label={t("Dividends {year}", { year: y })} value={fmt.money(v)} />
        ))}
      </dl>
    </div>
  );
}

// Value (solid) against what it cost (dashed), with a crosshair to read a day.
function Chart({ points }: { points: EvolutionPoint[] }) {
  const { t } = useFamily();
  const fmt = useMoney();
  const ref = useRef<SVGSVGElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const W = 320;
  const H = 160;
  const PAD = { l: 4, r: 4, t: 10, b: 18 };
  if (points.length < 2) return <p className="py-8 text-center text-sm text-muted">{t("Not enough history for this period yet.")}</p>;
  const t0 = Date.parse(points[0].date);
  const t1 = Date.parse(points[points.length - 1].date);
  const vals = points.flatMap((p) => [p.value, p.cost]);
  let lo = Math.min(...vals);
  let hi = Math.max(...vals);
  const pad = (hi - lo) * 0.08 || hi * 0.05 || 1;
  lo -= pad;
  hi += pad;
  const x = (d: string) => PAD.l + ((Date.parse(d) - t0) / (t1 - t0 || 1)) * (W - PAD.l - PAD.r);
  const y = (v: number) => PAD.t + (1 - (v - lo) / (hi - lo)) * (H - PAD.t - PAD.b);
  const path = (k: "value" | "cost") => points.map((p, i) => `${i ? "L" : "M"}${x(p.date).toFixed(1)},${y(p[k]).toFixed(1)}`).join("");
  const h = hover !== null ? points[hover] : null;

  function move(e: React.PointerEvent) {
    const box = ref.current?.getBoundingClientRect();
    if (!box) return;
    const px = ((e.clientX - box.left) / box.width) * W;
    let best = 0;
    for (let i = 1; i < points.length; i++) if (Math.abs(x(points[i].date) - px) < Math.abs(x(points[best].date) - px)) best = i;
    setHover(best);
  }

  return (
    <div className="relative">
      <svg
        ref={ref}
        viewBox={`0 0 ${W} ${H}`}
        className="h-44 w-full touch-none select-none"
        onPointerMove={move}
        onPointerDown={move}
        onPointerLeave={() => setHover(null)}
        role="img"
        aria-label={t("Value of the portfolio over time")}
      >
        <line x1={PAD.l} x2={W - PAD.r} y1={H - PAD.b} y2={H - PAD.b} stroke="var(--border)" strokeWidth={1} />
        <path d={path("cost")} fill="none" stroke="var(--muted)" strokeWidth={1.5} strokeDasharray="4 3" vectorEffect="non-scaling-stroke" />
        <path d={path("value")} fill="none" stroke="var(--chart-value)" strokeWidth={2} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        <text x={PAD.l} y={H - 4} fontSize={9} fill="var(--muted)">{fmtDate(points[0].date, { month: "short", year: "2-digit" })}</text>
        <text x={W - PAD.r} y={H - 4} fontSize={9} fill="var(--muted)" textAnchor="end">{fmtDate(points[points.length - 1].date, { day: "numeric", month: "short" })}</text>
        {h && (
          <>
            <line x1={x(h.date)} x2={x(h.date)} y1={PAD.t} y2={H - PAD.b} stroke="var(--muted)" strokeWidth={1} />
            <circle cx={x(h.date)} cy={y(h.value)} r={4} fill="var(--chart-value)" stroke="var(--surface)" strokeWidth={2} />
          </>
        )}
      </svg>
      {h && (
        <div
          className="pointer-events-none absolute top-0 rounded-xl bg-surface px-2.5 py-1.5 text-xs shadow-md"
          style={{ left: `${Math.min(Math.max((x(h.date) / W) * 100, 18), 82)}%`, transform: "translateX(-50%)" }}
        >
          <div className="text-muted">{fmtDate(h.date, { day: "numeric", month: "short", year: "numeric" })}</div>
          <div className="font-semibold tabular-nums">{fmt.money(h.value)}</div>
          <div className="text-muted tabular-nums">{t("Invested")} {fmt.money(h.cost)}</div>
        </div>
      )}
    </div>
  );
}

function TxList({ txs, onOpen }: { txs: PortfolioTx[]; onOpen: (tx: PortfolioTx) => void }) {
  const { t } = useFamily();
  const fmt = useMoney();
  const [kind, setKind] = useState<"all" | "trades" | "dividend" | "cash">("all");
  const shown = txs.filter((x) =>
    kind === "all" ? true : kind === "trades" ? x.kind === "buy" || x.kind === "sell" : kind === "dividend" ? x.kind === "dividend" : !x.symbol,
  );
  const months = new Map<string, PortfolioTx[]>();
  for (const x of shown) months.set(x.traded_on.slice(0, 7), [...(months.get(x.traded_on.slice(0, 7)) ?? []), x]);
  const label = (k: TxKind) => t(TX_KINDS.find((x) => x.id === k)!.label);
  return (
    <div className="flex flex-col gap-3">
      <div className="flex gap-2 overflow-x-auto text-sm">
        {(["all", "trades", "dividend", "cash"] as const).map((k) => (
          <button key={k} onClick={() => setKind(k)} className={`chip-toggle ${kind === k ? "chip-on" : ""}`}>
            {k === "all" ? t("All") : k === "trades" ? t("Buys & sells") : k === "dividend" ? t("Dividends") : t("Cash")}
          </button>
        ))}
      </div>
      {[...months.entries()].map(([m, rows]) => (
        <section key={m} className="flex flex-col gap-1.5">
          <h3 className="eyebrow">{fmtDate(`${m}-01`, { month: "long", year: "numeric" })}</h3>
          <ul className="card grid gap-0 p-0">
            {rows.map((x) => (
              <li key={x.id} className="border-b border-border last:border-0">
                <button className="flex w-full items-center gap-3 px-4 py-3 text-left" onClick={() => onOpen(x)}>
                  <span className="w-9 shrink-0 text-sm tabular-nums text-muted">{fmtDate(x.traded_on, { day: "numeric" })}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{x.name || x.symbol || label(x.kind)}</span>
                    <span className="block truncate text-sm text-muted tabular-nums">
                      {label(x.kind)}
                      {x.quantity !== null && <> · {fmt.num(Number(x.quantity))}{x.price !== null && <> × {fmt.price(Number(x.price), x.currency)}</>}</>}
                      {x.account && <> · {x.account}</>}
                    </span>
                  </span>
                  <span className="shrink-0 tabular-nums">
                    {x.kind === "buy" || x.kind === "withdrawal" || x.kind === "fee" ? "−" : "+"}
                    {fmt.money(Number(x.amount))}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {shown.length === 0 && <p className="card text-sm text-muted">{t("Nothing here yet.")}</p>}
    </div>
  );
}

function HoldingSheet({
  h,
  txs,
  prices,
  onChanged,
  onTrade,
  onOpenTx,
}: {
  h: Holding;
  txs: PortfolioTx[];
  prices: PortfolioPrice[];
  onChanged: () => void;
  onTrade: (kind: TxKind) => void;
  onOpenTx: (tx: PortfolioTx) => void;
}) {
  const { supabase, t } = useFamily();
  const fmt = useMoney();
  const last = h.price;
  const [price, setPrice] = useState("");
  const [currency, setCurrency] = useState(last?.currency ?? BASE_CURRENCY);
  const [fx, setFx] = useState(last && last.currency !== BASE_CURRENCY ? String(last.fx) : "");
  const [on, setOn] = useState(todayKey());

  async function savePrice(e: React.FormEvent) {
    e.preventDefault();
    const p = Number(price.replace(",", "."));
    if (!(p >= 0)) return;
    const cur = currency.trim().toUpperCase() || BASE_CURRENCY;
    const rate = cur === BASE_CURRENCY ? 1 : Number(fx.replace(",", ".")) || 1;
    await supabase
      .from("portfolio_prices")
      .upsert({ symbol: h.symbol, price_on: on, price: p, currency: cur, fx: rate }, { onConflict: "profile_id,symbol,price_on" });
    setPrice("");
    onChanged();
  }

  return (
    <div className="flex flex-col gap-4">
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
        {h.quantity > 0 && (
          <>
            <Stat label={t("Shares")} value={fmt.num(h.quantity)} />
            <Stat label={t("Value")} value={h.value !== null ? fmt.money(h.value) : "—"} />
            <Stat label={t("Average cost")} value={fmt.money(h.avgCost)} />
            <Stat label={t("Unrealised gain")} value={h.gain !== null ? `${fmt.signed(h.gain)} (${fmt.pct(h.gainPct ?? 0)})` : "—"} bad={(h.gain ?? 0) < 0} />
          </>
        )}
        <Stat label={t("Realised gain")} value={fmt.signed(h.realized)} bad={h.realized < 0} />
        <Stat label={t("Dividends")} value={fmt.money(h.dividends)} />
      </dl>

      <div className="grid grid-cols-3 gap-2">
        <button className="btn-ghost" onClick={() => onTrade("buy")}>{t("Buy")}</button>
        <button className="btn-ghost" onClick={() => onTrade("sell")} disabled={h.quantity <= 0}>{t("Sell")}</button>
        <button className="btn-ghost" onClick={() => onTrade("dividend")}>{t("Dividend")}</button>
      </div>

      {h.quantity > 0 && (
        <form onSubmit={savePrice} className="flex flex-col gap-2">
          <h3 className="h2">{t("Price")}</h3>
          <p className="text-sm text-muted">
            {last
              ? t("Last price {price} on {date}.", { price: fmt.price(last.price, last.currency), date: fmtDate(last.price_on, { day: "numeric", month: "short", year: "numeric" }) })
              : t("No price yet.")}{" "}
            {t("Hem can keep it up to date through Claude.")}
          </p>
          <div className="flex gap-2">
            <input className="input flex-1" inputMode="decimal" placeholder={t("Price")} value={price} onChange={(e) => setPrice(e.target.value)} required />
            <input className="input w-20 uppercase" value={currency} onChange={(e) => setCurrency(e.target.value)} maxLength={3} aria-label={t("Currency")} />
          </div>
          {currency.trim().toUpperCase() !== BASE_CURRENCY && (
            <input className="input" inputMode="decimal" placeholder={t("Exchange rate to {base}", { base: BASE_CURRENCY })} value={fx} onChange={(e) => setFx(e.target.value)} required />
          )}
          <div className="flex gap-2">
            <input className="input flex-1" type="date" value={on} max={todayKey()} onChange={(e) => setOn(e.target.value)} />
            <button className="btn">{t("Save")}</button>
          </div>
          {prices.length > 1 && <p className="text-xs text-muted">{t("{n} prices logged.", { n: prices.length })}</p>}
        </form>
      )}

      <div className="flex flex-col gap-1">
        <h3 className="h2">{t("Transactions")}</h3>
        <ul className="grid">
          {sortTx(txs).reverse().map((x) => (
            <li key={x.id} className="border-b border-border last:border-0">
              <button className="flex w-full items-center justify-between gap-3 py-2.5 text-left text-sm" onClick={() => onOpenTx(x)}>
                <span>
                  {fmtDate(x.traded_on, { day: "numeric", month: "short", year: "numeric" })} · {t(TX_KINDS.find((k) => k.id === x.kind)!.label)}
                  {x.quantity !== null && <> · {fmt.num(Number(x.quantity))}</>}
                </span>
                <span className="tabular-nums">{fmt.money(Number(x.amount))}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

type Draft = {
  id?: string;
  kind: TxKind;
  traded_on: string;
  symbol: string;
  name: string;
  quantity: string;
  price: string;
  currency: string;
  fee: string;
  amount: string;
  account: string;
  note: string;
};

const blankDraft = (kind: TxKind): Draft => ({
  kind,
  traded_on: todayKey(),
  symbol: "",
  name: "",
  quantity: "",
  price: "",
  currency: BASE_CURRENCY,
  fee: "",
  amount: "",
  account: "",
  note: "",
});

const draftOf = (x: PortfolioTx): Draft => ({
  id: x.id,
  kind: x.kind,
  traded_on: x.traded_on,
  symbol: x.symbol ?? "",
  name: x.name ?? "",
  quantity: x.quantity === null ? "" : String(x.quantity),
  price: x.price === null ? "" : String(x.price),
  currency: x.currency,
  fee: x.fee ? String(x.fee) : "",
  amount: String(x.amount),
  account: x.account ?? "",
  note: x.note ?? "",
});

const num = (s: string) => (s.trim() === "" ? null : Number(s.replace(/\s/g, "").replace(",", ".")));

// Buy / sell / dividend / cash. For a trade in kronor the amount is worked
// out (shares × price ± fee) unless typed; in another currency it is what
// the account was actually charged or credited, in kronor.
function TradeForm({
  draft,
  symbols,
  held,
  onSaved,
  onDelete,
}: {
  draft: Draft;
  symbols: { symbol: string; name: string | null }[];
  held: (symbol: string) => number;
  onSaved: () => void;
  onDelete?: () => void;
}) {
  const { supabase, t } = useFamily();
  const fmt = useMoney();
  const [d, setD] = useState<Draft>(draft);
  const [error, setError] = useState<string | null>(null);
  const trade = d.kind === "buy" || d.kind === "sell";
  const withSymbol = trade || d.kind === "dividend";
  const q = num(d.quantity);
  const p = num(d.price);
  const fee = num(d.fee) ?? 0;
  const local = d.currency.trim().toUpperCase() === BASE_CURRENCY;
  const auto = trade && local && q !== null && p !== null ? q * p + (d.kind === "buy" ? fee : -fee) : null;
  const amount = num(d.amount) ?? auto;

  function pickSymbol(v: string) {
    const known = symbols.find((s) => s.symbol === normSymbol(v));
    setD({ ...d, symbol: v, name: known?.name && !d.name ? known.name : d.name });
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (withSymbol && !d.symbol.trim()) return setError(t("Which share?"));
    if (trade && !(q !== null && q > 0)) return setError(t("How many shares?"));
    if (amount === null || !(amount >= 0)) return setError(t("What amount, in {base}?", { base: BASE_CURRENCY }));
    if (d.kind === "sell" && !d.id && q! > held(d.symbol) + 1e-9) return setError(t("You only hold {n} of these.", { n: fmt.num(held(d.symbol)) }));
    const row = {
      kind: d.kind,
      traded_on: d.traded_on,
      symbol: withSymbol ? normSymbol(d.symbol) : null,
      name: withSymbol ? d.name.trim() || null : null,
      quantity: trade ? q : null,
      price: trade ? p : null,
      currency: d.currency.trim().toUpperCase() || BASE_CURRENCY,
      fee: trade ? fee : 0,
      amount: Math.round(amount * 100) / 100,
      account: d.account.trim() || null,
      note: d.note.trim() || null,
    };
    const { error: err } = d.id
      ? await supabase.from("portfolio_transactions").update(row).eq("id", d.id)
      : await supabase.from("portfolio_transactions").insert(row);
    if (err) return setError(err.message);
    onSaved();
  }

  return (
    <form onSubmit={save} className="flex flex-col gap-3">
      <div className="grid grid-cols-2 rounded-full bg-accent-soft p-1 text-sm">
        {(["buy", "sell"] as const).map((k) => (
          <button type="button" key={k} onClick={() => setD({ ...d, kind: k })} className={`min-h-9 rounded-full ${d.kind === k ? "bg-[var(--pill)] font-semibold shadow-sm" : "text-muted"}`}>
            {t(TX_KINDS.find((x) => x.id === k)!.label)}
          </button>
        ))}
      </div>
      <div className="flex gap-2 overflow-x-auto text-sm">
        {TX_KINDS.filter((k) => k.id !== "buy" && k.id !== "sell").map((k) => (
          <button type="button" key={k.id} onClick={() => setD({ ...d, kind: k.id })} className={`chip-toggle ${d.kind === k.id ? "chip-on" : ""}`}>
            {t(k.label)}
          </button>
        ))}
      </div>
      <input className="input" type="date" value={d.traded_on} max={todayKey()} onChange={(e) => setD({ ...d, traded_on: e.target.value })} required aria-label={t("Date")} />
      {withSymbol && (
        <div className="grid grid-cols-[2fr_3fr] gap-2">
          <input className="input uppercase" list="portfolio-symbols" placeholder={t("Ticker")} value={d.symbol} onChange={(e) => pickSymbol(e.target.value)} autoFocus={!d.id} />
          <input className="input" placeholder={t("Name (optional)")} value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} />
          <datalist id="portfolio-symbols">
            {symbols.map((s) => (
              <option key={s.symbol} value={s.symbol}>{s.name ?? ""}</option>
            ))}
          </datalist>
        </div>
      )}
      {trade && (
        <>
          <div className="grid grid-cols-[1fr_1fr_5rem] gap-2">
            <input className="input" inputMode="decimal" placeholder={t("Shares")} value={d.quantity} onChange={(e) => setD({ ...d, quantity: e.target.value })} />
            <input className="input" inputMode="decimal" placeholder={t("Price")} value={d.price} onChange={(e) => setD({ ...d, price: e.target.value })} />
            <input className="input uppercase" value={d.currency} onChange={(e) => setD({ ...d, currency: e.target.value })} maxLength={3} aria-label={t("Currency")} />
          </div>
          <input className="input" inputMode="decimal" placeholder={t("Fee (courtage), {base}", { base: BASE_CURRENCY })} value={d.fee} onChange={(e) => setD({ ...d, fee: e.target.value })} />
        </>
      )}
      <label className="flex flex-col">
        <span className="label">
          {d.kind === "buy" ? t("Paid, fee included ({base})", { base: BASE_CURRENCY }) : d.kind === "sell" ? t("Received, after the fee ({base})", { base: BASE_CURRENCY }) : t("Amount ({base})", { base: BASE_CURRENCY })}
        </span>
        <input className="input" inputMode="decimal" placeholder={auto !== null ? fmt.num(Math.round(auto * 100) / 100) : ""} value={d.amount} onChange={(e) => setD({ ...d, amount: e.target.value })} />
      </label>
      <div className="grid grid-cols-2 gap-2">
        <input className="input" placeholder={t("Account (ISK, KF…)")} value={d.account} onChange={(e) => setD({ ...d, account: e.target.value })} />
        <input className="input" placeholder={t("Note")} value={d.note} onChange={(e) => setD({ ...d, note: e.target.value })} />
      </div>
      {error && <p className="text-sm text-danger">{error}</p>}
      <div className="flex items-center gap-2">
        <button className="btn flex-1">{t("Save")}</button>
        {onDelete && (
          <button type="button" className="btn-ghost text-danger" onClick={onDelete}>
            {t("Delete")}
          </button>
        )}
      </div>
    </form>
  );
}
