import { getBody } from "@acs/astro";

/** Same body name the table shows. An unknown id stays as the id. */
function bodyLabel(id: string): string {
  try {
    return getBody(id).name;
  } catch {
    return id;
  }
}

/** Same status words as the table, so a search token matches what is on screen. */
function statusLabel(status: string): string {
  if (status === "in_transit") return "In transit";
  if (status === "departing") return "Waiting to depart";
  return "Orbiting";
}

/** One hull from `GET /api/ships`, plus crew when that payload or the live snapshot has it. */

export type ShipStatus = "orbiting" | "departing" | "in_transit";

export interface ShipFlight {
  fromBodyId: string;
  toBodyId: string;
  departAt: number;
  arriveAt: number;
  departIso: string;
  arriveIso: string;
}

export interface FleetShip {
  id: string;
  name: string;
  class: string;
  ownerId: string;
  ownerName: string;
  state: string;
  status: ShipStatus;
  bodyId: string;
  tankTons: number;
  tankCapacity: number;
  cargoCapacity: number;
  cargo: Record<string, number>;
  dryMass: number | null;
  ispS: number | null;
  condition: number | null;
  role: string | null;
  crew: number | null;
  askPrice: number | null;
  flight: ShipFlight | null;
}

export type FleetStatusFilter = "all" | "orbiting" | "in_transit";

export type FleetSort = "name" | "class" | "owner" | "status" | "condition" | "propellant" | "cargo" | "crew" | "ask";

export type SortDir = "asc" | "desc";

export interface FleetQuery {
  search: string;
  ownerId: string;
  shipClass: string;
  status: FleetStatusFilter;
  forSale: boolean;
  sort: FleetSort;
  direction: SortDir;
}

export const OPEN_FLEET_QUERY: FleetQuery = {
  search: "",
  ownerId: "all",
  shipClass: "all",
  status: "all",
  forSale: false,
  sort: "name",
  direction: "asc",
};

export interface FleetSummary {
  total: number;
  orbiting: number;
  departing: number;
  inTransit: number;
  /** Orbiting plus waiting to depart. Not yet on the arc. */
  atBody: number;
  cargoTons: number;
  cargoCapacity: number;
  cargoUtilization: number;
  forSale: number;
}

export interface FleetSlice {
  id: string;
  label: string;
  value: number;
}

export interface TransitView {
  active: boolean;
  fraction: number;
  remainingSec: number;
}

const CLASS_RANK = new Map<string, number>([
  ["skiff", 0],
  ["barge", 1],
  ["hopper", 2],
  ["tug", 3],
  ["hauler", 4],
  ["tanker", 5],
  ["clipper", 6],
  ["scout", 7],
  ["bulk_freighter", 8],
  ["supertanker", 9],
  ["ion_freighter", 10],
  ["superfreighter", 11],
  ["deep_liner", 12],
]);

const DEFAULT_DIR: Record<FleetSort, SortDir> = {
  name: "asc",
  class: "asc",
  owner: "asc",
  status: "asc",
  condition: "desc",
  propellant: "desc",
  cargo: "desc",
  crew: "desc",
  ask: "desc",
};

const LATE = Number.MAX_SAFE_INTEGER;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

function tonsField(row: Record<string, unknown>, keys: readonly string[]): number {
  for (const key of keys) {
    if (!(key in row)) continue;
    const n = num(row[key]);
    if (n != null && n >= 0) return n;
  }
  return 0;
}

function askOf(row: Record<string, unknown>): number | null {
  const direct = num(row.askPrice);
  if (direct != null && direct >= 0) return direct;
  if (isRecord(row.forSale)) {
    const nested = num(row.forSale.askPrice);
    if (nested != null && nested >= 0) return nested;
  }
  return null;
}

function crewOf(value: unknown): number | null {
  const n = num(value);
  if (n == null || n < 0) return null;
  return n;
}

function parseCargo(value: unknown): Record<string, number> {
  if (!isRecord(value)) return {};
  const cargo: Record<string, number> = {};
  for (const [key, amount] of Object.entries(value)) {
    const n = num(amount);
    if (n == null || n <= 1e-9) continue;
    cargo[key] = n;
  }
  return cargo;
}

function parseFlight(value: unknown): ShipFlight | null {
  if (!isRecord(value)) return null;
  const fromBodyId = text(value.fromBodyId);
  const toBodyId = text(value.toBodyId);
  const departAt = num(value.departAt);
  const arriveAt = num(value.arriveAt);
  if (!fromBodyId || !toBodyId || departAt == null || arriveAt == null) return null;
  return {
    fromBodyId,
    toBodyId,
    departAt,
    arriveAt,
    departIso: text(value.departIso) ?? "",
    arriveIso: text(value.arriveIso) ?? "",
  };
}

function statusOf(row: Record<string, unknown>, state: string, flight: ShipFlight | null): ShipStatus {
  const raw = text(row.status);
  if (raw === "orbiting" || raw === "departing" || raw === "in_transit") return raw;
  if (state === "in_transit") return "in_transit";
  if (flight) return "departing";
  return "orbiting";
}

function parseShip(value: unknown): FleetShip | null {
  if (!isRecord(value)) return null;
  const id = text(value.id);
  const name = text(value.name);
  if (!id || !name) return null;
  const flight = parseFlight(value.flight);
  const stateText = text(value.state) ?? "";
  const status = statusOf(value, stateText, flight);
  return {
    id,
    name,
    class: text(value.class) ?? "ship",
    ownerId: text(value.ownerId) ?? "",
    ownerName: text(value.ownerName) ?? "Unknown",
    state: stateText || (status === "in_transit" ? "in_transit" : "orbiting"),
    status,
    bodyId: text(value.bodyId) ?? "",
    tankTons: tonsField(value, ["tankTons", "tank"]),
    tankCapacity: tonsField(value, ["tankCapacity", "fuelCapacity"]),
    cargoCapacity: tonsField(value, ["cargoCapacity"]),
    cargo: parseCargo(value.cargo),
    dryMass: num(value.dryMassTons),
    ispS: num(value.ispS),
    condition: num(value.condition),
    role: text(value.role),
    crew: crewOf(value.crew),
    askPrice: askOf(value),
    flight,
  };
}

/** `GET /api/ships`. Null when the payload is not a ship list. Incomplete rows are dropped. */
export function parseShipList(body: unknown): FleetShip[] | null {
  if (!isRecord(body) || !Array.isArray(body.ships)) return null;
  const ships: FleetShip[] = [];
  for (const row of body.ships) {
    const ship = parseShip(row);
    if (ship) ships.push(ship);
  }
  return ships;
}

export function classLabel(value: string): string {
  const label = value.replaceAll("_", " ").trim();
  if (!label) return "Ship";
  return label.charAt(0).toUpperCase() + label.slice(1);
}

export function cargoTons(cargo: Record<string, number>): number {
  let total = 0;
  for (const amount of Object.values(cargo)) {
    if (Number.isFinite(amount) && amount > 0) total += amount;
  }
  return total;
}

/** Current over capacity, clamped to 0..1. An empty or missing capacity is 0. */
export function fillRatio(current: number, capacity: number): number {
  if (!Number.isFinite(current) || !Number.isFinite(capacity) || capacity <= 0) return 0;
  return Math.min(1, Math.max(0, current / capacity));
}

export function percentLabel(ratio: number): string {
  if (!Number.isFinite(ratio)) return "0%";
  const clamped = Math.min(1, Math.max(0, ratio));
  return `${Math.round(clamped * 100)}%`;
}

/**
 * Sim seconds from a snapshot. `syncedAtMs` and `nowMs` are the same clock
 * (both wall time, or both `performance.now`). A paused clock does not advance.
 */
export function extrapolatedSim(simTime: number, speed: number, paused: boolean, syncedAtMs: number, nowMs: number): number {
  if (!Number.isFinite(simTime)) return 0;
  if (paused || !Number.isFinite(speed) || speed === 0) return simTime;
  if (!Number.isFinite(syncedAtMs) || !Number.isFinite(nowMs)) return simTime;
  return simTime + ((nowMs - syncedAtMs) / 1000) * speed;
}

/** Whole sim seconds as a short countdown. Zero or less is "now". */
export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds)) return "—";
  const left = Math.max(0, Math.round(seconds));
  if (left <= 0) return "now";
  const days = Math.floor(left / 86400);
  const hours = Math.floor((left % 86400) / 3600);
  const minutes = Math.floor((left % 3600) / 60);
  const secs = left % 60;
  if (days > 0) return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  if (hours > 0) return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  if (minutes > 0) return secs > 0 ? `${minutes}m ${secs}s` : `${minutes}m`;
  return `${secs}s`;
}

/** Progress along an in-transit arc. Parked and departing hulls are not on the bar. */
export function transitProgress(ship: Pick<FleetShip, "status" | "flight">, simTime: number): TransitView {
  const flight = ship.flight;
  if (ship.status !== "in_transit" || !flight) return { active: false, fraction: 0, remainingSec: 0 };
  const t = Number.isFinite(simTime) ? simTime : flight.departAt;
  const span = flight.arriveAt - flight.departAt;
  const fraction = span <= 0 ? 1 : Math.min(1, Math.max(0, (t - flight.departAt) / span));
  return { active: true, fraction, remainingSec: Math.max(0, flight.arriveAt - t) };
}

/** Seconds until a filed departure. Null when the ship is not waiting. */
export function departureRemaining(ship: Pick<FleetShip, "status" | "flight">, simTime: number): number | null {
  if (ship.status !== "departing" || !ship.flight || !Number.isFinite(simTime)) return null;
  return Math.max(0, ship.flight.departAt - simTime);
}

/** Fill crew the list left out from the live snapshot. A crew already on the row wins. */
export function withCrew(ships: readonly FleetShip[], crewById: Readonly<Record<string, number>>): FleetShip[] {
  return ships.map((ship) => {
    if (ship.crew != null) return ship;
    const crew = crewById[ship.id];
    if (typeof crew !== "number" || !Number.isFinite(crew) || crew < 0) return ship;
    return { ...ship, crew };
  });
}

export function crewIndex(rows: ReadonlyArray<{ id: string; crew?: number | null }>): Record<string, number> {
  const index: Record<string, number> = {};
  for (const row of rows) {
    if (typeof row.crew !== "number" || !Number.isFinite(row.crew) || row.crew < 0) continue;
    index[row.id] = row.crew;
  }
  return index;
}

export function shipHaystack(ship: FleetShip): string {
  const place = ship.flight
    ? `${bodyLabel(ship.flight.fromBodyId)} ${bodyLabel(ship.flight.toBodyId)}`
    : bodyLabel(ship.bodyId);
  return [ship.name, ship.id, ship.ownerName, ship.ownerId, ship.class, classLabel(ship.class), place, statusLabel(ship.status), ship.bodyId]
    .join(" ")
    .toLowerCase();
}

/**
 * Orbiting includes a hull that is still waiting to depart.
 * In transit is only a coast already underway.
 */
export function statusMatches(ship: Pick<FleetShip, "status">, status: FleetStatusFilter): boolean {
  if (status === "all") return true;
  if (status === "in_transit") return ship.status === "in_transit";
  return ship.status !== "in_transit";
}

export function filterFleet(ships: readonly FleetShip[], query: FleetQuery): FleetShip[] {
  const tokens = query.search.trim().toLowerCase().split(/\s+/).filter((token) => token !== "");
  return ships.filter((ship) => {
    if (query.ownerId !== "all" && ship.ownerId !== query.ownerId) return false;
    if (query.shipClass !== "all" && ship.class !== query.shipClass) return false;
    if (query.forSale && ship.askPrice == null) return false;
    if (!statusMatches(ship, query.status)) return false;
    if (tokens.length === 0) return true;
    const hay = shipHaystack(ship);
    return tokens.every((token) => hay.includes(token));
  });
}

export function ownerChoices(ships: readonly FleetShip[]): Array<{ id: string; name: string }> {
  const names = new Map<string, string>();
  for (const ship of ships) {
    if (!ship.ownerId || names.has(ship.ownerId)) continue;
    names.set(ship.ownerId, ship.ownerName);
  }
  return [...names.entries()]
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

export function classChoices(ships: readonly FleetShip[]): string[] {
  return [...new Set(ships.map((ship) => ship.class))].sort(
    (a, b) => (CLASS_RANK.get(a) ?? 100) - (CLASS_RANK.get(b) ?? 100) || classLabel(a).localeCompare(classLabel(b)) || a.localeCompare(b),
  );
}

function cmp(value: number, direction: SortDir): number {
  if (value === 0) return 0;
  return direction === "asc" ? value : -value;
}

function byName(a: FleetShip, b: FleetShip): number {
  return a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
}

function statusKey(ship: FleetShip, simTime: number): [number, number] {
  const t = Number.isFinite(simTime) ? simTime : 0;
  if (ship.status === "in_transit") return [0, ship.flight ? ship.flight.arriveAt - t : LATE];
  if (ship.status === "departing") return [1, ship.flight ? ship.flight.departAt - t : LATE];
  return [2, 0];
}

export function nextFleetSort(query: FleetQuery, sort: FleetSort): FleetQuery {
  if (query.sort === sort) return { ...query, direction: query.direction === "asc" ? "desc" : "asc" };
  return { ...query, sort, direction: DEFAULT_DIR[sort] };
}

export function sortFleet(ships: readonly FleetShip[], sort: FleetSort, direction: SortDir, simTime: number): FleetShip[] {
  const copy = [...ships];
  copy.sort((a, b) => {
    let primary = 0;
    if (sort === "name") primary = cmp(byName(a, b), direction);
    else if (sort === "class") primary = cmp(classLabel(a.class).localeCompare(classLabel(b.class)) || a.class.localeCompare(b.class), direction);
    else if (sort === "owner") primary = cmp(a.ownerName.localeCompare(b.ownerName) || a.ownerId.localeCompare(b.ownerId), direction);
    else if (sort === "status") {
      const [ar, aw] = statusKey(a, simTime);
      const [br, bw] = statusKey(b, simTime);
      primary = cmp(ar - br, direction) || cmp(aw - bw, direction);
    } else if (sort === "condition") {
      if (a.condition == null && b.condition == null) primary = 0;
      else if (a.condition == null) primary = 1;
      else if (b.condition == null) primary = -1;
      else primary = cmp(a.condition - b.condition, direction);
    } else if (sort === "propellant") {
      primary = cmp(fillRatio(a.tankTons, a.tankCapacity) - fillRatio(b.tankTons, b.tankCapacity), direction) || cmp(a.tankTons - b.tankTons, direction);
    } else if (sort === "cargo") {
      const aTons = cargoTons(a.cargo);
      const bTons = cargoTons(b.cargo);
      primary = cmp(fillRatio(aTons, a.cargoCapacity) - fillRatio(bTons, b.cargoCapacity), direction) || cmp(aTons - bTons, direction);
    } else if (sort === "crew") {
      if (a.crew == null && b.crew == null) primary = 0;
      else if (a.crew == null) primary = 1;
      else if (b.crew == null) primary = -1;
      else primary = cmp(a.crew - b.crew, direction);
    } else if (a.askPrice == null && b.askPrice == null) primary = 0;
    else if (a.askPrice == null) primary = 1;
    else if (b.askPrice == null) primary = -1;
    else primary = cmp(a.askPrice - b.askPrice, direction);
    if (primary !== 0) return primary;
    return byName(a, b);
  });
  return copy;
}

export function selectFleet(ships: readonly FleetShip[], query: FleetQuery, simTime: number): FleetShip[] {
  return sortFleet(filterFleet(ships, query), query.sort, query.direction, simTime);
}

export function fleetSummary(ships: readonly FleetShip[]): FleetSummary {
  let orbiting = 0;
  let departing = 0;
  let inTransit = 0;
  let cargoLoaded = 0;
  let cargoCapacity = 0;
  let forSale = 0;
  for (const ship of ships) {
    if (ship.status === "in_transit") inTransit += 1;
    else if (ship.status === "departing") departing += 1;
    else orbiting += 1;
    cargoLoaded += cargoTons(ship.cargo);
    cargoCapacity += ship.cargoCapacity;
    if (ship.askPrice != null) forSale += 1;
  }
  return {
    total: ships.length,
    orbiting,
    departing,
    inTransit,
    atBody: orbiting + departing,
    cargoTons: cargoLoaded,
    cargoCapacity,
    cargoUtilization: fillRatio(cargoLoaded, cargoCapacity),
    forSale,
  };
}

export function classBreakdown(ships: readonly FleetShip[]): FleetSlice[] {
  const counts = new Map<string, number>();
  for (const ship of ships) counts.set(ship.class, (counts.get(ship.class) ?? 0) + 1);
  return [...counts.entries()]
    .map(([id, value]) => ({ id, label: classLabel(id), value }))
    .sort((a, b) => (CLASS_RANK.get(a.id) ?? 100) - (CLASS_RANK.get(b.id) ?? 100) || a.label.localeCompare(b.label) || a.id.localeCompare(b.id));
}

export function statusBreakdown(ships: readonly FleetShip[]): FleetSlice[] {
  const summary = fleetSummary(ships);
  return [
    { id: "orbiting", label: "Orbiting", value: summary.orbiting },
    { id: "departing", label: "Departing", value: summary.departing },
    { id: "in_transit", label: "In transit", value: summary.inTransit },
  ];
}

/** Hull counts by owner, largest first. Past `limit`, the tail is one Other slice. */
export function ownerBreakdown(ships: readonly FleetShip[], limit = 8): FleetSlice[] {
  const counts = new Map<string, { name: string; value: number }>();
  for (const ship of ships) {
    const id = ship.ownerId || ship.ownerName || "unknown";
    const row = counts.get(id) ?? { name: ship.ownerName || "Unknown", value: 0 };
    row.value += 1;
    counts.set(id, row);
  }
  const slices = [...counts.entries()]
    .map(([id, row]) => ({ id, label: row.name, value: row.value }))
    .sort((a, b) => b.value - a.value || a.label.localeCompare(b.label) || a.id.localeCompare(b.id));
  if (slices.length <= limit) return slices;
  const head = slices.slice(0, limit);
  const rest = slices.slice(limit).reduce((sum, row) => sum + row.value, 0);
  head.push({ id: "other", label: "Other", value: rest });
  return head;
}
