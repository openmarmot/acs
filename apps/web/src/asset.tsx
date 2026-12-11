import { useEffect, useState } from "react";
import { ConditionMark } from "./condition";
import { formatCredits } from "./control";
import { formatFulfillment, formatGoods, formatSmallTons, formatTons, formatWhen } from "./format";
import { AssetActions, type HeldAsset } from "./holdings";
import type { LandlordLeaseView } from "./control";

export interface AssetRef {
  assetType: "facility" | "warehouse" | "bay";
  id: string;
  name: string;
  bodyId: string;
}

interface AssetEvent {
  id: number;
  iso: string;
  type: string;
  message: string;
}

interface AssetDetail {
  id: string;
  assetType: string;
  name: string;
  kind: string;
  ownerId?: string;
  ownerName: string;
  landlordId?: string;
  landlordName?: string;
  warehouseName?: string;
  bodyName: string;
  bodyId: string;
  capacity: number | null;
  condition: number | null;
  active: boolean | null;
  idleSinceDay?: number | null;
  dailyFee?: number | null;
  idleDailyFee?: number | null;
  runningDailyFee?: number | null;
  output: string | null;
  inputs: Record<string, number>;
  nominalTonnesPerDay: number | null;
  residents?: number;
  luxuryNeedPerDay?: number;
  luxuryFulfillment?: number;
  amenity?: number;
  taxPerDay?: number;
  productionNote: string | null;
  inventory: Record<string, number> | null;
  askPrice: number | null;
  storedTons?: number;
  leasedTons?: number;
  listedTons?: number;
  listedRate?: number | null;
  rate?: number;
  unpaid?: number;
  seizable?: boolean;
  leases?: LandlordLeaseView[];
  events: AssetEvent[];
}

function kindLabel(detail: AssetDetail): string {
  if (detail.assetType === "warehouse") return "Station";
  if (detail.assetType === "bay") return "Rented bay";
  return detail.kind.replaceAll("_", " ");
}

function formatInputs(inputs: Record<string, number> | undefined): string {
  const parts = Object.entries(inputs ?? {}).filter(([, amount]) => amount > 0);
  if (parts.length === 0) return "none";
  return parts.map(([name, amount]) => `${amount} t ${name.replaceAll("_", " ")}`).join(", ");
}

function formatRate(detail: AssetDetail): string | null {
  if (detail.assetType !== "facility") return null;
  if (detail.nominalTonnesPerDay == null) return "none";
  const out = detail.output ? detail.output.replaceAll("_", " ") : "output";
  return `${formatTons(detail.nominalTonnesPerDay)} t/day ${out}`;
}

function endpoint(asset: AssetRef): string {
  if (asset.assetType === "facility") return `/api/facilities/${encodeURIComponent(asset.id)}`;
  if (asset.assetType === "warehouse") return `/api/warehouses/${encodeURIComponent(asset.id)}`;
  return `/api/leases/${encodeURIComponent(asset.id)}`;
}

function heldAsset(detail: AssetDetail): HeldAsset {
  return {
    id: detail.id,
    assetType: detail.assetType,
    name: detail.name,
    kind: detail.kind,
    ownerId: detail.ownerId ?? "",
    ownerName: detail.ownerName,
    landlordId: detail.landlordId ?? null,
    bodyId: detail.bodyId,
    bodyName: detail.bodyName,
    askPrice: detail.askPrice,
    capacity: detail.capacity,
    storedTons: typeof detail.storedTons === "number" ? detail.storedTons : null,
    leasedTons: typeof detail.leasedTons === "number" ? detail.leasedTons : null,
    listedTons: typeof detail.listedTons === "number" ? detail.listedTons : null,
    listedRate: detail.listedRate ?? null,
    rate: typeof detail.rate === "number" ? detail.rate : null,
    unpaid: typeof detail.unpaid === "number" ? detail.unpaid : null,
    seizable: typeof detail.seizable === "boolean" ? detail.seizable : null,
    active: typeof detail.active === "boolean" ? detail.active : null,
    inventory: detail.inventory,
    leases: Array.isArray(detail.leases) ? detail.leases.filter((lease) => lease && typeof lease.id === "string") : [],
  };
}

export function AssetPanel(props: {
  asset: AssetRef;
  revision: number;
  controlId: string | null;
  getToken: () => string | null;
  onRejected: () => void;
  onChanged: () => void;
  onClose: () => void;
}) {
  const [detail, setDetail] = useState<AssetDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setDetail(null);
    setError(null);
  }, [props.asset]);

  useEffect(() => {
    let cancel = false;
    const load = async () => {
      try {
        const res = await fetch(endpoint(props.asset));
        const body = (await res.json().catch(() => null)) as (AssetDetail & { message?: string }) | null;
        if (cancel) return;
        if (!res.ok || !body || typeof body.name !== "string") {
          setError(body?.message ?? "Could not load this asset.");
          setDetail(null);
          return;
        }
        setDetail(body);
        setError(null);
      } catch (err) {
        if (cancel) return;
        setError(err instanceof Error ? err.message : "Could not load this asset.");
      }
    };
    void load();
    return () => {
      cancel = true;
    };
  }, [props.asset, props.revision]);

  const shown = detail;
  const title = shown?.name ?? props.asset.name;
  const rate = shown ? formatRate(shown) : null;
  const held = shown?.inventory ? formatGoods(shown.inventory) : null;

  return (
    <aside className="asset-card" data-panel="asset" data-asset-id={props.asset.id} role="dialog" aria-label={title}>
      <div className="sheet-head">
        <div>
          <p className="kicker">{shown ? kindLabel(shown) : "Asset"}</p>
          <h2>{title}</h2>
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
            <dt>Owner</dt>
            <dd>{shown.ownerName}</dd>
            {shown.landlordName && (
              <>
                <dt>Landlord</dt>
                <dd>{shown.landlordName}</dd>
              </>
            )}
            {shown.warehouseName && (
              <>
                <dt>Station</dt>
                <dd>{shown.warehouseName}</dd>
              </>
            )}
            <dt>Body</dt>
            <dd>{shown.bodyName}</dd>
            <dt>Capacity</dt>
            <dd>{shown.capacity == null ? "—" : shown.assetType === "facility" ? String(shown.capacity) : `${formatTons(shown.capacity)} t`}</dd>
            {shown.kind === "city" && typeof shown.residents === "number" && (
              <>
                <dt>Residents</dt>
                <dd data-residents={shown.residents}>{shown.residents.toLocaleString()}</dd>
                <dt>Luxury need</dt>
                <dd data-luxury-need={shown.luxuryNeedPerDay ?? 0}>{formatSmallTons(shown.luxuryNeedPerDay ?? 0)} t/day</dd>
                <dt>Luxury fulfillment</dt>
                <dd data-luxury-fulfillment={shown.luxuryFulfillment ?? 0}>{formatFulfillment(shown.luxuryFulfillment ?? 0)}</dd>
                <dt>City tax</dt>
                <dd data-city-tax={shown.taxPerDay ?? 0}>{formatCredits(shown.taxPerDay ?? 0)} cr/day</dd>
              </>
            )}
            {rate && (
              <>
                <dt>Output</dt>
                <dd>{rate}</dd>
              </>
            )}
            {shown.assetType === "facility" && (
              <>
                <dt>Inputs</dt>
                <dd>{formatInputs(shown.inputs)}</dd>
              </>
            )}
            {typeof shown.condition === "number" && (
              <>
                <dt>Condition</dt>
                <dd>
                  <ConditionMark condition={shown.condition} />
                </dd>
              </>
            )}
            {typeof shown.active === "boolean" && (
              <>
                <dt>State</dt>
                <dd data-facility-state={shown.active ? "active" : "idle"}>
                  {shown.active ? "active" : "idle"}
                  {shown.active === false && typeof shown.idleSinceDay === "number" ? ` since day ${shown.idleSinceDay}` : ""}
                </dd>
              </>
            )}
            {shown.assetType === "facility" && typeof shown.dailyFee === "number" && (
              <>
                <dt>Site fee</dt>
                <dd data-site-fee={shown.dailyFee}>
                  {formatCredits(shown.dailyFee)} cr/day
                  {shown.active === false && typeof shown.runningDailyFee === "number"
                    ? ` · ${formatCredits(shown.runningDailyFee)} cr/day while running`
                    : shown.active === true && typeof shown.idleDailyFee === "number"
                      ? ` · ${formatCredits(shown.idleDailyFee)} cr/day if idled`
                      : ""}
                </dd>
              </>
            )}
            {shown.listedRate != null && (shown.listedTons ?? 0) > 0 && (
              <>
                <dt>Listed</dt>
                <dd>
                  {formatTons(shown.listedTons ?? 0)} t at {shown.listedRate} cr/t/day
                </dd>
              </>
            )}
            {typeof shown.rate === "number" && (
              <>
                <dt>Rent</dt>
                <dd>
                  {shown.rate} cr/t/day
                  {(shown.unpaid ?? 0) > 1 ? <span className="warn"> · unpaid {Math.round(shown.unpaid ?? 0).toLocaleString()} cr</span> : null}
                </dd>
              </>
            )}
            <dt>For sale</dt>
            <dd>{shown.askPrice != null ? `${Math.round(shown.askPrice).toLocaleString()} cr` : "not listed"}</dd>
            {held != null && (
              <>
                <dt>Inventory</dt>
                <dd>{held === "empty" ? "nothing stored" : held}</dd>
              </>
            )}
            {shown.assetType === "warehouse" && (shown.leases?.length ?? 0) > 0 && (
              <>
                <dt>Leases</dt>
                <dd>
                  {shown.leases?.map((lease) => (
                    <span key={lease.id} className="asset">
                      {lease.tenantName} · {formatTons(lease.tons)} t · unpaid {Math.round(lease.unpaid).toLocaleString()} cr · {formatTons(lease.storedTons)} t stored
                      {lease.seizable == null ? "" : lease.seizable ? " · seizable" : " · not seizable"}
                    </span>
                  ))}
                </dd>
              </>
            )}
          </dl>
          {shown.productionNote && <p className="muted">{shown.productionNote}</p>}
          <AssetActions asset={heldAsset(shown)} controlId={props.controlId} getToken={props.getToken} onRejected={props.onRejected} onChanged={props.onChanged} />
          <p className="kicker">Recent events</p>
          {shown.events.length === 0 && <p className="muted">No recorded events for this asset.</p>}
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
