import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { formatCredits } from "./control";
import { GrokipediaLink, shouldFocusCard } from "./grokipediaLink";
import { KindBadge } from "./kindBadge";
import { FullPanel } from "./FullPanel";
import { attachGlobe, retainGlobeStage } from "./globePreview";
import {
  BODY_GROUPS,
  BODY_KINDS,
  BODY_SORTS,
  OPEN_BODY_FILTER,
  assembleBodyCards,
  assembleRows,
  childrenContext,
  depositLine,
  exchangeLine,
  facilityLine,
  formatSunDistance,
  kindLabel,
  parseBodiesPayload,
  parseMarketsPayload,
  parseSnapshotPayload,
  placeLine,
  shipLine,
  siteLine,
  type BodyCard,
  type BodyFilter,
  type BodyGroupId,
  type BodySort,
  type LiveBody,
  type MarketBrief,
  type SnapshotCounts,
} from "./solarSystem";

function radiusLine(km: number): string {
  if (km < 1) return `${Math.round(km * 1000).toLocaleString()} m`;
  if (km < 100) return `${km.toFixed(1)} km`;
  return `${Math.round(km).toLocaleString()} km`;
}

function BodyGlobe(props: { id: string; color: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [fallback, setFallback] = useState(false);
  useLayoutEffect(() => {
    const canvas = ref.current;
    if (!canvas || fallback) return;
    return attachGlobe(props.id, canvas, () => setFallback(true));
  }, [props.id, fallback]);
  if (fallback) {
    return <span className="body-globe fallback" data-globe-fallback={props.id} style={{ background: props.color }} />;
  }
  return <canvas ref={ref} className="body-globe" data-globe={props.id} aria-hidden="true" />;
}

function BodyCardButton(props: { card: BodyCard; onFocus: (id: string) => void }) {
  const card = props.card;
  const exchange = exchangeLine(card, formatCredits);
  const distance =
    card.sunDistanceAu != null && card.semiMajorAxisAu != null
      ? formatSunDistance(card.sunDistanceAu, card.semiMajorAxisAu)
      : null;
  return (
    <div
      role="button"
      tabIndex={0}
      className="body-card"
      data-body-id={card.id}
      data-group={card.group}
      data-kind={card.kind}
      aria-label={`Frame ${card.name}`}
      onClick={(event) => {
        if (!shouldFocusCard(event.target)) return;
        props.onFocus(card.id);
      }}
      onKeyDown={(event) => {
        if (!shouldFocusCard(event.target)) return;
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        props.onFocus(card.id);
      }}
    >
      <BodyGlobe id={card.id} color={card.color} />
      <span className="body-copy">
        <span className="body-name">
          {card.name}
          <KindBadge kind={card.kind} />
        </span>
        <span className="muted">{placeLine(card.kind, card.parentId)}</span>
        <span className="body-blurb" data-stat="description">
          {card.description}
        </span>
        <GrokipediaLink url={card.grokipediaUrl} />
        <span className="body-stat" data-stat="radius">
          {radiusLine(card.radiusKm)}
        </span>
        {distance && (
          <span className="body-stat" data-stat="sun-distance">
            {distance}
          </span>
        )}
        <span className="body-stat" data-stat="deposits">
          {depositLine(card.deposits, card.bodiesReady)}
        </span>
        <span className="body-stat" data-stat="sites">
          {siteLine(card.siteOccupied, card.siteCap, card.bodiesReady)}
        </span>
        <span className="body-stat" data-stat="facilities">
          {facilityLine(card.facilityCount, card.snapshotReady)}
        </span>
        <span className="body-stat" data-stat="ships">
          {shipLine(card.orbitingShips, card.snapshotReady)}
        </span>
        <span className={card.exchangeActive ? "body-stat exchange-open" : "body-stat"} data-stat="exchange">
          {exchange}
        </span>
      </span>
    </div>
  );
}

export function SystemOverview(props: { esc: boolean; onClose: () => void; onFocus: (id: string) => void }) {
  const [bodies, setBodies] = useState<LiveBody[] | null>(null);
  const [markets, setMarkets] = useState<MarketBrief[] | null>(null);
  const [snapshot, setSnapshot] = useState<SnapshotCounts | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<BodyFilter>(OPEN_BODY_FILTER);

  useLayoutEffect(() => retainGlobeStage(), []);

  useEffect(() => {
    let cancel = false;
    const load = async () => {
      try {
        const [bodiesRes, marketsRes, snapshotRes] = await Promise.all([
          fetch("/api/world/bodies"),
          fetch("/api/markets"),
          fetch("/api/world/snapshot"),
        ]);
        if (cancel) return;
        const [bodiesJson, marketsJson, snapshotJson] = await Promise.all([
          bodiesRes.json().catch(() => null),
          marketsRes.json().catch(() => null),
          snapshotRes.json().catch(() => null),
        ]);
        const nextBodies = bodiesRes.ok ? parseBodiesPayload(bodiesJson) : null;
        const nextMarkets = marketsRes.ok ? parseMarketsPayload(marketsJson) : null;
        const nextSnapshot = snapshotRes.ok ? parseSnapshotPayload(snapshotJson) : null;
        if (nextBodies) setBodies(nextBodies);
        if (nextMarkets) setMarkets(nextMarkets);
        if (nextSnapshot) setSnapshot(nextSnapshot);
        const missing = !nextBodies || !nextMarkets || !nextSnapshot;
        setError(missing ? "Some live stats did not refresh." : null);
      } catch {
        if (!cancel) setError("Could not load the solar system.");
      }
    };
    void load();
    const timer = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      void load();
    }, 4000);
    return () => {
      cancel = true;
      clearInterval(timer);
    };
  }, []);

  const cards = useMemo(() => assembleBodyCards({ bodies, markets, snapshot }), [bodies, markets, snapshot]);
  const rows = useMemo(() => assembleRows(cards, filter), [cards, filter]);
  const shownCount = useMemo(
    () => rows.reduce((sum, row) => sum + (row.headVisible ? 1 : 0) + row.children.length, 0),
    [rows],
  );
  const set = <K extends keyof BodyFilter>(key: K, value: BodyFilter[K]) => {
    setFilter((current) => ({ ...current, [key]: value }));
  };

  return (
    <FullPanel
      title="Solar System"
      kicker="Bodies"
      lede={`All ${cards.length} bodies, ordered by distance from the Sun. Previews share one renderer. Click a body to close this panel and frame it.`}
      esc={props.esc}
      onClose={props.onClose}
    >
      <div data-screen="system">
        {error && <p className="warn">{error}</p>}
        <div className="toolbar system-toolbar">
          <label>
            Search
            <input
              type="search"
              aria-label="Search bodies"
              placeholder="Name, parent, deposit"
              value={filter.search}
              onChange={(event) => set("search", event.target.value)}
            />
          </label>
          <label>
            Group
            <select
              aria-label="Body group"
              value={filter.group}
              onChange={(event) => set("group", event.target.value as BodyGroupId | "all")}
            >
              <option value="all">All groups</option>
              {BODY_GROUPS.map((group) => (
                <option key={group.id} value={group.id}>
                  {group.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Kind
            <select aria-label="Body kind" value={filter.kind} onChange={(event) => set("kind", event.target.value)}>
              <option value="all">All kinds</option>
              {BODY_KINDS.map((kind) => (
                <option key={kind} value={kind}>
                  {kindLabel(kind)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Sort
            <select aria-label="Sort bodies" value={filter.sort} onChange={(event) => set("sort", event.target.value as BodySort)}>
              {BODY_SORTS.map((sort) => (
                <option key={sort.id} value={sort.id}>
                  {sort.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            <input
              type="checkbox"
              aria-label="Exchanges only"
              checked={filter.exchangeOnly}
              onChange={(event) => set("exchangeOnly", event.target.checked)}
            />
            Exchanges only
          </label>
          <span className="muted system-count" data-shown={shownCount}>
            {shownCount} of {cards.length}
          </span>
        </div>
        {rows.length === 0 && <p className="muted system-empty">No bodies match.</p>}
        {rows.map((row) => (
          <section key={row.key} className="system-row" data-parent-id={row.parentId ?? "sun"}>
            {!row.headVisible && row.children.length > 0 && (
              <p className="row-context muted" data-context={row.key}>
                {childrenContext(row.children, row.parentId)}
              </p>
            )}
            <div className="body-row">
              {row.headVisible && <BodyCardButton card={row.head} onFocus={props.onFocus} />}
              {row.children.map((card) => (
                <BodyCardButton key={card.id} card={card} onFocus={props.onFocus} />
              ))}
            </div>
          </section>
        ))}
      </div>
    </FullPanel>
  );
}
