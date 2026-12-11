/**
 * Human control of one corporation in this browser.
 * The bearer token is kept in localStorage and in a ref. It is not React state,
 * not a query parameter, and not written to the console.
 */

import { DAY_S, getBody, simTimeToIso } from "@acs/astro";

function bodyName(id: string): string {
  try {
    const body = getBody(id);
    return body.kind === "station" ? `${body.name} · Station` : body.name;
  } catch {
    return id;
  }
}

function whenLabel(iso: string): string {
  return iso.replace("T", " ").replace(/\.\d+Z$/, " UTC");
}

export const TOKEN_KEY = "acs.control.token";
export const CORP_KEY = "acs.control.corpId";

export const TOKEN_REJECTED = "The saved control token was rejected. You are no longer controlling a corporation.";

export const PERSIST_WARNING = "This browser did not store the token. Control lasts until you leave the page.";

/** Same rule the server enforces on POST /api/corporations. The name is trimmed first. */
export const CORP_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 .'\-]{1,38}$/;

export const CORP_NAME_RULE =
  "Corporation name must be 2–39 characters and start with a letter or number (letters, numbers, spaces, apostrophes, dots, hyphens).";

/** Same default as STARTING_CREDITS in apps/server/src/content.ts. */
export const STARTING_CREDITS = 100_000;
/** Same cap as MAX_STARTING_CREDITS in apps/server/src/content.ts. */
export const MAX_STARTING_CREDITS = 10_000_000;

export const STARTING_CREDIT_PRESETS = [
  { label: "50k", credits: 50_000 },
  { label: "100k", credits: 100_000 },
  { label: "250k", credits: 250_000 },
  { label: "1M", credits: 1_000_000 },
] as const;

export function startingCreditsError(raw: string): string | null {
  const text = raw.trim();
  if (!/^[0-9]+$/.test(text)) {
    return `startingCredits must be a whole number from 0 to ${MAX_STARTING_CREDITS}. Omit it to start with ${STARTING_CREDITS}.`;
  }
  const value = Number(text);
  if (!Number.isSafeInteger(value) || value > MAX_STARTING_CREDITS) {
    return `startingCredits must be a whole number from 0 to ${MAX_STARTING_CREDITS}. Omit it to start with ${STARTING_CREDITS}.`;
  }
  return null;
}

export interface TokenStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface StoredControl {
  token: string;
  corpId: string | null;
}

export function browserStore(): TokenStore | null {
  try {
    if (typeof localStorage === "undefined") return null;
    localStorage.getItem(TOKEN_KEY);
    return localStorage;
  } catch {
    return null;
  }
}

function usableToken(value: string | null): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || /\s/.test(trimmed)) return null;
  return trimmed;
}

export function readControl(store: TokenStore): StoredControl | null {
  let raw: string | null = null;
  try {
    raw = store.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
  const token = usableToken(raw);
  if (!token) {
    if (typeof raw === "string") {
      try {
        store.removeItem(TOKEN_KEY);
        store.removeItem(CORP_KEY);
      } catch {
        /* a broken store still means there is no session */
      }
    }
    return null;
  }
  let corpId: string | null = null;
  try {
    const stored = store.getItem(CORP_KEY);
    corpId = stored && stored.trim() ? stored.trim() : null;
  } catch {
    corpId = null;
  }
  return { token, corpId };
}

export function writeControl(store: TokenStore, token: string, corpId: string): void {
  const trimmed = usableToken(token);
  const id = corpId.trim();
  if (!trimmed) throw new Error("Refusing to store a control token that is empty or contains whitespace.");
  if (!id) throw new Error("Refusing to store control without a corporation id.");
  store.setItem(TOKEN_KEY, trimmed);
  store.setItem(CORP_KEY, id);
}

export function clearControl(store: TokenStore): void {
  store.removeItem(TOKEN_KEY);
  store.removeItem(CORP_KEY);
}

/** Drop a message that quotes a bearer token. Server errors do not include one; this is a backstop. */
export function publicMessage(message: string, secret?: string | null): string {
  if (secret && secret.length > 0 && message.includes(secret)) return "Request failed.";
  if (/acs_[0-9a-f]{20,}/i.test(message)) return "Request failed.";
  return message;
}

export function corpNameError(name: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) return "name must be a non-empty string.";
  if (!CORP_NAME_PATTERN.test(trimmed)) return CORP_NAME_RULE;
  return null;
}

export class TokenRejected extends Error {
  constructor() {
    super(TOKEN_REJECTED);
    this.name = "TokenRejected";
  }
}

export function authHeaders(token: string): Record<string, string> {
  return { authorization: `Bearer ${token}` };
}

export interface FoundedCorp {
  id: string;
  name: string;
  color: string;
  credits: number;
  token: string;
}

export interface ReservationView {
  commodity: string;
  tons: number;
  orderId: string | null;
  offerId: string | null;
  side: string | null;
  price: number | null;
  bodyId: string | null;
}

export interface CommodityStock {
  commodity: string;
  tons: number;
  reservedTons: number;
  reservations: ReservationView[];
}

export interface TenantLeaseView {
  id: string;
  warehouseId: string;
  warehouseName: string;
  tons: number;
  rate: number;
  unpaid: number;
  seizable: boolean;
  storedTons: number;
}

export interface LandlordLeaseView {
  id: string;
  tenantId: string;
  tenantName: string;
  tons: number;
  rate: number;
  unpaid: number;
  seizable: boolean | null;
  storedTons: number;
}

export interface OwnedWarehouseView {
  id: string;
  name: string;
  capacity: number;
  listedTons: number;
  listedRate: number | null;
  storedTons: number;
  leasedTons: number;
  askPrice: number | null;
  leases: LandlordLeaseView[];
}

export interface SiteView {
  bodyId: string;
  depot: boolean;
  freeStorageTons: number;
  stock: CommodityStock[];
  leases: TenantLeaseView[];
  warehousesOwned: OwnedWarehouseView[];
}

export interface OrderView {
  id: string;
  bodyId: string;
  commodity: string;
  side: string;
  qty: number;
  price: number;
  fillableNow: boolean;
  reason: string;
  lockedCredits: number;
  lockedGoods: { commodity: string; tons: number } | null;
}

export interface StandingOrderView {
  id: string;
  bodyId: string;
  commodity: string;
  side: string;
  targetTons: number;
  limitPrice: number;
  batchTons: number;
  openOrderId: string | null;
  fillableNow: boolean;
  reason: string;
}

export interface FleetView {
  id: string;
  name: string;
  state: string;
  bodyId: string | null;
  from: string | null;
  to: string | null;
  tank: number;
  cargo: number;
  capacity: number;
  dryMass: number;
}

export interface ConstructionView {
  id: string;
  bodyId: string;
  recipe: string;
  name: string | null;
  completesIso: string;
  yardId: string | null;
  creditsPaid: number | null;
}

export interface FacilityPlotView {
  id: string;
  bodyId: string;
  empty: boolean;
  facilityId: string | null;
  facilityKind: string | null;
  facilityName: string | null;
  condition: number | null;
  mineRight: string | null;
  active: boolean | null;
  idleSinceDay: number | null;
  dailyFee: number;
  idleDailyFee: number;
  runningDailyFee: number;
  askPrice: number | null;
}

export interface FacilityBodyView {
  bodyId: string;
  cap: number;
  occupied: number;
  unclaimed: number;
  sites: FacilityPlotView[];
}

export interface BriefingView {
  corp: {
    id: string;
    name: string;
    color: string;
    credits: number;
    reservedCredits: number;
    unpaidFees: number;
    spendingBlocked: boolean;
    population: number;
    residentCount: number;
    payrollPerDay: number;
    payrollPerPersonDay: number;
    cityTaxPerDay: number;
  };
  alerts: string[];
  facilitySites: FacilityBodyView[];
  sites: SiteView[];
  fleet: FleetView[];
  orders: OrderView[];
  standingOrders: StandingOrderView[];
  standingOrderCount: number;
  constructions: ConstructionView[];
  offers: { incoming: OfferView[]; outgoing: OfferView[] };
  offerCounts: { incoming: number; outgoing: number };
}

export interface GoodLineView {
  commodity: string;
  tons: number;
}

/** Open offer as GET /api/me/briefing returns it. */
export interface OfferView {
  id: string;
  fromCorpId: string;
  fromCorpName?: string | null;
  toCorpId: string;
  toCorpName?: string | null;
  bodyId: string;
  bodyName?: string | null;
  creditsOffered: number;
  creditsRequested: number;
  goodsOffered: GoodLineView[];
  goodsRequested: GoodLineView[];
  reservedCredits: number;
  reservedGoods: GoodLineView[];
  note: string | null;
  status: string;
  expiresAt: number | null;
  expiresIso: string | null;
}

/** Server default and cap for expiresAt. Matches the offer route. */
export const DEFAULT_OFFER_DAYS = 5;
export const MAX_OFFER_DAYS = 730.5;

export interface MailView {
  id: string;
  fromCorpId: string;
  fromCorpName?: string | null;
  toCorpId: string;
  toCorpName?: string | null;
  bodyId: string | null;
  bodyName?: string | null;
  text: string;
  iso: string;
}

export interface EventView {
  id: number;
  type: string;
  message: string;
  iso: string;
  offerId: string | null;
}

export interface ExpiringOffer {
  offerId: string;
  message: string;
  iso: string;
}

export interface CommandSnapshot {
  briefing: BriefingView;
  events: EventView[];
  expiringOffers: ExpiringOffer[];
  inbox: MailView[];
  sent: MailView[];
  eventsError: string | null;
  mailError: string | null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function asString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

async function readError(res: Response): Promise<string> {
  const body = asRecord(await res.json().catch(() => null));
  const message = body && typeof body.message === "string" ? body.message.trim() : "";
  return publicMessage(message || `Request failed (${res.status}).`);
}

export async function createCorporation(name: string, backstory?: string, startingCredits: number = STARTING_CREDITS): Promise<FoundedCorp> {
  const trimmed = name.trim();
  const invalid = corpNameError(trimmed);
  if (invalid) throw new Error(invalid);
  if (!Number.isInteger(startingCredits) || startingCredits < 0 || startingCredits > MAX_STARTING_CREDITS) {
    throw new Error(`startingCredits must be a whole number from 0 to ${MAX_STARTING_CREDITS}. Omit it to start with ${STARTING_CREDITS}.`);
  }
  const story = backstory?.trim() ?? "";
  const payload: { name: string; backstory?: string; startingCredits: number } = { name: trimmed, startingCredits };
  if (story) payload.backstory = story;
  const res = await fetch("/api/corporations", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  const body = asRecord(await res.json().catch(() => null));
  if (!res.ok) throw new Error(await errorFrom(res, body));
  const corp = asRecord(body?.corporation);
  const token = usableToken(typeof body?.token === "string" ? body.token : null);
  const id = corp ? asString(corp.id) : null;
  const corpName = corp ? asString(corp.name) : null;
  if (!corp || !id || !corpName || !token) throw new Error("The server did not return a usable token.");
  return {
    id,
    name: corpName,
    color: asString(corp.color) ?? "",
    credits: asNumber(corp.credits) ?? 0,
    token,
  };
}

async function errorFrom(res: Response, body: Record<string, unknown> | null): Promise<string> {
  const message = body && typeof body.message === "string" ? body.message.trim() : "";
  return publicMessage(message || `Request failed (${res.status}).`);
}

export async function updateCorporationBackstory(token: string, backstory: string): Promise<string> {
  const res = await fetch("/api/me", {
    method: "PATCH",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({ backstory }),
  });
  const body = asRecord(await res.json().catch(() => null));
  if (!res.ok) throw new Error(await errorFrom(res, body));
  return body && typeof body.backstory === "string" ? body.backstory : backstory.trim();
}

export async function fetchCorpToken(corpId: string): Promise<{ id: string; name: string; token: string }> {
  const res = await fetch(`/api/corporations/${encodeURIComponent(corpId)}/token`);
  const body = asRecord(await res.json().catch(() => null));
  if (!res.ok) throw new Error(await errorFrom(res, body));
  const token = usableToken(typeof body?.token === "string" ? body.token : null);
  const name = body ? asString(body.name) : null;
  if (!token || !name) throw new Error("Could not load the token.");
  return { id: body && asString(body.id) ? (asString(body.id) as string) : corpId, name, token };
}

function reservationKey(line: ReservationView): string {
  return [line.commodity, line.orderId ?? "", line.offerId ?? "", line.side ?? "", line.price ?? "", line.bodyId ?? ""].join("\u0000");
}

export function mergeReservations(lines: ReservationView[]): ReservationView[] {
  const merged = new Map<string, ReservationView>();
  for (const line of lines) {
    const key = reservationKey(line);
    const prev = merged.get(key);
    if (prev) prev.tons += line.tons;
    else merged.set(key, { ...line });
  }
  return [...merged.values()];
}

function parseReservation(raw: unknown): ReservationView | null {
  const row = asRecord(raw);
  if (!row) return null;
  const commodity = asString(row.commodity);
  const tons = asNumber(row.tons);
  if (!commodity || tons == null || tons <= 1e-9) return null;
  return {
    commodity,
    tons,
    orderId: asString(row.orderId),
    offerId: asString(row.offerId),
    side: asString(row.side),
    price: asNumber(row.price),
    bodyId: asString(row.bodyId),
  };
}

function stockForSite(site: Record<string, unknown>): CommodityStock[] {
  const inventory = asRecord(site.inventory) ?? {};
  const lines: ReservationView[] = [];
  for (const container of asArray(site.containers)) {
    const record = asRecord(container);
    if (!record) continue;
    for (const raw of asArray(record.reservations)) {
      const line = parseReservation(raw);
      if (line) lines.push(line);
    }
  }
  const merged = mergeReservations(lines);
  const commodities = new Set<string>(Object.keys(inventory));
  for (const line of merged) commodities.add(line.commodity);
  const stock: CommodityStock[] = [];
  for (const commodity of [...commodities].sort((a, b) => a.localeCompare(b))) {
    const tons = asNumber(inventory[commodity]) ?? 0;
    const reservations = merged.filter((line) => line.commodity === commodity);
    const reservedTons = reservations.reduce((sum, line) => sum + line.tons, 0);
    if (tons <= 1e-6 && reservedTons <= 1e-6) continue;
    stock.push({ commodity, tons, reservedTons, reservations });
  }
  return stock;
}

function parseGoods(raw: unknown): { commodity: string; tons: number } | null {
  const row = asRecord(raw);
  if (!row) return null;
  const commodity = asString(row.commodity);
  const tons = asNumber(row.tons);
  if (!commodity || tons == null) return null;
  return { commodity, tons };
}

function parseStanding(raw: unknown): StandingOrderView | null {
  const row = asRecord(raw);
  if (!row) return null;
  const id = asString(row.id);
  if (!id) return null;
  return {
    id,
    bodyId: asString(row.bodyId) ?? "",
    commodity: asString(row.commodity) ?? "",
    side: asString(row.side) ?? "",
    targetTons: asNumber(row.targetTons) ?? 0,
    limitPrice: asNumber(row.limitPrice) ?? 0,
    batchTons: asNumber(row.batchTons) ?? 0,
    openOrderId: asString(row.openOrderId),
    fillableNow: row.fillableNow === true,
    reason: typeof row.reason === "string" ? row.reason : "",
  };
}

function parseOrder(raw: unknown): OrderView | null {
  const row = asRecord(raw);
  if (!row) return null;
  const id = asString(row.id);
  const commodity = asString(row.commodity);
  const side = asString(row.side);
  if (!id || !commodity || !side) return null;
  return {
    id,
    bodyId: asString(row.bodyId) ?? "",
    commodity,
    side,
    qty: asNumber(row.qty) ?? 0,
    price: asNumber(row.price) ?? 0,
    fillableNow: row.fillableNow === true,
    reason: typeof row.reason === "string" ? row.reason : "",
    lockedCredits: asNumber(row.lockedCredits) ?? 0,
    lockedGoods: parseGoods(row.lockedGoods),
  };
}

function parseFleet(raw: unknown): FleetView | null {
  const row = asRecord(raw);
  if (!row) return null;
  const id = asString(row.id);
  const name = asString(row.name);
  if (!id || !name) return null;
  return {
    id,
    name,
    state: asString(row.state) ?? "orbiting",
    bodyId: asString(row.bodyId),
    from: asString(row.from),
    to: asString(row.to),
    tank: asNumber(row.tank) ?? 0,
    cargo: asNumber(row.cargo) ?? 0,
    capacity: asNumber(row.capacity) ?? 0,
    dryMass: asNumber(row.dryMass) ?? 0,
  };
}

function parseTenantLease(raw: unknown): TenantLeaseView | null {
  const row = asRecord(raw);
  if (!row) return null;
  const id = asString(row.id);
  const warehouseId = asString(row.warehouseId);
  if (!id || !warehouseId) return null;
  return {
    id,
    warehouseId,
    warehouseName: asString(row.warehouseName) ?? warehouseId,
    tons: asNumber(row.tons) ?? 0,
    rate: asNumber(row.rate) ?? 0,
    unpaid: asNumber(row.unpaid) ?? 0,
    seizable: row.seizable === true,
    storedTons: asNumber(row.storedTons) ?? 0,
  };
}

function parseLandlordLease(raw: unknown): LandlordLeaseView | null {
  const row = asRecord(raw);
  if (!row) return null;
  const id = asString(row.id);
  if (!id) return null;
  return {
    id,
    tenantId: asString(row.tenantId) ?? "",
    tenantName: asString(row.tenantName) ?? "tenant",
    tons: asNumber(row.tons) ?? 0,
    rate: asNumber(row.rate) ?? 0,
    unpaid: asNumber(row.unpaid) ?? 0,
    seizable: typeof row.seizable === "boolean" ? row.seizable : null,
    storedTons: asNumber(row.storedTons) ?? 0,
  };
}

function parseOwnedWarehouse(raw: unknown): OwnedWarehouseView | null {
  const row = asRecord(raw);
  if (!row) return null;
  const id = asString(row.id);
  const name = asString(row.name);
  if (!id || !name) return null;
  return {
    id,
    name,
    capacity: asNumber(row.capacity) ?? 0,
    listedTons: asNumber(row.listedTons) ?? 0,
    listedRate: asNumber(row.listedRate),
    storedTons: asNumber(row.storedTons) ?? 0,
    leasedTons: asNumber(row.leasedTons) ?? 0,
    askPrice: asNumber(row.askPrice),
    leases: asArray(row.leases).map(parseLandlordLease).filter((lease): lease is LandlordLeaseView => lease !== null),
  };
}

function parseGoodLine(raw: unknown): GoodLineView | null {
  const row = asRecord(raw);
  if (!row) return null;
  const commodity = asString(row.commodity);
  const amount = asNumber(row.tons);
  if (!commodity || amount == null || amount <= 0) return null;
  return { commodity, tons: amount };
}

function parseOffer(raw: unknown): OfferView | null {
  const row = asRecord(raw);
  if (!row) return null;
  const id = asString(row.id);
  const fromCorpId = asString(row.fromCorpId);
  const toCorpId = asString(row.toCorpId);
  const bodyId = asString(row.bodyId);
  if (!id || !fromCorpId || !toCorpId || !bodyId) return null;
  const note = typeof row.note === "string" && row.note !== "" ? row.note : null;
  return {
    id,
    fromCorpId,
    fromCorpName: asString(row.fromCorpName),
    toCorpId,
    toCorpName: asString(row.toCorpName),
    bodyId,
    bodyName: asString(row.bodyName),
    creditsOffered: asNumber(row.creditsOffered) ?? 0,
    creditsRequested: asNumber(row.creditsRequested) ?? 0,
    goodsOffered: asArray(row.goodsOffered).map(parseGoodLine).filter((line): line is GoodLineView => line !== null),
    goodsRequested: asArray(row.goodsRequested).map(parseGoodLine).filter((line): line is GoodLineView => line !== null),
    reservedCredits: asNumber(row.reservedCredits) ?? 0,
    reservedGoods: asArray(row.reservedGoods).map(parseGoodLine).filter((line): line is GoodLineView => line !== null),
    note,
    status: asString(row.status) ?? "open",
    expiresAt: asNumber(row.expiresAt),
    expiresIso: asString(row.expiresIso),
  };
}

function parseConstruction(raw: unknown): ConstructionView | null {
  const row = asRecord(raw);
  if (!row) return null;
  const id = asString(row.id);
  if (!id) return null;
  return {
    id,
    bodyId: asString(row.bodyId) ?? "",
    recipe: asString(row.recipe) ?? "",
    name: asString(row.name),
    completesIso: asString(row.completesIso) ?? "",
    yardId: asString(row.yardId),
    creditsPaid: asNumber(row.creditsPaid),
  };
}

function parseFacilityPlot(raw: unknown, bodyId: string): FacilityPlotView | null {
  const row = asRecord(raw);
  if (!row) return null;
  const id = asString(row.id);
  if (!id) return null;
  return {
    id,
    bodyId: asString(row.bodyId) ?? bodyId,
    empty: row.empty === true || asString(row.facilityId) == null,
    facilityId: asString(row.facilityId),
    facilityKind: asString(row.facilityKind),
    facilityName: asString(row.facilityName),
    condition: asNumber(row.condition),
    mineRight: asString(row.mineRight),
    active: typeof row.active === "boolean" ? row.active : null,
    idleSinceDay: asNumber(row.idleSinceDay),
    dailyFee: asNumber(row.dailyFee) ?? 0,
    idleDailyFee: asNumber(row.idleDailyFee) ?? 0,
    runningDailyFee: asNumber(row.runningDailyFee) ?? asNumber(row.dailyFee) ?? 0,
    askPrice: asNumber(row.askPrice),
  };
}

function parseFacilitySites(value: unknown): FacilityBodyView[] {
  const bodies: FacilityBodyView[] = [];
  for (const raw of asArray(value)) {
    const row = asRecord(raw);
    if (!row) continue;
    const bodyId = asString(row.bodyId);
    if (!bodyId) continue;
    bodies.push({
      bodyId,
      cap: asNumber(row.cap) ?? 0,
      occupied: asNumber(row.occupied) ?? 0,
      unclaimed: asNumber(row.unclaimed) ?? 0,
      sites: asArray(row.sites)
        .map((site) => parseFacilityPlot(site, bodyId))
        .filter((site): site is FacilityPlotView => site !== null),
    });
  }
  return bodies;
}

export function parseBriefing(value: unknown): BriefingView | null {
  const root = asRecord(value);
  const corp = asRecord(root?.corp);
  if (!root || !corp) return null;
  const id = asString(corp.id);
  const name = asString(corp.name);
  if (!id || !name) return null;
  const spending = asRecord(corp.spending);
  const creditBalance = asNumber(corp.credits) ?? 0;
  const orders = asArray(root.orders).map(parseOrder).filter((order): order is OrderView => order !== null);
  const standingOrders = asArray(root.standingOrders).map(parseStanding).filter((row): row is StandingOrderView => row !== null);
  const offerBook = asRecord(root.offers);
  const incoming = asArray(offerBook?.incoming).map(parseOffer).filter((offer): offer is OfferView => offer !== null);
  const outgoing = asArray(offerBook?.outgoing).map(parseOffer).filter((offer): offer is OfferView => offer !== null);
  return {
    corp: {
      id,
      name,
      color: asString(corp.color) ?? "",
      credits: asNumber(corp.credits) ?? 0,
      reservedCredits: asNumber(corp.reservedCredits) ?? 0,
      unpaidFees: asNumber(corp.unpaidFees) ?? 0,
      spendingBlocked: spending ? spending.blocked === true : corp.spendingBlocked === true || creditBalance < -1e-9,
      population: asNumber(corp.population) ?? 0,
      residentCount: asNumber(corp.residentCount) ?? 0,
      payrollPerDay: asNumber(corp.payrollPerDay) ?? 0,
      payrollPerPersonDay: asNumber(corp.payrollPerPersonDay) ?? 0,
      cityTaxPerDay: asNumber(corp.cityTaxPerDay) ?? 0,
    },
    alerts: asArray(root.alerts)
      .map((alert) => {
        if (typeof alert === "string") {
          const text = alert.trim();
          return text === "" ? null : text;
        }
        const record = asRecord(alert);
        const message = record ? asString(record.message) : null;
        if (!message) return null;
        const text = message.trim();
        return text === "" ? null : text;
      })
      .filter((alert): alert is string => alert !== null),
    facilitySites: parseFacilitySites(root.facilitySites),
    sites: asArray(root.sites)
      .map((site) => {
        const record = asRecord(site);
        if (!record) return null;
        const bodyId = asString(record.bodyId);
        if (!bodyId) return null;
        return {
          bodyId,
          depot: record.depot === true,
          freeStorageTons: asNumber(record.freeStorageTons) ?? 0,
          stock: stockForSite(record),
          leases: asArray(record.leases).map(parseTenantLease).filter((lease): lease is TenantLeaseView => lease !== null),
          warehousesOwned: asArray(record.warehousesOwned).map(parseOwnedWarehouse).filter((row): row is OwnedWarehouseView => row !== null),
        };
      })
      .filter((site): site is SiteView => site !== null),
    fleet: asArray(root.fleet).map(parseFleet).filter((ship): ship is FleetView => ship !== null),
    orders,
    standingOrders,
    standingOrderCount: standingOrders.length,
    constructions: asArray(root.constructions).map(parseConstruction).filter((job): job is ConstructionView => job !== null),
    offers: { incoming, outgoing },
    offerCounts: { incoming: incoming.length, outgoing: outgoing.length },
  };
}

function parseMail(raw: unknown): MailView | null {
  const row = asRecord(raw);
  if (!row) return null;
  const id = asString(row.id);
  const fromCorpId = asString(row.fromCorpId);
  const toCorpId = asString(row.toCorpId);
  if (!id || !fromCorpId || !toCorpId || typeof row.text !== "string") return null;
  return {
    id,
    fromCorpId,
    fromCorpName: asString(row.fromCorpName),
    toCorpId,
    toCorpName: asString(row.toCorpName),
    bodyId: asString(row.bodyId),
    bodyName: asString(row.bodyName),
    text: row.text,
    iso: asString(row.iso) ?? "",
  };
}

function parseEvent(raw: unknown): EventView | null {
  const row = asRecord(raw);
  if (!row || typeof row.message !== "string") return null;
  const id = asNumber(row.id);
  if (id == null) return null;
  const payload = asRecord(row.payload);
  return {
    id,
    type: asString(row.type) ?? "event",
    message: row.message,
    iso: asString(row.iso) ?? "",
    offerId: asString(payload?.offerId),
  };
}

/** Latest offer_expiring notice for each offer in the feed. */
export function expiringOffersFrom(events: readonly EventView[]): ExpiringOffer[] {
  const byId = new Map<string, ExpiringOffer>();
  for (const event of events) {
    if (event.type !== "offer_expiring" || !event.offerId) continue;
    byId.set(event.offerId, { offerId: event.offerId, message: event.message, iso: event.iso });
  }
  return [...byId.values()];
}

const EVENT_PAGE = 200;
const EVENT_PAGES = 20;
const RECENT_EVENTS = 16;

async function fetchRecentEvents(token: string): Promise<{ events: EventView[]; expiringOffers: ExpiringOffer[] }> {
  const collected: EventView[] = [];
  let since = 0;
  for (let page = 0; page < EVENT_PAGES; page += 1) {
    const res = await fetch(`/api/me/events?since=${since}`, { headers: authHeaders(token) });
    if (res.status === 401) throw new TokenRejected();
    if (!res.ok) throw new Error(await readError(res));
    const body = asRecord(await res.json().catch(() => null));
    const events = asArray(body?.events).map(parseEvent).filter((event): event is EventView => event !== null);
    collected.push(...events);
    const last = events[events.length - 1];
    if (events.length < EVENT_PAGE || !last) break;
    since = last.id;
  }
  return { events: collected.slice(-RECENT_EVENTS).reverse(), expiringOffers: expiringOffersFrom(collected) };
}

async function fetchMail(token: string, box: "inbox" | "sent"): Promise<MailView[]> {
  const res = await fetch(`/api/messages?box=${box}`, { headers: authHeaders(token) });
  if (res.status === 401) throw new TokenRejected();
  if (!res.ok) throw new Error(await readError(res));
  const body = asRecord(await res.json().catch(() => null));
  return asArray(body?.messages).map(parseMail).filter((message): message is MailView => message !== null);
}

export async function loadBriefing(token: string): Promise<BriefingView> {
  const briefingRes = await fetch("/api/me/briefing", { headers: authHeaders(token) });
  if (briefingRes.status === 401) throw new TokenRejected();
  if (!briefingRes.ok) throw new Error(await readError(briefingRes));
  const briefing = parseBriefing(await briefingRes.json().catch(() => null));
  if (!briefing) throw new Error("The briefing was missing the corporation.");
  return briefing;
}

export async function loadCommand(token: string): Promise<CommandSnapshot> {
  const briefing = await loadBriefing(token);

  const [eventsResult, inboxResult, sentResult] = await Promise.all([
    fetchRecentEvents(token).then(
      (result) => ({ events: result.events, expiringOffers: result.expiringOffers, error: null as string | null }),
      (err: unknown) => {
        if (err instanceof TokenRejected) throw err;
        return {
          events: [] as EventView[],
          expiringOffers: [] as ExpiringOffer[],
          error: err instanceof Error ? publicMessage(err.message, token) : "Could not load events.",
        };
      },
    ),
    settleMail(token, "inbox"),
    settleMail(token, "sent"),
  ]);

  return {
    briefing,
    events: eventsResult.events,
    expiringOffers: eventsResult.expiringOffers,
    inbox: inboxResult.mail,
    sent: sentResult.mail,
    eventsError: eventsResult.error,
    mailError: inboxResult.error ?? sentResult.error,
  };
}

async function settleMail(token: string, box: "inbox" | "sent"): Promise<{ mail: MailView[]; error: string | null }> {
  try {
    return { mail: await fetchMail(token, box), error: null };
  } catch (err) {
    if (err instanceof TokenRejected) throw err;
    return { mail: [], error: err instanceof Error ? publicMessage(err.message, token) : "Could not load mail." };
  }
}

export function freeCredits(credits: number, reserved: number): number {
  if (!Number.isFinite(credits) || !Number.isFinite(reserved)) return 0;
  return Math.max(0, credits - reserved);
}

export function formatCredits(n: number): string {
  if (!Number.isFinite(n)) return "0";
  const rounded = Math.abs(n) >= 100 ? Math.round(n) : Math.round(n * 100) / 100;
  return rounded.toLocaleString(undefined, { maximumFractionDigits: 2 });
}

export function commodityLabel(id: string): string {
  return id.replaceAll("_", " ");
}

export function lockSummary(order: Pick<OrderView, "lockedCredits" | "lockedGoods">): string {
  const parts: string[] = [];
  if (order.lockedCredits > 1e-6) parts.push(`${formatCredits(order.lockedCredits)} cr`);
  if (order.lockedGoods && order.lockedGoods.tons > 1e-6) {
    parts.push(`${formatCredits(order.lockedGoods.tons)} t ${commodityLabel(order.lockedGoods.commodity)}`);
  }
  return parts.length ? parts.join(", ") : "nothing";
}

/** The commodities the exchange lists. Market payloads may add names later; callers can append those. */
export const COMMODITIES = [
  "water_ice",
  "metal_ore",
  "rare_minerals",
  "organics",
  "helium_3",
  "propellant",
  "refined_metals",
  "life_support",
  "machinery_parts",
  "electronics",
  "biotech",
  "luxury_goods",
] as const;

/** Buyer fee on commodity trades. The market payload's `fee` overrides this when it is present. */
export const DEFAULT_FEE_RATE = 0.01;

export function readFeeRate(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0 && value < 1) return value;
  return DEFAULT_FEE_RATE;
}

export function formatFeePercent(rate: number): string {
  if (!Number.isFinite(rate) || rate < 0) return "0%";
  const pct = Math.round(rate * 10000) / 100;
  return `${Number.isInteger(pct) ? pct.toFixed(0) : String(pct)}%`;
}

export function formatAmount(n: number): string {
  if (!Number.isFinite(n)) return "0";
  const rounded = Math.round(n * 1e6) / 1e6;
  return rounded.toLocaleString(undefined, { maximumFractionDigits: 6 });
}

export function sideLabel(side: string): string {
  if (side === "buy") return "bid";
  if (side === "sell") return "ask";
  return side;
}

export function quantityInput(n: number): string {
  if (!Number.isFinite(n) || n <= 1e-9) return "";
  return String(Math.round(n * 1e6) / 1e6);
}

export function commodityChoices(extra: Iterable<string> | undefined): string[] {
  const ordered: string[] = [...COMMODITIES];
  if (!extra) return ordered;
  for (const name of extra) {
    if (name && !ordered.includes(name)) ordered.push(name);
  }
  return ordered;
}

export interface OrderDraft {
  bodyId: string;
  commodity: string;
  side: "buy" | "sell";
  quantity: number;
  price: number;
}

export interface StandingDraft {
  bodyId: string;
  commodity: string;
  side: "buy" | "sell";
  targetTons: number;
  limitPrice: number;
  batchTons: number;
}

export interface PlacedOrder {
  id: string;
  filled: number;
  resting: number;
  feeRate: number;
}

function round6(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}

export function orderReserve(draft: Pick<OrderDraft, "side" | "quantity" | "price">, feeRate: number): { credits: number; tons: number } {
  if (draft.side === "buy") return { credits: round6(draft.quantity * draft.price * (1 + feeRate)), tons: 0 };
  return { credits: 0, tons: round6(draft.quantity) };
}

export function reservePreview(draft: OrderDraft, feeRate: number, placeName: string): string {
  const pct = formatFeePercent(feeRate);
  const where = placeName.trim() || draft.bodyId;
  const goods = `${formatAmount(draft.quantity)} t ${commodityLabel(draft.commodity)}`;
  const price = `${formatAmount(draft.price)} cr`;
  const reserve = orderReserve(draft, feeRate);
  if (draft.side === "buy") {
    return `Bid ${goods} at ${price} on ${where}. Buyer fee ${pct}. This reserves ${formatAmount(reserve.credits)} credits.`;
  }
  return `Ask ${goods} at ${price} on ${where}. Buyer fee ${pct}. This reserves ${formatAmount(reserve.tons)} tonnes.`;
}

export function placeResultNote(result: Pick<PlacedOrder, "filled" | "resting">, side: "buy" | "sell"): string {
  const name = side === "buy" ? "Bid" : "Ask";
  const filled = result.filled > 1e-9;
  const resting = result.resting > 1e-9;
  if (filled && resting) return `${name} filled ${formatAmount(result.filled)} t. ${formatAmount(result.resting)} t is still resting.`;
  if (filled) return `${name} filled ${formatAmount(result.filled)} t.`;
  if (resting) return `${name} is resting ${formatAmount(result.resting)} t.`;
  return `${name} was accepted and is no longer open.`;
}

function positiveField(raw: string, label: string): { ok: true; value: number } | { ok: false; error: string } {
  const value = Number(raw.trim());
  if (!Number.isFinite(value) || value <= 0) return { ok: false, error: `${label} must be greater than 0.` };
  return { ok: true, value };
}

export function parseOrderDraft(input: {
  bodyId: string;
  commodity: string;
  side: string;
  quantity: string;
  price: string;
}): { ok: true; draft: OrderDraft } | { ok: false; error: string } {
  const bodyId = input.bodyId.trim();
  const commodity = input.commodity.trim();
  if (!bodyId) return { ok: false, error: "Choose a body." };
  if (!commodity) return { ok: false, error: "Choose a commodity." };
  if (input.side !== "buy" && input.side !== "sell") return { ok: false, error: "Choose bid or ask." };
  const quantity = positiveField(input.quantity, "Quantity");
  if (!quantity.ok) return quantity;
  const price = positiveField(input.price, "Price");
  if (!price.ok) return price;
  return { ok: true, draft: { bodyId, commodity, side: input.side, quantity: quantity.value, price: price.value } };
}

export function parseStandingDraft(input: {
  bodyId: string;
  commodity: string;
  side: string;
  targetTons: string;
  limitPrice: string;
  batchTons: string;
}): { ok: true; draft: StandingDraft } | { ok: false; error: string } {
  const bodyId = input.bodyId.trim();
  const commodity = input.commodity.trim();
  if (!bodyId) return { ok: false, error: "Choose a body." };
  if (!commodity) return { ok: false, error: "Choose a commodity." };
  if (input.side !== "buy" && input.side !== "sell") return { ok: false, error: "Choose bid or ask." };
  const targetTons = positiveField(input.targetTons, "Target tonnes");
  if (!targetTons.ok) return targetTons;
  const limitPrice = positiveField(input.limitPrice, "Limit price");
  if (!limitPrice.ok) return limitPrice;
  const batchTons = positiveField(input.batchTons, "Batch tonnes");
  if (!batchTons.ok) return batchTons;
  return {
    ok: true,
    draft: {
      bodyId,
      commodity,
      side: input.side,
      targetTons: targetTons.value,
      limitPrice: limitPrice.value,
      batchTons: batchTons.value,
    },
  };
}

function orderMention(alert: string, orderId: string): boolean {
  let from = 0;
  while (from < alert.length) {
    const at = alert.indexOf(orderId, from);
    if (at < 0) return false;
    const before = at === 0 ? "" : alert.charAt(at - 1);
    const after = at + orderId.length >= alert.length ? "" : alert.charAt(at + orderId.length);
    const boundary = (ch: string) => ch === "" || /[^A-Za-z0-9_]/.test(ch);
    if (boundary(before) && boundary(after)) return true;
    from = at + 1;
  }
  return false;
}

export function alertsForOrder(alerts: readonly string[], orderId: string): string[] {
  if (!orderId) return [];
  return alerts.filter((alert) => orderMention(alert, orderId));
}

export function standingParent(orderId: string, standing: readonly StandingOrderView[]): StandingOrderView | null {
  return standing.find((row) => row.openOrderId === orderId) ?? null;
}

export interface BookLevel {
  id: string;
  commodity: string;
  side: "buy" | "sell";
  qty: number;
  price: number;
  corpId: string;
  marketMaker: boolean;
  ownerName: string;
}

export function bookOwnerLabel(level: { marketMaker?: boolean; ownerName?: string | null; corpId?: string | null }): string {
  if (level.marketMaker) return "Local Exchange";
  const name = level.ownerName?.trim();
  if (name) return name;
  return level.corpId ?? "";
}

function asLevel(raw: unknown, commodity: string, side: "buy" | "sell"): BookLevel | null {
  const row = asRecord(raw);
  if (!row) return null;
  const id = asString(row.id);
  const corpId = asString(row.corpId) ?? "";
  const qty = asNumber(row.qty);
  const price = asNumber(row.price);
  const marketMaker = row.marketMaker === true;
  if (!id || qty == null || price == null) return null;
  if (!corpId && !marketMaker) return null;
  return { id, commodity, side, qty, price, corpId, marketMaker, ownerName: bookOwnerLabel({ marketMaker, ownerName: asString(row.ownerName), corpId }) };
}

export function bookLevels(commodities: unknown): BookLevel[] {
  const books = asRecord(commodities);
  if (!books) return [];
  const levels: BookLevel[] = [];
  for (const [commodity, book] of Object.entries(books)) {
    const record = asRecord(book);
    if (!record) continue;
    for (const raw of asArray(record.bids)) {
      const level = asLevel(raw, commodity, "buy");
      if (level) levels.push(level);
    }
    for (const raw of asArray(record.asks)) {
      const level = asLevel(raw, commodity, "sell");
      if (level) levels.push(level);
    }
  }
  return levels;
}

function failureMessage(res: Response, body: Record<string, unknown> | null): string {
  const message = body && typeof body.message === "string" ? body.message.trim() : "";
  return publicMessage(message || `Request failed (${res.status}).`);
}

async function sendJson(
  token: string,
  path: string,
  method: string,
  payload?: unknown,
): Promise<{ res: Response; body: Record<string, unknown> | null }> {
  const headers: Record<string, string> = { ...authHeaders(token) };
  const init: RequestInit = { method, headers };
  if (payload !== undefined) {
    headers["content-type"] = "application/json";
    init.body = JSON.stringify(payload);
  }
  const res = await fetch(path, init);
  if (res.status === 401) throw new TokenRejected();
  const body = asRecord(await res.json().catch(() => null));
  return { res, body };
}

export async function placeOrder(token: string, draft: OrderDraft): Promise<PlacedOrder> {
  const { res, body } = await sendJson(token, "/api/orders", "POST", {
    bodyId: draft.bodyId,
    commodity: draft.commodity,
    side: draft.side,
    quantity: draft.quantity,
    price: draft.price,
  });
  if (!res.ok) throw new Error(failureMessage(res, body));
  const id = body ? asString(body.id) : null;
  if (!id) throw new Error("The server did not return an order id.");
  return {
    id,
    filled: asNumber(body?.filled) ?? 0,
    resting: asNumber(body?.resting) ?? 0,
    feeRate: asNumber(body?.feeRate) ?? DEFAULT_FEE_RATE,
  };
}

export async function cancelOrder(token: string, orderId: string): Promise<void> {
  const { res, body } = await sendJson(token, `/api/orders/${encodeURIComponent(orderId)}`, "DELETE");
  if (!res.ok) throw new Error(failureMessage(res, body));
}

export async function placeStanding(token: string, draft: StandingDraft): Promise<{ id: string }> {
  const { res, body } = await sendJson(token, "/api/standing-orders", "POST", {
    bodyId: draft.bodyId,
    commodity: draft.commodity,
    side: draft.side,
    targetTons: draft.targetTons,
    limitPrice: draft.limitPrice,
    batchTons: draft.batchTons,
  });
  if (!res.ok) throw new Error(failureMessage(res, body));
  const id = body ? asString(body.id) : null;
  if (!id) throw new Error("The server did not return a standing order id.");
  return { id };
}

export async function cancelStanding(token: string, id: string): Promise<void> {
  const { res, body } = await sendJson(token, `/api/standing-orders/${encodeURIComponent(id)}`, "DELETE");
  if (!res.ok) throw new Error(failureMessage(res, body));
}

export interface MessageDraft {
  toCorpId: string;
  bodyId: string | null;
  text: string;
}

export interface OfferDraft {
  toCorpId: string;
  bodyId: string;
  creditsOffered: number;
  creditsRequested: number;
  goodsOffered: GoodLineView[];
  goodsRequested: GoodLineView[];
  note: string | null;
  expiresAt: number | null;
}

export interface PostedOffer {
  id: string;
  status: string | null;
  expiresAt: number | null;
  expiresIso: string | null;
  reservedCredits: number | null;
  reservedGoods: GoodLineView[];
}

export function goodsPhrase(lines: readonly GoodLineView[]): string {
  if (lines.length === 0) return "no goods";
  return lines.map((line) => `${formatAmount(line.tons)} t ${commodityLabel(line.commodity)}`).join(", ");
}

function optionalCredit(raw: string, label: string): { ok: true; value: number } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, value: 0 };
  const value = Number(trimmed);
  if (!Number.isFinite(value) || value <= 0) return { ok: false, error: `${label} must be greater than 0.` };
  return { ok: true, value };
}

function goodsDraft(lines: readonly { commodity: string; tons: string }[], label: string): { ok: true; goods: GoodLineView[] } | { ok: false; error: string } {
  const goods: GoodLineView[] = [];
  for (const line of lines) {
    const tonsRaw = line.tons.trim();
    if (!tonsRaw) continue;
    const commodity = line.commodity.trim();
    if (!commodity) return { ok: false, error: `${label} needs a commodity.` };
    const amount = Number(tonsRaw);
    if (!Number.isFinite(amount) || amount <= 0) return { ok: false, error: `${label} tonnes must be greater than 0.` };
    goods.push({ commodity, tons: amount });
  }
  return { ok: true, goods };
}

export function parseMessageDraft(input: { toCorpId: string; bodyId: string; text: string }): { ok: true; draft: MessageDraft } | { ok: false; error: string } {
  const toCorpId = input.toCorpId.trim();
  if (!toCorpId) return { ok: false, error: "Choose a corporation." };
  const text = input.text.trim();
  if (!text) return { ok: false, error: "text must be a non-empty string." };
  const bodyId = input.bodyId.trim();
  return { ok: true, draft: { toCorpId, bodyId: bodyId || null, text } };
}

export function messagePayload(draft: MessageDraft): { toCorpId: string; text: string; bodyId?: string } {
  const payload: { toCorpId: string; text: string; bodyId?: string } = { toCorpId: draft.toCorpId, text: draft.text };
  if (draft.bodyId) payload.bodyId = draft.bodyId;
  return payload;
}

export function messagePreview(draft: MessageDraft, toName: string): string {
  const where = draft.bodyId ? bodyName(draft.bodyId) : "no body";
  const bodyField = draft.bodyId ? draft.bodyId : "omitted";
  return `Message to ${toName}. bodyId ${bodyField} (${where}). ${draft.text}`;
}

export function parseOfferDraft(input: {
  toCorpId: string;
  bodyId: string;
  creditsOffered: string;
  creditsRequested: string;
  goodsOffered: readonly { commodity: string; tons: string }[];
  goodsRequested: readonly { commodity: string; tons: string }[];
  note: string;
  expiryDays: string | null;
  simTime: number | null;
}): { ok: true; draft: OfferDraft } | { ok: false; error: string } {
  const toCorpId = input.toCorpId.trim();
  const bodyId = input.bodyId.trim();
  if (!toCorpId) return { ok: false, error: "Choose a corporation." };
  if (!bodyId) return { ok: false, error: "Choose a body." };
  const creditsOffered = optionalCredit(input.creditsOffered, "creditsOffered");
  if (!creditsOffered.ok) return creditsOffered;
  const creditsRequested = optionalCredit(input.creditsRequested, "creditsRequested");
  if (!creditsRequested.ok) return creditsRequested;
  const offered = goodsDraft(input.goodsOffered, "goodsOffered");
  if (!offered.ok) return offered;
  const requested = goodsDraft(input.goodsRequested, "goodsRequested");
  if (!requested.ok) return requested;
  if (creditsOffered.value === 0 && creditsRequested.value === 0 && offered.goods.length === 0 && requested.goods.length === 0) {
    return { ok: false, error: "An offer needs credits, goods, or both." };
  }
  let expiresAt: number | null = null;
  if (input.expiryDays !== null) {
    if (input.simTime == null || !Number.isFinite(input.simTime)) {
      return { ok: false, error: "The clock is not loaded, so expiresAt cannot be set. Use the server default." };
    }
    const days = Number(input.expiryDays.trim());
    if (!Number.isFinite(days) || days <= 0) return { ok: false, error: "Expiry must be greater than 0 game-days." };
    if (days > MAX_OFFER_DAYS) return { ok: false, error: `expiresAt cannot be more than ${MAX_OFFER_DAYS} game-days out.` };
    expiresAt = input.simTime + days * DAY_S;
  }
  const note = input.note.trim();
  return {
    ok: true,
    draft: {
      toCorpId,
      bodyId,
      creditsOffered: creditsOffered.value,
      creditsRequested: creditsRequested.value,
      goodsOffered: offered.goods,
      goodsRequested: requested.goods,
      note: note || null,
      expiresAt,
    },
  };
}

export function offerPayload(draft: OfferDraft): Record<string, unknown> {
  const payload: Record<string, unknown> = { toCorpId: draft.toCorpId, bodyId: draft.bodyId };
  if (draft.creditsOffered > 0) payload.creditsOffered = draft.creditsOffered;
  if (draft.creditsRequested > 0) payload.creditsRequested = draft.creditsRequested;
  if (draft.goodsOffered.length > 0) payload.goodsOffered = draft.goodsOffered;
  if (draft.goodsRequested.length > 0) payload.goodsRequested = draft.goodsRequested;
  if (draft.note) payload.note = draft.note;
  if (draft.expiresAt != null) payload.expiresAt = draft.expiresAt;
  return payload;
}

export function offerReservePreview(draft: OfferDraft, toName: string): string {
  const where = bodyName(draft.bodyId);
  const credit = (label: string, value: number) => (value > 0 ? `${label} ${formatAmount(value)} cr` : `${label} omitted`);
  const goods = (label: string, lines: readonly GoodLineView[]) => (lines.length > 0 ? `${label} ${goodsPhrase(lines)}` : `${label} omitted`);
  const expiry =
    draft.expiresAt == null
      ? "expiresAt omitted; the server default is 5 game-days."
      : `expiresAt ${formatAmount(draft.expiresAt)} (${whenLabel(simTimeToIso(draft.expiresAt))}).`;
  const note = draft.note ? ` Note: ${draft.note}` : " Note omitted.";
  return [
    `Offer to ${toName} at ${where}.`,
    `${credit("creditsOffered", draft.creditsOffered)}. ${goods("goodsOffered", draft.goodsOffered)}.`,
    `${credit("creditsRequested", draft.creditsRequested)}. ${goods("goodsRequested", draft.goodsRequested)}.`,
    `This reserves ${formatAmount(draft.creditsOffered)} cr and ${goodsPhrase(draft.goodsOffered)} at ${where}.`,
    expiry + note,
  ].join(" ");
}

export function offerSettleLines(offer: OfferView, names: Record<string, string>): string[] {
  const from = offer.fromCorpName?.trim() || names[offer.fromCorpId] || offer.fromCorpId;
  const to = offer.toCorpName?.trim() || names[offer.toCorpId] || offer.toCorpId;
  const where = offer.bodyName?.trim() || bodyName(offer.bodyId);
  const expires = offer.expiresIso
    ? `Expires ${whenLabel(offer.expiresIso)}.`
    : offer.expiresAt != null
      ? `Expires at sim time ${formatAmount(offer.expiresAt)}.`
      : "The offer has no expiry.";
  return [
    `Accept ${offer.id} at ${where}.`,
    `creditsOffered ${formatAmount(offer.creditsOffered)} cr and goodsOffered (${goodsPhrase(offer.goodsOffered)}) settle from ${from} to ${to}.`,
    `creditsRequested ${formatAmount(offer.creditsRequested)} cr and goodsRequested (${goodsPhrase(offer.goodsRequested)}) settle from ${to} to ${from}.`,
    `Escrow on the offer: ${formatAmount(offer.reservedCredits)} cr and ${goodsPhrase(offer.reservedGoods)}.`,
    expires,
  ];
}

export function offerReleaseLines(offer: OfferView, action: "reject" | "cancel"): string[] {
  const verb = action === "reject" ? "Reject" : "Cancel";
  return [
    `${verb} ${offer.id} at ${offer.bodyName?.trim() || bodyName(offer.bodyId)}.`,
    `This releases the escrow: ${formatAmount(offer.reservedCredits)} cr and ${goodsPhrase(offer.reservedGoods)}.`,
  ];
}

export function postedOfferNote(posted: PostedOffer): string {
  const bits = [posted.status ? `Offer ${posted.id} is ${posted.status}.` : `Offer ${posted.id}.`];
  if (posted.reservedCredits != null) {
    bits.push(`Reserved ${formatAmount(posted.reservedCredits)} cr and ${goodsPhrase(posted.reservedGoods)}.`);
  } else if (posted.reservedGoods.length > 0) {
    bits.push(`Reserved goods ${goodsPhrase(posted.reservedGoods)}.`);
  }
  if (posted.expiresIso) bits.push(`Expires ${whenLabel(posted.expiresIso)}.`);
  else if (posted.expiresAt != null) bits.push(`Expires at sim time ${formatAmount(posted.expiresAt)}.`);
  return bits.join(" ");
}

function parsePostedOffer(body: Record<string, unknown> | null): PostedOffer | null {
  const id = body ? asString(body.id) : null;
  if (!id || !body) return null;
  return {
    id,
    status: asString(body.status),
    expiresAt: asNumber(body.expiresAt),
    expiresIso: asString(body.expiresIso),
    reservedCredits: asNumber(body.reservedCredits),
    reservedGoods: asArray(body.reservedGoods).map(parseGoodLine).filter((line): line is GoodLineView => line !== null),
  };
}

export async function sendMessage(token: string, draft: MessageDraft): Promise<{ id: string }> {
  const { res, body } = await sendJson(token, "/api/messages", "POST", messagePayload(draft));
  if (!res.ok) throw new Error(failureMessage(res, body));
  const id = body ? asString(body.id) : null;
  if (!id) throw new Error("The server did not return a message id.");
  return { id };
}

export async function createOffer(token: string, draft: OfferDraft): Promise<PostedOffer> {
  const { res, body } = await sendJson(token, "/api/offers", "POST", offerPayload(draft));
  if (!res.ok) throw new Error(failureMessage(res, body));
  const posted = parsePostedOffer(body);
  if (!posted) throw new Error("The server did not return an offer id.");
  return posted;
}

async function postOfferAction(token: string, id: string, action: "accept" | "reject" | "cancel"): Promise<void> {
  const { res, body } = await sendJson(token, `/api/offers/${encodeURIComponent(id)}/${action}`, "POST", {});
  if (!res.ok) throw new Error(failureMessage(res, body));
}

export function acceptOffer(token: string, id: string): Promise<void> {
  return postOfferAction(token, id, "accept");
}

export function rejectOffer(token: string, id: string): Promise<void> {
  return postOfferAction(token, id, "reject");
}

export function cancelOffer(token: string, id: string): Promise<void> {
  return postOfferAction(token, id, "cancel");
}

/**
 * Filing takes the hold off site inventory at once, and the burn counts leftover tank propellant.
 * Shown on the quote and again on the launch confirm. The numbers themselves come from the server.
 */
export const FLIGHT_COST_NOTE =
  "Filing the flight takes this ship's cargo hold off site inventory immediately, even if departure is still ahead. Fuel carried beyond the burn is extra mass. returnLeg is the propellant to fly back empty. A one-way flight launches only if you accept it. Launch clears the ship's ask price.";

export const CANCEL_LAUNCH_NOTE =
  "This cancels a departure that has not left. The server returns the burned propellant to the tank, up to the room left in the tank. A ship already in transit cannot be turned around.";

export const LIST_SHIP_NOTE =
  "The ask is for this hull. Propellant in the tank and cargo in the hold convey with the ship if it sells. Listing is only accepted for an orbiting ship with no filed flight.";

export interface CargoRoute {
  commodity: string;
  quantity: string;
  source: string;
  destination: string;
}

/** Source and destination in words. Propellant is the tank. Every other commodity is the hold. */
export function cargoRoute(input: {
  direction: "load" | "unload";
  commodity: string;
  tons: number;
  shipName: string;
  placeLabel: string;
}): CargoRoute {
  const goods = commodityLabel(input.commodity);
  const place = input.placeLabel.trim() || "this body";
  const ship = input.shipName.trim() || "this ship";
  const siteSource = `unreserved ${goods} at ${place}, in your warehouses and rented bays. Not from ${ship}. The server does not take a container id.`;
  const siteDest = `your warehouses and rented bays at ${place}. The server chooses the containers. It does not take a container id.`;
  if (input.commodity === "propellant") {
    if (input.direction === "load") {
      return {
        commodity: goods,
        quantity: `${formatAmount(input.tons)} t`,
        source: `unreserved ${goods} at ${place}, in your warehouses, rented bays, and the hold on ${ship}. Not from another ship's tank. The server does not take a container id.`,
        destination: `the propellant tank on ${ship}. Propellant does not go into the cargo hold.`,
      };
    }
    return {
      commodity: goods,
      quantity: `${formatAmount(input.tons)} t`,
      source: `the propellant tank on ${ship}, then any propellant in its cargo hold.`,
      destination: `your warehouse, then a rented bay, then another parked ship's tank at ${place}. Not a dry hold. The server does not take a container id.`,
    };
  }
  if (input.direction === "load") {
    return {
      commodity: goods,
      quantity: `${formatAmount(input.tons)} t`,
      source: siteSource,
      destination: `the cargo hold on ${ship}. Only propellant goes in the tank.`,
    };
  }
  return {
    commodity: goods,
    quantity: `${formatAmount(input.tons)} t`,
    source: `the cargo hold on ${ship}. The tank is only for propellant.`,
    destination: siteDest,
  };
}

export function siteStockLine(
  stock: { tons: number; reservedTons: number } | null,
  commodity: string,
  placeLabel: string,
): string | null {
  if (!stock) return null;
  const unreserved = Math.max(0, stock.tons - stock.reservedTons);
  return `Site inventory at ${placeLabel} lists ${formatAmount(stock.tons)} t ${commodityLabel(commodity)}, ${formatAmount(stock.reservedTons)} t reserved, ${formatAmount(unreserved)} t unreserved. Docked holds are in that sum. The propellant tank is not.`;
}

export function parsePositive(raw: string, label: string): { ok: true; value: number } | { ok: false; error: string } {
  return positiveField(raw, label);
}

export interface CargoMoveResult {
  direction: "load" | "unload";
  moved: number;
  requested: number;
  clamped: boolean;
  commodity: string;
  tankTons: number;
  tankCapacity: number;
}

export function parseCargoMove(direction: "load" | "unload", value: unknown): CargoMoveResult | null {
  const row = asRecord(value);
  if (!row) return null;
  const moved = asNumber(direction === "load" ? row.loaded : row.unloaded);
  const requested = asNumber(row.requested);
  const commodity = asString(row.commodity);
  const tankTons = asNumber(row.tankTons);
  const tankCapacity = asNumber(row.tankCapacity) ?? asNumber(row.fuelCapacity);
  if (moved == null || requested == null || !commodity || tankTons == null || tankCapacity == null) return null;
  return { direction, moved, requested, clamped: row.clamped === true, commodity, tankTons, tankCapacity };
}

export function cargoResultNote(result: CargoMoveResult): string {
  const where = result.commodity === "propellant" ? "propellant tank" : "cargo hold";
  const verb = result.direction === "load" ? "Loaded" : "Unloaded";
  const into = result.direction === "load" ? "into" : "from";
  const clamp = result.clamped ? " The server clamped the move." : "";
  const tank =
    result.commodity === "propellant" ? ` Tank is now ${formatAmount(result.tankTons)} / ${formatAmount(result.tankCapacity)} t.` : "";
  return `${verb} ${formatAmount(result.moved)} t of ${formatAmount(result.requested)} t requested ${into} the ${where}.${clamp}${tank}`;
}

export interface FlightLegView {
  kind: string;
  propellantBurn: number;
  tankAfter: number;
  departIso: string;
  arriveIso: string;
  shortfall: number | null;
  feasible: boolean;
  deltaV: number | null;
  arrivalConditionWithParts: number | null;
  arrivalConditionWithoutParts: number | null;
}

export interface DestinationFuelView {
  exchangeActive: boolean;
  exchangeStock: number;
  exchangeAsk: number;
  corpAsks: number;
  refineries: number;
  depot: boolean;
}

export interface FlightQuoteView {
  fromBodyId: string;
  toBodyId: string;
  preference: string;
  tankTons: number | null;
  tankCapacity: number | null;
  tankAfterArrival: number | null;
  returnLeg: number | null;
  oneWay: boolean;
  inactiveDestination: boolean;
  destinationFuel: DestinationFuelView | null;
  selected: FlightLegView;
  options: FlightLegView[];
}

function parseDestinationFuel(raw: unknown): DestinationFuelView | null {
  const row = asRecord(raw);
  if (!row) return null;
  const exchangeStock = asNumber(row.exchangeStock);
  const exchangeAsk = asNumber(row.exchangeAsk);
  const corpAsks = asNumber(row.corpAsks);
  const refineries = asNumber(row.refineries);
  if (exchangeStock == null || exchangeAsk == null || corpAsks == null || refineries == null) return null;
  return {
    exchangeActive: row.exchangeActive === true,
    exchangeStock,
    exchangeAsk,
    corpAsks,
    refineries,
    depot: row.depot === true,
  };
}

function parseLeg(raw: unknown): FlightLegView | null {
  const row = asRecord(raw);
  if (!row) return null;
  const kind = asString(row.kind);
  const propellantBurn = asNumber(row.propellantBurn);
  const tankAfter = asNumber(row.tankAfter);
  const departIso = asString(row.departIso);
  const arriveIso = asString(row.arriveIso);
  if (!kind || propellantBurn == null || tankAfter == null || !departIso || !arriveIso) return null;
  return {
    kind,
    propellantBurn,
    tankAfter,
    departIso,
    arriveIso,
    shortfall: asNumber(row.shortfall),
    feasible: row.feasible === true,
    deltaV: asNumber(row.deltaV),
    arrivalConditionWithParts: asNumber(row.arrivalConditionWithParts),
    arrivalConditionWithoutParts: asNumber(row.arrivalConditionWithoutParts),
  };
}

/** Keep only legs that already carry burn, tank after, departure, and arrival. */
export function parseFlightQuote(value: unknown): FlightQuoteView | null {
  const root = asRecord(value);
  if (!root) return null;
  const selected = parseLeg(root.selected);
  const fromBodyId = asString(root.fromBodyId);
  const toBodyId = asString(root.toBodyId);
  if (!selected || !fromBodyId || !toBodyId) return null;
  const options = asArray(root.options)
    .map(parseLeg)
    .filter((leg): leg is FlightLegView => leg !== null);
  return {
    fromBodyId,
    toBodyId,
    preference: asString(root.preference) ?? selected.kind,
    tankTons: asNumber(root.tankTons),
    tankCapacity: asNumber(root.tankCapacity) ?? asNumber(root.fuelCapacity),
    tankAfterArrival: asNumber(root.tankAfterArrival),
    returnLeg: asNumber(root.returnLeg),
    oneWay: root.oneWay === true,
    inactiveDestination: root.inactiveDestination === true,
    destinationFuel: parseDestinationFuel(root.destinationFuel),
    selected,
    options: options.length > 0 ? options : [selected],
  };
}

export function orderQuoteLegs(options: readonly FlightLegView[]): FlightLegView[] {
  const rank = (kind: string) => (kind === "min_delta_v" ? 0 : kind === "faster" ? 1 : 2);
  return options.map((leg, index) => ({ leg, index })).sort((a, b) => rank(a.leg.kind) - rank(b.leg.kind) || a.index - b.index).map((row) => row.leg);
}

export function flightKindLabel(kind: string): string {
  if (kind === "min_delta_v") return "Minimum Δv";
  if (kind === "faster") return "Faster";
  return kind.replaceAll("_", " ");
}

export interface ShipFlightView {
  fromBodyId: string;
  toBodyId: string;
  departIso: string;
  arriveIso: string;
  propellantBurn: number | null;
  tankAfter: number | null;
  kind: string | null;
}

export interface ShipActionView {
  id: string;
  name: string;
  ownerId: string;
  status: string;
  bodyId: string;
  bodyName: string;
  tankTons: number;
  fuelCapacity: number;
  cargoCapacity: number;
  cargo: Record<string, number>;
  askPrice: number | null;
  flight: ShipFlightView | null;
}

export function shipActionMode(ship: { status: string; flight: unknown }): "docked" | "departing" | "transit" {
  if (ship.status === "in_transit") return "transit";
  if (ship.status === "departing" || ship.flight) return "departing";
  return "docked";
}

export interface UnloadChoice {
  commodity: string;
  place: "tank" | "hold" | "tank_and_hold";
  aboard: number;
}

/** One propellant choice covers the tank and any propellant sitting in the hold. The server drains the tank first. */
export function unloadChoices(ship: Pick<ShipActionView, "tankTons" | "cargo">): UnloadChoice[] {
  const choices: UnloadChoice[] = [];
  const tankFuel = ship.tankTons > 1e-6 ? ship.tankTons : 0;
  const holdFuel = (ship.cargo.propellant ?? 0) > 1e-4 ? (ship.cargo.propellant ?? 0) : 0;
  if (tankFuel + holdFuel > 1e-6) {
    const place = tankFuel > 0 && holdFuel > 0 ? "tank_and_hold" : holdFuel > 0 ? "hold" : "tank";
    choices.push({ commodity: "propellant", place, aboard: tankFuel + holdFuel });
  }
  const names = Object.keys(ship.cargo).filter((name) => name !== "propellant" && (ship.cargo[name] ?? 0) > 1e-4);
  names.sort((a, b) => a.localeCompare(b));
  for (const name of names) choices.push({ commodity: name, place: "hold", aboard: ship.cargo[name] ?? 0 });
  return choices;
}

export function loadCommodityLabel(commodity: string): string {
  return commodity === "propellant" ? `${commodityLabel(commodity)} — propellant tank` : `${commodityLabel(commodity)} — cargo hold`;
}

export function unloadCommodityLabel(choice: UnloadChoice): string {
  const where =
    choice.place === "tank_and_hold"
      ? "propellant tank, then the hold"
      : choice.place === "tank"
        ? "propellant tank"
        : "cargo hold";
  return `${commodityLabel(choice.commodity)} — ${where}, ${formatAmount(choice.aboard)} t aboard`;
}

function parseCargoMap(raw: unknown): Record<string, number> {
  const row = asRecord(raw);
  if (!row) return {};
  const cargo: Record<string, number> = {};
  for (const [key, value] of Object.entries(row)) {
    const tons = asNumber(value);
    if (tons != null) cargo[key] = tons;
  }
  return cargo;
}

function parseActionFlight(raw: unknown): ShipFlightView | null {
  const row = asRecord(raw);
  if (!row) return null;
  const fromBodyId = asString(row.fromBodyId);
  const toBodyId = asString(row.toBodyId);
  const departIso = asString(row.departIso);
  const arriveIso = asString(row.arriveIso);
  if (!fromBodyId || !toBodyId || !departIso || !arriveIso) return null;
  return {
    fromBodyId,
    toBodyId,
    departIso,
    arriveIso,
    propellantBurn: asNumber(row.propellantBurn),
    tankAfter: asNumber(row.tankAfter),
    kind: asString(row.kind),
  };
}

export function parseShipAction(value: unknown): ShipActionView | null {
  const row = asRecord(value);
  if (!row) return null;
  const id = asString(row.id);
  const name = asString(row.name);
  const ownerId = asString(row.ownerId);
  const bodyId = asString(row.bodyId);
  const tankTons = asNumber(row.tankTons);
  const fuelCapacity = asNumber(row.fuelCapacity) ?? asNumber(row.tankCapacity);
  const cargoCapacity = asNumber(row.cargoCapacity);
  if (!id || !name || !ownerId || !bodyId || tankTons == null || fuelCapacity == null || cargoCapacity == null) return null;
  const ask = asNumber(row.askPrice);
  return {
    id,
    name,
    ownerId,
    status: asString(row.status) ?? "orbiting",
    bodyId,
    bodyName: asString(row.bodyName) ?? bodyId,
    tankTons,
    fuelCapacity,
    cargoCapacity,
    cargo: parseCargoMap(row.cargo),
    askPrice: ask,
    flight: parseActionFlight(row.flight),
  };
}

export async function moveShipCargo(
  token: string,
  shipId: string,
  direction: "load" | "unload",
  commodity: string,
  tons: number,
): Promise<CargoMoveResult> {
  const { res, body } = await sendJson(token, `/api/ships/${encodeURIComponent(shipId)}/${direction}`, "POST", { commodity, tons });
  if (!res.ok) throw new Error(failureMessage(res, body));
  const parsed = parseCargoMove(direction, body);
  if (!parsed) throw new Error("The server did not describe the cargo move.");
  return parsed;
}

export async function quoteShip(token: string, shipId: string, toBodyId: string, preference?: string): Promise<FlightQuoteView> {
  const query = new URLSearchParams({ to: toBodyId });
  if (preference) query.set("preference", preference);
  const { res, body } = await sendJson(token, `/api/ships/${encodeURIComponent(shipId)}/quote?${query.toString()}`, "GET");
  if (!res.ok) throw new Error(failureMessage(res, body));
  const quote = parseFlightQuote(body);
  if (!quote) throw new Error("The quote did not include a burn, tank after, departure, and arrival.");
  return quote;
}

export async function launchShip(
  token: string,
  shipId: string,
  toBodyId: string,
  preference: string,
  acceptOneWay = false,
): Promise<FlightLegView & { toBodyId: string | null }> {
  const payload: { toBodyId: string; preference: string; acceptOneWay?: boolean } = { toBodyId, preference };
  if (acceptOneWay) payload.acceptOneWay = true;
  const { res, body } = await sendJson(token, `/api/ships/${encodeURIComponent(shipId)}/launch`, "POST", payload);
  if (!res.ok) throw new Error(failureMessage(res, body));
  const leg = parseLeg(body);
  if (!leg) throw new Error("The launch did not include a burn, tank after, departure, and arrival.");
  return { ...leg, toBodyId: asString(body?.toBodyId) };
}

export async function cancelShipLaunch(token: string, shipId: string): Promise<void> {
  const { res, body } = await sendJson(token, `/api/ships/${encodeURIComponent(shipId)}/cancel-launch`, "POST", {});
  if (!res.ok) throw new Error(failureMessage(res, body));
}

export async function listShipForSale(token: string, shipId: string, price: number): Promise<void> {
  const { res, body } = await sendJson(token, "/api/assets/list", "POST", { assetType: "ship", assetId: shipId, price });
  if (!res.ok) throw new Error(failureMessage(res, body));
}

export async function unlistShip(token: string, shipId: string): Promise<void> {
  const { res, body } = await sendJson(token, "/api/assets/unlist", "POST", { assetType: "ship", assetId: shipId });
  if (!res.ok) throw new Error(failureMessage(res, body));
}

export type SaleAssetType = "ship" | "facility" | "warehouse" | "site";

export interface ConveyedView {
  tankTons: number;
  cargo: Record<string, number>;
  fuelCapacity: number | null;
  cargoCapacity: number | null;
  dryMassTons: number | null;
  ispS: number | null;
}

export interface AssetListing {
  assetType: SaleAssetType;
  assetId: string;
  name: string;
  kind: string;
  price: number;
  ownerCorpId: string;
  feeRate: number | null;
  buyerPays: number | null;
  conveys: ConveyedView | null;
}

export interface ListingCharge {
  feeRate: number | null;
  fee: number | null;
  buyerPays: number | null;
}

export interface BuyResult {
  price: number;
  fee: number;
  feeRate: number;
  buyerPaid: number;
  sellerReceived: number;
  conveyed: ConveyedView | null;
}

export interface RecipeMaterial {
  commodity: string;
  tons: number;
}

export interface RecipeView {
  id: string;
  kind: string;
  days: number;
  credits: number;
  materials: RecipeMaterial[];
  requiresDeposit: string | null;
  requiresShipyard: boolean;
  role?: string | null;
  dryMassTons?: number | null;
  tankCapacity?: number | null;
  cargoCapacity?: number | null;
  ispS?: number | null;
  crew?: number | null;
}

/** Posted price per ship class. A missing key, or null, means that class is closed. */
export type ShipPrices = Record<string, number | null>;

export interface YardFact {
  id: string;
  name: string;
  ownerId: string;
  ownerName: string;
  active: boolean;
  busy: boolean;
  prices: ShipPrices;
}

export interface ConstructResult {
  id: string;
  completesAt: number;
  creditsPaid: number;
  name: string | null;
  warnings: string[];
}

export interface CancelConstructResult {
  id: string;
  refundedCredits: number;
  materials: Record<string, number>;
}

export interface SpaceAskView {
  warehouseId: string;
  name: string;
  tons: number;
  rate: number;
  ownerCorpId: string;
  capacity: number | null;
}

export interface SpaceBidView {
  id: string;
  corpId: string;
  tons: number;
  maxRate: number;
}

export interface SpaceStationFacts {
  id: string;
  name: string;
  capacity: number;
  listedTons: number;
  listedRate: number | null;
  storedTons: number;
  leasedTons: number;
}

export const LIST_FACILITY_NOTE = "The ask is for this facility. The site and any mine right transfer with it.";

export const LIST_SITE_NOTE = "The ask is for this empty site. The buyer pays 1% on top of the price. That fee is destroyed.";

export const LIST_WAREHOUSE_NOTE =
  "The ask is for this station. The server refuses the listing while your own cargo is still in it. Leased bays can stay.";

export const CANCEL_CONSTRUCT_NOTE =
  "Cancelling returns the material tonnes when storage can hold them. Facility and warehouse credits are refunded. Ship-build credits are not refunded: the fixed cost stays in the local market purse, and a yard's margin is not clawed back. If the materials will not fit, the server refuses and changes nothing.";

export const END_LEASE_NOTE =
  "The server ends an empty, paid-up lease. If the bay still holds cargo, or rent is unpaid, it refuses and the lease stays. A successful response is ok and does not describe cargo.";

export const SEIZE_LEASE_NOTE =
  "Only the landlord can seize, and only after the unpaid grace period. The response is seizedTons. It does not say what happened to cargo beyond that number.";

const CONSTRUCTION_NAME = /^[A-Za-z0-9][A-Za-z0-9 .'\-]*$/;

export function constructionNameError(name: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) return null;
  if (trimmed.length > 48 || !CONSTRUCTION_NAME.test(trimmed)) {
    return "Construction name must be 1–48 characters and start with a letter or number (letters, numbers, spaces, apostrophes, dots, hyphens). Leave it blank to omit the name.";
  }
  return null;
}

function parseCargoBag(raw: unknown): Record<string, number> {
  const row = asRecord(raw);
  if (!row) return {};
  const cargo: Record<string, number> = {};
  for (const [key, value] of Object.entries(row)) {
    const qty = asNumber(value);
    if (qty != null) cargo[key] = qty;
  }
  return cargo;
}

function parseConveyed(raw: unknown): ConveyedView | null {
  const row = asRecord(raw);
  if (!row) return null;
  const tankTons = asNumber(row.tankTons);
  if (tankTons == null) return null;
  return {
    tankTons,
    cargo: parseCargoBag(row.cargo),
    fuelCapacity: asNumber(row.fuelCapacity) ?? asNumber(row.tankCapacity),
    cargoCapacity: asNumber(row.cargoCapacity),
    dryMassTons: asNumber(row.dryMassTons),
    ispS: asNumber(row.ispS),
  };
}

export function tonnesPhrase(bag: Record<string, number>): string {
  const parts = Object.entries(bag)
    .filter(([, qty]) => qty > 1e-6)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, qty]) => `${formatAmount(qty)} t ${commodityLabel(name)}`);
  return parts.length ? parts.join(", ") : "nothing";
}

/** Same shape as an asset_sale: tonnes in the tank, then the hold. */
export function conveyanceSentence(conveyed: ConveyedView, tense: "conveys" | "transferred"): string {
  const verb = tense === "transferred" ? "The ship transferred with" : "The hull conveys with";
  const hold = tonnesPhrase(conveyed.cargo);
  const cargo = hold === "nothing" ? "no dry cargo" : hold;
  const caps: string[] = [];
  if (conveyed.fuelCapacity != null) caps.push(`Tank capacity ${formatAmount(conveyed.fuelCapacity)} t.`);
  if (conveyed.cargoCapacity != null) caps.push(`Hold capacity ${formatAmount(conveyed.cargoCapacity)} t.`);
  const extra = caps.length ? ` ${caps.join(" ")}` : "";
  return `${verb} ${formatAmount(conveyed.tankTons)} t propellant in the tank and cargo ${cargo}.${extra}`;
}

export function listingCharge(listing: Pick<AssetListing, "price" | "feeRate" | "buyerPays">): ListingCharge {
  if (listing.feeRate == null) {
    if (listing.buyerPays == null) return { feeRate: null, fee: null, buyerPays: null };
    return { feeRate: null, fee: round6(listing.buyerPays - listing.price), buyerPays: listing.buyerPays };
  }
  const buyerPays = listing.buyerPays ?? round6(listing.price * (1 + listing.feeRate));
  return { feeRate: listing.feeRate, fee: round6(buyerPays - listing.price), buyerPays };
}

export function buyPreview(listing: AssetListing): string {
  const charge = listingCharge(listing);
  const ask = `Ask ${formatCredits(listing.price)} cr.`;
  let fee: string;
  if (charge.feeRate != null && charge.feeRate > 0 && charge.fee != null && charge.buyerPays != null) {
    fee = `Buyer fee ${formatFeePercent(charge.feeRate)} (${formatCredits(charge.fee)} cr). Buyer pays ${formatCredits(charge.buyerPays)} cr. Seller receives ${formatCredits(listing.price)} cr.`;
  } else if (charge.feeRate === 0) {
    fee = "Buyer fee 0%. Buyer pays the ask. Seller receives the ask.";
  } else if (charge.fee != null && charge.fee > 1e-6 && charge.buyerPays != null) {
    fee = `Buyer pays ${formatCredits(charge.buyerPays)} cr, ${formatCredits(charge.fee)} cr over the ask. Seller receives ${formatCredits(listing.price)} cr. The listing did not include a fee rate.`;
  } else {
    fee = "The listing did not include a buyer fee.";
  }
  const convey =
    listing.assetType === "ship"
      ? listing.conveys
        ? ` ${conveyanceSentence(listing.conveys, "conveys")}`
        : " The listing did not include what conveys with the hull."
      : "";
  return `${ask} ${fee}${convey}`;
}

export function parseBuyResult(value: unknown): BuyResult | null {
  const row = asRecord(value);
  if (!row) return null;
  const price = asNumber(row.price);
  const fee = asNumber(row.fee);
  const feeRate = asNumber(row.feeRate);
  const buyerPaid = asNumber(row.buyerPaid);
  const sellerReceived = asNumber(row.sellerReceived);
  if (price == null || fee == null || feeRate == null || buyerPaid == null || sellerReceived == null) return null;
  const conveyed = row.conveyed == null ? null : parseConveyed(row.conveyed);
  if (row.conveyed != null && conveyed == null) return null;
  return { price, fee, feeRate, buyerPaid, sellerReceived, conveyed };
}

export function buyResultNote(result: BuyResult): string {
  const fee =
    result.feeRate > 0
      ? `Fee ${formatCredits(result.fee)} cr (${formatFeePercent(result.feeRate)}).`
      : result.fee > 1e-6
        ? `Fee ${formatCredits(result.fee)} cr.`
        : "No buyer fee.";
  const convey = result.conveyed ? ` ${conveyanceSentence(result.conveyed, "transferred")}` : "";
  return `Bought for ${formatCredits(result.price)} cr. ${fee} Buyer paid ${formatCredits(result.buyerPaid)} cr. Seller received ${formatCredits(result.sellerReceived)} cr.${convey}`;
}

export function parseAssetListings(value: unknown): AssetListing[] {
  const listings: AssetListing[] = [];
  for (const raw of asArray(value)) {
    const row = asRecord(raw);
    if (!row) continue;
    const assetType = asString(row.assetType);
    const assetId = asString(row.assetId);
    const name = asString(row.name);
    const price = asNumber(row.price);
    const ownerCorpId = asString(row.ownerCorpId);
    if ((assetType !== "ship" && assetType !== "facility" && assetType !== "warehouse" && assetType !== "site") || !assetId || !name || price == null || !ownerCorpId) continue;
    listings.push({
      assetType,
      assetId,
      name,
      kind: asString(row.kind) ?? assetType,
      price,
      ownerCorpId,
      feeRate: asNumber(row.feeRate),
      buyerPays: asNumber(row.buyerPays),
      conveys: assetType === "ship" ? parseConveyed(row.conveys) : null,
    });
  }
  return listings;
}

export function parseRecipes(value: unknown): RecipeView[] {
  const root = asRecord(value);
  if (!root) return [];
  const recipes: RecipeView[] = [];
  for (const raw of asArray(root.build)) {
    const row = asRecord(raw);
    if (!row) continue;
    const id = asString(row.id);
    const kind = asString(row.kind);
    if (!id || !kind) continue;
    const materials: RecipeMaterial[] = [];
    for (const [commodity, amount] of Object.entries(asRecord(row.materials) ?? {})) {
      const qty = asNumber(amount);
      if (qty != null && qty > 0) materials.push({ commodity, tons: qty });
    }
    materials.sort((a, b) => a.commodity.localeCompare(b.commodity));
    recipes.push({
      id,
      kind,
      days: asNumber(row.days) ?? 0,
      credits: asNumber(row.credits) ?? 0,
      materials,
      requiresDeposit: asString(row.requiresDeposit),
      requiresShipyard: row.requiresShipyard === true,
      role: asString(row.role),
      dryMassTons: asNumber(row.dryMassTons),
      tankCapacity: asNumber(row.tankCapacity),
      cargoCapacity: asNumber(row.cargoCapacity),
      ispS: asNumber(row.ispS),
      crew: asNumber(row.crew),
    });
  }
  return recipes;
}

export function parseDeposits(value: unknown): Record<string, Record<string, number>> {
  const map: Record<string, Record<string, number>> = {};
  for (const raw of asArray(value)) {
    const row = asRecord(raw);
    const id = row ? asString(row.id) : null;
    if (!row || !id) continue;
    const bag: Record<string, number> = {};
    for (const [commodity, amount] of Object.entries(asRecord(row.deposits) ?? {})) {
      const richness = asNumber(amount);
      if (richness != null) bag[commodity] = richness;
    }
    map[id] = bag;
  }
  return map;
}

export function materialLines(recipe: RecipeView, site: SiteView | null, place: string): string[] {
  if (recipe.materials.length === 0) return [`No materials. The recipe lists none at ${place}.`];
  return recipe.materials.map((line) => {
    const stock = site?.stock.find((row) => row.commodity === line.commodity) ?? null;
    const onSite = stock?.tons ?? 0;
    const reserved = stock?.reservedTons ?? 0;
    const unreserved = Math.max(0, round6(onSite - reserved));
    const where = site ? "On site" : "Not in the briefing";
    return `${commodityLabel(line.commodity)}: needs ${formatAmount(line.tons)} t. ${where} at ${place}: ${formatAmount(onSite)} t, ${formatAmount(reserved)} t reserved, ${formatAmount(unreserved)} t unreserved.`;
  });
}

export function priceForClass(prices: ShipPrices, recipeId: string): number | null {
  const value = prices[recipeId];
  return typeof value === "number" ? value : null;
}

/** What the builder pays. Null means that class is closed at someone else's yard. */
export function shipBuildCharge(recipe: RecipeView, yard: YardFact, corpId: string | null): number | null {
  if (!recipe.requiresShipyard) return recipe.credits;
  if (corpId != null && yard.ownerId === corpId) return recipe.credits;
  return priceForClass(yard.prices, recipe.id);
}

export function yardOptionLabel(yard: YardFact, recipeId: string): string {
  const state = !yard.active ? "inactive" : yard.busy ? "busy" : "free";
  const price = priceForClass(yard.prices, recipeId);
  const posted = price == null ? "closed" : `${formatCredits(price)} cr`;
  return `${yard.name} · ${state} · ${posted}`;
}

export function shipCostLine(recipe: RecipeView, yard: YardFact | null, corpId: string | null): string {
  const time = `Build time ${formatAmount(recipe.days)} days.`;
  if (!yard) return `Fixed build cost ${formatCredits(recipe.credits)} cr, paid into the local market purse. No shipyard is selected. ${time}`;
  const own = corpId != null && yard.ownerId === corpId;
  if (own) {
    return `Your yard ${yard.name}. You pay the fixed build cost ${formatCredits(recipe.credits)} cr into the local market purse. ${time}`;
  }
  const posted = priceForClass(yard.prices, recipe.id);
  if (posted == null) {
    return `${yard.name} has not posted a ${recipe.id} price. That class is closed. The fixed build cost is ${formatCredits(recipe.credits)} cr. ${time}`;
  }
  const split =
    posted > recipe.credits
      ? ` ${formatCredits(posted - recipe.credits)} cr of that is the yard's margin.`
      : posted < recipe.credits
        ? ` The yard covers the ${formatCredits(recipe.credits - posted)} cr shortfall.`
        : "";
  return `${yard.name} posted price ${formatCredits(posted)} cr. The fixed build cost ${formatCredits(recipe.credits)} cr goes to the local market purse.${split} ${time}`;
}

export function constructionGate(input: { recipe: RecipeView; place: string; deposits: Record<string, number> | null; shipyards: readonly YardFact[] }): string {
  const recipe = input.recipe;
  if (recipe.requiresDeposit) {
    const label = commodityLabel(recipe.requiresDeposit);
    if (input.deposits == null) return `${recipe.id} needs a ${label} deposit on ${input.place}. The bodies list has not loaded.`;
    const richness = input.deposits[recipe.requiresDeposit] ?? 0;
    if (richness > 0) {
      return `${recipe.id} needs a ${label} deposit on ${input.place}. The bodies list richness ${formatAmount(richness)}. Deposits do not deplete.`;
    }
    const present = Object.entries(input.deposits)
      .filter(([, value]) => value > 0)
      .map(([name]) => commodityLabel(name))
      .sort((a, b) => a.localeCompare(b));
    return `${recipe.id} needs a ${label} deposit on ${input.place}. The bodies list no ${label} deposit. Deposits here: ${present.join(", ") || "none"}.`;
  }
  if (recipe.requiresShipyard) {
    const active = input.shipyards.filter((yard) => yard.active);
    if (active.length === 0) return `Ships are built at a shipyard. ${input.place} has none in the snapshot. Kourou Yard is at Earth and Mariner Yard is at Mars. The Moon has no seeded yard.`;
    const lines = active.map((yard) => {
      const prices = Object.keys(yard.prices)
        .map((cls) => (yard.prices[cls] == null ? `${cls} closed` : `${cls} ${formatCredits(yard.prices[cls] ?? 0)} cr`))
        .join(", ");
      return `${yard.name} (${yard.ownerName}, ${yard.busy ? "busy" : "free"}): ${prices}`;
    });
    return `Ships are built at a shipyard. ${input.place} has ${lines.join("; ")}. Your own yard charges the fixed recipe cost into the local market purse. Another corporation's yard charges its posted price. A closed class cannot be ordered.`;
  }
  return `Materials must be unreserved on site at ${input.place}. This recipe does not require a deposit or a shipyard.`;
}

export function recipeCostLine(recipe: RecipeView): string {
  return `Recipe credits ${formatCredits(recipe.credits)} cr. Build time ${formatAmount(recipe.days)} days.`;
}

export function parseConstructResult(value: unknown): ConstructResult | null {
  const row = asRecord(value);
  if (!row) return null;
  const id = asString(row.id);
  const completesAt = asNumber(row.completesAt);
  const creditsPaid = asNumber(row.creditsPaid);
  if (!id || completesAt == null || creditsPaid == null) return null;
  const warnings = asArray(row.warnings)
    .map((item) => (typeof item === "string" ? item.trim() : ""))
    .filter((item) => item !== "");
  return { id, completesAt, creditsPaid, name: asString(row.name), warnings };
}

export function constructResultNote(result: ConstructResult, completesIso: string): string {
  const named = result.name ? ` Name ${result.name}.` : "";
  const warning = result.warnings.length > 0 ? ` ${result.warnings.join(" ")}` : "";
  return `Started ${result.id}.${named} Credits charged ${formatCredits(result.creditsPaid)} cr. Completes ${completesIso}.${warning}`;
}

export function parseCancelConstruct(value: unknown): CancelConstructResult | null {
  const row = asRecord(value);
  if (!row) return null;
  const id = asString(row.id);
  const refundedCredits = asNumber(row.refundedCredits);
  const bag = asRecord(row.materials);
  if (!id || refundedCredits == null || !bag) return null;
  const materials: Record<string, number> = {};
  for (const [key, value] of Object.entries(bag)) {
    const qty = asNumber(value);
    if (qty != null) materials[key] = qty;
  }
  return { id, refundedCredits, materials };
}

export function cancelConstructNote(result: CancelConstructResult): string {
  return `Cancelled ${result.id}. Refunded ${formatCredits(result.refundedCredits)} cr and ${tonnesPhrase(result.materials)}.`;
}

export function endLeaseNote(): string {
  return "The server ended the lease. The response was ok and did not describe cargo.";
}

export function seizeLeaseNote(seizedTons: number): string {
  return `The server seized ${formatAmount(seizedTons)} t.`;
}

export function parseSpaceBook(value: unknown): { asks: SpaceAskView[]; bids: SpaceBidView[] } {
  const root = asRecord(value);
  const asks: SpaceAskView[] = [];
  const bids: SpaceBidView[] = [];
  for (const raw of asArray(root?.asks)) {
    const row = asRecord(raw);
    if (!row) continue;
    const warehouseId = asString(row.warehouseId);
    const name = asString(row.name);
    const qty = asNumber(row.tons);
    const rate = asNumber(row.rate);
    const ownerCorpId = asString(row.ownerCorpId);
    if (!warehouseId || !name || qty == null || rate == null || !ownerCorpId) continue;
    asks.push({ warehouseId, name, tons: qty, rate, ownerCorpId, capacity: asNumber(row.capacity) });
  }
  for (const raw of asArray(root?.bids)) {
    const row = asRecord(raw);
    if (!row) continue;
    const id = asString(row.id);
    const corpId = asString(row.corpId);
    const qty = asNumber(row.tons);
    const maxRate = asNumber(row.maxRate);
    if (!id || !corpId || qty == null || maxRate == null) continue;
    bids.push({ id, corpId, tons: qty, maxRate });
  }
  return { asks, bids };
}

export function parsePostedPrice(raw: string, label: string): { ok: true; value: number | null } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, value: null };
  return parseNonNegative(trimmed, label);
}

export function parseShipPrices(value: unknown): ShipPrices | null {
  const row = asRecord(value);
  if (!row) return null;
  const prices: ShipPrices = {};
  let saw = false;
  for (const [key, raw] of Object.entries(row)) {
    if (!/^[a-z][a-z0-9_]*$/.test(key)) continue;
    if (raw == null) {
      prices[key] = null;
      saw = true;
      continue;
    }
    const amount = asNumber(raw);
    if (amount == null || amount < 0) continue;
    prices[key] = amount;
    saw = true;
  }
  return saw ? prices : null;
}

export function parseNonNegative(raw: string, label: string): { ok: true; value: number } | { ok: false; error: string } {
  const value = Number(raw.trim());
  if (!Number.isFinite(value) || value < 0) return { ok: false, error: `${label} must be 0 or more.` };
  return { ok: true, value };
}

export function parseSpaceListing(tonsRaw: string, rateRaw: string): { ok: true; tons: number; rate: number } | { ok: false; error: string } {
  const tons = parseNonNegative(tonsRaw, "Tonnes");
  if (!tons.ok) return tons;
  if (tons.value === 0) return { ok: true, tons: 0, rate: 0 };
  const rate = positiveField(rateRaw, "Rate");
  if (!rate.ok) return rate;
  return { ok: true, tons: tons.value, rate: rate.value };
}

export async function buyAsset(token: string, assetType: SaleAssetType, assetId: string): Promise<BuyResult> {
  const { res, body } = await sendJson(token, "/api/assets/buy", "POST", { assetType, assetId });
  if (!res.ok) throw new Error(failureMessage(res, body));
  const parsed = parseBuyResult(body);
  if (!parsed) throw new Error("The server did not describe the sale.");
  if (assetType === "ship" && parsed.conveyed == null) throw new Error("The sale did not describe what conveyed with the hull.");
  return parsed;
}

export async function listOwnedAsset(token: string, assetType: "facility" | "warehouse" | "site", assetId: string, price: number): Promise<void> {
  const { res, body } = await sendJson(token, "/api/assets/list", "POST", { assetType, assetId, price });
  if (!res.ok) throw new Error(failureMessage(res, body));
}

export async function unlistOwnedAsset(token: string, assetType: "facility" | "warehouse" | "site", assetId: string): Promise<void> {
  const { res, body } = await sendJson(token, "/api/assets/unlist", "POST", { assetType, assetId });
  if (!res.ok) throw new Error(failureMessage(res, body));
}

export async function startConstruction(token: string, bodyId: string, recipe: string, name: string, siteId?: string, yardId?: string): Promise<ConstructResult> {
  const payload: Record<string, string> = { bodyId, recipe };
  const trimmed = name.trim();
  if (trimmed) payload.name = trimmed;
  const plot = siteId?.trim();
  if (plot) payload.siteId = plot;
  const yard = yardId?.trim();
  if (yard) payload.yardId = yard;
  const { res, body } = await sendJson(token, "/api/construction", "POST", payload);
  if (!res.ok) throw new Error(failureMessage(res, body));
  const parsed = parseConstructResult(body);
  if (!parsed) throw new Error("The server did not describe the construction.");
  return parsed;
}

export async function setShipyardPrices(
  token: string,
  facilityId: string,
  prices: ShipPrices,
): Promise<{ id: string; prices: ShipPrices }> {
  const { res, body } = await sendJson(token, `/api/facilities/${encodeURIComponent(facilityId)}/shipyard-prices`, "PATCH", prices);
  if (!res.ok) throw new Error(failureMessage(res, body));
  const id = body ? asString(body.id) : null;
  const parsed = parseShipPrices(body?.prices);
  if (!id || !parsed) throw new Error("The server did not describe the shipyard prices.");
  return { id, prices: parsed };
}

export async function setFacilityRunning(
  token: string,
  facilityId: string,
  running: boolean,
): Promise<{ id: string; active: boolean; idleSinceDay: number | null }> {
  const action = running ? "resume" : "idle";
  const { res, body } = await sendJson(token, `/api/facilities/${encodeURIComponent(facilityId)}/${action}`, "POST", {});
  if (!res.ok) throw new Error(failureMessage(res, body));
  const row = asRecord(body);
  const id = row ? asString(row.id) : null;
  if (!id || typeof row?.active !== "boolean") throw new Error("The server did not describe the facility.");
  return { id, active: row.active === true, idleSinceDay: asNumber(row.idleSinceDay) };
}

export async function scrapFacility(token: string, facilityId: string): Promise<{ id: string; siteId: string; mineRight: string | null }> {
  const { res, body } = await sendJson(token, `/api/facilities/${encodeURIComponent(facilityId)}/scrap`, "POST", {});
  if (!res.ok) throw new Error(failureMessage(res, body));
  const row = asRecord(body);
  const id = row ? asString(row.id) : null;
  const siteId = row ? asString(row.siteId) : null;
  if (!id || !siteId) throw new Error("The server did not describe the scrap.");
  return { id, siteId, mineRight: asString(row?.mineRight ?? null) };
}

export async function cancelConstruction(token: string, jobId: string): Promise<CancelConstructResult> {
  const { res, body } = await sendJson(token, `/api/construction/${encodeURIComponent(jobId)}`, "DELETE");
  if (!res.ok) throw new Error(failureMessage(res, body));
  const parsed = parseCancelConstruct(body);
  if (!parsed) throw new Error("The server did not describe the refund.");
  return parsed;
}

export async function listWarehouseSpace(token: string, warehouseId: string, spaceTons: number, rate: number): Promise<void> {
  const { res, body } = await sendJson(token, `/api/warehouses/${encodeURIComponent(warehouseId)}/list`, "POST", { tons: spaceTons, rate });
  if (!res.ok) throw new Error(failureMessage(res, body));
}

export async function placeSpaceBid(token: string, bodyId: string, spaceTons: number, maxRate: number): Promise<{ id: string }> {
  const { res, body } = await sendJson(token, "/api/space-bids", "POST", { bodyId, tons: spaceTons, maxRate });
  if (!res.ok) throw new Error(failureMessage(res, body));
  const id = body ? asString(body.id) : null;
  if (!id) throw new Error("The server did not return a space bid id.");
  return { id };
}

export async function takeLease(token: string, warehouseId: string, spaceTons: number): Promise<{ leaseId: string }> {
  const { res, body } = await sendJson(token, "/api/leases", "POST", { warehouseId, tons: spaceTons });
  if (!res.ok) throw new Error(failureMessage(res, body));
  const leaseId = body ? asString(body.leaseId) : null;
  if (!leaseId) throw new Error("The server did not return a lease id.");
  return { leaseId };
}

export async function endLease(token: string, leaseId: string): Promise<void> {
  const { res, body } = await sendJson(token, `/api/leases/${encodeURIComponent(leaseId)}/end`, "POST", {});
  if (!res.ok) throw new Error(failureMessage(res, body));
}

export async function seizeLease(token: string, leaseId: string): Promise<{ seizedTons: number }> {
  const { res, body } = await sendJson(token, `/api/leases/${encodeURIComponent(leaseId)}/seize`, "POST", {});
  if (!res.ok) throw new Error(failureMessage(res, body));
  const seizedTons = body ? asNumber(body.seizedTons) : null;
  if (seizedTons == null) throw new Error("The server did not return seizedTons.");
  return { seizedTons };
}

export async function loadRecipes(): Promise<RecipeView[]> {
  const res = await fetch("/api/world/recipes");
  const body = asRecord(await res.json().catch(() => null));
  if (!res.ok) throw new Error(failureMessage(res, body));
  return parseRecipes(body);
}

export async function loadDeposits(): Promise<Record<string, Record<string, number>>> {
  const res = await fetch("/api/world/bodies");
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(failureMessage(res, asRecord(body)));
  return parseDeposits(body);
}
