/** Comparison, history, and trade math for the Corporations panel. The panel draws these rows; tests cover the numbers. */

import type { CorpDetail, CorpEvent, CorpLocation } from "./corporation.tsx";

export type CorpRole = "legacy" | "player" | "ai";

export const CORP_SORTS = ["name", "tag", "credits", "netWorth", "population", "residents", "payroll", "culture", "ships", "facilities", "warehouses", "activity"] as const;

export type CorpSort = (typeof CORP_SORTS)[number];

export type CorpRoleFilter = "all" | CorpRole;

export interface ComparisonQuery {
  text: string;
  role: CorpRoleFilter;
  sort: CorpSort;
  direction: "asc" | "desc";
}

export const OPEN_COMPARISON: ComparisonQuery = {
  text: "",
  role: "all",
  sort: "credits",
  direction: "desc",
};

export interface CorpBoardRow {
  id: string;
  name: string;
  credits: number;
  population: number;
  residentCount: number;
  payrollPerDay: number;
  culture: number;
  ships: number;
  facilities: number;
  legacy: boolean;
  lastActiveMs: number | null;
  color?: string;
}

export interface CorpHistoryPoint {
  simTime: number;
  iso: string | null;
  corpId: string;
  name: string | null;
  credits: number;
  netWorth: number;
  population: number;
  ships: number;
  facilities: number;
  warehouses: number;
}

export interface CorpTrade {
  id: number;
  simTime: number;
  iso: string | null;
  message: string;
  bodyId: string | null;
  commodity: string | null;
  tons: number | null;
  price: number | null;
  notional: number | null;
  fee: number | null;
  buyerId: string | null;
  sellerId: string | null;
  buyerName: string | null;
  sellerName: string | null;
}

export interface ComparisonRow {
  id: string;
  name: string;
  color: string | null;
  credits: number;
  netWorth: number;
  /** False when no daily mark exists yet and net worth falls back to credits. */
  marked: boolean;
  population: number;
  residentCount: number;
  payrollPerDay: number;
  culture: number;
  ships: number;
  facilities: number;
  warehouses: number;
  lastActiveMs: number | null;
  legacy: boolean;
  you: boolean;
  roles: CorpRole[];
  spark: number[];
}

export interface ChartSample {
  x: number;
  y: number;
}

export interface TradeShare {
  corpId: string;
  name: string;
  notional: number;
  count: number;
  /** Fraction of printed notional. Both sides of a corp-to-corp print split it, so shares sum to 1 minus the unattributed remainder. */
  share: number;
}

export interface TradeShareReport {
  total: number;
  unattributed: number;
  rows: TradeShare[];
}

export interface CorpInteraction {
  key: string;
  leftId: string;
  rightId: string;
  leftName: string;
  rightName: string;
  notional: number;
  count: number;
  leftBought: number;
  rightBought: number;
}

export interface BodyHoldings {
  bodyId: string;
  name: string;
  facilities: number;
  warehouses: number;
  ships: number;
  total: number;
}

export const IN_TRANSIT_BODY = "in_transit";

const NUMERIC_SORTS = new Set<CorpSort>(["credits", "netWorth", "population", "residents", "payroll", "culture", "ships", "facilities", "warehouses", "activity"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

function countOf(value: unknown): number {
  const n = num(value);
  if (n == null || n < 0) return 0;
  return n;
}

function cultureOf(value: unknown): number {
  const n = num(value);
  if (n == null) return 50;
  return Math.min(100, Math.max(0, n));
}

/**
 * Legacy agencies keep that tag. The corporation this browser controls is the player.
 * A founded corporation with nobody at the controls is tagged AI.
 */
export function corpRoles(legacy: boolean, controlled: boolean): CorpRole[] {
  const roles: CorpRole[] = [];
  if (legacy) roles.push("legacy");
  if (controlled) roles.push("player");
  if (!legacy && !controlled) roles.push("ai");
  return roles;
}

export function roleLabel(roles: readonly CorpRole[]): string {
  return roles.join(" · ");
}

export function parseCorpHistory(body: unknown): CorpHistoryPoint[] | null {
  if (!isRecord(body) || !Array.isArray(body.points)) return null;
  const points: CorpHistoryPoint[] = [];
  for (const row of body.points) {
    if (!isRecord(row)) continue;
    const simTime = num(row.simTime);
    const corpId = text(row.corpId);
    const credits = num(row.credits);
    const netWorth = num(row.netWorth);
    if (simTime == null || !corpId || credits == null || netWorth == null) continue;
    points.push({
      simTime,
      iso: text(row.iso),
      corpId,
      name: text(row.name),
      credits,
      netWorth,
      population: countOf(row.population),
      ships: countOf(row.ships),
      facilities: countOf(row.facilities),
      warehouses: countOf(row.warehouses),
    });
  }
  return points;
}

export function parseCorpTrades(body: unknown): CorpTrade[] | null {
  if (!isRecord(body) || !Array.isArray(body.trades)) return null;
  const trades: CorpTrade[] = [];
  for (const row of body.trades) {
    if (!isRecord(row)) continue;
    const id = num(row.id);
    const simTime = num(row.simTime);
    if (id == null || simTime == null) continue;
    trades.push({
      id,
      simTime,
      iso: text(row.iso),
      message: typeof row.message === "string" ? row.message : "",
      bodyId: text(row.bodyId),
      commodity: text(row.commodity),
      tons: num(row.tons),
      price: num(row.price),
      notional: num(row.notional),
      fee: num(row.fee),
      buyerId: text(row.buyerId),
      sellerId: text(row.sellerId),
      buyerName: text(row.buyerName),
      sellerName: text(row.sellerName),
    });
  }
  return trades;
}

function locationKind(value: unknown): CorpLocation["kind"] | null {
  return value === "body" || value === "in_transit" ? value : null;
}

function parseLocation(row: unknown): CorpLocation | null {
  if (!isRecord(row)) return null;
  const kind = locationKind(row.kind);
  const key = text(row.key);
  const name = text(row.name);
  if (!kind || !key || !name) return null;
  if (!Array.isArray(row.facilities) || !Array.isArray(row.warehouses) || !Array.isArray(row.ships)) return null;
  const bodyId = text(row.bodyId);
  const inventory = isRecord(row.inventory) ? (row.inventory as CorpLocation["inventory"]) : {};
  return {
    ...(row as unknown as CorpLocation),
    key,
    kind,
    bodyId,
    name,
    facilities: row.facilities as CorpLocation["facilities"],
    warehouses: row.warehouses as CorpLocation["warehouses"],
    bays: (Array.isArray(row.bays) ? row.bays : []) as CorpLocation["bays"],
    ships: row.ships as CorpLocation["ships"],
    inventory,
    residents: countOf(row.residents),
    people: countOf(row.people),
  };
}

function cityRows(value: unknown): CorpDetail["residents"][number]["cities"] {
  if (!Array.isArray(value)) return [];
  const rows: CorpDetail["residents"][number]["cities"] = [];
  for (const row of value) {
    if (!isRecord(row)) continue;
    const id = text(row.id);
    const name = text(row.name);
    if (!id || !name) continue;
    rows.push({
      id,
      name,
      condition: num(row.condition) ?? 0,
      capacity: num(row.capacity) ?? 0,
      residents: countOf(row.residents),
      luxuryNeedPerDay: num(row.luxuryNeedPerDay) ?? 0,
      luxuryFulfillment: num(row.luxuryFulfillment) ?? 0,
      amenity: num(row.amenity) ?? 0,
      taxPerDay: num(row.taxPerDay) ?? 0,
    });
  }
  return rows;
}

function residentRows(value: unknown): Array<{ bodyId: string; count: number; cities: CorpDetail["residents"][number]["cities"] }> {
  if (!Array.isArray(value)) return [];
  const rows: Array<{ bodyId: string; count: number; cities: CorpDetail["residents"][number]["cities"] }> = [];
  for (const row of value) {
    if (!isRecord(row)) continue;
    const bodyId = text(row.bodyId);
    const count = countOf(row.count);
    const cities = cityRows(row.cities);
    if (!bodyId || (count <= 0 && cities.length === 0)) continue;
    rows.push({ bodyId, count, cities });
  }
  return rows;
}

function payrollBodies(value: unknown): Array<{ bodyId: string; people: number; residents: number; laborPoolCovered: number; perDay: number }> {
  if (!Array.isArray(value)) return [];
  const rows: Array<{ bodyId: string; people: number; residents: number; laborPoolCovered: number; perDay: number }> = [];
  for (const row of value) {
    if (!isRecord(row)) continue;
    const bodyId = text(row.bodyId);
    if (!bodyId) continue;
    rows.push({
      bodyId,
      people: countOf(row.people),
      residents: countOf(row.residents),
      laborPoolCovered: countOf(row.laborPoolCovered),
      perDay: num(row.perDay) ?? 0,
    });
  }
  return rows;
}

export function parseCorpDetail(body: unknown): CorpDetail | null {
  if (!isRecord(body) || !Array.isArray(body.locations)) return null;
  const id = text(body.id);
  const name = text(body.name);
  if (!id || !name) return null;
  const locations: CorpLocation[] = [];
  for (const row of body.locations) {
    const location = parseLocation(row);
    if (location) locations.push(location);
  }
  return {
    ...(body as unknown as CorpDetail),
    id,
    name,
    credits: num(body.credits) ?? 0,
    population: countOf(body.population),
    residents: residentRows(body.residents),
    residentCount: countOf(body.residentCount),
    payrollPerDay: num(body.payrollPerDay) ?? 0,
    payrollPerPersonDay: num(body.payrollPerPersonDay) ?? 0,
    cityTaxPerDay: num(body.cityTaxPerDay) ?? 0,
    culture: cultureOf(body.culture),
    payrollBodies: payrollBodies(body.payrollBodies),
    shipCount: countOf(body.shipCount),
    facilityCount: countOf(body.facilityCount),
    legacy: body.legacy === true,
    backstory: typeof body.backstory === "string" ? body.backstory.trim() : "",
    locations,
  };
}

export function parseCorpEvents(body: unknown): CorpEvent[] | null {
  if (!isRecord(body) || !Array.isArray(body.events)) return null;
  const events: CorpEvent[] = [];
  for (const row of body.events) {
    if (!isRecord(row)) continue;
    const id = num(row.id);
    const simTime = num(row.simTime);
    if (id == null || simTime == null) continue;
    events.push({
      id,
      simTime,
      iso: text(row.iso) ?? "",
      type: text(row.type) ?? "event",
      message: typeof row.message === "string" ? row.message : "",
    });
  }
  return events;
}

export function countOwned(rows: readonly { ownerId?: string | null }[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const row of rows) {
    if (!row.ownerId) continue;
    counts.set(row.ownerId, (counts.get(row.ownerId) ?? 0) + 1);
  }
  return counts;
}

export function historySeries(points: readonly CorpHistoryPoint[], corpId: string, field: "credits" | "netWorth"): ChartSample[] {
  const indexed = points.map((point, index) => ({ point, index })).filter((row) => row.point.corpId === corpId);
  indexed.sort((a, b) => a.point.simTime - b.point.simTime || a.index - b.index);
  const series: ChartSample[] = [];
  for (const row of indexed) {
    const sample = { x: row.point.simTime, y: row.point[field] };
    const last = series[series.length - 1];
    if (last && last.x === sample.x) last.y = sample.y;
    else series.push(sample);
  }
  return series;
}

export function buildComparison(input: {
  corps: readonly CorpBoardRow[];
  history: readonly CorpHistoryPoint[];
  warehouses: ReadonlyMap<string, number>;
  controlId: string | null;
}): ComparisonRow[] {
  return input.corps.map((corp) => {
    const worth = historySeries(input.history, corp.id, "netWorth");
    const last = worth[worth.length - 1];
    const you = input.controlId != null && input.controlId === corp.id;
    return {
      id: corp.id,
      name: corp.name,
      color: corp.color ?? null,
      credits: corp.credits,
      netWorth: last ? last.y : corp.credits,
      marked: last != null,
      population: corp.population,
      residentCount: corp.residentCount ?? 0,
      payrollPerDay: corp.payrollPerDay ?? 0,
      culture: cultureOf(corp.culture),
      ships: corp.ships,
      facilities: corp.facilities,
      warehouses: input.warehouses.get(corp.id) ?? 0,
      lastActiveMs: corp.lastActiveMs,
      legacy: corp.legacy,
      you,
      roles: corpRoles(corp.legacy, you),
      spark: worth.map((point) => point.y),
    };
  });
}

function identity(a: ComparisonRow, b: ComparisonRow): number {
  return a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
}

function cmpNum(a: number, b: number, dir: number): number {
  return (a - b) * dir;
}

function cmpActivity(a: ComparisonRow, b: ComparisonRow, dir: number): number {
  const aMissing = a.lastActiveMs == null || !Number.isFinite(a.lastActiveMs);
  const bMissing = b.lastActiveMs == null || !Number.isFinite(b.lastActiveMs);
  if (aMissing && bMissing) return 0;
  if (aMissing) return 1;
  if (bMissing) return -1;
  return ((a.lastActiveMs as number) - (b.lastActiveMs as number)) * dir;
}

function compareRows(a: ComparisonRow, b: ComparisonRow, sort: CorpSort, dir: number): number {
  switch (sort) {
    case "name":
      return a.name.localeCompare(b.name) * dir || a.id.localeCompare(b.id);
    case "tag":
      return roleLabel(a.roles).localeCompare(roleLabel(b.roles)) * dir || identity(a, b);
    case "credits":
      return cmpNum(a.credits, b.credits, dir) || identity(a, b);
    case "netWorth":
      return cmpNum(a.netWorth, b.netWorth, dir) || identity(a, b);
    case "population":
      return cmpNum(a.population, b.population, dir) || identity(a, b);
    case "residents":
      return cmpNum(a.residentCount, b.residentCount, dir) || identity(a, b);
    case "payroll":
      return cmpNum(a.payrollPerDay, b.payrollPerDay, dir) || identity(a, b);
    case "culture":
      return cmpNum(a.culture, b.culture, dir) || identity(a, b);
    case "ships":
      return cmpNum(a.ships, b.ships, dir) || identity(a, b);
    case "facilities":
      return cmpNum(a.facilities, b.facilities, dir) || identity(a, b);
    case "warehouses":
      return cmpNum(a.warehouses, b.warehouses, dir) || identity(a, b);
    case "activity":
      return cmpActivity(a, b, dir) || identity(a, b);
    default:
      return identity(a, b);
  }
}

export function selectCorps(rows: readonly ComparisonRow[], query: ComparisonQuery): ComparisonRow[] {
  const needle = query.text.trim().toLowerCase();
  const filtered = rows.filter((row) => {
    if (query.role !== "all" && !row.roles.includes(query.role)) return false;
    if (!needle) return true;
    return row.name.toLowerCase().includes(needle) || row.id.toLowerCase().includes(needle);
  });
  const dir = query.direction === "desc" ? -1 : 1;
  return [...filtered].sort((a, b) => compareRows(a, b, query.sort, dir));
}

export function nextCorpSort(current: ComparisonQuery, sort: CorpSort): ComparisonQuery {
  if (current.sort === sort) {
    return { ...current, direction: current.direction === "asc" ? "desc" : "asc" };
  }
  return { ...current, sort, direction: NUMERIC_SORTS.has(sort) ? "desc" : "asc" };
}

/** Printed notional, or tonnes times price when the payload omitted notional. Non-positive prints contribute nothing. */
export function tradeNotional(trade: Pick<CorpTrade, "notional" | "tons" | "price">): number {
  if (trade.notional != null && Number.isFinite(trade.notional) && trade.notional > 0) return trade.notional;
  if (trade.tons != null && trade.price != null && trade.tons > 0 && trade.price > 0) return trade.tons * trade.price;
  return 0;
}

function partyName(id: string, names: ReadonlyMap<string, string>): string {
  return names.get(id) ?? id;
}

export function tradeShares(trades: readonly CorpTrade[], names: ReadonlyMap<string, string>): TradeShareReport {
  const known = new Map(names);
  const bucket = new Map<string, { notional: number; count: number }>();
  let total = 0;
  let unattributed = 0;
  const add = (id: string, notional: number, display: string | null) => {
    if (display && !known.has(id)) known.set(id, display);
    const current = bucket.get(id) ?? { notional: 0, count: 0 };
    current.notional += notional;
    current.count += 1;
    bucket.set(id, current);
  };
  for (const trade of trades) {
    const notional = tradeNotional(trade);
    if (notional <= 0) continue;
    total += notional;
    const buyer = trade.buyerId;
    const seller = trade.sellerId;
    if (buyer && seller && buyer === seller) {
      add(buyer, notional, trade.buyerName ?? trade.sellerName);
    } else if (buyer && seller) {
      add(buyer, notional / 2, trade.buyerName);
      add(seller, notional / 2, trade.sellerName);
    } else if (buyer) {
      add(buyer, notional, trade.buyerName);
    } else if (seller) {
      add(seller, notional, trade.sellerName);
    } else {
      unattributed += notional;
    }
  }
  const rows: TradeShare[] = [...bucket.entries()].map(([corpId, cell]) => ({
    corpId,
    name: partyName(corpId, known),
    notional: cell.notional,
    count: cell.count,
    share: total > 0 ? cell.notional / total : 0,
  }));
  rows.sort((a, b) => b.notional - a.notional || a.name.localeCompare(b.name) || a.corpId.localeCompare(b.corpId));
  return { total, unattributed, rows };
}

export function corpInteractions(trades: readonly CorpTrade[], names: ReadonlyMap<string, string>): CorpInteraction[] {
  const known = new Map(names);
  const pairs = new Map<string, CorpInteraction>();
  for (const trade of trades) {
    const buyer = trade.buyerId;
    const seller = trade.sellerId;
    if (!buyer || !seller || buyer === seller) continue;
    const notional = tradeNotional(trade);
    if (notional <= 0) continue;
    if (trade.buyerName && !known.has(buyer)) known.set(buyer, trade.buyerName);
    if (trade.sellerName && !known.has(seller)) known.set(seller, trade.sellerName);
    const leftId = buyer.localeCompare(seller) <= 0 ? buyer : seller;
    const rightId = leftId === buyer ? seller : buyer;
    const key = `${leftId}\0${rightId}`;
    const current = pairs.get(key) ?? {
      key,
      leftId,
      rightId,
      leftName: partyName(leftId, known),
      rightName: partyName(rightId, known),
      notional: 0,
      count: 0,
      leftBought: 0,
      rightBought: 0,
    };
    current.notional += notional;
    current.count += 1;
    if (buyer === leftId) current.leftBought += notional;
    else current.rightBought += notional;
    current.leftName = partyName(leftId, known);
    current.rightName = partyName(rightId, known);
    pairs.set(key, current);
  }
  return [...pairs.values()].sort(
    (a, b) => b.notional - a.notional || a.leftName.localeCompare(b.leftName) || a.rightName.localeCompare(b.rightName) || a.key.localeCompare(b.key),
  );
}

function owns(corpIds: ReadonlySet<string> | null | undefined, ownerId: string): boolean {
  if (!ownerId) return false;
  if (corpIds == null) return true;
  return corpIds.has(ownerId);
}

function addHolding(map: Map<string, BodyHoldings>, bodyId: string, name: string, field: "facilities" | "warehouses" | "ships", amount = 1) {
  const current = map.get(bodyId) ?? { bodyId, name, facilities: 0, warehouses: 0, ships: 0, total: 0 };
  current[field] += amount;
  current.total += amount;
  if (!current.name) current.name = name;
  map.set(bodyId, current);
}

function sortedHoldings(map: Map<string, BodyHoldings>): BodyHoldings[] {
  return [...map.values()]
    .filter((row) => row.total > 0)
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name) || a.bodyId.localeCompare(b.bodyId));
}

export function assetsByBody(input: {
  facilities: readonly { ownerId: string; bodyId: string }[];
  warehouses: readonly { ownerId: string; bodyId: string }[];
  ships: readonly { ownerId: string; bodyId: string; state?: string }[];
  nameOf: (bodyId: string) => string;
  corpIds?: ReadonlySet<string> | null;
}): BodyHoldings[] {
  const map = new Map<string, BodyHoldings>();
  for (const row of input.facilities) {
    if (!owns(input.corpIds, row.ownerId) || !row.bodyId) continue;
    addHolding(map, row.bodyId, input.nameOf(row.bodyId), "facilities");
  }
  for (const row of input.warehouses) {
    if (!owns(input.corpIds, row.ownerId) || !row.bodyId) continue;
    addHolding(map, row.bodyId, input.nameOf(row.bodyId), "warehouses");
  }
  for (const row of input.ships) {
    if (!owns(input.corpIds, row.ownerId)) continue;
    const bodyId = row.state === IN_TRANSIT_BODY ? IN_TRANSIT_BODY : row.bodyId;
    if (!bodyId) continue;
    addHolding(map, bodyId, input.nameOf(bodyId), "ships");
  }
  return sortedHoldings(map);
}

export function assetsFromLocations(
  locations: readonly {
    kind: string;
    bodyId: string | null;
    name: string;
    facilities: readonly unknown[];
    warehouses: readonly unknown[];
    ships: readonly unknown[];
  }[],
): BodyHoldings[] {
  const map = new Map<string, BodyHoldings>();
  for (const location of locations) {
    const bodyId = location.bodyId ?? (location.kind === IN_TRANSIT_BODY ? IN_TRANSIT_BODY : "");
    if (!bodyId) continue;
    const name = location.name || bodyId;
    if (location.facilities.length > 0) addHolding(map, bodyId, name, "facilities", location.facilities.length);
    if (location.warehouses.length > 0) addHolding(map, bodyId, name, "warehouses", location.warehouses.length);
    if (location.ships.length > 0) addHolding(map, bodyId, name, "ships", location.ships.length);
  }
  return sortedHoldings(map);
}

export function formatShare(fraction: number): string {
  if (!Number.isFinite(fraction)) return "0%";
  return `${(fraction * 100).toFixed(1)}%`;
}

/** Axis labels. Full credit figures stay in the table; the chart only has room for a short mark. */
export function formatAxisCredits(value: number): string {
  if (!Number.isFinite(value)) return "0";
  const sign = value < 0 ? "-" : "";
  const abs = Math.abs(value);
  const scaled = (divisor: number, suffix: string, digits: number) => {
    const text = (abs / divisor).toFixed(digits);
    const trimmed = text.endsWith(".0") ? text.slice(0, -2) : text;
    return `${sign}${trimmed}${suffix}`;
  };
  if (abs >= 1_000_000_000) return scaled(1_000_000_000, "B", abs >= 10_000_000_000 ? 0 : 1);
  if (abs >= 1_000_000) return scaled(1_000_000, "M", abs >= 10_000_000 ? 0 : 1);
  if (abs >= 10_000) return scaled(1_000, "k", abs >= 100_000 ? 0 : 1);
  if (abs >= 100) return `${sign}${Math.round(abs)}`;
  const rounded = Math.round(abs * 100) / 100;
  return `${sign}${rounded}`;
}
