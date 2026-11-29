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
    standingOrderCount: asArray(root.standingOrders).length,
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

export async function loadCommand(token: string): Promise<CommandSnapshot> {
  const briefingRes = await fetch("/api/me/briefing", { headers: authHeaders(token) });
  if (briefingRes.status === 401) throw new TokenRejected();
  if (!briefingRes.ok) throw new Error(await readError(briefingRes));
  const briefing = parseBriefing(await briefingRes.json().catch(() => null));
  if (!briefing) throw new Error("The briefing was missing the corporation.");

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
