import { AU_KM, BODIES, DEFAULT_EPOCH_S, getBody, semiMajorAxisAu } from "@acs/astro";

/** Scan groups for the catalog bodies. Pluto and Eris share the Kuiper group. */
export const BODY_GROUPS = [
  {
    id: "inner",
    label: "Inner System",
    ids: ["sun", "mercury", "venus", "earth", "moon", "earth_l5", "mars", "phobos", "deimos"],
  },
  {
    id: "nea",
    label: "Near-Earth",
    ids: ["bennu", "eros", "didymos", "dimorphos"],
  },
  {
    id: "belt",
    label: "Belt",
    ids: ["ceres", "vesta", "pallas", "psyche"],
  },
  {
    id: "trojan",
    label: "Jupiter Trojans",
    ids: ["hektor"],
  },
  {
    id: "centaur",
    label: "Centaurs",
    ids: ["chariklo"],
  },
  {
    id: "outer",
    label: "Gas/Ice Giants & Moons",
    ids: [
      "jupiter",
      "io",
      "europa",
      "ganymede",
      "callisto",
      "saturn",
      "enceladus",
      "rhea",
      "titan",
      "iapetus",
      "uranus",
      "titania",
      "oberon",
      "neptune",
      "triton",
    ],
  },
  {
    id: "kuiper",
    label: "Kuiper Belt",
    ids: ["pluto", "eris"],
  },
] as const;

export type BodyGroupId = (typeof BODY_GROUPS)[number]["id"];

export const BODY_KINDS = ["star", "planet", "moon", "station", "dwarf", "asteroid"] as const;

/**
 * Moons and stations use the moon breadcrumb (parent / body).
 * The 3D scene does not switch maps for them; the camera flies to the body.
 */
export function framesLocally(kind: string): boolean {
  return kind === "moon" || kind === "station";
}

export const BODY_SORTS = [
  { id: "catalog", label: "Catalog" },
  { id: "name", label: "Name" },
  { id: "distance", label: "Distance from Sun" },
  { id: "radius", label: "Radius" },
  { id: "sites", label: "Site occupancy" },
  { id: "facilities", label: "Facilities" },
  { id: "ships", label: "Orbiting ships" },
  { id: "purse", label: "Exchange purse" },
] as const;

export type BodySort = (typeof BODY_SORTS)[number]["id"];

export interface BodyFilter {
  search: string;
  group: BodyGroupId | "all";
  kind: string | "all";
  exchangeOnly: boolean;
  sort: BodySort;
}

export const OPEN_BODY_FILTER: BodyFilter = {
  search: "",
  group: "all",
  kind: "all",
  exchangeOnly: false,
  sort: "distance",
};

const GROUP_BY_ID = new Map<string, BodyGroupId>();
const CATALOG_INDEX = new Map<string, number>();
for (const group of BODY_GROUPS) {
  for (const id of group.ids) {
    if (GROUP_BY_ID.has(id)) throw new Error(`Body ${id} is in more than one solar-system group.`);
    GROUP_BY_ID.set(id, group.id);
    CATALOG_INDEX.set(id, CATALOG_INDEX.size);
  }
}

/** Approximate sidereal day, seconds. Negative is retrograde. */
const SIDEREAL_S: Record<string, number> = {
  sun: 25.05 * 86400,
  mercury: 58.65 * 86400,
  venus: -243.02 * 86400,
  earth: 86164,
  mars: 88642,
  jupiter: 35730,
  saturn: 38054,
  uranus: -62064,
  neptune: 57996,
  moon: 27.322 * 86400,
  bennu: 4.296061 * 3600,
  eros: 5.27 * 3600,
  didymos: 2.26 * 3600,
  dimorphos: 11.37 * 3600,
  hektor: 6.924 * 3600,
  chariklo: 7.004 * 3600,
  /** Roe et al. 2008 / JPL Horizons. The light curve is incomplete. */
  eris: 25.9 * 3600,
  earth_l5: 90 * 60,
};

export function bodyGroup(id: string): BodyGroupId {
  const group = GROUP_BY_ID.get(id);
  if (!group) throw new Error(`No solar-system group for "${id}".`);
  return group;
}

export function catalogIndex(id: string): number {
  return CATALOG_INDEX.get(id) ?? Number.MAX_SAFE_INTEGER;
}

/**
 * Wall-clock spin for a card preview. Real days would not move, so the period
 * is compressed into a few seconds. Retrograde bodies keep their sign.
 */
export function previewSpinRadians(id: string, nowMs: number): number {
  const period = SIDEREAL_S[id] ?? 1.4 * 86400;
  const sign = period < 0 ? -1 : 1;
  const days = Math.min(243, Math.abs(period) / 86400);
  const seconds = 7 + 9 * (Math.log10(days + 0.4) / Math.log10(243.4));
  return sign * ((nowMs / 1000) / seconds) * Math.PI * 2;
}

export function kindLabel(kind: string): string {
  if (kind === "star") return "Star";
  if (kind === "planet") return "Planet";
  if (kind === "moon") return "Moon";
  if (kind === "station") return "Station";
  if (kind === "dwarf") return "Dwarf planet";
  if (kind === "asteroid") return "Asteroid";
  return kind;
}

export function parentName(parentId: string | null): string | null {
  if (!parentId) return null;
  return BODIES.find((body) => body.id === parentId)?.name ?? parentId;
}

export function placeLine(kind: string, parentId: string | null): string {
  const label = kindLabel(kind);
  const parent = parentName(parentId);
  if ((kind === "moon" || kind === "station") && parent) return `${label} of ${parent}`;
  return label;
}

export interface LiveBody {
  id: string;
  name: string;
  kind: string;
  parentId: string | null;
  radiusKm: number;
  /** Educational note from the bodies payload. Null when that payload omitted it. */
  description: string | null;
  /** Grokipedia article from the bodies payload. Null when that payload omitted a valid URL. */
  grokipediaUrl: string | null;
  /** Live heliocentric distance from the Sun, AU. Null until the bodies list loads. */
  sunDistanceAu: number | null;
  /** Mean heliocentric distance, AU. Null until the bodies list loads. */
  semiMajorAxisAu: number | null;
  deposits: Record<string, number>;
  siteCap: number;
  siteOccupied: number;
}

export interface MarketBrief {
  bodyId: string;
  active: boolean;
  purse: number;
  demandEvent: { commodity: string; kind: "shortage" | "glut" } | null;
}

export interface SnapshotCounts {
  ships: Array<{ bodyId: string; state: string }>;
  facilities: Array<{ bodyId: string }>;
}

export interface DepositStat {
  commodity: string;
  richness: number;
}

export interface BodyCard {
  id: string;
  name: string;
  kind: string;
  parentId: string | null;
  radiusKm: number;
  description: string;
  grokipediaUrl: string;
  sunDistanceAu: number | null;
  semiMajorAxisAu: number | null;
  color: string;
  group: BodyGroupId;
  catalog: number;
  deposits: DepositStat[];
  siteCap: number;
  siteOccupied: number;
  facilityCount: number;
  orbitingShips: number;
  bodiesReady: boolean;
  snapshotReady: boolean;
  exchangeKnown: boolean;
  exchangeActive: boolean;
  exchangePurse: number | null;
  exchangeEvent: { commodity: string; kind: "shortage" | "glut" } | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function articleUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const url = value.trim();
  return /^https:\/\/grokipedia\.com\/page\/[A-Za-z0-9_()]+$/.test(url) ? url : null;
}

export function parseBodiesPayload(body: unknown): LiveBody[] | null {
  const rows = Array.isArray(body) ? body : isRecord(body) && Array.isArray(body.bodies) ? body.bodies : null;
  if (!rows) return null;
  const out: LiveBody[] = [];
  for (const row of rows) {
    if (!isRecord(row) || typeof row.id !== "string" || row.id === "") continue;
    const sites = isRecord(row.facilitySites) ? row.facilitySites : {};
    const deposits: Record<string, number> = {};
    if (isRecord(row.deposits)) {
      for (const [commodity, richness] of Object.entries(row.deposits)) {
        const value = num(richness);
        if (value != null && value > 0) deposits[commodity] = value;
      }
    }
    const description = typeof row.description === "string" ? row.description.trim() : "";
    out.push({
      id: row.id,
      name: typeof row.name === "string" && row.name !== "" ? row.name : row.id,
      kind: typeof row.kind === "string" && row.kind !== "" ? row.kind : "planet",
      parentId: typeof row.parentId === "string" && row.parentId !== "" ? row.parentId : null,
      radiusKm: num(row.radiusKm) ?? 0,
      description: description === "" ? null : description,
      grokipediaUrl: articleUrl(row.grokipediaUrl),
      sunDistanceAu: num(row.sunDistanceAu),
      semiMajorAxisAu: num(row.semiMajorAxisAu),
      deposits,
      siteCap: Math.max(0, num(sites.cap) ?? 0),
      siteOccupied: Math.max(0, num(sites.occupied) ?? 0),
    });
  }
  return out;
}

export function parseMarketsPayload(body: unknown): MarketBrief[] | null {
  if (!isRecord(body) || !Array.isArray(body.markets)) return null;
  const out: MarketBrief[] = [];
  for (const row of body.markets) {
    if (!isRecord(row) || typeof row.bodyId !== "string" || row.bodyId === "") continue;
    const exchange = isRecord(row.localExchange) ? row.localExchange : {};
    const event = isRecord(exchange.demandEvent) ? exchange.demandEvent : null;
    const kind = event?.kind === "shortage" || event?.kind === "glut" ? event.kind : null;
    const commodity = event && typeof event.commodity === "string" && event.commodity !== "" ? event.commodity : null;
    out.push({
      bodyId: row.bodyId,
      active: exchange.active === true,
      purse: num(exchange.purse) ?? 0,
      demandEvent: kind && commodity ? { commodity, kind } : null,
    });
  }
  return out;
}

export function parseSnapshotPayload(body: unknown): SnapshotCounts | null {
  if (!isRecord(body) || !Array.isArray(body.ships) || !Array.isArray(body.facilities)) return null;
  const ships: SnapshotCounts["ships"] = [];
  for (const row of body.ships) {
    if (!isRecord(row) || typeof row.bodyId !== "string" || row.bodyId === "") continue;
    ships.push({ bodyId: row.bodyId, state: typeof row.state === "string" ? row.state : "" });
  }
  const facilities: SnapshotCounts["facilities"] = [];
  for (const row of body.facilities) {
    if (!isRecord(row) || typeof row.bodyId !== "string" || row.bodyId === "") continue;
    facilities.push({ bodyId: row.bodyId });
  }
  return { ships, facilities };
}

function depositStats(deposits: Record<string, number>): DepositStat[] {
  return Object.entries(deposits)
    .filter(([, richness]) => richness > 0)
    .map(([commodity, richness]) => ({ commodity, richness }))
    .sort((a, b) => b.richness - a.richness || a.commodity.localeCompare(b.commodity));
}

/** One card per catalog body. Live payloads fill stats; unknown ids are ignored. */
export function assembleBodyCards(sources: {
  bodies: LiveBody[] | null;
  markets: MarketBrief[] | null;
  snapshot: SnapshotCounts | null;
}): BodyCard[] {
  const live = new Map((sources.bodies ?? []).map((row) => [row.id, row]));
  const markets = new Map((sources.markets ?? []).map((row) => [row.bodyId, row]));
  const facilities = new Map<string, number>();
  const ships = new Map<string, number>();
  if (sources.snapshot) {
    for (const row of sources.snapshot.facilities) {
      facilities.set(row.bodyId, (facilities.get(row.bodyId) ?? 0) + 1);
    }
    for (const row of sources.snapshot.ships) {
      if (row.state !== "orbiting") continue;
      ships.set(row.bodyId, (ships.get(row.bodyId) ?? 0) + 1);
    }
  }
  return BODIES.map((body) => {
    const row = live.get(body.id);
    const market = markets.get(body.id) ?? null;
    const fromApi = row?.description?.trim() ?? "";
    return {
      id: body.id,
      name: row?.name ?? body.name,
      kind: row?.kind ?? body.kind,
      parentId: row ? row.parentId : body.parentId,
      radiusKm: row?.radiusKm ?? body.radiusKm,
      description: fromApi === "" ? body.description : fromApi,
      grokipediaUrl: row?.grokipediaUrl ?? body.grokipediaUrl,
      sunDistanceAu: row?.sunDistanceAu ?? null,
      semiMajorAxisAu: row?.semiMajorAxisAu ?? null,
      color: body.color,
      group: bodyGroup(body.id),
      catalog: catalogIndex(body.id),
      deposits: depositStats(row?.deposits ?? {}),
      siteCap: row?.siteCap ?? 0,
      siteOccupied: row?.siteOccupied ?? 0,
      facilityCount: facilities.get(body.id) ?? 0,
      orbitingShips: ships.get(body.id) ?? 0,
      bodiesReady: sources.bodies != null,
      snapshotReady: sources.snapshot != null,
      exchangeKnown: sources.markets != null,
      exchangeActive: market?.active ?? false,
      exchangePurse: market ? market.purse : null,
      exchangeEvent: market?.demandEvent ?? null,
    };
  });
}

function matchesSearch(card: BodyCard, query: string): boolean {
  if (!query) return true;
  const name = card.name.toLowerCase();
  const id = card.id.toLowerCase();
  if (name.startsWith(query) || id.startsWith(query)) return true;
  const parent = parentName(card.parentId)?.toLowerCase() ?? "";
  if (parent.startsWith(query)) return true;
  return card.deposits.some((deposit) => {
    const label = deposit.commodity.replaceAll("_", " ");
    return (
      label.startsWith(query) ||
      deposit.commodity.startsWith(query) ||
      label.split(" ").some((word) => word.startsWith(query))
    );
  });
}

function compareCards(a: BodyCard, b: BodyCard, sort: BodySort): number {
  switch (sort) {
    case "name":
      return a.name.localeCompare(b.name) || a.catalog - b.catalog;
    case "radius":
      return b.radiusKm - a.radiusKm || a.catalog - b.catalog;
    case "distance": {
      const dist = (card: BodyCard) => card.sunDistanceAu ?? Number.POSITIVE_INFINITY;
      return dist(a) - dist(b) || a.catalog - b.catalog;
    }
    case "sites":
      return b.siteOccupied - a.siteOccupied || b.siteCap - a.siteCap || a.catalog - b.catalog;
    case "facilities":
      return b.facilityCount - a.facilityCount || a.catalog - b.catalog;
    case "ships":
      return b.orbitingShips - a.orbitingShips || a.catalog - b.catalog;
    case "purse": {
      const purse = (card: BodyCard) => (card.exchangePurse == null ? Number.NEGATIVE_INFINITY : card.exchangePurse);
      return purse(b) - purse(a) || a.catalog - b.catalog;
    }
    default:
      return a.catalog - b.catalog;
  }
}

function matchesFilter(card: BodyCard, filter: BodyFilter): boolean {
  if (filter.group !== "all" && card.group !== filter.group) return false;
  if (filter.kind !== "all" && card.kind !== filter.kind) return false;
  if (filter.exchangeOnly && card.exchangeKnown && !card.exchangeActive) return false;
  return matchesSearch(card, filter.search.trim().toLowerCase());
}

export function selectBodyCards(cards: readonly BodyCard[], filter: BodyFilter): BodyCard[] {
  const matched = cards.filter((card) => matchesFilter(card, filter));
  return [...matched].sort((a, b) => compareCards(a, b, filter.sort));
}

/** Mean heliocentric distance that places a row in the list, whatever time the payload arrived. */
function rowMeanAu(card: BodyCard): number {
  if (card.semiMajorAxisAu != null && Number.isFinite(card.semiMajorAxisAu)) return card.semiMajorAxisAu;
  try {
    return semiMajorAxisAu(card.id, DEFAULT_EPOCH_S);
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

/** Planetocentric axis used to order a parent's children from the nearest orbit out. */
function planetocentricAxisKm(id: string): number {
  try {
    const orbit = getBody(id).orbit;
    if (!orbit) return Number.POSITIVE_INFINITY;
    return orbit.model === "fixed" ? orbit.aKm : orbit.el[0]! * AU_KM;
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

/**
 * One row in the panel: a sun-orbiting body (or the Sun itself) with its moons and
 * stations beside it. The head is always present (it is how the row is keyed); the
 * filter only decides whether the head or each child is shown.
 */
export interface BodyRow {
  key: string;
  parentId: string | null;
  head: BodyCard;
  headVisible: boolean;
  children: BodyCard[];
  meanAu: number;
}

export function assembleRows(cards: readonly BodyCard[], filter: BodyFilter): BodyRow[] {
  const matchedIds = new Set(selectBodyCards(cards, filter).map((card) => card.id));
  const rows: BodyRow[] = [];
  const byHeadId = new Map<string, BodyRow>();
  for (const card of cards) {
    if (card.parentId !== null && card.parentId !== "sun") continue;
    const row: BodyRow = {
      key: card.id,
      parentId: card.parentId,
      head: card,
      headVisible: matchedIds.has(card.id),
      children: [],
      meanAu: rowMeanAu(card),
    };
    rows.push(row);
    byHeadId.set(card.id, row);
  }
  for (const card of cards) {
    if (card.parentId === null || card.parentId === "sun") continue;
    const row = byHeadId.get(card.parentId);
    if (!row) continue;
    if (!matchedIds.has(card.id)) continue;
    row.children.push(card);
  }
  for (const row of rows) {
    row.children.sort((a, b) => planetocentricAxisKm(a.id) - planetocentricAxisKm(b.id) || a.catalog - b.catalog);
  }
  const visible = rows.filter((row) => row.headVisible || row.children.length > 0);
  visible.sort((a, b) => {
    if (filter.sort === "distance") return a.meanAu - b.meanAu || a.head.catalog - b.head.catalog;
    return compareCards(a.head, b.head, filter.sort);
  });
  return visible;
}

/** Small muted line for rows whose head was filtered out: which children are shown and where they orbit. */
export function childrenContext(children: readonly BodyCard[], parentId: string | null): string {
  const parent = parentName(parentId) ?? "the Sun";
  const kinds = new Set(children.map((child) => child.kind));
  if (kinds.size === 1 && kinds.has("moon")) return `Moons of ${parent}`;
  if (kinds.size === 1 && kinds.has("station")) return `Stations of ${parent}`;
  return `Bodies orbiting ${parent}`;
}

/**
 * Relative gap at which the mean is worth showing beside the live distance.
 * Below this, Venus, Earth, and the giants read as one number. Mercury, Mars,
 * the eccentric asteroids, and Pluto still show the average.
 */
const MEAN_DISTANCE_GAP = 0.03;

/**
 * Live AU from the Sun. When the live distance differs meaningfully from the mean, both are shown.
 * The Sun (0.00 AU live and mean) is omitted.
 */
export function formatSunDistance(liveAu: number, meanAu: number): string | null {
  if (!Number.isFinite(liveAu) || !Number.isFinite(meanAu)) return null;
  const live = liveAu.toFixed(2);
  const mean = meanAu.toFixed(2);
  if (live === "0.00" && mean === "0.00") return null;
  const scale = Math.max(Math.abs(liveAu), Math.abs(meanAu), 1e-6);
  if (live === mean || Math.abs(liveAu - meanAu) / scale < MEAN_DISTANCE_GAP) return `${live} AU`;
  return `${live} AU (${mean} AU avg)`;
}

export function depositLine(deposits: readonly DepositStat[], ready: boolean): string {
  if (!ready) return "Deposits …";
  if (deposits.length === 0) return "No surface deposits";
  return deposits.map((row) => `${row.commodity.replaceAll("_", " ")} ${row.richness.toFixed(2)}`).join(", ");
}

export function siteLine(occupied: number, cap: number, ready: boolean): string {
  if (!ready) return "Sites …";
  if (cap <= 0) return "No facility sites";
  return `Sites ${occupied}/${cap}`;
}

export function facilityLine(count: number, ready: boolean): string {
  if (!ready) return "Facilities …";
  if (count === 0) return "No facilities";
  return count === 1 ? "1 facility" : `${count} facilities`;
}

export function shipLine(count: number, ready: boolean): string {
  if (!ready) return "Ships …";
  if (count === 0) return "No ships orbiting";
  return count === 1 ? "1 ship orbiting" : `${count} ships orbiting`;
}

export function exchangeLine(
  card: Pick<BodyCard, "exchangeKnown" | "exchangeActive" | "exchangePurse" | "exchangeEvent">,
  formatPurse: (value: number) => string,
): string {
  if (!card.exchangeKnown) return "Exchange …";
  if (card.exchangePurse == null) return "No local exchange";
  if (!card.exchangeActive) return `Exchange inactive, no sites in use · purse ${formatPurse(card.exchangePurse)}`;
  const base = `Exchange open · purse ${formatPurse(card.exchangePurse)}`;
  if (!card.exchangeEvent) return base;
  return `${base} · ${card.exchangeEvent.commodity.replaceAll("_", " ")} ${card.exchangeEvent.kind}`;
}
