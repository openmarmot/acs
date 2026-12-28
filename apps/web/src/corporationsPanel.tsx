import { simTimeToIso } from "@acs/astro";
import { useEffect, useMemo, useState } from "react";
import { activityBand, activityPhrase } from "./activity";
import { BarChart, ChartFrame, LineChart, Sparkline, type LineSeries } from "./charts";
import { CorpPanel, type CorpDetail, type CorpEvent, type CorpShip } from "./corporation";
import {
  IN_TRANSIT_BODY,
  OPEN_COMPARISON,
  assetsByBody,
  assetsFromLocations,
  buildComparison,
  corpInteractions,
  countOwned,
  formatAxisCredits,
  formatShare,
  historySeries,
  nextCorpSort,
  parseCorpDetail,
  parseCorpEvents,
  parseCorpHistory,
  parseCorpTrades,
  selectCorps,
  tradeShares,
  type BodyHoldings,
  type ComparisonQuery,
  type CorpBoardRow,
  type CorpHistoryPoint,
  type CorpInteraction,
  type CorpRole,
  type CorpSort,
  type CorpTrade,
  type TradeShareReport,
} from "./corporations";
import type { SiteView } from "./control";
import { formatCredits } from "./control";
import { bodyLabel, cultureTone, formatCulture } from "./format";
import { KindBadge, kindOf } from "./kindBadge";
import { FullPanel } from "./FullPanel";
import { displayColor } from "./shipShape";

const REFRESH_MS = 4000;
const LINE_LIMIT = 6;
const BAR_LIMIT = 8;
const BODY_LIMIT = 12;
const CREDIT_COLOR = "#e6b15a";
const WORTH_COLOR = "#8fd0a6";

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

function messageOf(body: unknown): string | null {
  if (typeof body === "object" && body !== null && "message" in body && typeof body.message === "string" && body.message !== "") return body.message;
  return null;
}

function useDossier(id: string | null): { detail: CorpDetail | null; events: CorpEvent[]; error: string | null; loading: boolean } {
  const [slot, setSlot] = useState<{ id: string; detail: CorpDetail; events: CorpEvent[] } | null>(null);
  const [failure, setFailure] = useState<{ id: string; message: string } | null>(null);
  useEffect(() => {
    if (!id) return;
    let cancel = false;
    let pending = false;
    const load = async () => {
      if (pending || document.hidden) return;
      pending = true;
      try {
        const [detailRes, eventsRes] = await Promise.all([
          fetch(`/api/corporations/${encodeURIComponent(id)}`),
          fetch(`/api/corporations/${encodeURIComponent(id)}/events?limit=40`),
        ]);
        const detailBody: unknown = await detailRes.json().catch(() => null);
        const eventsBody: unknown = await eventsRes.json().catch(() => null);
        if (cancel) return;
        const detail = detailRes.ok ? parseCorpDetail(detailBody) : null;
        if (!detail) {
          setFailure({ id, message: messageOf(detailBody) ?? "Could not load this corporation." });
          return;
        }
        setSlot({ id, detail, events: eventsRes.ok ? (parseCorpEvents(eventsBody) ?? []) : [] });
        setFailure((current) => (current?.id === id ? null : current));
      } catch {
        if (!cancel) setFailure({ id, message: "Could not load this corporation." });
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
  }, [id]);
  return {
    detail: id != null && slot?.id === id ? slot.detail : null,
    events: id != null && slot?.id === id ? slot.events : [],
    error: id != null && failure?.id === id ? failure.message : null,
    loading: id != null && slot?.id !== id && failure?.id !== id,
  };
}

function dayLabel(value: number): string {
  if (!Number.isFinite(value)) return "";
  return simTimeToIso(value).slice(0, 10);
}

function sparkColor(values: readonly number[]): string {
  const first = values[0];
  const last = values[values.length - 1];
  if (first == null || last == null || last === first) return CREDIT_COLOR;
  return last > first ? WORTH_COLOR : "#e58b7a";
}

function holdingName(id: string): string {
  if (id === IN_TRANSIT_BODY) return "In transit";
  return bodyLabel(id);
}

function shortName(name: string): string {
  return name.length > 16 ? `${name.slice(0, 15)}…` : name;
}

function roleWord(role: CorpRole): string {
  if (role === "ai") return "AI";
  if (role === "player") return "Player";
  return "Legacy";
}

function SortHeader(props: { label: string; title: string; sort: CorpSort; query: ComparisonQuery; onSort: (sort: CorpSort) => void }) {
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

function RoleMarks(props: { roles: readonly CorpRole[] }) {
  return (
    <span className="roles">
      {props.roles.map((role) => (
        <span key={role} className={`role role-${role}`}>
          {roleWord(role)}
        </span>
      ))}
    </span>
  );
}

function ShareTable(props: { report: TradeShareReport; ids: ReadonlySet<string> | null }) {
  const rows = (props.ids ? props.report.rows.filter((row) => props.ids?.has(row.corpId)) : props.report.rows).slice(0, BAR_LIMIT);
  if (rows.length === 0) return <p className="muted">No priced prints for these corporations yet.</p>;
  return (
    <table className="summary-table share-table" aria-label="Trade volume and market share">
      <thead>
        <tr>
          <th>Corporation</th>
          <th>Volume</th>
          <th>Prints</th>
          <th>Share</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.corpId}>
            <td>{row.name}</td>
            <td className="num">{formatCredits(row.notional)}</td>
            <td className="num">{row.count}</td>
            <td className="num">{formatShare(row.share)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function PairTable(props: { pairs: readonly CorpInteraction[] }) {
  const rows = props.pairs.slice(0, BAR_LIMIT);
  if (rows.length === 0) return <p className="muted">No corp-to-corp prints in this tape yet.</p>;
  return (
    <table className="summary-table pair-table" aria-label="Corporation trade pairs">
      <thead>
        <tr>
          <th>Pair</th>
          <th>Volume</th>
          <th>Prints</th>
          <th>Who bought</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((pair) => (
          <tr key={pair.key}>
            <td>
              {pair.leftName} ↔ {pair.rightName}
            </td>
            <td className="num">{formatCredits(pair.notional)}</td>
            <td className="num">{pair.count}</td>
            <td>
              {pair.leftName} {formatCredits(pair.leftBought)} · {pair.rightName} {formatCredits(pair.rightBought)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function AssetTable(props: { bodies: readonly BodyHoldings[] }) {
  const rows = props.bodies.slice(0, BODY_LIMIT);
  if (rows.length === 0) return <p className="muted">No facilities, warehouses, or ships on a body yet.</p>;
  return (
    <table className="summary-table asset-table" aria-label="Assets by body">
      <thead>
        <tr>
          <th>Body</th>
          <th>Facilities</th>
          <th>Warehouses</th>
          <th>Ships</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.bodyId}>
            <td>
              {row.name}
              <KindBadge kind={kindOf(row.bodyId)} />
            </td>
            <td className="num">{row.facilities}</td>
            <td className="num">{row.warehouses}</td>
            <td className="num">{row.ships}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function CorpCharts(props: {
  worth: LineSeries[];
  worthNote: string;
  worthLabel: string;
  shares: TradeShareReport | null;
  shareIds: ReadonlySet<string> | null;
  shareColors: Map<string, string>;
  pairs: readonly CorpInteraction[];
  bodies: readonly BodyHoldings[];
  bodiesNote: string;
  showUnattributed?: boolean;
}) {
  const shareRows = (props.shareIds ? (props.shares?.rows.filter((row) => props.shareIds?.has(row.corpId)) ?? []) : (props.shares?.rows ?? [])).slice(0, BAR_LIMIT);
  const pairRows = props.pairs.slice(0, BAR_LIMIT);
  const bodyRows = props.bodies.slice(0, BODY_LIMIT);
  return (
    <div className="corp-charts">
      <ChartFrame title={props.worthLabel} note={props.worthNote}>
        <div data-chart="worth">
          <LineChart ariaLabel={props.worthLabel} series={props.worth} xFormat={dayLabel} yFormat={formatAxisCredits} />
        </div>
      </ChartFrame>
      <ChartFrame title="Trade volume and market share" note="Each print is split across the two corporations. A print against the exchange counts fully for that corporation.">
        <div data-chart="volume">
          <BarChart
            orientation="horizontal"
            ariaLabel="Trade volume by corporation"
            bars={shareRows.map((row) => ({
              id: row.corpId,
              label: shortName(row.name),
              value: row.notional,
              color: props.shareColors.get(row.corpId),
            }))}
            valueFormat={formatAxisCredits}
          />
          {props.shares && <ShareTable report={props.shares} ids={props.shareIds} />}
          {props.showUnattributed && props.shares && props.shares.unattributed > 0 && (
            <p className="muted">Unattributed volume {formatCredits(props.shares.unattributed)}.</p>
          )}
          {!props.shares && <p className="muted">Loading trades.</p>}
        </div>
      </ChartFrame>
      <ChartFrame title="Who trades with whom" note="Commodity prints between two corporations. Volume is the full notional.">
        <div data-chart="pairs">
          <BarChart
            orientation="horizontal"
            ariaLabel="Corp to corp trade volume"
            bars={pairRows.map((pair) => ({
              id: pair.key,
              label: `${shortName(pair.leftName)} ↔ ${shortName(pair.rightName)}`,
              value: pair.notional,
            }))}
            valueFormat={formatAxisCredits}
          />
          <PairTable pairs={props.pairs} />
        </div>
      </ChartFrame>
      <ChartFrame title="Assets by body" note={props.bodiesNote}>
        <div data-chart="assets">
          <BarChart
            orientation="horizontal"
            ariaLabel="Assets by body"
            bars={bodyRows.map((row) => ({ id: row.bodyId, label: shortName(row.name), value: row.total }))}
            valueFormat={(value) => String(Math.round(value))}
          />
          <AssetTable bodies={props.bodies} />
          {props.bodies.length > BODY_LIMIT && (
            <p className="muted">
              Showing {BODY_LIMIT} of {props.bodies.length} bodies.
            </p>
          )}
        </div>
      </ChartFrame>
    </div>
  );
}

export function CorporationsOverview(props: {
  corps: readonly CorpBoardRow[];
  facilities: readonly { ownerId: string; bodyId: string }[];
  warehouses: readonly { ownerId: string; bodyId: string }[];
  ships: readonly { ownerId: string; bodyId: string; state?: string }[];
  now: number;
  esc: boolean;
  controlId: string | null;
  dossierId: string | null;
  otherControlName: string | null;
  controlError: string | null;
  onClose: () => void;
  onOpen: (id: string) => void;
  onBack: () => void;
  onCreate: () => void;
  onConnect: (id: string, name: string, backstory: string) => void;
  onSaveBackstory?: (text: string) => Promise<void>;
  onTakeControl: (id: string, color: string | undefined) => void;
  onOpenCommand: () => void;
  onRelease: () => void;
  onSelectShip: (ship: CorpShip) => void;
  onFrameShip: (ship: CorpShip) => void;
  onSelectAsset: (asset: { assetType: "facility" | "warehouse" | "bay"; id: string; name: string; bodyId: string }) => void;
  onFocusBody: (bodyId: string) => void;
  deal: {
    selfId: string;
    names: Record<string, string>;
    simTime: number | null;
    focusBodyId: string;
    sites: readonly SiteView[];
    getToken: () => string | null;
    onChanged: () => void;
    onRejected: () => void;
  } | null;
}) {
  const [query, setQuery] = useState<ComparisonQuery>(OPEN_COMPARISON);
  const [metric, setMetric] = useState<"credits" | "netWorth">("netWorth");
  const history = useLive<CorpHistoryPoint[]>("/api/history/corporations?limit=5000", parseCorpHistory);
  const trades = useLive<CorpTrade[]>("/api/trades?limit=500", parseCorpTrades);
  const dossierHistoryUrl = props.dossierId ? `/api/history/corporations?corpId=${encodeURIComponent(props.dossierId)}&limit=500` : null;
  const dossierTradeUrl = props.dossierId ? `/api/trades?corpId=${encodeURIComponent(props.dossierId)}&limit=200` : null;
  const dossierHistory = useLive(dossierHistoryUrl, parseCorpHistory);
  const dossierTrades = useLive(dossierTradeUrl, parseCorpTrades);
  const dossier = useDossier(props.dossierId);

  const warehouses = useMemo(() => countOwned(props.warehouses), [props.warehouses]);
  const rows = useMemo(
    () =>
      buildComparison({
        corps: props.corps,
        history: history.data ?? [],
        warehouses,
        controlId: props.controlId,
      }),
    [props.corps, history.data, warehouses, props.controlId],
  );
  const shown = useMemo(() => selectCorps(rows, query), [rows, query]);
  const names = useMemo(() => new Map(props.corps.map((corp) => [corp.id, corp.name])), [props.corps]);
  const shares = useMemo(() => (trades.data ? tradeShares(trades.data, names) : null), [trades.data, names]);
  const colors = useMemo(() => new Map(props.corps.map((corp) => [corp.id, displayColor(corp.color)])), [props.corps]);
  const visibleIds = useMemo(() => new Set(shown.map((row) => row.id)), [shown]);
  const leaders = useMemo(() => [...shown].sort((a, b) => b.credits - a.credits || a.name.localeCompare(b.name)).slice(0, LINE_LIMIT), [shown]);
  const overviewSeries = useMemo<LineSeries[]>(
    () =>
      leaders.map((row) => ({
        id: row.id,
        label: row.name,
        color: displayColor(row.color),
        points: historySeries(history.data ?? [], row.id, metric),
      })),
    [leaders, history.data, metric],
  );
  const overviewPairs = useMemo(() => {
    const pairs = corpInteractions(trades.data ?? [], names);
    return pairs.filter((pair) => visibleIds.has(pair.leftId) || visibleIds.has(pair.rightId));
  }, [trades.data, names, visibleIds]);
  const overviewBodies = useMemo(
    () =>
      assetsByBody({
        facilities: props.facilities,
        warehouses: props.warehouses,
        ships: props.ships,
        nameOf: holdingName,
        corpIds: visibleIds,
      }),
    [props.facilities, props.warehouses, props.ships, visibleIds],
  );

  const boardCorp = props.corps.find((corp) => corp.id === props.dossierId) ?? null;
  const detailCorp: CorpBoardRow | null = dossier.detail
    ? {
        id: dossier.detail.id,
        name: dossier.detail.name,
        credits: dossier.detail.credits,
        population: dossier.detail.population,
        residentCount: dossier.detail.residentCount,
        payrollPerDay: dossier.detail.payrollPerDay,
        culture: dossier.detail.culture,
        ships: dossier.detail.shipCount,
        facilities: dossier.detail.facilityCount,
        legacy: dossier.detail.legacy,
        lastActiveMs: boardCorp?.lastActiveMs ?? null,
        color: boardCorp?.color,
      }
    : boardCorp;
  const focus = props.dossierId ? (detailCorp ?? boardCorp) : null;
  const focusHistory = dossierHistory.data ?? history.data ?? [];
  const focusPairs = useMemo(() => {
    const pairs = corpInteractions(dossierTrades.data ?? trades.data ?? [], names);
    if (!props.dossierId) return pairs;
    return pairs.filter((pair) => pair.leftId === props.dossierId || pair.rightId === props.dossierId);
  }, [dossierTrades.data, trades.data, names, props.dossierId]);
  const focusBodies = useMemo(() => {
    if (!props.dossierId) return [];
    if (dossier.detail) return assetsFromLocations(dossier.detail.locations);
    return assetsByBody({
      facilities: props.facilities,
      warehouses: props.warehouses,
      ships: props.ships,
      nameOf: holdingName,
      corpIds: new Set([props.dossierId]),
    });
  }, [props.dossierId, dossier.detail, props.facilities, props.warehouses, props.ships]);
  const focusSeries = useMemo<LineSeries[]>(() => {
    if (!props.dossierId) return [];
    return [
      { id: "credits", label: "Credits", color: CREDIT_COLOR, points: historySeries(focusHistory, props.dossierId, "credits") },
      { id: "netWorth", label: "Net worth", color: WORTH_COLOR, fill: true, points: historySeries(focusHistory, props.dossierId, "netWorth") },
    ];
  }, [props.dossierId, focusHistory]);
  const focusShareIds = useMemo(() => (props.dossierId ? new Set([props.dossierId]) : null), [props.dossierId]);

  const back = (
    <button type="button" className="textbtn" data-action="corp-back" onClick={props.onBack}>
      All corporations
    </button>
  );
  const create = (
    <button type="button" className="textbtn" data-action="create-corp" onClick={props.onCreate}>
      Create corporation
    </button>
  );

  if (props.dossierId) {
    const owned = focusShareIds;
    return (
      <FullPanel
        title={focus?.name ?? "Corporation"}
        kicker="Dossier"
        lede={focus ? activityPhrase(focus.lastActiveMs, props.now) : dossier.loading ? "Loading this corporation." : "This corporation is not on the board."}
        label={focus ? `${focus.name} dossier` : "Corporation dossier"}
        esc={props.esc}
        onClose={props.onClose}
        actions={back}
      >
        <div data-screen="corporations" data-view="dossier" data-corp-id={props.dossierId}>
          {(history.error || dossierHistory.error) && <p className="warn">History did not refresh.</p>}
          {(trades.error || dossierTrades.error) && <p className="warn">Trades did not refresh.</p>}
          {focus && (
            <CorpPanel
              corp={focus}
              detail={dossier.detail}
              events={dossier.events}
              loading={dossier.loading}
              error={dossier.error}
              now={props.now}
              controlling={props.controlId === focus.id}
              otherControlName={props.controlId != null && props.controlId !== focus.id ? props.otherControlName : null}
              controlError={props.controlError}
              roles={rows.find((row) => row.id === focus.id)?.roles ?? (focus.legacy ? ["legacy"] : ["ai"])}
              onSaveBackstory={props.controlId === focus.id ? props.onSaveBackstory : undefined}
              onConnect={() => props.onConnect(focus.id, focus.name, dossier.detail?.backstory ?? "")}
              onTakeControl={() => props.onTakeControl(focus.id, focus.color)}
              onOpenCommand={props.onOpenCommand}
              onRelease={props.onRelease}
              onSelectShip={props.onSelectShip}
              onFrameShip={props.onFrameShip}
              onFrameBody={props.onFocusBody}
              onSelectAsset={props.onSelectAsset}
              charts={
                <CorpCharts
                  worth={focusSeries}
                  worthLabel="Credits and net worth"
                  worthNote="Daily samples. Net worth marks inventory at each body's local mid."
                  shares={shares}
                  shareIds={owned}
                  shareColors={colors}
                  pairs={focusPairs}
                  bodies={focusBodies}
                  bodiesNote="Facilities, warehouses, and ships from this corporation's dossier."
                />
              }
              deal={props.controlId != null && props.controlId !== focus.id ? props.deal : null}
            />
          )}
          {!focus && dossier.error && <p className="warn">{dossier.error}</p>}
          {!focus && dossier.loading && <p className="muted">Loading this corporation.</p>}
        </div>
      </FullPanel>
    );
  }

  return (
    <FullPanel
      title="Corporations"
      kicker="Comparison"
        lede={`${rows.length} ${rows.length === 1 ? "corporation" : "corporations"}. Credits, people, city residents, payroll, culture, ships, and facilities are live. Net worth is the latest daily mark, or credits when that mark is still missing.`}
      esc={props.esc}
      onClose={props.onClose}
      actions={create}
    >
      <div data-screen="corporations" data-view="overview">
        {history.error && <p className="warn">History did not refresh.</p>}
        {trades.error && <p className="warn">Trades did not refresh.</p>}
        <div className="toolbar corp-toolbar">
          <label>
            Search
            <input
              type="search"
              aria-label="Filter corporations"
              value={query.text}
              placeholder="Name or id"
              onChange={(event) => setQuery((current) => ({ ...current, text: event.target.value }))}
            />
          </label>
          <label>
            Tag
            <select
              aria-label="Corporation tag"
              value={query.role}
              onChange={(event) => setQuery((current) => ({ ...current, role: event.target.value as ComparisonQuery["role"] }))}
            >
              <option value="all">All tags</option>
              <option value="legacy">Legacy</option>
              <option value="player">Player</option>
              <option value="ai">AI</option>
            </select>
          </label>
          <span className="muted corp-count" data-shown={shown.length}>
            {shown.length} of {rows.length}
          </span>
        </div>
        {rows.length === 0 && <p className="muted">No corporations yet.</p>}
        {rows.length > 0 && shown.length === 0 && <p className="muted">No corporations match.</p>}
        {shown.length > 0 && (
          <div className="corp-wrap">
            <table className="summary-table corp-table" aria-label="Corporation comparison">
              <thead>
                <tr>
                  <SortHeader label="Corporation" title="Name" sort="name" query={query} onSort={(sort) => setQuery((current) => nextCorpSort(current, sort))} />
                  <SortHeader label="Tag" title="Legacy, player, or AI" sort="tag" query={query} onSort={(sort) => setQuery((current) => nextCorpSort(current, sort))} />
                  <SortHeader label="Credits" title="Unreserved credits" sort="credits" query={query} onSort={(sort) => setQuery((current) => nextCorpSort(current, sort))} />
                  <SortHeader label="Net worth" title="Latest daily mark, or credits" sort="netWorth" query={query} onSort={(sort) => setQuery((current) => nextCorpSort(current, sort))} />
                  <SortHeader label="People" title="Population" sort="population" query={query} onSort={(sort) => setQuery((current) => nextCorpSort(current, sort))} />
                  <SortHeader label="Residents" title="Effective city residents" sort="residents" query={query} onSort={(sort) => setQuery((current) => nextCorpSort(current, sort))} />
                  <SortHeader label="Payroll" title="Daily payroll" sort="payroll" query={query} onSort={(sort) => setQuery((current) => nextCorpSort(current, sort))} />
                  <SortHeader label="Culture" title="Corporation culture, 0–100" sort="culture" query={query} onSort={(sort) => setQuery((current) => nextCorpSort(current, sort))} />
                  <SortHeader label="Ships" title="Ships" sort="ships" query={query} onSort={(sort) => setQuery((current) => nextCorpSort(current, sort))} />
                  <SortHeader label="Facilities" title="Facilities" sort="facilities" query={query} onSort={(sort) => setQuery((current) => nextCorpSort(current, sort))} />
                  <SortHeader label="Warehouses" title="Warehouses" sort="warehouses" query={query} onSort={(sort) => setQuery((current) => nextCorpSort(current, sort))} />
                  <SortHeader label="Activity" title="Last connection" sort="activity" query={query} onSort={(sort) => setQuery((current) => nextCorpSort(current, sort))} />
                </tr>
              </thead>
              <tbody>
                {shown.map((row) => {
                  const band = activityBand(row.lastActiveMs, props.now);
                  const phrase = activityPhrase(row.lastActiveMs, props.now);
                  return (
                    <tr key={row.id} data-corp-id={row.id} data-role={row.roles.join(" ")} className={row.you ? "you" : ""} onClick={() => props.onOpen(row.id)}>
                      <td>
                        <button
                          type="button"
                          className="rowbtn namebtn"
                          data-corp-id={row.id}
                          onClick={(event) => {
                            event.stopPropagation();
                            props.onOpen(row.id);
                          }}
                        >
                          <span className="swatch" style={{ background: displayColor(row.color) }} />
                          <span className={`dot ${band}`} title={phrase} />
                          <span>{row.name}</span>
                          {row.you && <span className="you-tag">you</span>}
                        </button>
                      </td>
                      <td>
                        <RoleMarks roles={row.roles} />
                      </td>
                      <td className="num">{formatCredits(row.credits)}</td>
                      <td className="worth">
                        <div className="num" title={row.marked ? "Latest daily net worth" : "No daily mark yet. Showing credits."}>
                          {formatCredits(row.netWorth)}
                        </div>
                        {history.data == null && !history.error ? (
                          <span className="muted">…</span>
                        ) : row.spark.length > 0 ? (
                          <Sparkline values={row.spark} color={sparkColor(row.spark)} title={`${row.name} net worth`} />
                        ) : (
                          <span className="muted">no mark</span>
                        )}
                      </td>
                      <td className="num">{row.population.toLocaleString()}</td>
                      <td className="num" data-residents={row.residentCount}>{row.residentCount.toLocaleString()}</td>
                      <td className="num" data-payroll={row.payrollPerDay}>{formatCredits(row.payrollPerDay)}</td>
                      <td className={`num culture ${cultureTone(row.culture)}`} data-culture={row.culture} data-culture-tone={cultureTone(row.culture)}>{formatCulture(row.culture)}</td>
                      <td className="num">{row.ships.toLocaleString()}</td>
                      <td className="num">{row.facilities.toLocaleString()}</td>
                      <td className="num">{row.warehouses.toLocaleString()}</td>
                      <td>
                        <span className="activity-cell">
                          <span className={`dot ${band}`} data-activity={band} title={phrase} />
                          <span>{phrase}</span>
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {rows.length > 0 && (
          <>
            <div className="toolbar metric-toggle">
              <span className="muted">Trend</span>
              <button type="button" className={metric === "netWorth" ? "textbtn on" : "textbtn"} data-metric="netWorth" onClick={() => setMetric("netWorth")}>
                Net worth
              </button>
              <button type="button" className={metric === "credits" ? "textbtn on" : "textbtn"} data-metric="credits" onClick={() => setMetric("credits")}>
                Credits
              </button>
            </div>
            <CorpCharts
              worth={overviewSeries}
              worthLabel={metric === "credits" ? "Credits" : "Net worth"}
              worthNote={
                shown.length > LINE_LIMIT
                  ? `Daily samples for the ${LINE_LIMIT} corporations with the most credits in this filter.`
                  : "Daily samples for the corporations in this filter."
              }
              shares={shares}
              shareIds={visibleIds}
              shareColors={colors}
              pairs={overviewPairs}
              bodies={overviewBodies}
              bodiesNote="Facilities, warehouses, and ships for the corporations in this filter. Ships in flight sit under In transit."
              showUnattributed
            />
          </>
        )}
      </div>
    </FullPanel>
  );
}
