import { activityBand, activityPhrase } from "./activity";
import { bodyLabel, flightBlurb, formatGoods, formatTons, formatWhen, statusLabel } from "./format";
import { corpColor } from "./shipShape";

export interface CorpShip {
  id: string;
  name: string;
  class: string;
  state: string;
  status: string;
  bodyId: string;
  tank: number;
  tankCapacity: number;
  cargo: Record<string, number>;
  flight: { fromBodyId: string; toBodyId: string; departIso: string; arriveIso: string } | null;
}

export interface CorpLocation {
  key: string;
  kind: "body" | "in_transit";
  bodyId: string | null;
  name: string;
  facilities: Array<{ id: string; name: string; kind: string; condition: number; active: boolean; askPrice: number | null }>;
  warehouses: Array<{
    id: string;
    name: string;
    capacity: number;
    listedTons: number;
    listedRate: number | null;
    askPrice: number | null;
    inventory: Record<string, number>;
  }>;
  bays: Array<{
    id: string;
    warehouseId: string;
    warehouseName: string;
    landlordName: string;
    tons: number;
    rate: number;
    unpaid: number;
    inventory: Record<string, number>;
  }>;
  ships: CorpShip[];
  inventory: Record<string, number>;
}

export interface CorpDetail {
  id: string;
  name: string;
  credits: number;
  population: number;
  shipCount: number;
  facilityCount: number;
  legacy: boolean;
  locations: CorpLocation[];
}

export interface CorpEvent {
  id: number;
  simTime: number;
  iso: string;
  type: string;
  message: string;
}

interface LeaderCorp {
  id: string;
  name: string;
  credits: number;
  population: number;
  ships: number;
  facilities: number;
  legacy: boolean;
  lastActiveMs: number | null;
}

function ShipBlock(props: { ship: CorpShip; onSelect: (ship: CorpShip) => void }) {
  const ship = props.ship;
  return (
    <button type="button" className="shipbtn" data-ship-id={ship.id} onClick={() => props.onSelect(ship)}>
      <b>{ship.name}</b> <span className="id">{ship.id}</span>
      <span className="muted">
        {" "}
        · {ship.class} · {statusLabel(ship.status)}
      </span>
      <div className="muted">{flightBlurb(ship)}</div>
      <div className="muted">
        Tank {formatTons(ship.tank)} / {formatTons(ship.tankCapacity)} t · hold {formatGoods(ship.cargo)}
      </div>
    </button>
  );
}

function LocationBlock(props: { location: CorpLocation; onSelectShip: (ship: CorpShip) => void }) {
  const location = props.location;
  if (location.kind === "in_transit") {
    return (
      <section className="loc">
        <h3>In transit</h3>
        {location.ships.map((ship) => (
          <ShipBlock key={ship.id} ship={ship} onSelect={props.onSelectShip} />
        ))}
      </section>
    );
  }
  const held = formatGoods(location.inventory);
  return (
    <section className="loc">
      <h3>{location.name}</h3>
      <p className="muted">On hand: {held === "empty" ? "nothing stored" : held}.</p>
      <h4>Facilities</h4>
      {location.facilities.length === 0 && <p className="muted">None.</p>}
      {location.facilities.map((row) => (
        <p key={row.id} className="asset">
          {row.name} · {row.kind.replaceAll("_", " ")} · {Math.round(row.condition * 100)}%
          {row.active ? "" : " · idle"}
          {row.askPrice != null ? ` · listed ${Math.round(row.askPrice).toLocaleString()} cr` : ""}
        </p>
      ))}
      <h4>Stations</h4>
      {location.warehouses.length === 0 && <p className="muted">No warehouses here.</p>}
      {location.warehouses.map((row) => (
        <p key={row.id} className="asset">
          {row.name} · {formatTons(row.capacity)} t
          {row.listedRate != null && row.listedTons > 0 ? ` · ${formatTons(row.listedTons)} t listed at ${row.listedRate} cr/t/day` : ""}
          {row.askPrice != null ? ` · listed ${Math.round(row.askPrice).toLocaleString()} cr` : ""}
          <span className="muted"> · {formatGoods(row.inventory)}</span>
        </p>
      ))}
      <h4>Rented bays</h4>
      {location.bays.length === 0 && <p className="muted">No rented space here.</p>}
      {location.bays.map((row) => (
        <p key={row.id} className="asset">
          {formatTons(row.tons)} t in {row.warehouseName} ({row.landlordName}) at {row.rate} cr/t/day
          {row.unpaid > 1 ? <span className="warn"> · unpaid {Math.round(row.unpaid).toLocaleString()} cr</span> : null}
          <span className="muted"> · {formatGoods(row.inventory)}</span>
        </p>
      ))}
      <h4>Orbit</h4>
      {location.ships.length === 0 && <p className="muted">No ships at {bodyLabel(location.bodyId ?? location.name)}.</p>}
      {location.ships.map((ship) => (
        <ShipBlock key={ship.id} ship={ship} onSelect={props.onSelectShip} />
      ))}
    </section>
  );
}

export function CorpPanel(props: {
  corp: LeaderCorp;
  detail: CorpDetail | null;
  events: CorpEvent[];
  loading: boolean;
  error: string | null;
  now: number;
  onClose: () => void;
  onConnect: () => void;
  onSelectShip: (ship: CorpShip) => void;
}) {
  const corp = props.corp;
  const phrase = activityPhrase(corp.lastActiveMs, props.now);
  const band = activityBand(corp.lastActiveMs, props.now);
  const credits = props.detail?.credits ?? corp.credits;
  const population = props.detail?.population ?? corp.population;
  const shipCount = props.detail?.shipCount ?? corp.ships;
  const facilityCount = props.detail?.facilityCount ?? corp.facilities;
  const counted = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
  const locations = props.detail?.locations ?? [];

  return (
    <div className="sheet-back corp" onClick={props.onClose}>
      <div className="sheet corp" data-panel="corporation" onClick={(event) => event.stopPropagation()} role="dialog" aria-label={corp.name}>
        <div className="sheet-head">
          <div>
            <h2 className="corptitle">
              <span className="swatch" style={{ background: corpColor(corp.id) }} />
              <span className={`dot ${band}`} data-activity={band} title={phrase} role="img" aria-label={phrase} />
              {corp.name}
            </h2>
            <p className="activity">{phrase}</p>
          </div>
          <div className="head-actions">
            <button type="button" className="action inline" onClick={props.onConnect}>
              Connect AI
            </button>
            <button type="button" className="textbtn" onClick={props.onClose}>
              Close
            </button>
          </div>
        </div>
        <p className="stats">
          <b>{Math.round(credits).toLocaleString()}</b> credits · population {population.toLocaleString()} · {counted(shipCount, "ship", "ships")} · {counted(facilityCount, "facility", "facilities")}
          {corp.legacy ? " · legacy agency" : ""}
        </p>
        {props.error && <p className="warn">{props.error}</p>}
        {props.loading && !props.detail && <p className="muted">Loading assets…</p>}
        <div className="corp-grid">
          <div>
            <p className="kicker">Assets</p>
            {props.detail && locations.length === 0 && <p className="muted">No facilities, warehouses, bays, or ships yet.</p>}
            {locations.map((location) => (
              <LocationBlock key={location.key} location={location} onSelectShip={props.onSelectShip} />
            ))}
          </div>
          <div>
            <p className="kicker">Recent activity</p>
            {props.detail && props.events.length === 0 && <p className="muted">No recorded activity yet.</p>}
            <ul className="feed">
              {props.events.map((event) => (
                <li key={event.id}>
                  <time>
                    {formatWhen(event.iso)} · {event.type.replaceAll("_", " ")}
                  </time>
                  {event.message}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}
