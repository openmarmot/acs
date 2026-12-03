import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { BarChart, ChartFrame } from "./charts";
import { formatCredits } from "./control";
import {
  OPEN_FLEET_QUERY,
  cargoTons,
  classBreakdown,
  classChoices,
  classLabel,
  crewIndex,
  departureRemaining,
  fillRatio,
  fleetSummary,
  formatDuration,
  nextFleetSort,
  ownerBreakdown,
  ownerChoices,
  parseShipList,
  percentLabel,
  selectFleet,
  statusBreakdown,
  transitProgress,
  withCrew,
  type FleetQuery,
  type FleetShip,
  type FleetSort,
} from "./fleet";
import { ConditionMark } from "./condition";
import { bodyLabel, formatGoods, formatTons, formatWhen, statusLabel } from "./format";
import { FullPanel } from "./FullPanel";
import { attachShipPreview, retainShipStage } from "./shipPreview";
import { displayColor } from "./shipShape";

const REFRESH_MS = 4000;
const STATUS_COLOR: Record<string, string> = {
  orbiting: "#7ec8e3",
  departing: "#e6b15a",
  in_transit: "#8fd0a6",
};

function useShipList(): { ships: FleetShip[] | null; error: string | null } {
  const [ships, setShips] = useState<FleetShip[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancel = false;
    let pending = false;
    const load = async () => {
      if (pending || document.hidden) return;
      pending = true;
      try {
        const res = await fetch("/api/ships");
        const body: unknown = await res.json().catch(() => null);
        if (cancel) return;
        const next = res.ok ? parseShipList(body) : null;
        if (next == null) {
          setError("Could not load ships.");
          return;
        }
        setShips(next);
        setError(null);
      } catch {
        if (!cancel) setError("Could not load ships.");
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
  }, []);
  return { ships, error };
}

function useSceneClock(read: () => number, clockKey: number): number {
  const readRef = useRef(read);
  readRef.current = read;
  const [simTime, setSimTime] = useState(() => read());
  useEffect(() => {
    setSimTime(readRef.current());
    const timer = window.setInterval(() => setSimTime(readRef.current()), 1000);
    return () => window.clearInterval(timer);
  }, [clockKey]);
  return simTime;
}

function shortName(name: string): string {
  return name.length > 18 ? `${name.slice(0, 17)}…` : name;
}

function SortHeader(props: { label: string; title: string; sort: FleetSort; query: FleetQuery; onSort: (sort: FleetSort) => void }) {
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

function Gauge(props: { ratio: number; text: string; label: string; tone: "tank" | "cargo" | "transit" | "low" }) {
  const pct = Math.round(Math.min(1, Math.max(0, props.ratio)) * 100);
  return (
    <div className="gauge">
      <div className={`meter ${props.tone}`} role="meter" aria-label={props.label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
        <span className="meter-fill" style={{ width: `${pct}%` }} />
      </div>
      <span className="meter-read">{props.text}</span>
    </div>
  );
}

function ShipThumb(props: { ship: FleetShip; color: string; index: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [fallback, setFallback] = useState(false);
  useLayoutEffect(() => {
    const canvas = ref.current;
    if (!canvas || fallback) return;
    return attachShipPreview(
      { shipId: props.ship.id, shipClass: props.ship.class, color: props.color, index: props.index },
      canvas,
      () => setFallback(true),
    );
  }, [props.ship.id, props.ship.class, props.color, props.index, fallback]);
  if (fallback) {
    return (
      <span
        className="ship-preview fallback"
        data-ship-preview-fallback={props.ship.id}
        data-ship-class={props.ship.class}
        style={{ background: props.color }}
        aria-hidden="true"
      />
    );
  }
  return <canvas ref={ref} className="ship-preview" data-ship-preview={props.ship.id} data-ship-class={props.ship.class} aria-hidden="true" />;
}

function PlaceCell(props: { ship: FleetShip; simTime: number }) {
  const ship = props.ship;
  const flight = ship.flight;
  if (ship.status === "in_transit" && flight) {
    const progress = transitProgress(ship, props.simTime);
    const eta = formatDuration(progress.remainingSec);
    const arrive = flight.arriveIso ? formatWhen(flight.arriveIso) : "";
    return (
      <div>
        <div>{statusLabel(ship.status)}</div>
        <div className="route-line">
          {bodyLabel(flight.fromBodyId)} → {bodyLabel(flight.toBodyId)}
        </div>
        <Gauge ratio={progress.fraction} tone="transit" label={`${ship.name} transit`} text={arrive ? `ETA ${eta} · ${arrive}` : `ETA ${eta}`} />
      </div>
    );
  }
  if (flight && ship.status === "departing") {
    const wait = departureRemaining(ship, props.simTime);
    const depart = flight.departIso ? formatWhen(flight.departIso) : "";
    const arrive = flight.arriveIso ? formatWhen(flight.arriveIso) : "";
    return (
      <div>
        <div>{statusLabel(ship.status)}</div>
        <div className="route-line">
          At {bodyLabel(ship.bodyId)} · {bodyLabel(flight.fromBodyId)} → {bodyLabel(flight.toBodyId)}
        </div>
        <span className="meter-read">
          {wait == null ? "" : `Departs in ${formatDuration(wait)}`}
          {depart ? ` · ${depart}` : ""}
          {arrive ? ` · ETA ${arrive}` : ""}
        </span>
      </div>
    );
  }
  return (
    <div>
      <div>{statusLabel(ship.status)}</div>
      <span className="muted">Orbiting {bodyLabel(ship.bodyId)}</span>
    </div>
  );
}

export function ShipsPanel(props: {
  esc: boolean;
  readSimTime: () => number;
  clockKey: number;
  colors: Record<string, string | undefined>;
  crew: ReadonlyArray<{ id: string; crew?: number | null }>;
  onClose: () => void;
  onSelect: (ship: FleetShip) => void;
  onOpenOwner: (ownerId: string) => void;
}) {
  const loaded = useShipList();
  const simTime = useSceneClock(props.readSimTime, props.clockKey);
  useLayoutEffect(() => retainShipStage(), []);
  const [query, setQuery] = useState<FleetQuery>(OPEN_FLEET_QUERY);
  const roster = useMemo(() => withCrew(loaded.ships ?? [], crewIndex(props.crew)), [loaded.ships, props.crew]);
  const summary = useMemo(() => fleetSummary(roster), [roster]);
  const shown = useMemo(() => selectFleet(roster, query, simTime), [roster, query, simTime]);
  const owners = useMemo(() => ownerChoices(roster), [roster]);
  const classes = useMemo(() => classChoices(roster), [roster]);
  const byClass = useMemo(() => classBreakdown(roster), [roster]);
  const byStatus = useMemo(() => statusBreakdown(roster), [roster]);
  const byOwner = useMemo(() => ownerBreakdown(roster), [roster]);
  const ownerOptions = query.ownerId !== "all" && !owners.some((row) => row.id === query.ownerId) ? [{ id: query.ownerId, name: query.ownerId }, ...owners] : owners;
  const classOptions = query.shipClass !== "all" && !classes.includes(query.shipClass) ? [query.shipClass, ...classes] : classes;
  const lede =
    loaded.ships == null
      ? "Every hull in the system."
      : `${summary.total} ${summary.total === 1 ? "hull" : "hulls"}. ${summary.orbiting} orbiting, ${summary.departing} waiting to depart, ${summary.inTransit} in transit. Choose a hull to frame it. Thumbnails show that hull in the owner's color.`;

  return (
    <FullPanel title="Ships" kicker="Fleet" lede={lede} esc={props.esc} onClose={props.onClose}>
      <div data-screen="ships">
        {loaded.error && <p className="warn">{loaded.error}</p>}
        {loaded.ships == null && !loaded.error && <p className="muted">Loading ships…</p>}
        {roster.length > 0 && (
          <>
            <div className="fleet-kpis">
              <article className="fleet-kpi" data-kpi="ships">
                <span>Ships</span>
                <b>{summary.total}</b>
              </article>
              <article className="fleet-kpi" data-kpi="orbiting">
                <span>Orbiting</span>
                <b>{summary.orbiting}</b>
                <small>{summary.departing > 0 ? `${summary.departing} waiting to depart` : "Parked"}</small>
              </article>
              <article className="fleet-kpi" data-kpi="transit">
                <span>In transit</span>
                <b>{summary.inTransit}</b>
                <small>On an arc</small>
              </article>
              <article className="fleet-kpi" data-kpi="cargo">
                <span>Cargo</span>
                <b>{percentLabel(summary.cargoUtilization)}</b>
                <small>
                  {formatTons(summary.cargoTons)} / {formatTons(summary.cargoCapacity)} t
                </small>
              </article>
              <article className="fleet-kpi" data-kpi="sale">
                <span>For sale</span>
                <b>{summary.forSale}</b>
                <small>{summary.forSale === 1 ? "listing" : "listings"}</small>
              </article>
            </div>
            <div className="fleet-charts">
              <ChartFrame title="By class" note="Hulls in the fleet.">
                <BarChart
                  orientation="horizontal"
                  ariaLabel="Ships by class"
                  bars={byClass.map((row) => ({ id: row.id, label: shortName(row.label), value: row.value }))}
                  valueFormat={(value) => String(Math.round(value))}
                />
              </ChartFrame>
              <ChartFrame title="Where they are" note="Orbiting, waiting to depart, and in transit.">
                <BarChart
                  orientation="horizontal"
                  ariaLabel="Orbiting versus in transit"
                  bars={byStatus.map((row) => ({ id: row.id, label: row.label, value: row.value, color: STATUS_COLOR[row.id] }))}
                  valueFormat={(value) => String(Math.round(value))}
                />
              </ChartFrame>
              <ChartFrame title="By corporation" note="Share of the fleet, by hull.">
                <BarChart
                  orientation="horizontal"
                  ariaLabel="Fleet share by corporation"
                  bars={byOwner.map((row) => ({
                    id: row.id,
                    label: shortName(row.label),
                    value: row.value,
                    color: row.id === "other" ? undefined : displayColor(props.colors[row.id]),
                  }))}
                  valueFormat={(value) => String(Math.round(value))}
                />
              </ChartFrame>
            </div>
          </>
        )}
        {loaded.ships != null && (
          <div className="toolbar fleet-toolbar">
            <label>
              Search
              <input
                type="search"
                aria-label="Search ships"
                placeholder="Name, owner, body"
                value={query.search}
                onChange={(event) => setQuery((current) => ({ ...current, search: event.target.value }))}
              />
            </label>
            <label>
              Owner
              <select aria-label="Filter by owner" value={query.ownerId} onChange={(event) => setQuery((current) => ({ ...current, ownerId: event.target.value }))}>
                <option value="all">All owners</option>
                {ownerOptions.map((owner) => (
                  <option key={owner.id} value={owner.id}>
                    {owner.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Class
              <select aria-label="Filter by class" value={query.shipClass} onChange={(event) => setQuery((current) => ({ ...current, shipClass: event.target.value }))}>
                <option value="all">All classes</option>
                {classOptions.map((shipClass) => (
                  <option key={shipClass} value={shipClass}>
                    {classLabel(shipClass)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Status
              <select
                aria-label="Filter by status"
                value={query.status}
                onChange={(event) => setQuery((current) => ({ ...current, status: event.target.value as FleetQuery["status"] }))}
              >
                <option value="all">All</option>
                <option value="orbiting">Orbiting</option>
                <option value="in_transit">In transit</option>
              </select>
            </label>
            <label>
              <input
                type="checkbox"
                aria-label="For sale only"
                checked={query.forSale}
                onChange={(event) => setQuery((current) => ({ ...current, forSale: event.target.checked }))}
              />
              For sale
            </label>
            <span className="muted fleet-count" data-shown={shown.length} data-total={roster.length}>
              {shown.length} of {roster.length}
            </span>
          </div>
        )}
        {loaded.ships != null && roster.length === 0 && !loaded.error && <p className="muted">No ships yet.</p>}
        {roster.length > 0 && shown.length === 0 && <p className="muted">No ships match.</p>}
        {shown.length > 0 && (
          <div className="fleet-wrap">
            <table className="summary-table fleet-table" aria-label="Fleet">
              <thead>
                <tr>
                  <SortHeader label="Ship" title="Ship name" sort="name" query={query} onSort={(sort) => setQuery((current) => nextFleetSort(current, sort))} />
                  <SortHeader label="Class" title="Ship class" sort="class" query={query} onSort={(sort) => setQuery((current) => nextFleetSort(current, sort))} />
                  <SortHeader label="Owner" title="Owning corporation" sort="owner" query={query} onSort={(sort) => setQuery((current) => nextFleetSort(current, sort))} />
                  <SortHeader label="Status" title="Status and ETA" sort="status" query={query} onSort={(sort) => setQuery((current) => nextFleetSort(current, sort))} />
                  <SortHeader label="Condition" title="Hull condition" sort="condition" query={query} onSort={(sort) => setQuery((current) => nextFleetSort(current, sort))} />
                  <SortHeader label="Propellant" title="Tank fill" sort="propellant" query={query} onSort={(sort) => setQuery((current) => nextFleetSort(current, sort))} />
                  <SortHeader label="Cargo" title="Hold fill" sort="cargo" query={query} onSort={(sort) => setQuery((current) => nextFleetSort(current, sort))} />
                  <SortHeader label="Crew" title="Crew aboard" sort="crew" query={query} onSort={(sort) => setQuery((current) => nextFleetSort(current, sort))} />
                  <SortHeader label="Ask" title="Listed ask price" sort="ask" query={query} onSort={(sort) => setQuery((current) => nextFleetSort(current, sort))} />
                </tr>
              </thead>
              <tbody>
                {shown.map((ship, index) => {
                  const held = cargoTons(ship.cargo);
                  const tankRatio = fillRatio(ship.tankTons, ship.tankCapacity);
                  const cargo = formatGoods(ship.cargo);
                  const color = displayColor(props.colors[ship.ownerId]);
                  return (
                    <tr key={ship.id} data-ship-id={ship.id} data-status={ship.status} onClick={() => props.onSelect(ship)}>
                      <td className="ship-cell">
                        <div className="ship-id-cell">
                          <ShipThumb ship={ship} color={color} index={index} />
                          <button
                            type="button"
                            className="shipbtn"
                            onClick={(event) => {
                              event.stopPropagation();
                              props.onSelect(ship);
                            }}
                          >
                            <span>{ship.name}</span>
                            <span className="id">{ship.id}</span>
                          </button>
                        </div>
                      </td>
                      <td className="class-cell">
                        <span>{classLabel(ship.class)}</span>
                        {ship.role ? <span className="class-role">{ship.role}</span> : null}
                        {ship.dryMass != null && (
                          <span className="class-role">
                            {formatTons(ship.dryMass)} t dry · {formatTons(ship.tankCapacity)} t tank · {formatTons(ship.cargoCapacity)} t hold
                            {ship.ispS != null ? ` · ${Math.round(ship.ispS)} s` : ""}
                          </span>
                        )}
                      </td>
                      <td>
                        <button
                          type="button"
                          className="ownerlink"
                          data-owner-id={ship.ownerId}
                          onClick={(event) => {
                            event.stopPropagation();
                            if (ship.ownerId) props.onOpenOwner(ship.ownerId);
                          }}
                        >
                          <span className="swatch" style={{ background: displayColor(props.colors[ship.ownerId]) }} />
                          {ship.ownerName}
                        </button>
                      </td>
                      <td>
                        <PlaceCell ship={ship} simTime={simTime} />
                      </td>
                      <td>{ship.condition == null ? <span className="muted">—</span> : <ConditionMark condition={ship.condition} />}</td>
                      <td>
                        <Gauge
                          ratio={tankRatio}
                          tone={tankRatio < 0.2 ? "low" : "tank"}
                          label={`${ship.name} propellant`}
                          text={`${formatTons(ship.tankTons)} / ${formatTons(ship.tankCapacity)} t · ${percentLabel(tankRatio)}`}
                        />
                      </td>
                      <td>
                        <Gauge
                          ratio={fillRatio(held, ship.cargoCapacity)}
                          tone="cargo"
                          label={`${ship.name} cargo`}
                          text={`${formatTons(held)} / ${formatTons(ship.cargoCapacity)} t · ${percentLabel(fillRatio(held, ship.cargoCapacity))}`}
                        />
                        <span className="cargo-line" title={cargo}>
                          {cargo}
                        </span>
                      </td>
                      <td className="num">{ship.crew == null ? "—" : ship.crew}</td>
                      <td>
                        {ship.askPrice == null ? (
                          <span className="muted">—</span>
                        ) : (
                          <span className="flag flag-ask" data-ask={ship.askPrice}>
                            {formatCredits(ship.askPrice)} cr
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </FullPanel>
  );
}
