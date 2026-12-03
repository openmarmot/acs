import { useEffect, useState } from "react";
import { parseShipAction, type ShipActionView, type SiteView } from "./control";
import { ConditionMark } from "./condition";
import { bodyLabel, formatTons, formatWhen, statusLabel } from "./format";
import { ShipOps } from "./shipOps";
import { displayColor } from "./shipShape";

interface ShipEvent {
  id: number;
  iso: string;
  type: string;
  message: string;
}

interface ShipFlight {
  fromBodyId: string;
  toBodyId: string;
  departIso: string;
  arriveIso: string;
}

interface ShipDetail {
  id: string;
  name: string;
  class: string;
  ownerId: string;
  ownerName: string;
  ownerColor?: string;
  state: string;
  status: string;
  bodyId: string;
  bodyName: string;
  dryMassTons: number;
  ispS: number;
  condition?: number;
  tankTons: number;
  fuelCapacity: number;
  cargoCapacity: number;
  cargo: Record<string, number>;
  crew: number;
  askPrice: number | null;
  flight: ShipFlight | null;
  events: ShipEvent[];
}

function classLabel(value: string): string {
  const text = value.replaceAll("_", " ").trim();
  return text || "Ship";
}

/** One decimal when the tonne value is not whole, so 235.1 does not collapse to 235. */
function formatMeasure(n: number): string {
  if (!Number.isFinite(n)) return "0";
  const rounded = Math.round(n * 10) / 10;
  const digits = Math.abs(rounded - Math.round(rounded)) < 1e-6 ? 0 : 1;
  return rounded.toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: 1 });
}

export function ShipCard(props: {
  shipId: string;
  controlId: string | null;
  sites: readonly SiteView[];
  getToken: () => string | null;
  onClose: () => void;
  onOpenOwner: (ownerId: string) => void;
  onRejected: () => void;
  onChanged: () => void;
}) {
  const [detail, setDetail] = useState<ShipDetail | null>(null);
  const [actionShip, setActionShip] = useState<ShipActionView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    setDetail(null);
    setActionShip(null);
    setError(null);
  }, [props.shipId]);

  useEffect(() => {
    let cancel = false;
    const load = async () => {
      try {
        const res = await fetch(`/api/ships/${encodeURIComponent(props.shipId)}`);
        const body = (await res.json().catch(() => null)) as (ShipDetail & { message?: string }) | null;
        if (cancel) return;
        if (!res.ok || !body || typeof body.name !== "string") {
          setError(body?.message ?? "Could not load this ship.");
          setDetail(null);
          setActionShip(null);
          return;
        }
        setDetail(body);
        setActionShip(parseShipAction(body));
        setError(null);
      } catch (err) {
        if (cancel) return;
        setError(err instanceof Error ? err.message : "Could not load this ship.");
      }
    };
    void load();
    return () => {
      cancel = true;
    };
  }, [props.shipId, reload]);

  const shown = detail;
  const title = shown?.name ?? "Ship";
  const cargo = shown
    ? Object.entries(shown.cargo)
        .filter(([, amount]) => amount > 1e-4)
        .sort(([a], [b]) => a.localeCompare(b))
    : [];
  const underway = shown?.status === "in_transit";

  return (
    <aside className="asset-card ship" data-panel="ship" data-ship-id={props.shipId} role="dialog" aria-label={title}>
      <div className="sheet-head">
        <div>
          <p className="kicker">{shown ? classLabel(shown.class) : "Ship"}</p>
          <h2>{title}</h2>
          <span className="id">{shown?.id ?? props.shipId}</span>
        </div>
        <button type="button" className="textbtn" onClick={props.onClose}>
          Close
        </button>
      </div>
      {error && <p className="warn">{error}</p>}
      {!shown && !error && <p className="muted">Loading…</p>}
      {shown && (
        <>
          <dl>
            <dt>Class</dt>
            <dd>{classLabel(shown.class)}</dd>
            <dt>Owner</dt>
            <dd>
              <button type="button" className="ownerbtn" data-owner-id={shown.ownerId} onClick={() => props.onOpenOwner(shown.ownerId)}>
                <span className="swatch" style={{ background: displayColor(shown.ownerColor) }} />
                {shown.ownerName}
              </button>
            </dd>
            <dt>State</dt>
            <dd>{statusLabel(shown.status)}</dd>
            {typeof shown.condition === "number" && (
              <>
                <dt>Condition</dt>
                <dd>
                  <ConditionMark condition={shown.condition} />
                </dd>
              </>
            )}
            {!underway && (
              <>
                <dt>Location</dt>
                <dd>{shown.bodyName || bodyLabel(shown.bodyId)}</dd>
              </>
            )}
            {shown.flight && (
              <>
                <dt>Origin</dt>
                <dd>{bodyLabel(shown.flight.fromBodyId)}</dd>
                <dt>Destination</dt>
                <dd>{bodyLabel(shown.flight.toBodyId)}</dd>
                <dt>{underway ? "Departed" : "Departs"}</dt>
                <dd>{formatWhen(shown.flight.departIso)}</dd>
                <dt>ETA</dt>
                <dd>{formatWhen(shown.flight.arriveIso)}</dd>
              </>
            )}
            <dt>Cargo</dt>
            <dd>
              {cargo.length === 0 ? (
                "none"
              ) : (
                <ul className="cargo">
                  {cargo.map(([name, amount]) => (
                    <li key={name}>
                      {name.replaceAll("_", " ")} {formatTons(amount)} t
                    </li>
                  ))}
                </ul>
              )}
            </dd>
            <dt>Propellant</dt>
            <dd>
              {formatMeasure(shown.tankTons)} / {formatMeasure(shown.fuelCapacity)} t
            </dd>
            <dt>Hold</dt>
            <dd>{formatTons(shown.cargoCapacity)} t</dd>
            <dt>Dry mass</dt>
            <dd>{formatTons(shown.dryMassTons)} t</dd>
            <dt>Isp</dt>
            <dd>{Math.round(shown.ispS)} s</dd>
            <dt>Crew</dt>
            <dd>{shown.crew}</dd>
            <dt>For sale</dt>
            <dd>{shown.askPrice != null ? `${Math.round(shown.askPrice).toLocaleString()} cr` : "not listed"}</dd>
          </dl>
          {actionShip && props.controlId && actionShip.ownerId === props.controlId && (
            <ShipOps
              ship={actionShip}
              sites={props.sites}
              getToken={props.getToken}
              onRejected={props.onRejected}
              onChanged={props.onChanged}
              onReload={() => setReload((n) => n + 1)}
            />
          )}
          <p className="kicker">Recent events</p>
          {shown.events.length === 0 && <p className="muted">No recorded events for this ship.</p>}
          <ul className="feed">
            {shown.events.map((event) => (
              <li key={event.id}>
                <time>
                  {formatWhen(event.iso)} · {event.type.replaceAll("_", " ")}
                </time>
                {event.message}
              </li>
            ))}
          </ul>
        </>
      )}
    </aside>
  );
}
