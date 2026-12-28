import { getBody } from "@acs/astro";

/** Dropdown and prose label. A station carries a kind mark so it is not read as a moon. */
export function bodyChoiceLabel(body: { name: string; kind: string }): string {
  return body.kind === "station" ? `${body.name} · Station` : body.name;
}

export function bodyLabel(id: string): string {
  try {
    return bodyChoiceLabel(getBody(id));
  } catch {
    return id;
  }
}

/** Culture stays in 0–100. Missing or non-finite values read as the default 50. */
export const CULTURE_DEFAULT = 50;
export const CULTURE_LOW = 35;
export const CULTURE_HIGH = 75;

/** Whole-number percent for a facility condition in 0–1. */
export function conditionPercent(condition: number): number {
  if (!Number.isFinite(condition)) return 0;
  return Math.round(Math.min(1, Math.max(0, condition)) * 100);
}

export function clampCulture(value: number): number {
  if (!Number.isFinite(value)) return CULTURE_DEFAULT;
  return Math.min(100, Math.max(0, value));
}

/** Culture score as `50` or `68.4`. */
export function formatCulture(score: number): string {
  const rounded = Math.round(clampCulture(score) * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

/** Low below 35, high at 75 and above. Matches the culture_low warning band. */
export function cultureTone(score: number): "low" | "high" | "mid" {
  const value = clampCulture(score);
  if (value < CULTURE_LOW) return "low";
  if (value >= CULTURE_HIGH) return "high";
  return "mid";
}

/**
 * Payroll multiplier from culture.
 * 100 → 0.80, 50 → 1.00, 0 → 1.40. Piecewise linear.
 */
export function culturePayrollScale(culture: number): number {
  const score = clampCulture(culture);
  if (score >= 50) return 1 - ((score - 50) / 50) * 0.2;
  return 1 + ((50 - score) / 50) * 0.4;
}

export function formatCulturePayroll(scale: number): string {
  if (!Number.isFinite(scale)) return "1.00× payroll";
  return `${scale.toFixed(2)}× payroll`;
}

/** Full plants read as good. 50% and up, short of full, read as worn. Below 50% reads as poor. */
export function conditionTone(condition: number): "good" | "worn" | "poor" {
  if (!Number.isFinite(condition)) return "poor";
  if (condition >= 0.999) return "good";
  if (condition >= 0.5) return "worn";
  return "poor";
}

export function formatTons(n: number): string {
  if (!Number.isFinite(n)) return "0";
  if (Math.abs(n) >= 100) return Math.round(n).toLocaleString();
  const rounded = Math.round(n * 10) / 10;
  return rounded.toLocaleString();
}

/** Tonnes small enough that formatTons would round them to 0. */
export function formatSmallTons(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "0";
  if (n >= 10) return formatTons(n);
  const digits = n >= 1 ? 2 : n >= 0.01 ? 3 : 4;
  return n.toLocaleString(undefined, { maximumFractionDigits: digits });
}

export function luxuryLine(need: number, fulfillment: number): string {
  return `luxury need ${formatSmallTons(need)} t/day · fulfillment ${formatFulfillment(fulfillment)}`;
}

/** A 0–1 fulfillment ratio, as a percent. */
export function formatFulfillment(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "0%";
  const pct = Math.round(Math.min(1, n) * 1000) / 10;
  const text = Number.isInteger(pct) ? String(pct) : pct.toLocaleString(undefined, { maximumFractionDigits: 1 });
  return `${text}%`;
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
