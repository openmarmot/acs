import { getBody } from "@acs/astro";

export function bodyLabel(id: string): string {
  try {
    return getBody(id).name;
  } catch {
    return id;
  }
}

export function formatTons(n: number): string {
  if (!Number.isFinite(n)) return "0";
  if (Math.abs(n) >= 100) return Math.round(n).toLocaleString();
  const rounded = Math.round(n * 10) / 10;
  return rounded.toLocaleString();
}

export function formatGoods(goods: Record<string, number> | undefined): string {
  if (!goods) return "empty";
  const parts = Object.entries(goods)
    .filter(([, amount]) => amount > 1e-4)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, amount]) => `${name.replaceAll("_", " ")} ${formatTons(amount)} t`);
  return parts.length ? parts.join(", ") : "empty";
}

export function formatWhen(iso: string): string {
  return iso.replace("T", " ").replace(/\.\d+Z$/, " UTC");
}

export function statusLabel(status: string): string {
  if (status === "in_transit") return "In transit";
  if (status === "departing") return "Waiting to depart";
  return "Orbiting";
}

export function flightBlurb(ship: {
  status: string;
  bodyId: string;
  flight: { fromBodyId: string; toBodyId: string; departIso: string; arriveIso: string } | null;
}): string {
  if (!ship.flight) return `Orbiting ${bodyLabel(ship.bodyId)}`;
  const from = bodyLabel(ship.flight.fromBodyId);
  const to = bodyLabel(ship.flight.toBodyId);
  if (ship.status === "in_transit") {
    return `${from} → ${to}. Departed ${formatWhen(ship.flight.departIso)}. ETA ${formatWhen(ship.flight.arriveIso)}.`;
  }
  return `At ${bodyLabel(ship.bodyId)}, ${from} → ${to}. Departs ${formatWhen(ship.flight.departIso)}. ETA ${formatWhen(ship.flight.arriveIso)}.`;
}
