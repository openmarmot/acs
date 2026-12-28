import type { ReactNode } from "react";
import { activityBand, activityPhrase } from "./activity";
import { BackstoryBlock } from "./backstory";
import type { AssetRef } from "./asset";
import { DealDesk } from "./deals";
import { formatCredits, type SiteView } from "./control";
import { ConditionMark } from "./condition";
import { bodyLabel, clampCulture, culturePayrollScale, cultureTone, flightBlurb, formatCulture, formatCulturePayroll, formatGoods, formatTons, formatWhen, luxuryLine, statusLabel } from "./format";
import { KindBadge, kindOf } from "./kindBadge";
import { displayColor } from "./shipShape";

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
  condition?: number;
  flight: { fromBodyId: string; toBodyId: string; departIso: string; arriveIso: string } | null;
}

export interface CorpLocation {
  key: string;
  kind: "body" | "in_transit";
  bodyId: string | null;
  name: string;
  facilities: Array<{
    id: string;
    name: string;
    kind: string;
    condition: number;
    active: boolean;
    idleSinceDay?: number | null;
    askPrice: number | null;
    residents?: number;
    luxuryNeedPerDay?: number;
    luxuryFulfillment?: number;
    amenity?: number;
    taxPerDay?: number;
  }>;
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
  residents: number;
  people: number;
}

export interface CorpCity {
  id: string;
  name: string;
  condition: number;
  capacity: number;
  residents: number;
  luxuryNeedPerDay?: number;
  luxuryFulfillment?: number;
  amenity?: number;
  taxPerDay?: number;
}

export interface CorpResident {
  bodyId: string;
  count: number;
  cities: CorpCity[];
}

export interface CorpPayrollBody {
  bodyId: string;
  people: number;
  residents: number;
  laborPoolCovered: number;
  perDay: number;
}

export interface CorpDetail {
  id: string;
  name: string;
  credits: number;
  population: number;
  residents: CorpResident[];
  residentCount: number;
  payrollPerDay: number;
  payrollPerPersonDay: number;
  cityTaxPerDay: number;
  culture: number;
  payrollBodies: CorpPayrollBody[];
  backstory: string;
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
  color?: string;
  culture?: number;
}

function ShipBlock(props: { ship: CorpShip; onSelect: (ship: CorpShip) => void; onFrame?: (ship: CorpShip) => void }) {
  const ship = props.ship;
  return (
    <div className="ship-line">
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
        {typeof ship.condition === "number" && (
          <div>
            <ConditionMark condition={ship.condition} />
          </div>
        )}
      </button>
      {props.onFrame && (
        <button
          type="button"
          className="textbtn framebtn"
          data-action="frame-ship"
          data-ship-id={ship.id}
          aria-label={`Frame ${ship.name}`}
          onClick={() => props.onFrame?.(ship)}
        >
          Frame
        </button>
      )}
    </div>
  );
}

function LocationBlock(props: {
  location: CorpLocation;
  onSelectShip: (ship: CorpShip) => void;
  onSelectAsset: (asset: AssetRef) => void;
  onFrameShip?: (ship: CorpShip) => void;
  onFrameBody?: (bodyId: string) => void;
}) {
  const location = props.location;
  if (location.kind === "in_transit") {
    return (
      <section className="loc">
        <h3>In transit</h3>
        {location.ships.map((ship) => (
          <ShipBlock key={ship.id} ship={ship} onSelect={props.onSelectShip} onFrame={props.onFrameShip} />
        ))}
      </section>
    );
  }
  const held = formatGoods(location.inventory);
  return (
    <section className="loc">
      <div className="loc-head">
        <h3>
          {location.name}
          {location.bodyId && <KindBadge kind={kindOf(location.bodyId)} />}
        </h3>
        {location.bodyId && props.onFrameBody && (
          <button
            type="button"
            className="textbtn framebtn"
            data-action="frame-body"
            data-body-id={location.bodyId}
            aria-label={`Frame ${location.name}`}
            onClick={() => {
              if (location.bodyId) props.onFrameBody?.(location.bodyId);
            }}
          >
            Frame
          </button>
        )}
      </div>
      <p className="muted">On hand: {held === "empty" ? "nothing stored" : held}.</p>
      <p className="muted" data-residents={location.residents} data-people={location.people}>
        Residents {location.residents.toLocaleString()}
        {location.people > 0 ? ` · ${location.people.toLocaleString()} people here` : ""}
      </p>
      <h4>Facilities</h4>
      {location.facilities.length === 0 && <p className="muted">None.</p>}
      {location.facilities.map((row) => (
        <button
          key={row.id}
          type="button"
          className="shipbtn"
          data-asset-id={row.id}
          data-asset-type="facility"
          onClick={() =>
            props.onSelectAsset({
              assetType: "facility",
              id: row.id,
              name: row.name,
              bodyId: location.bodyId ?? "",
            })
          }
        >
          <b>{row.name}</b>
          <ConditionMark condition={row.condition} />
          <span className="muted">
            {" "}
            · {row.kind.replaceAll("_", " ")}
            {row.kind === "city" && typeof row.residents === "number" ? ` · ${row.residents.toLocaleString()} residents` : ""}
            {row.kind === "city" ? ` · ${luxuryLine(row.luxuryNeedPerDay ?? 0, row.luxuryFulfillment ?? 0)}` : ""}
            {row.kind === "city" ? ` · tax ${formatCredits(row.taxPerDay ?? 0)} cr/day` : ""}
            {row.active ? "" : ` · idle${typeof row.idleSinceDay === "number" ? ` since day ${row.idleSinceDay}` : ""}`}
            {row.askPrice != null ? ` · listed ${Math.round(row.askPrice).toLocaleString()} cr` : ""}
          </span>
        </button>
      ))}
      <h4>Stations</h4>
      {location.warehouses.length === 0 && <p className="muted">No warehouses here.</p>}
      {location.warehouses.map((row) => (
        <button
          key={row.id}
          type="button"
          className="shipbtn"
          data-asset-id={row.id}
          data-asset-type="warehouse"
          onClick={() =>
            props.onSelectAsset({
              assetType: "warehouse",
              id: row.id,
              name: row.name,
              bodyId: location.bodyId ?? "",
            })
          }
        >
          <b>{row.name}</b>
          <span className="muted">
            {" "}
            · {formatTons(row.capacity)} t
            {row.listedRate != null && row.listedTons > 0 ? ` · ${formatTons(row.listedTons)} t listed at ${row.listedRate} cr/t/day` : ""}
            {row.askPrice != null ? ` · listed ${Math.round(row.askPrice).toLocaleString()} cr` : ""} · {formatGoods(row.inventory)}
          </span>
        </button>
      ))}
      <h4>Rented bays</h4>
      {location.bays.length === 0 && <p className="muted">No rented space here.</p>}
      {location.bays.map((row) => (
        <button
          key={row.id}
          type="button"
          className="shipbtn"
          data-asset-id={row.id}
          data-asset-type="bay"
          onClick={() =>
            props.onSelectAsset({
              assetType: "bay",
              id: row.id,
              name: `${formatTons(row.tons)} t in ${row.warehouseName}`,
              bodyId: location.bodyId ?? "",
            })
          }
        >
          <b>
            {formatTons(row.tons)} t in {row.warehouseName}
          </b>
          <span className="muted">
            {" "}
            · {row.landlordName} · {row.rate} cr/t/day
            {row.unpaid > 1 ? <span className="warn"> · unpaid {Math.round(row.unpaid).toLocaleString()} cr</span> : null} · {formatGoods(row.inventory)}
          </span>
        </button>
      ))}
      <h4>Orbit</h4>
      {location.ships.length === 0 && <p className="muted">No ships at {bodyLabel(location.bodyId ?? location.name)}.</p>}
      {location.ships.map((ship) => (
        <ShipBlock key={ship.id} ship={ship} onSelect={props.onSelectShip} onFrame={props.onFrameShip} />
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
  controlling: boolean;
  otherControlName: string | null;
  controlError: string | null;
  roles?: readonly ("legacy" | "player" | "ai")[];
  onSaveBackstory?: (text: string) => Promise<void>;
  onConnect: () => void;
  onTakeControl: () => void;
  onOpenCommand: () => void;
  onRelease: () => void;
  onSelectShip: (ship: CorpShip) => void;
  onFrameShip?: (ship: CorpShip) => void;
  onFrameBody?: (bodyId: string) => void;
  onSelectAsset: (asset: AssetRef) => void;
  charts?: ReactNode;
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
  const corp = props.corp;
  const phrase = activityPhrase(corp.lastActiveMs, props.now);
  const band = activityBand(corp.lastActiveMs, props.now);
  const credits = props.detail?.credits ?? corp.credits;
  const population = props.detail?.population ?? corp.population;
  const residents = props.detail?.residents ?? [];
  const residentCount = props.detail?.residentCount ?? residents.reduce((sum, row) => sum + row.count, 0);
  const payrollPerDay = props.detail?.payrollPerDay ?? 0;
  const payrollPerPersonDay = props.detail?.payrollPerPersonDay ?? 0;
  const cityTaxPerDay = props.detail?.cityTaxPerDay ?? 0;
  const culture = clampCulture(props.detail?.culture ?? corp.culture ?? 50);
  const cultureBand = cultureTone(culture);
  const payrollScale = culturePayrollScale(culture);
  const payrollBodies = props.detail?.payrollBodies ?? [];
  const shipCount = props.detail?.shipCount ?? corp.ships;
  const facilityCount = props.detail?.facilityCount ?? corp.facilities;
  const counted = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
  const locations = props.detail?.locations ?? [];
  const warehouseCount = locations.reduce((sum, location) => sum + location.warehouses.length, 0);

  return (
    <div className="corp-dossier" data-panel="corporation" data-corp-id={corp.id}>
        <div className="sheet-head">
          <div>
            <h2 className="corptitle">
              <span className="swatch" data-corp-color={corp.color ?? ""} style={{ background: displayColor(corp.color) }} />
              <span className={`dot ${band}`} data-activity={band} title={phrase} role="img" aria-label={phrase} />
              {corp.name}
            </h2>
            <p className="activity">{phrase}</p>
            {props.roles && props.roles.length > 0 && (
              <p className="roles">
                {props.roles.map((role) => (
                  <span key={role} className={`role role-${role}`}>
                    {role === "ai" ? "AI" : role}
                  </span>
                ))}
              </p>
            )}
          </div>
          <div className="head-actions">
            {props.controlling ? (
              <>
                <button type="button" className="action inline" data-action="open-command" onClick={props.onOpenCommand}>
                  Command center
                </button>
                <button type="button" className="action inline" data-action="release-control" onClick={props.onRelease}>
                  Release control
                </button>
              </>
            ) : (
              <button type="button" className="action inline" data-action="control-corp" onClick={props.onTakeControl}>
                Take control
              </button>
            )}
            <button type="button" className="action inline" data-action="connect-ai" onClick={props.onConnect}>
              Connect AI
            </button>
          </div>
        </div>
        {props.otherControlName && !props.controlling && (
          <p className="muted">You are {props.otherControlName}. Controlling this corporation switches.</p>
        )}
        {props.controlError && <p className="warn">{props.controlError}</p>}
        {props.deal && (
          <>
          <p className="kicker">Deals</p>
          <DealDesk
            selfId={props.deal.selfId}
            names={props.deal.names}
            simTime={props.deal.simTime}
            focusBodyId={props.deal.focusBodyId}
            sites={props.deal.sites}
            incoming={[]}
            outgoing={[]}
            expiring={[]}
            fixedToId={corp.id}
            showOffers={false}
            getToken={props.deal.getToken}
            onChanged={props.deal.onChanged}
            onRejected={props.deal.onRejected}
          />
          </>
        )}
        <p className="stats">
          <b>{Math.round(credits).toLocaleString()}</b> credits · population {population.toLocaleString()} · {counted(shipCount, "ship", "ships")} · {counted(facilityCount, "facility", "facilities")}
          {props.detail ? ` · ${counted(warehouseCount, "warehouse", "warehouses")}` : ""}
          {corp.legacy && !props.roles ? " · legacy agency" : ""}
          {" · "}
          culture{" "}
          <b className={`culture ${cultureBand}`} data-culture={culture} data-culture-tone={cultureBand}>
            {formatCulture(culture)}
          </b>{" "}
          / 100
          <span className="muted"> · {formatCulturePayroll(payrollScale)}</span>
        </p>
        {props.detail && (
          <p className="stats" data-residents={residentCount} data-payroll={payrollPerDay} data-city-tax={cityTaxPerDay}>
            Residents {residentCount.toLocaleString()}
            {residents.length > 0
              ? residents
                  .map((row) => {
                    const cities = row.cities.map((city) => `${city.name} ${city.residents.toLocaleString()}`).join(", ");
                    return ` · ${bodyLabel(row.bodyId)} ${row.count.toLocaleString()}${cities ? ` (${cities})` : ""}`;
                  })
                  .join("")
              : " · none"}
            {" · "}
            payroll <b>{formatCredits(payrollPerDay)}</b> cr/day
            {payrollPerPersonDay > 0 ? ` (${formatCredits(payrollPerPersonDay)} cr/person/day)` : ""}
            {" · "}
            city tax <b>{formatCredits(cityTaxPerDay)}</b> cr/day
          </p>
        )}
        {props.detail && residents.some((row) => row.cities.length > 0) && (
          <ul className="feed" data-luxury-cities="true">
            {residents.flatMap((row) =>
              row.cities.map((city) => (
                <li key={city.id} data-city-id={city.id} data-luxury-need={city.luxuryNeedPerDay ?? 0} data-luxury-fulfillment={city.luxuryFulfillment ?? 0} data-city-tax={city.taxPerDay ?? 0}>
                  {city.name} · {bodyLabel(row.bodyId)} · {city.residents.toLocaleString()} residents · {luxuryLine(city.luxuryNeedPerDay ?? 0, city.luxuryFulfillment ?? 0)} · tax {formatCredits(city.taxPerDay ?? 0)} cr/day
                </li>
              )),
            )}
          </ul>
        )}
        {props.detail && payrollBodies.length > 0 && (
          <p className="muted" data-payroll-bodies={payrollBodies.length}>
            Payroll by body:{" "}
            {payrollBodies
              .map((row) => {
                const relief = row.laborPoolCovered > 0 ? `, ${row.laborPoolCovered.toLocaleString()} local workers at half pay` : "";
                return `${bodyLabel(row.bodyId)} ${formatCredits(row.perDay)} cr/day for ${row.people.toLocaleString()} workers and crews${relief}`;
              })
              .join(" · ")}
          </p>
        )}
        {props.detail && <BackstoryBlock backstory={props.detail.backstory} onSave={props.onSaveBackstory} />}
        {props.error && <p className="warn">{props.error}</p>}
        {props.loading && !props.detail && <p className="muted">Loading assets…</p>}
        {props.charts}
        <div className="corp-grid">
          <div>
            <p className="kicker">Assets</p>
            {props.detail && locations.length === 0 && <p className="muted">No facilities, warehouses, bays, or ships yet.</p>}
            {locations.map((location) => (
              <LocationBlock
                key={location.key}
                location={location}
                onSelectShip={props.onSelectShip}
                onSelectAsset={props.onSelectAsset}
                onFrameShip={props.onFrameShip}
                onFrameBody={props.onFrameBody}
              />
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
  );
}
