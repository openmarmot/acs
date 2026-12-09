/** Quote board for the Markets panel. The panel draws these rows; tests cover the numbers. */

/** Exchange commodities in board order. Tests keep this aligned with control.ts. */
export const MARKET_COMMODITIES = [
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

export interface DemandEventView {
  commodity: string;
  kind: "shortage" | "glut";
  days: number;
  daysRemaining: number;
  consumptionMultiplier: number;
  targetMultiplier: number;
}

export interface MarketQuote {
  commodity: string;
  referencePrice: number;
  midPrice: number | null;
  taste: number | null;
  targetStock: number | null;
  exchangeStock: number;
  bestBid: number | null;
  bestAsk: number | null;
  spread: number | null;
  bidDepth: number;
  askDepth: number;
}

export interface MarketBook {
  bodyId: string;
  name: string;
  active: boolean;
  depot: boolean;
  purse: number;
  tastes: Record<string, number>;
  demandEvent: DemandEventView | null;
  commodities: MarketQuote[];
}

export interface MarketsSnapshot {
  simTime: number;
  fee: number;
  markets: MarketBook[];
}

export interface HistoryPoint {
  simTime: number;
  iso: string | null;
  bodyId: string;
  commodity: string;
  midPrice: number;
  exchangeStock: number;
  purseCredits: number;
}

export interface TradePrint {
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
  buyerName: string | null;
  sellerName: string | null;
}

/** The exchange is not a corporation. This swatch is reserved observer chrome. */
export const EXCHANGE_NAME = "Local Exchange";
export const EXCHANGE_COLOR = "#e6b15a";

export interface BookLevel {
  price: number;
  qty: number;
  id: string | null;
  corpId: string | null;
  marketMaker: boolean;
  ownerName: string | null;
  surplus: boolean;
}

export interface CommodityBook {
  bids: BookLevel[];
  asks: BookLevel[];
  /** Open orders on this side, including ones past the listed rows. */
  bidCount: number | null;
  askCount: number | null;
}

export interface BookShare {
  commodity: string;
  tons: number;
  orders: number;
}

/** One corp, or the local exchange, across every commodity at one body. */
export interface BookParticipant {
  key: string;
  corpId: string | null;
  marketMaker: boolean;
  name: string;
  bidTons: number;
  askTons: number;
  bidOrders: number;
  askOrders: number;
  bids: BookShare[];
  asks: BookShare[];
}

export interface OrderBook {
  commodities: Record<string, CommodityBook>;
}

export interface MatrixCell {
  key: string;
  bodyId: string;
  bodyName: string;
  active: boolean;
  depot: boolean;
  purse: number;
  commodity: string;
  referencePrice: number;
  midPrice: number | null;
  delta: number | null;
  deltaPct: number | null;
  bestBid: number | null;
  bestAsk: number | null;
  spread: number | null;
  spreadPct: number | null;
  exchangeStock: number;
  taste: number | null;
  demandKind: "shortage" | "glut" | null;
  bidDepth: number;
  askDepth: number;
}

export const MATRIX_SORTS = ["body", "commodity", "mid", "delta", "deltaPct", "bid", "ask", "spread", "stock", "purse"] as const;

export type MatrixSort = (typeof MATRIX_SORTS)[number];

export interface MatrixQuery {
  commodity: string | "all";
  bodyId: string | "all";
  sort: MatrixSort;
  direction: "asc" | "desc";
}

export const OPEN_MATRIX_QUERY: MatrixQuery = {
  commodity: "all",
  bodyId: "all",
  sort: "body",
  direction: "asc",
};

export interface CrossArb {
  buyBodyId: string;
  buyBodyName: string;
  sellBodyId: string;
  sellBodyName: string;
  ask: number;
  bid: number;
  gross: number;
  net: number;
  grossPct: number | null;
  /** Net of the buyer fee is above zero. The haul is not priced. */
  opportunity: boolean;
}

export interface ArbitrageView {
  commodity: string;
  ranked: MatrixCell[];
  widest: MatrixCell | null;
  lowestAsk: MatrixCell | null;
  highestBid: MatrixCell | null;
  /** Lowest ask and highest bid on two different bodies. */
  cross: CrossArb | null;
  sameBody: boolean;
}

export interface ChartSample {
  x: number;
  y: number;
}

const COMMODITY_RANK = new Map<string, number>(MARKET_COMMODITIES.map((id, index) => [id, index]));
const NUMERIC_SORTS = new Set<MatrixSort>(["mid", "delta", "deltaPct", "bid", "ask", "spread", "stock", "purse"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function nonNegative(value: unknown): number {
  const n = num(value);
  if (n == null || n <= 0) return 0;
  return n;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

function parseDemandEvent(value: unknown): DemandEventView | null {
  if (!isRecord(value)) return null;
  const commodity = text(value.commodity);
  const kind = value.kind === "shortage" || value.kind === "glut" ? value.kind : null;
  if (!commodity || !kind) return null;
  return {
    commodity,
    kind,
    days: Math.max(0, Math.round(num(value.days) ?? 0)),
    daysRemaining: Math.max(0, Math.round(num(value.daysRemaining) ?? 0)),
    consumptionMultiplier: num(value.consumptionMultiplier) ?? 1,
    targetMultiplier: num(value.targetMultiplier) ?? 1,
  };
}

export function formatTaste(taste: number | null): string {
  if (taste == null || !Number.isFinite(taste)) return "—";
  return `${taste.toFixed(2)}×`;
}

export function demandPhrase(event: DemandEventView): string {
  const goods = event.commodity.replaceAll("_", " ");
  const days = event.daysRemaining === 1 ? "1 day left" : `${event.daysRemaining} days left`;
  return `${goods} ${event.kind} · ${days}`;
}

export function seriesKey(bodyId: string, commodity: string): string {
  return `${bodyId}\0${commodity}`;
}

function commodityRank(id: string): number {
  return COMMODITY_RANK.get(id) ?? MARKET_COMMODITIES.length;
}

/** Mid minus the reference price. Percent is null when the reference is zero. */
export function priceDelta(mid: number | null, reference: number): { delta: number | null; pct: number | null } {
  if (mid == null || !Number.isFinite(mid) || !Number.isFinite(reference)) return { delta: null, pct: null };
  const delta = mid - reference;
  return { delta, pct: reference !== 0 ? delta / reference : null };
}

/** Ask minus bid. Uses the payload spread only when one side of the book is missing. */
export function quoteSpread(bid: number | null, ask: number | null, fallback: number | null): number | null {
  if (bid != null && ask != null && Number.isFinite(bid) && Number.isFinite(ask)) return ask - bid;
  return fallback != null && Number.isFinite(fallback) ? fallback : null;
}

/** Spread as a fraction of the mid, or of the ask when there is no mid. */
export function spreadFraction(spread: number | null, mid: number | null, ask: number | null): number | null {
  if (spread == null || !Number.isFinite(spread)) return null;
  if (mid != null && Number.isFinite(mid) && mid !== 0) return spread / mid;
  if (ask != null && Number.isFinite(ask) && ask !== 0) return spread / ask;
  return null;
}

/**
 * Buy the ask, pay the buyer fee, sell into the bid.
 * Gross is bid − ask. Net subtracts the fee on the ask. Neither includes the haul.
 */
export function crossSpread(bid: number, ask: number, fee: number): { gross: number; net: number; grossPct: number | null } {
  const rate = Number.isFinite(fee) && fee > 0 ? fee : 0;
  const gross = bid - ask;
  const net = bid - ask * (1 + rate);
  return { gross, net, grossPct: ask !== 0 && Number.isFinite(ask) ? gross / ask : null };
}

export function formatPercent(fraction: number | null): string {
  if (fraction == null || !Number.isFinite(fraction)) return "—";
  const pct = fraction * 100;
  const abs = Math.abs(pct);
  const digits = abs >= 100 ? 0 : abs >= 10 ? 1 : 2;
  const factor = 10 ** digits;
  const rounded = Math.round(pct * factor) / factor;
  if (rounded === 0) return "0%";
  const textValue = Math.abs(rounded)
    .toFixed(digits)
    .replace(/\.0+$/, "")
    .replace(/(\.\d*?)0+$/, "$1");
  return rounded > 0 ? `+${textValue}%` : `-${textValue}%`;
}

export function formatFeePercent(fee: number): string {
  if (!Number.isFinite(fee)) return "—";
  const pct = Math.round(fee * 100 * 100) / 100;
  return `${pct}%`;
}

function parseQuote(row: unknown): MarketQuote | null {
  if (!isRecord(row)) return null;
  const commodity = text(row.commodity);
  if (!commodity) return null;
  const bestBid = num(row.bestBid);
  const bestAsk = num(row.bestAsk);
  const referencePrice = num(row.referencePrice) ?? 0;
  return {
    commodity,
    referencePrice,
    midPrice: num(row.midPrice),
    taste: num(row.taste),
    targetStock: num(row.targetStock),
    exchangeStock: nonNegative(row.exchangeStock),
    bestBid,
    bestAsk,
    spread: quoteSpread(bestBid, bestAsk, num(row.spread)),
    bidDepth: nonNegative(row.bidDepth),
    askDepth: nonNegative(row.askDepth),
  };
}

function parseMarket(row: unknown): MarketBook | null {
  if (!isRecord(row)) return null;
  const bodyId = text(row.bodyId);
  if (!bodyId) return null;
  const exchange = isRecord(row.localExchange) ? row.localExchange : {};
  const commodities: MarketQuote[] = [];
  if (Array.isArray(row.commodities)) {
    for (const quote of row.commodities) {
      const parsed = parseQuote(quote);
      if (parsed) commodities.push(parsed);
    }
  }
  const name = text(row.name) ?? bodyId;
  const tastes: Record<string, number> = {};
  if (isRecord(exchange.tastes)) {
    for (const [commodity, taste] of Object.entries(exchange.tastes)) {
      const value = num(taste);
      if (commodity && value != null && value > 0) tastes[commodity] = value;
    }
  }
  for (const quote of commodities) {
    if (quote.taste != null && tastes[quote.commodity] == null) tastes[quote.commodity] = quote.taste;
  }
  return {
    bodyId,
    name,
    active: exchange.active === true,
    depot: row.depot === true,
    purse: num(exchange.purse) ?? 0,
    tastes,
    demandEvent: parseDemandEvent(exchange.demandEvent),
    commodities,
  };
}

export function parseMarketsOverview(body: unknown): MarketsSnapshot | null {
  if (!isRecord(body) || !Array.isArray(body.markets)) return null;
  const fee = num(body.fee);
  if (fee == null) return null;
  const markets: MarketBook[] = [];
  for (const row of body.markets) {
    const market = parseMarket(row);
    if (market) markets.push(market);
  }
  return { simTime: num(body.simTime) ?? 0, fee, markets };
}

export function parseMarketHistory(body: unknown): HistoryPoint[] | null {
  if (!isRecord(body) || !Array.isArray(body.points)) return null;
  const points: HistoryPoint[] = [];
  for (const row of body.points) {
    if (!isRecord(row)) continue;
    const simTime = num(row.simTime);
    const midPrice = num(row.midPrice);
    const bodyId = text(row.bodyId);
    const commodity = text(row.commodity);
    if (simTime == null || midPrice == null || !bodyId || !commodity) continue;
    points.push({
      simTime,
      iso: text(row.iso),
      bodyId,
      commodity,
      midPrice,
      exchangeStock: nonNegative(row.exchangeStock),
      purseCredits: num(row.purseCredits) ?? 0,
    });
  }
  return points;
}

export function parseTrades(body: unknown): TradePrint[] | null {
  if (!isRecord(body) || !Array.isArray(body.trades)) return null;
  const trades: TradePrint[] = [];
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
      buyerName: text(row.buyerName),
      sellerName: text(row.sellerName),
    });
  }
  return trades;
}

function depthCount(row: Record<string, unknown>, key: "bidCount" | "askCount"): number | null {
  if (!isRecord(row.depth)) return null;
  const value = num(row.depth[key]);
  if (value == null || value < 0) return null;
  return Math.round(value);
}

function parseLevels(value: unknown): BookLevel[] {
  if (!Array.isArray(value)) return [];
  const levels: BookLevel[] = [];
  for (const row of value) {
    if (!isRecord(row)) continue;
    const price = num(row.price);
    const qty = num(row.qty) ?? num(row.tons);
    if (price == null || qty == null || price <= 0 || qty <= 0) continue;
    const marketMaker = row.marketMaker === true;
    const corpId = marketMaker ? null : text(row.corpId);
    const ownerName = marketMaker ? EXCHANGE_NAME : text(row.ownerName) ?? corpId;
    levels.push({ price, qty, id: text(row.id), corpId, marketMaker, ownerName, surplus: row.surplus === true });
  }
  return levels;
}

export function parseOrderBook(body: unknown): OrderBook | null {
  if (!isRecord(body) || !isRecord(body.commodities)) return null;
  const commodities: Record<string, CommodityBook> = {};
  for (const [commodity, row] of Object.entries(body.commodities)) {
    if (!commodity || !isRecord(row)) continue;
    commodities[commodity] = {
      bids: parseLevels(row.bids),
      asks: parseLevels(row.asks),
      bidCount: depthCount(row, "bidCount"),
      askCount: depthCount(row, "askCount"),
    };
  }
  return { commodities };
}

function participantKey(level: BookLevel): string {
  if (level.marketMaker) return "exchange";
  if (level.corpId) return level.corpId;
  if (level.ownerName) return `name:${level.ownerName}`;
  return "unknown";
}

function addShare(shares: BookShare[], commodity: string, tons: number): void {
  const share = shares.find((row) => row.commodity === commodity);
  if (share) {
    share.tons += tons;
    share.orders += 1;
    return;
  }
  shares.push({ commodity, tons, orders: 1 });
}

/**
 * Who is resting at one exchange. Orders that share a price stay separate in the book;
 * this rolls volume and order count up by corporation, across commodities.
 */
export function bookCast(book: OrderBook): BookParticipant[] {
  const rows = new Map<string, BookParticipant>();
  const touch = (level: BookLevel, commodity: string, side: "bid" | "ask") => {
    const key = participantKey(level);
    let row = rows.get(key);
    if (!row) {
      row = {
        key,
        corpId: level.marketMaker ? null : level.corpId,
        marketMaker: level.marketMaker,
        name: level.marketMaker ? EXCHANGE_NAME : level.ownerName ?? "Unknown",
        bidTons: 0,
        askTons: 0,
        bidOrders: 0,
        askOrders: 0,
        bids: [],
        asks: [],
      };
      rows.set(key, row);
    }
    if (side === "bid") {
      row.bidTons += level.qty;
      row.bidOrders += 1;
      addShare(row.bids, commodity, level.qty);
    } else {
      row.askTons += level.qty;
      row.askOrders += 1;
      addShare(row.asks, commodity, level.qty);
    }
  };
  for (const commodity of Object.keys(book.commodities).sort()) {
    const side = book.commodities[commodity];
    if (!side) continue;
    for (const level of side.bids) touch(level, commodity, "bid");
    for (const level of side.asks) touch(level, commodity, "ask");
  }
  for (const row of rows.values()) {
    const byTons = (a: BookShare, b: BookShare) => b.tons - a.tons || a.commodity.localeCompare(b.commodity);
    row.bids.sort(byTons);
    row.asks.sort(byTons);
  }
  return [...rows.values()].sort((a, b) => {
    const volume = b.bidTons + b.askTons - (a.bidTons + a.askTons);
    if (Math.abs(volume) > 1e-9) return volume;
    return a.name.localeCompare(b.name) || a.key.localeCompare(b.key);
  });
}

export function buildMatrix(markets: readonly MarketBook[]): MatrixCell[] {
  const cells: MatrixCell[] = [];
  for (const market of markets) {
    for (const quote of market.commodities) {
      const delta = priceDelta(quote.midPrice, quote.referencePrice);
      const spread = quote.bestBid != null && quote.bestAsk != null ? quote.bestAsk - quote.bestBid : quote.spread;
      cells.push({
        key: seriesKey(market.bodyId, quote.commodity),
        bodyId: market.bodyId,
        bodyName: market.name,
        active: market.active,
        depot: market.depot,
        purse: market.purse,
        commodity: quote.commodity,
        referencePrice: quote.referencePrice,
        midPrice: quote.midPrice,
        delta: delta.delta,
        deltaPct: delta.pct,
        bestBid: quote.bestBid,
        bestAsk: quote.bestAsk,
        spread,
        spreadPct: spreadFraction(spread, quote.midPrice, quote.bestAsk),
        exchangeStock: quote.exchangeStock,
        taste: quote.taste,
        demandKind: market.demandEvent?.commodity === quote.commodity ? market.demandEvent.kind : null,
        bidDepth: quote.bidDepth,
        askDepth: quote.askDepth,
      });
    }
  }
  return cells;
}

export function commodityChoices(cells: readonly MatrixCell[]): string[] {
  const known = new Set<string>(MARKET_COMMODITIES);
  const extras = new Set<string>();
  for (const cell of cells) {
    if (!known.has(cell.commodity)) extras.add(cell.commodity);
  }
  return [...MARKET_COMMODITIES, ...[...extras].sort((a, b) => a.localeCompare(b))];
}

export function marketBodies(markets: readonly MarketBook[]): Array<{ id: string; name: string; depot: boolean }> {
  const seen = new Set<string>();
  const rows: Array<{ id: string; name: string; depot: boolean }> = [];
  for (const market of markets) {
    if (seen.has(market.bodyId)) continue;
    seen.add(market.bodyId);
    rows.push({ id: market.bodyId, name: market.name, depot: market.depot });
  }
  rows.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  return rows;
}

function cmpNum(a: number | null, b: number | null, dir: number): number {
  const aBad = a == null || !Number.isFinite(a);
  const bBad = b == null || !Number.isFinite(b);
  if (aBad && bBad) return 0;
  if (aBad) return 1;
  if (bBad) return -1;
  return (a - b) * dir;
}

function identity(a: MatrixCell, b: MatrixCell): number {
  return (
    a.bodyName.localeCompare(b.bodyName) ||
    a.bodyId.localeCompare(b.bodyId) ||
    commodityRank(a.commodity) - commodityRank(b.commodity) ||
    a.commodity.localeCompare(b.commodity)
  );
}

function compareCells(a: MatrixCell, b: MatrixCell, sort: MatrixSort, dir: number): number {
  switch (sort) {
    case "commodity":
      return (
        (commodityRank(a.commodity) - commodityRank(b.commodity)) * dir ||
        a.commodity.localeCompare(b.commodity) * dir ||
        a.bodyName.localeCompare(b.bodyName) ||
        a.bodyId.localeCompare(b.bodyId)
      );
    case "mid":
      return cmpNum(a.midPrice, b.midPrice, dir) || identity(a, b);
    case "delta":
      return cmpNum(a.delta, b.delta, dir) || identity(a, b);
    case "deltaPct":
      return cmpNum(a.deltaPct, b.deltaPct, dir) || identity(a, b);
    case "bid":
      return cmpNum(a.bestBid, b.bestBid, dir) || identity(a, b);
    case "ask":
      return cmpNum(a.bestAsk, b.bestAsk, dir) || identity(a, b);
    case "spread":
      return cmpNum(a.spread, b.spread, dir) || identity(a, b);
    case "stock":
      return cmpNum(a.exchangeStock, b.exchangeStock, dir) || identity(a, b);
    case "purse":
      return cmpNum(a.purse, b.purse, dir) || identity(a, b);
    default:
      return (
        a.bodyName.localeCompare(b.bodyName) * dir ||
        a.bodyId.localeCompare(b.bodyId) ||
        commodityRank(a.commodity) - commodityRank(b.commodity) ||
        a.commodity.localeCompare(b.commodity)
      );
  }
}

export function selectMatrix(cells: readonly MatrixCell[], query: MatrixQuery): MatrixCell[] {
  const filtered = cells.filter((cell) => {
    if (query.commodity !== "all" && cell.commodity !== query.commodity) return false;
    if (query.bodyId !== "all" && cell.bodyId !== query.bodyId) return false;
    return true;
  });
  const dir = query.direction === "desc" ? -1 : 1;
  return [...filtered].sort((a, b) => compareCells(a, b, query.sort, dir));
}

export function nextMatrixSort(current: MatrixQuery, sort: MatrixSort): MatrixQuery {
  if (current.sort === sort) {
    return { ...current, direction: current.direction === "asc" ? "desc" : "asc" };
  }
  return { ...current, sort, direction: NUMERIC_SORTS.has(sort) ? "desc" : "asc" };
}

function nameBefore(a: MatrixCell, b: MatrixCell): boolean {
  const byName = a.bodyName.localeCompare(b.bodyName);
  if (byName !== 0) return byName < 0;
  return a.bodyId.localeCompare(b.bodyId) < 0;
}

function pickExtreme(rows: readonly MatrixCell[], score: (row: MatrixCell) => number | null, mode: "min" | "max"): MatrixCell | null {
  let best: MatrixCell | null = null;
  let bestScore = 0;
  for (const row of rows) {
    const value = score(row);
    if (value == null || !Number.isFinite(value)) continue;
    if (!best) {
      best = row;
      bestScore = value;
      continue;
    }
    const ahead = mode === "min" ? value < bestScore : value > bestScore;
    if (ahead || (value === bestScore && nameBefore(row, best))) {
      best = row;
      bestScore = value;
    }
  }
  return best;
}

export function arbitrage(cells: readonly MatrixCell[], commodity: string, fee: number): ArbitrageView {
  const quotes = cells.filter((cell) => cell.commodity === commodity);
  const ranked = [...quotes].sort((a, b) => cmpNum(a.midPrice, b.midPrice, 1) || identity(a, b));
  const widest = pickExtreme(quotes, (cell) => cell.spread, "max");
  const lowestAsk = pickExtreme(quotes, (cell) => cell.bestAsk, "min");
  const highestBid = pickExtreme(quotes, (cell) => cell.bestBid, "max");
  const sameBody = lowestAsk != null && highestBid != null && lowestAsk.bodyId === highestBid.bodyId;
  let cross: CrossArb | null = null;
  if (lowestAsk && highestBid && !sameBody && lowestAsk.bestAsk != null && highestBid.bestBid != null) {
    const quote = crossSpread(highestBid.bestBid, lowestAsk.bestAsk, fee);
    cross = {
      buyBodyId: lowestAsk.bodyId,
      buyBodyName: lowestAsk.bodyName,
      sellBodyId: highestBid.bodyId,
      sellBodyName: highestBid.bodyName,
      ask: lowestAsk.bestAsk,
      bid: highestBid.bestBid,
      gross: quote.gross,
      net: quote.net,
      grossPct: quote.grossPct,
      opportunity: quote.net > 1e-6,
    };
  }
  return { commodity, ranked, widest, lowestAsk, highestBid, cross, sameBody };
}

export function indexHistory(points: readonly HistoryPoint[]): Map<string, ChartSample[]> {
  const grouped = new Map<string, HistoryPoint[]>();
  for (const point of points) {
    const key = seriesKey(point.bodyId, point.commodity);
    const list = grouped.get(key);
    if (list) list.push(point);
    else grouped.set(key, [point]);
  }
  const out = new Map<string, ChartSample[]>();
  for (const [key, list] of grouped) {
    const ordered = [...list].sort((a, b) => a.simTime - b.simTime);
    out.set(
      key,
      ordered.map((point) => ({ x: point.simTime, y: point.midPrice })),
    );
  }
  return out;
}

export function historyPoints(points: readonly HistoryPoint[], bodyId: string, commodity: string): ChartSample[] {
  return indexHistory(points).get(seriesKey(bodyId, commodity)) ?? [];
}

export function sparklineValues(points: readonly HistoryPoint[], bodyId: string, commodity: string): number[] {
  return historyPoints(points, bodyId, commodity).map((point) => point.y);
}

export function commodityMids(points: readonly HistoryPoint[], commodity: string): Array<{ bodyId: string; points: ChartSample[] }> {
  const rows: Array<{ bodyId: string; points: ChartSample[] }> = [];
  for (const [key, series] of indexHistory(points)) {
    const cut = key.indexOf("\0");
    if (cut <= 0) continue;
    if (key.slice(cut + 1) !== commodity) continue;
    rows.push({ bodyId: key.slice(0, cut), points: series });
  }
  rows.sort((a, b) => a.bodyId.localeCompare(b.bodyId));
  return rows;
}

export function tradeTape(trades: readonly TradePrint[], bodyId: string | null, commodity: string | null): TradePrint[] {
  return trades
    .filter((trade) => (commodity == null || trade.commodity === commodity) && (bodyId == null || trade.bodyId === bodyId))
    .sort((a, b) => b.simTime - a.simTime || b.id - a.id);
}

export function tradeSeries(trades: readonly TradePrint[], bodyId: string | null, commodity: string): ChartSample[] {
  return trades
    .filter((trade) => trade.price != null && trade.commodity === commodity && (bodyId == null || trade.bodyId === bodyId))
    .map((trade) => ({ x: trade.simTime, y: trade.price as number }))
    .sort((a, b) => a.x - b.x);
}
