import { simTimeToIso } from "@acs/astro";
import { useEffect, useMemo, useState } from "react";
import { activityBand, activityPhrase } from "./activity";
import { BarChart, ChartFrame, DepthChart, LineChart, Sparkline } from "./charts";
import { COMMODITIES, commodityLabel, formatCredits } from "./control";
import { FullPanel } from "./FullPanel";
import { bodyLabel } from "./format";
import { displayColor } from "./shipShape";

interface LeaderRow {
  id: string;
  name: string;
  credits: number;
  population: number;
  ships: number;
  facilities: number;
  color?: string;
  lastActiveMs: number | null;
}

interface CorpHistoryPoint {
  simTime: number;
  corpId: string;
  credits: number;
  netWorth: number;
}

interface MarketCommodity {
  commodity: string;
  referencePrice: number;
  midPrice: number | null;
  exchangeStock: number;
  bestBid: number | null;
  bestAsk: number | null;
  spread: number | null;
  bidDepth: number;
  askDepth: number;
}

interface MarketSummary {
  bodyId: string;
  name: string;
  localExchange: { name: string; active: boolean; purse: number };
  commodities: MarketCommodity[];
}

interface MarketsPayload {
  simTime: number;
  fee: number;
  markets: MarketSummary[];
}

interface HistoryPoint {
  simTime: number;
  iso?: string;
  midPrice: number;
  exchangeStock: number;
}

interface BookLevel {
  price: number;
  qty: number;
}

interface BodyRow {
  id: string;
  name: string;
  kind: string;
  parentId: string | null;
  facilitySites?: { cap?: number; occupied?: number };
}

function usePoll<T>(url: string | null, parse: (body: unknown) => T | null, deps: readonly unknown[]): { data: T | null; error: string | null } {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!url) return;
    let cancel = false;
    const load = async () => {
      try {
        const res = await fetch(url);
        const body: unknown = await res.json().catch(() => null);
        if (cancel) return;
        const next = res.ok ? parse(body) : null;
        if (!next) {
          setError("Could not load this view.");
          return;
        }
        setData(next);
        setError(null);
      } catch {
        if (!cancel) setError("Could not load this view.");
      }
    };
    void load();
    const timer = setInterval(() => void load(), 5000);
    return () => {
      cancel = true;
      clearInterval(timer);
    };
    // The caller passes a fresh parser; the url and deps decide when to resubscribe.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, ...deps]);
  return { data, error };
}

export function CorporationsOverview(props: { rows: LeaderRow[]; now: number; esc: boolean; onClose: () => void; onOpen: (id: string) => void }) {
  const history = usePoll(
    "/api/history/corporations?limit=5000",
    (body) => {
      const points = (body as { points?: CorpHistoryPoint[] } | null)?.points;
      return Array.isArray(points) ? points : null;
    },
    [],
  );
  const series = useMemo(() => {
    const grouped = new Map<string, number[]>();
    for (const point of history.data ?? []) {
      const list = grouped.get(point.corpId) ?? [];
      list.push(point.netWorth);
      grouped.set(point.corpId, list);
    }
    return grouped;
  }, [history.data]);
  const rows = [...props.rows].sort((a, b) => b.credits - a.credits || a.name.localeCompare(b.name));
  return (
    <FullPanel
      title="Corporations"
      kicker="Leaderboard"
      lede={`${rows.length} ${rows.length === 1 ? "corporation" : "corporations"}. Credits are live. The line is marked-to-mid net worth, sampled once a sim day.`}
      esc={props.esc}
      onClose={props.onClose}
    >
      {history.error && <p className="warn">{history.error}</p>}
      {rows.length === 0 && <p className="muted">No corporations yet.</p>}
      {rows.length > 0 && (
        <table className="summary-table">
          <thead>
            <tr>
              <th>Corporation</th>
              <th>Credits</th>
              <th>Net worth</th>
              <th>People</th>
              <th>Ships</th>
              <th>Plants</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const band = activityBand(row.lastActiveMs, props.now);
              const worth = series.get(row.id);
              return (
                <tr key={row.id}>
                  <td>
                    <button type="button" className="rowbtn namebtn" data-corp-id={row.id} onClick={() => props.onOpen(row.id)}>
                      <span className="swatch" style={{ background: displayColor(row.color) }} />
                      <span className={`dot ${band}`} title={activityPhrase(row.lastActiveMs, props.now)} />
                      <span>{row.name}</span>
                    </button>
                  </td>
                  <td className="num">{formatCredits(row.credits)}</td>
                  <td>{worth && worth.length > 0 ? <Sparkline values={worth} title={`${row.name} net worth`} /> : <span className="muted">—</span>}</td>
                  <td className="num">{row.population}</td>
                  <td className="num">{row.ships}</td>
                  <td className="num">{row.facilities}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </FullPanel>
  );
}

function isMarkets(body: unknown): MarketsPayload | null {
  const record = body as MarketsPayload | null;
  if (!record || !Array.isArray(record.markets) || typeof record.fee !== "number") return null;
  return record;
}

function isHistory(body: unknown): HistoryPoint[] | null {
  const points = (body as { points?: HistoryPoint[] } | null)?.points;
  return Array.isArray(points) ? points : null;
}

export function MarketsOverview(props: { esc: boolean; onClose: () => void }) {
  const [commodity, setCommodity] = useState("water_ice");
  const [bodyId, setBodyId] = useState("earth");
  const overview = usePoll("/api/markets", isMarkets, []);
  const history = usePoll(
    `/api/history/markets?bodyId=${encodeURIComponent(bodyId)}&commodity=${encodeURIComponent(commodity)}&limit=400`,
    isHistory,
    [bodyId, commodity],
  );
  const book = usePoll(
    `/api/markets/${encodeURIComponent(bodyId)}`,
    (body) => {
      const record = body as { commodities?: Record<string, { bids?: BookLevel[]; asks?: BookLevel[] }> } | null;
      const row = record?.commodities?.[commodity];
      if (!row) return null;
      return { bids: Array.isArray(row.bids) ? row.bids : [], asks: Array.isArray(row.asks) ? row.asks : [] };
    },
    [bodyId, commodity],
  );
  const markets = overview.data?.markets ?? [];
  const selected = markets.find((market) => market.bodyId === bodyId) ?? markets[0];
  const quote = (market: MarketSummary) => market.commodities.find((row) => row.commodity === commodity);
  return (
    <FullPanel
      title="Markets"
      kicker="Local exchanges"
      lede={
        overview.data
          ? `${markets.length} exchanges. Fee ${(overview.data.fee * 100).toFixed(0)}% on the buyer, destroyed. Mid, stock, and the best bid and ask.`
          : "Loading exchanges."
      }
      esc={props.esc}
      onClose={props.onClose}
    >
      {overview.error && <p className="warn">{overview.error}</p>}
      <div className="toolbar">
        <label>
          Commodity{" "}
          <select aria-label="Commodity" value={commodity} onChange={(event) => setCommodity(event.target.value)}>
            {COMMODITIES.map((id) => (
              <option key={id} value={id}>
                {commodityLabel(id)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <table className="summary-table">
        <thead>
          <tr>
            <th>Body</th>
            <th>Purse</th>
            <th>Mid</th>
            <th>Bid</th>
            <th>Ask</th>
            <th>Spread</th>
            <th>Depth</th>
          </tr>
        </thead>
        <tbody>
          {markets.map((market) => {
            const row = quote(market);
            const on = (selected?.bodyId ?? bodyId) === market.bodyId;
            return (
              <tr key={market.bodyId} className={on ? "on" : ""}>
                <td>
                  <button type="button" className="rowbtn namebtn" onClick={() => setBodyId(market.bodyId)}>
                    {market.name}
                    {!market.localExchange.active && <span className="muted"> closed</span>}
                  </button>
                </td>
                <td className="num">{formatCredits(market.localExchange.purse)}</td>
                <td className="num">{row?.midPrice == null ? "—" : formatCredits(row.midPrice)}</td>
                <td className="num">{row?.bestBid == null ? "—" : formatCredits(row.bestBid)}</td>
                <td className="num">{row?.bestAsk == null ? "—" : formatCredits(row.bestAsk)}</td>
                <td className="num">{row?.spread == null ? "—" : formatCredits(row.spread)}</td>
                <td className="num">
                  {row ? `${formatCredits(row.bidDepth)} / ${formatCredits(row.askDepth)}` : "—"}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {selected && (
        <div className="summary-grid">
          <ChartFrame title={`${selected.name} ${commodityLabel(commodity)} mid`} note="One sample each sim day.">
            <LineChart
              ariaLabel={`${selected.name} ${commodity} mid price`}
              series={[
                {
                  id: "mid",
                  label: "Mid",
                  fill: true,
                  points: (history.data ?? []).map((point) => ({ x: point.simTime, y: point.midPrice })),
                },
              ]}
              xFormat={(value) => simTimeToIso(value).slice(0, 10)}
            />
          </ChartFrame>
          <ChartFrame title={`${selected.name} mids`} note="Credits per tonne, against the reference scale.">
            <BarChart
              orientation="horizontal"
              ariaLabel={`${selected.name} commodity mids`}
              bars={selected.commodities.map((row) => ({
                id: row.commodity,
                label: commodityLabel(row.commodity),
                value: row.midPrice ?? row.referencePrice,
              }))}
            />
          </ChartFrame>
          <ChartFrame title={`${selected.name} ${commodityLabel(commodity)} depth`} note="Cumulative tonnes on the open book.">
            <DepthChart bids={book.data?.bids ?? []} asks={book.data?.asks ?? []} ariaLabel={`${selected.name} ${commodity} depth`} />
          </ChartFrame>
        </div>
      )}
    </FullPanel>
  );
}

function isBodies(body: unknown): BodyRow[] | null {
  if (Array.isArray(body)) return body as BodyRow[];
  const wrapped = (body as { bodies?: BodyRow[] } | null)?.bodies;
  return Array.isArray(wrapped) ? wrapped : null;
}

export function SystemOverview(props: { esc: boolean; onClose: () => void; onFocus: (id: string) => void }) {
  const loaded = usePoll("/api/world/bodies", isBodies, []);
  const bodies = loaded.data ?? [];
  const exchanges = bodies.filter((body) => (body.facilitySites?.cap ?? 0) > 0);
  const groups = new Map<string, BodyRow[]>();
  for (const body of bodies) {
    const list = groups.get(body.kind) ?? [];
    list.push(body);
    groups.set(body.kind, list);
  }
  return (
    <FullPanel
      title="Solar System"
      kicker="Bodies"
      lede={bodies.length > 0 ? `${bodies.length} bodies. ${exchanges.length} have a local exchange. Choose one to frame it.` : "Loading bodies."}
      esc={props.esc}
      onClose={props.onClose}
    >
      {loaded.error && <p className="warn">{loaded.error}</p>}
      {[...groups.entries()].map(([kind, rows]) => (
        <section key={kind}>
          <h3 className="kicker">
            {kind} · {rows.length}
          </h3>
          <div className="body-list">
            {rows.map((body) => {
              const cap = body.facilitySites?.cap ?? 0;
              const where = body.parentId ? bodyLabel(body.parentId) : null;
              return (
                <button key={body.id} type="button" className="rowbtn bodybtn" onClick={() => props.onFocus(body.id)}>
                  <span>
                    {body.name}
                    {where ? <span className="muted"> · {where}</span> : null}
                  </span>
                  <span className="num">{cap > 0 ? `${body.facilitySites?.occupied ?? 0}/${cap} sites` : body.kind}</span>
                </button>
              );
            })}
          </div>
        </section>
      ))}
    </FullPanel>
  );
}
