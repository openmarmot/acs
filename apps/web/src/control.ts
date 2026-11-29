/**
 * Human control of one corporation in this browser.
 * The bearer token is kept in localStorage and in a ref. It is not React state,
 * not a query parameter, and not written to the console.
 */

export const TOKEN_KEY = "acs.control.token";
export const CORP_KEY = "acs.control.corpId";

export const TOKEN_REJECTED = "The saved control token was rejected. You are no longer controlling a corporation.";

export const PERSIST_WARNING = "This browser did not store the token. Control lasts until you leave the page.";

/** Same rule the server enforces on POST /api/corporations. The name is trimmed first. */
export const CORP_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 .'\-]{1,38}$/;

export const CORP_NAME_RULE =
  "Corporation name must be 2–39 characters and start with a letter or number (letters, numbers, spaces, apostrophes, dots, hyphens).";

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

export interface SiteView {
  bodyId: string;
  freeStorageTons: number;
  stock: CommodityStock[];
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
}

export interface BriefingView {
  corp: {
    id: string;
    name: string;
    color: string;
    credits: number;
    reservedCredits: number;
  };
  alerts: string[];
  sites: SiteView[];
  fleet: FleetView[];
  orders: OrderView[];
  standingOrders: StandingOrderView[];
  standingOrderCount: number;
  constructions: ConstructionView[];
  offerCounts: { incoming: number; outgoing: number };
}

export interface MailView {
  id: string;
  fromCorpId: string;
  toCorpId: string;
  bodyId: string | null;
  text: string;
  iso: string;
}

export interface EventView {
  id: number;
  type: string;
  message: string;
  iso: string;
}

export interface CommandSnapshot {
  briefing: BriefingView;
  events: EventView[];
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

export async function createCorporation(name: string): Promise<FoundedCorp> {
  const trimmed = name.trim();
  const invalid = corpNameError(trimmed);
  if (invalid) throw new Error(invalid);
  const res = await fetch("/api/corporations", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: trimmed }),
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
  };
}

export function parseBriefing(value: unknown): BriefingView | null {
  const root = asRecord(value);
  const corp = asRecord(root?.corp);
  if (!root || !corp) return null;
  const id = asString(corp.id);
  const name = asString(corp.name);
  if (!id || !name) return null;
  const orders = asArray(root.orders).map(parseOrder).filter((order): order is OrderView => order !== null);
  const standingOrders = asArray(root.standingOrders).map(parseStanding).filter((row): row is StandingOrderView => row !== null);
  const offers = asRecord(root.offers);
  return {
    corp: {
      id,
      name,
      color: asString(corp.color) ?? "",
      credits: asNumber(corp.credits) ?? 0,
      reservedCredits: asNumber(corp.reservedCredits) ?? 0,
    },
    alerts: asArray(root.alerts).filter((alert): alert is string => typeof alert === "string" && alert.trim() !== ""),
    sites: asArray(root.sites)
      .map((site) => {
        const record = asRecord(site);
        if (!record) return null;
        const bodyId = asString(record.bodyId);
        if (!bodyId) return null;
        return { bodyId, freeStorageTons: asNumber(record.freeStorageTons) ?? 0, stock: stockForSite(record) };
      })
      .filter((site): site is SiteView => site !== null),
    fleet: asArray(root.fleet).map(parseFleet).filter((ship): ship is FleetView => ship !== null),
    orders,
    standingOrders,
    standingOrderCount: standingOrders.length,
    constructions: asArray(root.constructions).map(parseConstruction).filter((job): job is ConstructionView => job !== null),
    offerCounts: {
      incoming: asArray(offers?.incoming).length,
      outgoing: asArray(offers?.outgoing).length,
    },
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
    toCorpId,
    bodyId: asString(row.bodyId),
    text: row.text,
    iso: asString(row.iso) ?? "",
  };
}

function parseEvent(raw: unknown): EventView | null {
  const row = asRecord(raw);
  if (!row || typeof row.message !== "string") return null;
  const id = asNumber(row.id);
  if (id == null) return null;
  return { id, type: asString(row.type) ?? "event", message: row.message, iso: asString(row.iso) ?? "" };
}

const EVENT_PAGE = 200;
const EVENT_PAGES = 20;
const RECENT_EVENTS = 16;

async function fetchRecentEvents(token: string): Promise<EventView[]> {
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
  return collected.slice(-RECENT_EVENTS).reverse();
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
      (events) => ({ events, error: null as string | null }),
      (err: unknown) => {
        if (err instanceof TokenRejected) throw err;
        return { events: [] as EventView[], error: err instanceof Error ? publicMessage(err.message, token) : "Could not load events." };
      },
    ),
    settleMail(token, "inbox"),
    settleMail(token, "sent"),
  ]);

  return {
    briefing,
    events: eventsResult.events,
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

/** The eight commodities the exchange lists. Market payloads may add names later; callers can append those. */
export const COMMODITIES = [
  "water_ice",
  "metal_ore",
  "rare_minerals",
  "propellant",
  "refined_metals",
  "life_support",
  "machinery_parts",
  "electronics",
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
}

function asLevel(raw: unknown, commodity: string, side: "buy" | "sell"): BookLevel | null {
  const row = asRecord(raw);
  if (!row) return null;
  const id = asString(row.id);
  const corpId = asString(row.corpId);
  const qty = asNumber(row.qty);
  const price = asNumber(row.price);
  if (!id || !corpId || qty == null || price == null) return null;
  return { id, commodity, side, qty, price, corpId };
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
