import { simTimeToIso } from "@acs/astro";
import { bodyChoiceLabel } from "./format";
import { DepotMark, KindBadge, kindOf } from "./kindBadge";
import { useEffect, useMemo, useState } from "react";
import { BarChart, ChartFrame, DepthChart, LineChart, Sparkline, type LineSeries } from "./charts";
import { commodityLabel, formatCredits } from "./control";
import { parseContracts, type FreightContract } from "./contracts";
import { FullPanel } from "./FullPanel";
import {
  OPEN_MATRIX_QUERY,
  arbitrage,
  bookCast,
  buildMatrix,
  commodityChoices,
  commodityMids,
  demandPhrase,
  formatFeePercent,
  formatPercent,
  formatTaste,
  historyPoints,
  indexHistory,
  marketBodies,
  nextMatrixSort,
  parseMarketHistory,
  parseMarketsOverview,
  parseOrderBook,
  parseTrades,
  selectMatrix,
  seriesKey,
  tradeSeries,
  tradeTape,
  type ArbitrageView,
  type BookLevel,
  type BookParticipant,
  type BookShare,
  type DemandEventView,
  type HistoryPoint,
  type MarketsSnapshot,
  type MatrixCell,
  type MatrixQuery,
  type MatrixSort,
  type OrderBook,
  type TradePrint,
} from "./markets";
import { OwnerChip, SurplusMark } from "./ownerChip";

const REFRESH_MS = 4000;
const TAPE_SHOWN = 15;
const TRADE_COLOR = "#7ec8e3";

function useLive<T>(url: string | null, parse: (body: unknown) => T | null): { data: T | null; error: string | null } {
  const [slot, setSlot] = useState<{ url: string; data: T } | null>(null);
  const [failure, setFailure] = useState<{ url: string; message: string } | null>(null);
  useEffect(() => {
    if (!url) return;
    let cancel = false;
    let pending = false;
    const load = async () => {
      if (pending || document.hidden) return;
      pending = true;
      try {
        const res = await fetch(url);
        const body: unknown = await res.json().catch(() => null);
        if (cancel) return;
        const next = res.ok ? parse(body) : null;
        if (next == null) {
          setFailure({ url, message: "Could not load this view." });
          return;
        }
        setSlot({ url, data: next });
        setFailure((current) => (current?.url === url ? null : current));
      } catch {
        if (!cancel) setFailure({ url, message: "Could not load this view." });
      } finally {
        pending = false;
      }
    };
    void load();
    const timer = window.setInterval(() => void load(), REFRESH_MS);
    const onVis = () => {
      if (!document.hidden) void load();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      cancel = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [url, parse]);
  return {
    data: url != null && slot?.url === url ? slot.data : null,
    error: url != null && failure?.url === url ? failure.message : null,
  };
}

function days(value: number): string {
  if (!Number.isFinite(value)) return "—";
  const rounded = Math.abs(value) >= 10 ? Math.round(value) : Math.round(value * 10) / 10;
  return `${rounded} d`;
}

function FreightBoard(props: { contracts: FreightContract[] | null; error: string | null; onOpenCorp: (corpId: string) => void }) {
  return (
    <section className="freight-contracts" data-freight-contracts data-contract-count={props.contracts?.length ?? 0}>
      <p className="kicker">Freight contracts</p>
      <p className="muted">Open delivery jobs. Escrow stays reserved until a ship delivers or the deadline passes.</p>
      {props.error && <p className="warn">Could not load freight contracts.</p>}
      {!props.error && props.contracts == null && <p className="muted">Loading contracts.</p>}
      {props.contracts && props.contracts.length === 0 && <p className="muted">No open freight contracts.</p>}
      {props.contracts && props.contracts.length > 0 && (
        <div className="markets-wrap">
          <table className="summary-table freight-table" aria-label="Open freight contracts">
            <thead>
              <tr>
                <th>Poster</th>
                <th>Commodity</th>
                <th>Remaining</th>
                <th>Pickup</th>
                <th>Destination</th>
                <th>Price</th>
                <th>Deadline</th>
                <th>Trip</th>
              </tr>
            </thead>
            <tbody>
              {props.contracts.map((contract) => (
                <tr key={contract.id} data-contract={contract.id}>
                  <td>
                    <button type="button" className="textbtn namebtn" onClick={() => props.onOpenCorp(contract.posterCorpId)}>
                      {contract.posterName}
                    </button>
                  </td>
                  <td>{commodityLabel(contract.commodity)}</td>
                  <td className="num">{contract.remainingTons.toLocaleString(undefined, { maximumFractionDigits: 2 })} t</td>
                  <td>{contract.fromBodyName}</td>
                  <td>{contract.toBodyName}</td>
                  <td className="num">{formatCredits(contract.creditsPerTon)} cr/t</td>
                  <td>
                    {contract.deadlineIso ? contract.deadlineIso.slice(0, 10) : "—"}
                    <span className="muted"> {days(contract.daysRemaining)} left</span>
                  </td>
                  <td className="num">{days(contract.tripDays)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function money(value: number | null): string {
  return value == null || !Number.isFinite(value) ? "—" : formatCredits(value);
}

function signed(value: number | null): string {
  if (value == null || !Number.isFinite(value)) return "—";
  if (Math.abs(value) < 5e-7) return formatCredits(0);
  const text = formatCredits(Math.abs(value));
  return value > 0 ? `+${text}` : `-${text}`;
}

function tone(value: number | null): string {
  if (value == null || !Number.isFinite(value) || Math.abs(value) < 5e-7) return "num";
  return value > 0 ? "num quote-up" : "num quote-down";
}

function dayLabel(value: number): string {
  if (!Number.isFinite(value)) return "";
  return simTimeToIso(value).slice(0, 10);
}

function sparkColor(values: readonly number[]): string {
  const first = values[0];
  const last = values[values.length - 1];
  if (first == null || last == null || last === first) return "#e6b15a";
  return last > first ? "#8fd0a6" : "#e58b7a";
}

function tradeWhen(trade: TradePrint): string {
  if (trade.iso) return trade.iso.replace("T", " ").replace(/\.\d+Z$/, " UTC");
  return String(trade.simTime);
}

function SortHeader(props: { label: string; title: string; sort: MatrixSort; query: MatrixQuery; onSort: (sort: MatrixSort) => void }) {
  const on = props.query.sort === props.sort;
  return (
    <th aria-sort={on ? (props.query.direction === "asc" ? "ascending" : "descending") : "none"}>
      <button type="button" className={on ? "sortbtn on" : "sortbtn"} title={props.title} onClick={() => props.onSort(props.sort)}>
        {props.label}
        {on ? (props.query.direction === "asc" ? " ↑" : " ↓") : ""}
      </button>
    </th>
  );
}

function FrameButton(props: { bodyId: string; name: string; label?: string; onFocus: (bodyId: string) => void }) {
  return (
    <button
      type="button"
      className="textbtn framebtn"
      data-action="frame-body"
      data-body-id={props.bodyId}
      aria-label={`Frame ${props.name}`}
      onClick={(event) => {
        event.stopPropagation();
        props.onFocus(props.bodyId);
      }}
    >
      {props.label ?? `Frame ${props.name}`}
    </button>
  );
}

function MatrixTable(props: {
  rows: MatrixCell[];
  query: MatrixQuery;
  selectedKey: string | null;
  sparkOf: (cell: MatrixCell) => number[];
  onSort: (sort: MatrixSort) => void;
  onSelect: (cell: MatrixCell) => void;
  onFocus: (bodyId: string) => void;
}) {
  const showCommodity = props.query.commodity === "all";
  return (
    <div className="markets-wrap">
      {props.rows.length === 0 ? (
        <p className="muted">No quotes match.</p>
      ) : (
        <table className="summary-table markets-table" aria-label="Cross-market commodity matrix">
          <thead>
            <tr>
              <SortHeader label="Body" title="Exchange body" sort="body" query={props.query} onSort={props.onSort} />
              {showCommodity && <SortHeader label="Commodity" title="Commodity" sort="commodity" query={props.query} onSort={props.onSort} />}
              <SortHeader label="Mid" title="Local mid price" sort="mid" query={props.query} onSort={props.onSort} />
              <th title="Reference price">Ref</th>
              <SortHeader label="Δ" title="Mid minus reference" sort="delta" query={props.query} onSort={props.onSort} />
              <SortHeader label="Δ%" title="Mid versus reference" sort="deltaPct" query={props.query} onSort={props.onSort} />
              <SortHeader label="Bid" title="Best bid" sort="bid" query={props.query} onSort={props.onSort} />
              <SortHeader label="Ask" title="Best ask" sort="ask" query={props.query} onSort={props.onSort} />
              <SortHeader label="Spread" title="Ask minus bid" sort="spread" query={props.query} onSort={props.onSort} />
              <SortHeader label="Stock" title="Exchange stock, tonnes" sort="stock" query={props.query} onSort={props.onSort} />
              <SortHeader label="Purse" title="Local exchange purse" sort="purse" query={props.query} onSort={props.onSort} />
              <th>Trend</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {props.rows.map((cell) => {
              const values = props.sparkOf(cell);
              const selected = cell.key === props.selectedKey;
              return (
                <tr
                  key={cell.key}
                  className={selected ? "on" : ""}
                  data-quote={`${cell.bodyId}:${cell.commodity}`}
                  data-selected={selected ? "true" : "false"}
                  onClick={() => props.onSelect(cell)}
                >
                  <td>
                    <button type="button" className="rowbtn namebtn" onClick={() => props.onSelect(cell)}>
                    {cell.bodyName}
                    <KindBadge kind={kindOf(cell.bodyId)} />
                    {cell.depot && <DepotMark />}
                    {!cell.active && (
                      <span className="muted" data-exchange-state="inactive">
                        {" "}
                        inactive, no sites in use
                      </span>
                    )}
                    </button>
                  </td>
                  {showCommodity && <td>{commodityLabel(cell.commodity)}</td>}
                  <td className="num">{money(cell.midPrice)}</td>
                  <td className="num">{money(cell.referencePrice)}</td>
                  <td className={tone(cell.delta)}>{signed(cell.delta)}</td>
                  <td className={tone(cell.deltaPct)}>{formatPercent(cell.deltaPct)}</td>
                  <td className="num">{money(cell.bestBid)}</td>
                  <td className="num">{money(cell.bestAsk)}</td>
                  <td className="num">{money(cell.spread)}</td>
                  <td className="num">{formatCredits(cell.exchangeStock)}</td>
                  <td className="num">{formatCredits(cell.purse)}</td>
                  <td>
                    {values.length > 0 ? (
                      <Sparkline values={values} width={104} height={28} color={sparkColor(values)} title={`${cell.bodyName} ${commodityLabel(cell.commodity)} mid`} />
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>
                  <td>
                    <FrameButton bodyId={cell.bodyId} name={cell.bodyName} label="Frame" onFocus={props.onFocus} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}

function ArbCallout(props: { view: ArbitrageView; fee: number; label: string }) {
  const { view } = props;
  const ask = view.lowestAsk?.bestAsk != null ? view.lowestAsk : null;
  const bid = view.highestBid?.bestBid != null ? view.highestBid : null;
  const widest =
    view.widest && view.widest.spread != null ? (
      <p className="muted" data-arb="widest">
        Widest book is {view.widest.bodyName} at {signed(view.widest.spread)} cr/t.
      </p>
    ) : null;
  if (!ask || !bid) {
    const waiting = !ask && !bid
      ? `Waiting on a bid and an ask for ${props.label}.`
      : ask
        ? `Lowest ask for ${props.label} is ${ask.bodyName} at ${formatCredits(ask.bestAsk ?? 0)}. No bids yet, so there is no cross-body spread.`
        : `Highest bid for ${props.label} is ${bid?.bodyName ?? "an exchange"} at ${formatCredits(bid?.bestBid ?? 0)}. No asks yet, so there is no cross-body spread.`;
    return (
      <>
        <p className="muted" data-arb="cross" data-opportunity="false">
          {waiting}
        </p>
        {widest}
      </>
    );
  }
  if (view.sameBody || !view.cross) {
    return (
      <>
        <p className="muted" data-arb="cross" data-opportunity="false">
          The highest bid and the lowest ask for {props.label} are both on {ask.bodyName}.
        </p>
        {widest}
      </>
    );
  }
  const cross = view.cross;
  const feePhrase = props.fee > 0 ? `After the ${formatFeePercent(props.fee)} buyer fee, ` : "With no buyer fee, ";
  return (
    <>
      <p className={cross.opportunity ? "arb-call arb-open" : "arb-call"} data-arb="cross" data-opportunity={cross.opportunity ? "true" : "false"}>
        Buy {props.label} on {cross.buyBodyName} at {formatCredits(cross.ask)}, sell on {cross.sellBodyName} at {formatCredits(cross.bid)}. Gross {signed(cross.gross)} cr/t ({formatPercent(cross.grossPct)}). {feePhrase}
        {signed(cross.net)} cr/t, before the haul.
      </p>
      {widest}
    </>
  );
}

function barColor(cell: MatrixCell, view: ArbitrageView): string | undefined {
  const low = view.lowestAsk?.bodyId === cell.bodyId;
  const high = view.highestBid?.bodyId === cell.bodyId;
  if (low && high) return "#e6b15a";
  if (low) return "#8fd0a6";
  if (high) return "#e58b7a";
  return undefined;
}

function Comparison(props: {
  view: ArbitrageView;
  fee: number;
  label: string;
  selectedBodyId: string | null;
  showPicker: boolean;
  choices: string[];
  focused: string;
  onFocusCommodity: (commodity: string) => void;
  onSelectBody: (bodyId: string) => void;
  onFocus: (bodyId: string) => void;
}) {
  const bars = props.view.ranked
    .filter((cell) => cell.midPrice != null)
    .map((cell) => ({
      id: cell.bodyId,
      label: cell.bodyName,
      value: cell.midPrice as number,
      color: barColor(cell, props.view),
    }));
  return (
    <section className="markets-compare" data-compare={props.view.commodity}>
      <div className="section-head">
        <h3 className="kicker">Cross-body</h3>
        {props.showPicker && (
          <label className="compare-label">
            Compare
            <select aria-label="Compared commodity" value={props.focused} onChange={(event) => props.onFocusCommodity(event.target.value)}>
              {props.choices.map((id) => (
                <option key={id} value={id}>
                  {commodityLabel(id)}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <ArbCallout view={props.view} fee={props.fee} label={props.label} />
      <ChartFrame title={`${props.label} mids`} note="Credits per tonne. Green is the lowest ask, red the highest bid.">
        <BarChart orientation="horizontal" ariaLabel={`${props.label} mids across exchanges`} valueFormat={formatCredits} bars={bars} />
      </ChartFrame>
      {props.view.ranked.length === 0 ? (
        <p className="muted">No exchange lists {props.label}.</p>
      ) : (
      <div className="arb-scroll">
        <table className="summary-table arb-table" aria-label={`${props.label} across exchanges`}>
          <thead>
            <tr>
              <th>Body</th>
              <th>Mid</th>
              <th>Δ%</th>
              <th>Bid</th>
              <th>Ask</th>
              <th>Spread</th>
              <th>Stock</th>
              <th>Notes</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {props.view.ranked.map((cell) => {
              const widest = props.view.widest?.bodyId === cell.bodyId && cell.spread != null;
              const low = props.view.lowestAsk?.bodyId === cell.bodyId && cell.bestAsk != null;
              const high = props.view.highestBid?.bodyId === cell.bodyId && cell.bestBid != null;
              return (
                <tr
                  key={cell.bodyId}
                  className={props.selectedBodyId === cell.bodyId ? "on" : ""}
                  data-body-id={cell.bodyId}
                  data-widest={widest ? "true" : "false"}
                  data-low-ask={low ? "true" : "false"}
                  data-high-bid={high ? "true" : "false"}
                  onClick={() => props.onSelectBody(cell.bodyId)}
                >
                  <td>
                    {cell.bodyName}
                    <KindBadge kind={kindOf(cell.bodyId)} />
                    {cell.depot && <DepotMark />}
                    {!cell.active && (
                      <span className="muted" data-exchange-state="inactive">
                        {" "}
                        inactive, no sites in use
                      </span>
                    )}
                  </td>
                  <td className="num">{money(cell.midPrice)}</td>
                  <td className={tone(cell.deltaPct)}>{formatPercent(cell.deltaPct)}</td>
                  <td className="num">{money(cell.bestBid)}</td>
                  <td className="num">{money(cell.bestAsk)}</td>
                  <td className="num">{money(cell.spread)}</td>
                  <td className="num">{formatCredits(cell.exchangeStock)}</td>
                  <td className="flags">
                    {widest && <span className="flag flag-wide">widest</span>}
                    {low && <span className="flag flag-ask">low ask</span>}
                    {high && <span className="flag flag-bid">high bid</span>}
                  </td>
                  <td>
                    <FrameButton bodyId={cell.bodyId} name={cell.bodyName} onFocus={props.onFocus} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      )}
    </section>
  );
}

function Personality(props: {
  bodyName: string | null;
  event: DemandEventView | null;
  tastes: Array<{ commodity: string; taste: number; event: "shortage" | "glut" | null }>;
}) {
  if (!props.event && props.tastes.length === 0) return null;
  return (
    <section className="markets-personality" data-personality>
      <h3 className="kicker">{props.bodyName ? `${props.bodyName} tastes` : "Tastes"}</h3>
      {props.event && (
        <p className={props.event.kind === "shortage" ? "demand-banner shortage" : "demand-banner glut"} data-demand-event={props.event.kind} data-demand-commodity={props.event.commodity}>
          {props.bodyName ?? "This body"} · {demandPhrase(props.event)}. Consumption {formatTaste(props.event.consumptionMultiplier)}, target stock {formatTaste(props.event.targetMultiplier)}.
        </p>
      )}
      {props.tastes.length > 0 && (
        <div className="taste-grid" data-tastes>
          {props.tastes.map((row) => (
            <span key={row.commodity} className={row.event ? `taste-chip on ${row.event}` : "taste-chip"} data-commodity={row.commodity} data-taste={row.taste}>
              {commodityLabel(row.commodity)} {formatTaste(row.taste)}
              {row.event ? ` · ${row.event}` : ""}
            </span>
          ))}
        </div>
      )}
    </section>
  );
}

function shareText(shares: readonly BookShare[]): string {
  const shown = shares.slice(0, 3).map((share) => `${commodityLabel(share.commodity)} ${formatCredits(share.tons)} t`);
  const extra = shares.length - shown.length;
  if (shown.length === 0) return "";
  return extra > 0 ? `${shown.join(", ")} +${extra}` : shown.join(", ");
}

function orderCount(n: number): string {
  return n === 1 ? "1 order" : `${n} orders`;
}

function SideLine(props: { verb: string; tons: number; orders: number; shares: readonly BookShare[] }) {
  if (props.orders <= 0) return null;
  const goods = shareText(props.shares);
  return (
    <p>
      {props.verb} {formatCredits(props.tons)} t · {orderCount(props.orders)}
      {goods ? <span className="muted"> · {goods}</span> : null}
    </p>
  );
}

function BookCast(props: { rows: BookParticipant[]; colors: Record<string, string | undefined>; onOpenCorp: (corpId: string) => void }) {
  if (props.rows.length === 0) return <p className="muted">No resting orders.</p>;
  return (
    <ul className="book-cast" data-book-cast>
      {props.rows.map((row) => (
        <li key={row.key} data-book-participant={row.key}>
          <OwnerChip name={row.name} corpId={row.corpId} marketMaker={row.marketMaker} color={row.corpId ? props.colors[row.corpId] : null} onOpen={props.onOpenCorp} />
          <SideLine verb="Bidding" tons={row.bidTons} orders={row.bidOrders} shares={row.bids} />
          <SideLine verb="Offering" tons={row.askTons} orders={row.askOrders} shares={row.asks} />
        </li>
      ))}
    </ul>
  );
}

function LadderSide(props: {
  title: string;
  side: "buy" | "sell";
  levels: BookLevel[];
  total: number | null;
  colors: Record<string, string | undefined>;
  onOpenCorp: (corpId: string) => void;
}) {
  const more = props.total != null && props.total > props.levels.length ? props.total - props.levels.length : 0;
  return (
    <div data-book-side={props.side}>
      <h4>{props.title}</h4>
      {props.levels.length === 0 ? (
        <p className="muted">None</p>
      ) : (
        <ol>
          {props.levels.map((level, index) => (
            <li key={level.id ?? `${props.side}:${index}:${level.price}`} data-order-id={level.id ?? ""} data-surplus-bid={level.surplus ? "true" : "false"}>
              <span className="num">{formatCredits(level.price)}</span>
              <span className="num">{formatCredits(level.qty)} t</span>
              <OwnerChip
                name={level.ownerName ?? "Unknown"}
                corpId={level.corpId}
                marketMaker={level.marketMaker}
                color={level.corpId ? props.colors[level.corpId] : null}
                onOpen={props.onOpenCorp}
              />
              <SurplusMark surplus={level.surplus} />
            </li>
          ))}
        </ol>
      )}
      {more > 0 && (
        <p className="muted">
          {more} more {more === 1 ? "order" : "orders"} at worse prices
        </p>
      )}
    </div>
  );
}

function BookSection(props: {
  bodyName: string;
  commodity: string;
  label: string;
  book: OrderBook | null;
  inactive: boolean;
  error: boolean;
  colors: Record<string, string | undefined>;
  onOpenCorp: (corpId: string) => void;
}) {
  const side = props.book?.commodities[props.commodity] ?? null;
  const rows = props.book ? bookCast(props.book) : [];
  return (
    <section className="book-section" data-book-owners={props.commodity}>
      {props.inactive && (
        <p className="muted" data-exchange-state="inactive">
          Inactive, no sites in use.
        </p>
      )}
      <h3 className="kicker">{props.bodyName} · who</h3>
      {props.book ? (
        <BookCast rows={rows} colors={props.colors} onOpenCorp={props.onOpenCorp} />
      ) : props.error ? (
        <p className="warn">The book did not load.</p>
      ) : (
        <p className="muted">Loading the book.</p>
      )}
      <h3 className="kicker ladder-kicker">{props.label} orders</h3>
      {props.book ? (
        <div className="book-ladder" data-order-ladder={props.commodity}>
          <LadderSide title="Bids" side="buy" levels={side?.bids ?? []} total={side?.bidCount ?? null} colors={props.colors} onOpenCorp={props.onOpenCorp} />
          <LadderSide title="Asks" side="sell" levels={side?.asks ?? []} total={side?.askCount ?? null} colors={props.colors} onOpenCorp={props.onOpenCorp} />
        </div>
      ) : (
        <p className="muted">{props.bodyName} · {props.label}</p>
      )}
    </section>
  );
}

function Detail(props: {
  label: string;
  bodyId: string | null;
  bodyName: string | null;
  cell: MatrixCell | null;
  levels: { bids: Array<{ price: number; qty: number; surplus?: boolean }>; asks: Array<{ price: number; qty: number; surplus?: boolean }> } | null;
  bookError: boolean;
  series: LineSeries[];
  chartNote: string;
  trades: TradePrint[];
  tradesReady: boolean;
  tradesError: boolean;
  names: Map<string, string>;
  onFocus: (bodyId: string) => void;
  onClearBody: () => void;
}) {
  const name = props.bodyName ?? props.bodyId;
  return (
    <section className="markets-detail" data-detail={props.bodyId ?? "all"}>
      <div className="section-head">
        <h3 className="kicker">{name ? `${name} · ${props.label}` : `${props.label} · all exchanges`}</h3>
        <span className="section-actions">
          {props.bodyId && name && <FrameButton bodyId={props.bodyId} name={name} onFocus={props.onFocus} />}
          {props.bodyId && (
            <button type="button" className="textbtn" onClick={props.onClearBody}>
              All exchanges
            </button>
          )}
        </span>
      </div>
      {props.cell && !props.cell.active && (
        <p className="muted" data-exchange-state="inactive">
          Inactive, no sites in use.
        </p>
      )}
      {props.cell && (
        <p className="statline">
          <span>
            Mid <b>{money(props.cell.midPrice)}</b>
          </span>
          <span>
            Ref <b>{money(props.cell.referencePrice)}</b>
          </span>
          <span>
            Delta <b className={tone(props.cell.delta)}>{signed(props.cell.delta)}</b>{" "}
            <b className={tone(props.cell.deltaPct)}>{formatPercent(props.cell.deltaPct)}</b>
          </span>
          <span>
            Bid <b>{money(props.cell.bestBid)}</b>
          </span>
          <span>
            Ask <b>{money(props.cell.bestAsk)}</b>
          </span>
          <span>
            Spread <b>{money(props.cell.spread)}</b>
          </span>
          <span>
            Stock <b>{formatCredits(props.cell.exchangeStock)} t</b>
          </span>
          <span>
            Taste <b data-taste={props.cell.taste ?? ""}>{formatTaste(props.cell.taste)}</b>
          </span>
          <span>
            Purse <b>{formatCredits(props.cell.purse)}</b>
          </span>
        </p>
      )}
      <ChartFrame title={name ? `${name} ${props.label} depth` : `${props.label} depth`} note="Cumulative tonnes on the open book.">
        {props.bodyId == null ? (
          <p className="muted">Select an exchange to read its book.</p>
        ) : props.levels ? (
          <DepthChart bids={props.levels.bids} asks={props.levels.asks} ariaLabel={`${name ?? props.bodyId} ${props.label} depth`} />
        ) : props.bookError ? null : (
          <p className="muted">Loading the book.</p>
        )}
      </ChartFrame>
      <ChartFrame title={name ? `${name} ${props.label} prices` : `${props.label} prices`} note={props.chartNote}>
        <LineChart ariaLabel={`${props.label} price history`} series={props.series} xFormat={dayLabel} yFormat={formatCredits} />
      </ChartFrame>
      <h3 className="kicker">Trades</h3>
      {props.tradesError && props.trades.length === 0 ? null : props.tradesReady ? (
        props.trades.length === 0 ? (
          <p className="muted">No trades for this quote yet.</p>
        ) : (
          <ol className="tape" data-tape>
            {props.trades.map((trade) => (
              <li key={trade.id} title={trade.message}>
                <time dateTime={trade.iso ?? undefined}>{tradeWhen(trade)}</time>
                <span>
                  {trade.tons != null ? `${formatCredits(trade.tons)} t` : "—"} at {money(trade.price)}
                  {props.bodyId == null && trade.bodyId ? ` · ${props.names.get(trade.bodyId) ?? trade.bodyId}` : ""}
                </span>
                <span className="muted">
                  {trade.buyerName ?? "Buyer"} from {trade.sellerName ?? "seller"}
                </span>
              </li>
            ))}
          </ol>
        )
      ) : (
        <p className="muted">Loading trades.</p>
      )}
    </section>
  );
}

export function MarketsOverview(props: {
  esc: boolean;
  colors: Record<string, string | undefined>;
  onClose: () => void;
  onFocus: (bodyId: string) => void;
  onOpenCorp: (corpId: string) => void;
}) {
  const [query, setQuery] = useState<MatrixQuery>(OPEN_MATRIX_QUERY);
  const [focusCommodity, setFocusCommodity] = useState("water_ice");
  const [selectedBodyId, setSelectedBodyId] = useState<string | null>(null);
  const markets = useLive<MarketsSnapshot>("/api/markets", parseMarketsOverview);
  const contracts = useLive<FreightContract[]>("/api/contracts", parseContracts);
  const history = useLive<HistoryPoint[]>("/api/history/markets?limit=5000", parseMarketHistory);
  const choices = useMemo(() => commodityChoices(buildMatrix(markets.data?.markets ?? [])), [markets.data]);
  const commodityFilter = query.commodity !== "all" && !choices.includes(query.commodity) ? "all" : query.commodity;
  const activeQuery = commodityFilter === query.commodity ? query : { ...query, commodity: commodityFilter };
  const focused = activeQuery.commodity === "all" ? focusCommodity : activeQuery.commodity;
  const focusedSafe = choices.includes(focused) ? focused : (choices[0] ?? "water_ice");
  const tradesUrl = `/api/trades?commodity=${encodeURIComponent(focusedSafe)}&limit=120${
    selectedBodyId ? `&bodyId=${encodeURIComponent(selectedBodyId)}` : ""
  }`;
  const bookUrl = selectedBodyId ? `/api/markets/${encodeURIComponent(selectedBodyId)}` : null;
  const pairUrl = selectedBodyId
    ? `/api/history/markets?bodyId=${encodeURIComponent(selectedBodyId)}&commodity=${encodeURIComponent(focusedSafe)}&limit=400`
    : null;
  const trades = useLive(tradesUrl, parseTrades);
  const book = useLive<OrderBook>(bookUrl, parseOrderBook);
  const pair = useLive(pairUrl, parseMarketHistory);

  const cells = useMemo(() => buildMatrix(markets.data?.markets ?? []), [markets.data]);
  const rows = useMemo(() => selectMatrix(cells, activeQuery), [cells, activeQuery]);
  const view = useMemo(() => arbitrage(cells, focusedSafe, markets.data?.fee ?? 0), [cells, focusedSafe, markets.data]);
  const bodies = useMemo(() => {
    const listed = marketBodies(markets.data?.markets ?? []);
    if (query.bodyId !== "all" && !listed.some((row) => row.id === query.bodyId)) {
      return [{ id: query.bodyId, name: query.bodyId, depot: false }, ...listed];
    }
    return listed;
  }, [markets.data, query.bodyId]);
  const names = useMemo(() => new Map(bodies.map((body) => [body.id, body.name])), [bodies]);
  const historyIndex = useMemo(() => indexHistory(history.data ?? []), [history.data]);
  const label = commodityLabel(focusedSafe);
  const selected = selectedBodyId ? (markets.data?.markets.find((market) => market.bodyId === selectedBodyId) ?? null) : null;
  const detailCell = selectedBodyId ? (cells.find((cell) => cell.bodyId === selectedBodyId && cell.commodity === focusedSafe) ?? null) : null;
  const levels = book.data ? (book.data.commodities[focusedSafe] ?? { bids: [], asks: [] }) : null;
  const midPoints = selectedBodyId ? historyPoints(pair.data ?? history.data ?? [], selectedBodyId, focusedSafe) : [];
  const prints = tradeSeries(trades.data ?? [], selectedBodyId, focusedSafe);
  const series = useMemo<LineSeries[]>(() => {
    if (selectedBodyId) {
      const next: LineSeries[] = [{ id: "mid", label: "Mid", fill: true, points: midPoints }];
      if (prints.length > 0) next.push({ id: "trades", label: "Trades", color: TRADE_COLOR, points: prints });
      return next;
    }
    return commodityMids(history.data ?? [], focusedSafe)
      .map((row) => ({
        id: row.bodyId,
        label: names.get(row.bodyId) ?? row.bodyId,
        points: row.points,
      }))
      .sort((a, b) => a.label.localeCompare(b.label) || a.id.localeCompare(b.id));
  }, [selectedBodyId, midPoints, prints, history.data, focusedSafe, names]);
  const tape = tradeTape(trades.data ?? [], selectedBodyId, focusedSafe).slice(0, TAPE_SHOWN);
  const commodityCount = new Set(cells.map((cell) => cell.commodity)).size;
  const detailWarning = (selectedBodyId != null && book.error) || trades.error || (selectedBodyId != null && pair.error);

  const sparkOf = (cell: MatrixCell): number[] => {
    if (cell.bodyId === selectedBodyId && cell.commodity === focusedSafe && pair.data) {
      return historyPoints(pair.data, cell.bodyId, cell.commodity).map((point) => point.y);
    }
    return (historyIndex.get(seriesKey(cell.bodyId, cell.commodity)) ?? []).map((point) => point.y);
  };

  return (
    <FullPanel
      title="Markets"
      kicker="Local exchanges"
      lede={
        markets.data
          ? `${markets.data.markets.length} exchanges, ${commodityCount} commodities. Fee ${formatFeePercent(markets.data.fee)} on the buyer, destroyed. Mid against the reference price, with the book and daily prices.`
          : "Loading exchanges."
      }
      esc={props.esc}
      onClose={props.onClose}
    >
      <div data-screen="markets">
        <FreightBoard contracts={contracts.data} error={contracts.error} onOpenCorp={props.onOpenCorp} />
        {markets.error && <p className="warn">Could not load markets.</p>}
        {!markets.error && history.error && <p className="warn">Price history did not refresh.</p>}
        {markets.data && detailWarning && <p className="warn">Some live detail did not refresh.</p>}
        <div className="toolbar markets-toolbar">
          <label>
            Commodity
            <select
              aria-label="Commodity filter"
              value={activeQuery.commodity}
              onChange={(event) => {
                const commodity = event.target.value;
                setQuery((current) => ({ ...current, commodity }));
                if (commodity !== "all") setFocusCommodity(commodity);
              }}
            >
              <option value="all">All commodities</option>
              {choices.map((id) => (
                <option key={id} value={id}>
                  {commodityLabel(id)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Body
            <select
              aria-label="Body filter"
              value={query.bodyId}
              onChange={(event) => {
                const bodyId = event.target.value;
                setQuery((current) => ({ ...current, bodyId }));
                if (bodyId !== "all") setSelectedBodyId(bodyId);
              }}
            >
              <option value="all">All exchanges</option>
              {bodies.map((body) => (
                <option key={body.id} value={body.id}>
                  {bodyChoiceLabel({ name: body.name, kind: kindOf(body.id) ?? "" })}
                  {body.depot ? " · depot" : ""}
                </option>
              ))}
            </select>
          </label>
          <span className="muted markets-count" data-shown={rows.length}>
            {rows.length} of {cells.length}
          </span>
        </div>
        {!markets.data && !markets.error && <p className="muted">Loading exchanges.</p>}
        {markets.data && markets.data.markets.some((market) => market.demandEvent) && (
          <ul className="demand-live" data-demand-live>
            {markets.data.markets
              .filter((market) => market.demandEvent)
              .map((market) => (
                <li key={market.bodyId}>
                  <button type="button" className="textbtn" onClick={() => setSelectedBodyId(market.bodyId)}>
                    {market.name}
                  </button>{" "}
                  {market.demandEvent ? demandPhrase(market.demandEvent) : ""}
                </li>
              ))}
          </ul>
        )}
        {markets.data && (
        <div className="markets-layout">
          <MatrixTable
            rows={rows}
            query={activeQuery}
            selectedKey={detailCell?.key ?? null}
            sparkOf={sparkOf}
            onSort={(sort) => setQuery((current) => nextMatrixSort(current, sort))}
            onSelect={(cell) => {
              setFocusCommodity(cell.commodity);
              setSelectedBodyId(cell.bodyId);
            }}
            onFocus={props.onFocus}
          />
          <div className="markets-side">
            {selectedBodyId ? (
              <BookSection
                bodyName={selected?.name ?? names.get(selectedBodyId) ?? selectedBodyId}
                commodity={focusedSafe}
                label={label}
                book={book.data}
                inactive={selected != null && !selected.active}
                error={book.error != null}
                colors={props.colors}
                onOpenCorp={props.onOpenCorp}
              />
            ) : (
              <p className="muted">Select an exchange to see who is bidding and offering.</p>
            )}
            <Personality
              bodyName={selected?.name ?? (selectedBodyId ? names.get(selectedBodyId) ?? selectedBodyId : null)}
              event={selected?.demandEvent ?? null}
              tastes={
                selected
                  ? Object.entries(selected.tastes)
                      .map(([commodity, taste]) => ({
                        commodity,
                        taste,
                        event: selected.demandEvent?.commodity === commodity ? selected.demandEvent.kind : null,
                      }))
                      .sort((a, b) => a.commodity.localeCompare(b.commodity))
                  : []
              }
            />
            <Comparison
              view={view}
              fee={markets.data.fee}
              label={label}
              selectedBodyId={selectedBodyId}
              showPicker={activeQuery.commodity === "all"}
              choices={choices}
              focused={focusedSafe}
              onFocusCommodity={setFocusCommodity}
              onSelectBody={setSelectedBodyId}
              onFocus={props.onFocus}
            />
            <Detail
              label={label}
              bodyId={selectedBodyId}
              bodyName={selected?.name ?? (selectedBodyId ? names.get(selectedBodyId) ?? selectedBodyId : null)}
              cell={detailCell}
              levels={levels}
              bookError={book.error != null}
              series={series}
              chartNote={
                selectedBodyId
                  ? "Daily mid, and trade prices when someone has printed."
                  : "Daily mids across exchanges. Select a body to overlay prints."
              }
              trades={tape}
              tradesReady={trades.data != null}
              tradesError={trades.error != null}
              names={names}
              onFocus={props.onFocus}
              onClearBody={() => setSelectedBodyId(null)}
            />
          </div>
        </div>
        )}
      </div>
    </FullPanel>
  );
}
