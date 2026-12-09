import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { COMMODITIES } from "../src/control.ts";
import {
  MARKET_COMMODITIES,
  OPEN_MATRIX_QUERY,
  arbitrage,
  buildMatrix,
  commodityChoices,
  commodityMids,
  crossSpread,
  formatFeePercent,
  formatPercent,
  historyPoints,
  indexHistory,
  marketBodies,
  nextMatrixSort,
  bookCast,
  parseMarketHistory,
  parseMarketsOverview,
  parseOrderBook,
  parseTrades,
  priceDelta,
  quoteSpread,
  selectMatrix,
  sparklineValues,
  spreadFraction,
  tradeSeries,
  tradeTape,
  type MarketBook,
  type MatrixQuery,
  type TradePrint,
} from "../src/markets.ts";

function quote(partial: {
  commodity: string;
  referencePrice?: number;
  midPrice?: number | null;
  exchangeStock?: number;
  bestBid?: number | null;
  bestAsk?: number | null;
  spread?: number | null;
  bidDepth?: number;
  askDepth?: number;
}) {
  return {
    commodity: partial.commodity,
    referencePrice: partial.referencePrice ?? 80,
    midPrice: partial.midPrice === undefined ? 80 : partial.midPrice,
    exchangeStock: partial.exchangeStock ?? 0,
    taste: null,
    targetStock: null,
    bestBid: partial.bestBid === undefined ? null : partial.bestBid,
    bestAsk: partial.bestAsk === undefined ? null : partial.bestAsk,
    spread: partial.spread === undefined ? null : partial.spread,
    bidDepth: partial.bidDepth ?? 0,
    askDepth: partial.askDepth ?? 0,
  };
}

function book(
  bodyId: string,
  name: string,
  commodities: ReturnType<typeof quote>[],
  purse = 0,
  active = true,
  depot = false,
): MarketBook {
  return { bodyId, name, active, depot, purse, tastes: {}, demandEvent: null, commodities };
}

function query(partial: Partial<MatrixQuery> = {}): MatrixQuery {
  return { ...OPEN_MATRIX_QUERY, ...partial };
}

test("price delta, spread, and fee math", () => {
  assert.deepEqual(priceDelta(100, 80), { delta: 20, pct: 0.25 });
  assert.deepEqual(priceDelta(60, 80), { delta: -20, pct: -0.25 });
  assert.deepEqual(priceDelta(null, 80), { delta: null, pct: null });
  assert.deepEqual(priceDelta(5, 0), { delta: 5, pct: null });
  assert.equal(quoteSpread(90, 110, 1), 20);
  assert.equal(quoteSpread(null, 110, 4), 4);
  assert.equal(quoteSpread(null, null, null), null);
  assert.equal(spreadFraction(10, 100, 50), 0.1);
  assert.equal(spreadFraction(10, 0, 50), 0.2);
  assert.equal(spreadFraction(null, 100, 50), null);
  const priced = crossSpread(140, 100, 0.01);
  assert.equal(priced.gross, 40);
  assert.equal(priced.net, 39);
  assert.equal(priced.grossPct, 0.4);
  const thin = crossSpread(100.5, 100, 0.01);
  assert.ok(Math.abs(thin.gross - 0.5) < 1e-9);
  assert.ok(Math.abs(thin.net - -0.5) < 1e-9);
  assert.deepEqual(crossSpread(120, 100, 0), { gross: 20, net: 20, grossPct: 0.2 });
  assert.deepEqual(crossSpread(120, 100, -0.2), { gross: 20, net: 20, grossPct: 0.2 });
  assert.equal(crossSpread(10, 0, 0.01).grossPct, null);
  assert.equal(formatPercent(null), "—");
  assert.equal(formatPercent(0), "0%");
  assert.equal(formatPercent(0.125), "+12.5%");
  assert.equal(formatPercent(0.2), "+20%");
  assert.equal(formatPercent(-0.034), "-3.4%");
  assert.equal(formatPercent(1), "+100%");
  assert.equal(formatPercent(Number.NaN), "—");
  assert.equal(formatFeePercent(0.01), "1%");
  assert.equal(formatFeePercent(0.015), "1.5%");
  assert.equal(formatFeePercent(0.0125), "1.25%");
  assert.equal(formatFeePercent(Number.NaN), "—");
});

test("market, history, trade, and book payloads drop bad rows and recompute the spread", () => {
  assert.equal(parseMarketsOverview(null), null);
  assert.equal(parseMarketsOverview({ markets: [] }), null);
  assert.equal(parseMarketsOverview({ fee: "0.01", markets: [] }), null);
  const parsed = parseMarketsOverview({
    simTime: 10,
    fee: 0.01,
    markets: [
      {
        bodyId: "earth",
        name: "Earth",
        localExchange: { active: true, purse: 1200 },
        commodities: [
          { commodity: "water_ice", referencePrice: 80, midPrice: 100, bestBid: 90, bestAsk: 110, spread: 1, exchangeStock: 40, bidDepth: 3, askDepth: 4 },
          { commodity: "", referencePrice: 1 },
          { commodity: "metal_ore", referencePrice: 60, midPrice: null, bestBid: null, spread: 4, exchangeStock: -3, bidDepth: "nope" },
          "skip",
        ],
      },
      { name: "Nowhere" },
      {
        bodyId: "vesta",
        depot: true,
        commodities: [{ commodity: "water_ice", referencePrice: 80, midPrice: "70", bestBid: "9", bestAsk: 88 }],
      },
    ],
  });
  assert.ok(parsed);
  assert.equal(parsed?.simTime, 10);
  assert.equal(parsed?.fee, 0.01);
  assert.equal(parsed?.markets.length, 2);
  const earth = parsed?.markets[0];
  assert.equal(earth?.name, "Earth");
  assert.equal(earth?.active, true);
  assert.equal(earth?.depot, false);
  assert.equal(earth?.purse, 1200);
  assert.equal(earth?.commodities.length, 2);
  assert.equal(earth?.commodities[0]?.spread, 20);
  assert.equal(earth?.commodities[0]?.exchangeStock, 40);
  const metal = earth?.commodities[1];
  assert.equal(metal?.commodity, "metal_ore");
  assert.equal(metal?.midPrice, null);
  assert.equal(metal?.spread, 4);
  assert.equal(metal?.exchangeStock, 0);
  assert.equal(metal?.bidDepth, 0);
  const vesta = parsed?.markets[1];
  assert.equal(vesta?.name, "vesta");
  assert.equal(vesta?.active, false);
  assert.equal(vesta?.depot, true);
  assert.equal(vesta?.purse, 0);
  assert.equal(vesta?.commodities[0]?.midPrice, null);
  assert.equal(vesta?.commodities[0]?.bestBid, null);
  assert.equal(vesta?.commodities[0]?.bestAsk, 88);
  const empty = parseMarketsOverview({ fee: 0, markets: [] });
  assert.deepEqual(empty, { simTime: 0, fee: 0, markets: [] });

  assert.equal(parseMarketHistory({}), null);
  const history = parseMarketHistory({
    points: [
      { simTime: 20, iso: "2026-01-02T00:00:00.000Z", bodyId: "earth", commodity: "water_ice", midPrice: 100, exchangeStock: 12, purseCredits: 4 },
      { simTime: 10, bodyId: "earth", commodity: "water_ice", midPrice: 80 },
      { simTime: 30, commodity: "water_ice", midPrice: 1 },
      { simTime: "nope", bodyId: "moon", commodity: "water_ice", midPrice: 1 },
    ],
  });
  assert.equal(history?.length, 2);
  assert.equal(history?.[0]?.iso, "2026-01-02T00:00:00.000Z");
  assert.equal(history?.[1]?.iso, null);
  assert.equal(history?.[1]?.exchangeStock, 0);
  assert.equal(history?.[1]?.purseCredits, 0);

  assert.equal(parseTrades({ trades: "nope" }), null);
  const trades = parseTrades({
    trades: [
      { id: 2, simTime: 30, bodyId: "moon", commodity: "water_ice", tons: 1, price: null, buyerName: "A", sellerName: "B", message: "bought" },
      { simTime: 1, bodyId: "earth" },
      { id: 1, simTime: 10, iso: "2026-01-01T00:00:00.000Z", bodyId: "earth", commodity: "metal_ore", tons: 2, price: 60, notional: 120, fee: 1.2 },
    ],
  });
  assert.equal(trades?.length, 2);
  assert.equal(trades?.[1]?.price, 60);
  assert.equal(trades?.[1]?.buyerName, null);
  assert.equal(trades?.[0]?.price, null);

  assert.equal(parseOrderBook({ bodyId: "earth" }), null);
  const orderBook = parseOrderBook({
    commodities: {
      water_ice: {
        bids: [{ price: 90, qty: 4 }, { price: 0, qty: 2 }, { price: 80, tons: 1 }, { price: -5, qty: 3 }, { price: "90", qty: 1 }],
        asks: [{ price: 110, qty: 2 }, { price: 120, qty: 0 }],
      },
      metal_ore: { bids: "nope", asks: null },
    },
  });
  const bare = { id: null, corpId: null, marketMaker: false, ownerName: null, surplus: false };
  assert.deepEqual(orderBook?.commodities.water_ice, {
    bids: [
      { price: 90, qty: 4, ...bare },
      { price: 80, qty: 1, ...bare },
    ],
    asks: [{ price: 110, qty: 2, ...bare }],
    bidCount: null,
    askCount: null,
  });
  assert.deepEqual(orderBook?.commodities.metal_ore, { bids: [], asks: [], bidCount: null, askCount: null });
  assert.equal(orderBook?.commodities.electronics, undefined);

  const owned = parseOrderBook({
    commodities: {
      water_ice: {
        depth: { bidCount: 3, askCount: 5 },
        bids: [
          { id: "ord_x", price: 70, qty: 40, corpId: "ignored", marketMaker: true, surplus: true },
          { id: "ord_t", price: 70, qty: 10, corpId: "corp_terra", ownerName: "Terra Directorate" },
        ],
        asks: [{ id: "ord_a", price: 90, qty: 8, corpId: "corp_luna", ownerName: "Luna Compact" }],
      },
      metal_ore: {
        depth: { bidCount: 1, askCount: 0 },
        bids: [{ id: "ord_m", price: 50, qty: 4, corpId: "corp_terra", ownerName: "Terra Directorate" }],
        asks: [],
      },
    },
  });
  const ice = owned?.commodities.water_ice;
  assert.equal(ice?.bids.length, 2);
  assert.equal(ice?.bids[0]?.marketMaker, true);
  assert.equal(ice?.bids[0]?.ownerName, "Local Exchange");
  assert.equal(ice?.bids[0]?.surplus, true);
  assert.equal(ice?.bids[1]?.surplus, false);
  assert.equal(ice?.bids[0]?.corpId, null);
  assert.equal(ice?.bids[1]?.ownerName, "Terra Directorate");
  assert.equal(ice?.bids[0]?.price, ice?.bids[1]?.price);
  assert.equal(ice?.bidCount, 3);
  assert.equal(ice?.askCount, 5);
  const cast = bookCast(owned!);
  assert.deepEqual(
    cast.map((row) => ({ key: row.key, name: row.name, bidTons: row.bidTons, askTons: row.askTons, bidOrders: row.bidOrders, askOrders: row.askOrders })),
    [
      { key: "exchange", name: "Local Exchange", bidTons: 40, askTons: 0, bidOrders: 1, askOrders: 0 },
      { key: "corp_terra", name: "Terra Directorate", bidTons: 14, askTons: 0, bidOrders: 2, askOrders: 0 },
      { key: "corp_luna", name: "Luna Compact", bidTons: 0, askTons: 8, bidOrders: 0, askOrders: 1 },
    ],
  );
  const terra = cast.find((row) => row.key === "corp_terra");
  assert.deepEqual(
    terra?.bids.map((share) => share.commodity),
    ["water_ice", "metal_ore"],
  );
});

test("the matrix filters and sorts, with missing prices last in either direction", () => {
  const markets = [
    book("moon", "Moon", [quote({ commodity: "water_ice", midPrice: 10, referencePrice: 80, bestBid: 9, bestAsk: 12, exchangeStock: 5 }), quote({ commodity: "metal_ore", midPrice: 70, referencePrice: 60 })]),
    book("earth", "Earth", [quote({ commodity: "water_ice", midPrice: 30, referencePrice: 80, bestAsk: 40 }), quote({ commodity: "metal_ore", midPrice: null, referencePrice: 60 })], 500),
    book("mars", "Mars", [quote({ commodity: "water_ice", midPrice: null, referencePrice: 80 })]),
  ];
  const cells = buildMatrix(markets);
  const order = cells.map((cell) => `${cell.bodyId}:${cell.commodity}`);
  const water = cells.find((cell) => cell.bodyId === "earth" && cell.commodity === "water_ice");
  assert.equal(water?.delta, -50);
  assert.equal(water?.deltaPct, -50 / 80);
  assert.equal(water?.spread, null);
  const moonIce = cells.find((cell) => cell.bodyId === "moon" && cell.commodity === "water_ice");
  assert.equal(moonIce?.spread, 3);
  assert.equal(moonIce?.spreadPct, 3 / 10);
  assert.equal(moonIce?.purse, 0);
  assert.equal(cells.find((cell) => cell.bodyId === "earth")?.purse, 500);

  const ids = (rows: typeof cells) => rows.map((cell) => `${cell.bodyId}:${cell.commodity}`);
  assert.deepEqual(ids(selectMatrix(cells, query({ commodity: "water_ice", bodyId: "moon" }))), ["moon:water_ice"]);
  assert.deepEqual(ids(selectMatrix(cells, query({ bodyId: "earth" }))).sort(), ["earth:metal_ore", "earth:water_ice"]);
  const byMidDesc = ids(selectMatrix(cells, query({ commodity: "water_ice", sort: "mid", direction: "desc" })));
  assert.deepEqual(byMidDesc, ["earth:water_ice", "moon:water_ice", "mars:water_ice"]);
  const byMidAsc = ids(selectMatrix(cells, query({ commodity: "water_ice", sort: "mid", direction: "asc" })));
  assert.deepEqual(byMidAsc, ["moon:water_ice", "earth:water_ice", "mars:water_ice"]);
  const byDelta = ids(selectMatrix(cells, query({ sort: "delta", direction: "desc" })));
  assert.equal(byDelta[0], "moon:metal_ore");
  assert.equal(byDelta.at(-1), "mars:water_ice");
  const byBody = ids(selectMatrix(cells, query()));
  assert.deepEqual(byBody.slice(0, 2), ["earth:water_ice", "earth:metal_ore"]);
  assert.equal(byBody[2], "mars:water_ice");
  assert.deepEqual(order, cells.map((cell) => `${cell.bodyId}:${cell.commodity}`));

  let next = nextMatrixSort(query(), "body");
  assert.equal(next.direction, "desc");
  next = nextMatrixSort(next, "mid");
  assert.deepEqual({ sort: next.sort, direction: next.direction }, { sort: "mid", direction: "desc" });
  next = nextMatrixSort(next, "mid");
  assert.equal(next.direction, "asc");
  next = nextMatrixSort(next, "commodity");
  assert.deepEqual({ sort: next.sort, direction: next.direction }, { sort: "commodity", direction: "asc" });

  assert.deepEqual([...MARKET_COMMODITIES], [...COMMODITIES]);
  const choices = commodityChoices(buildMatrix([book("io", "Io", [quote({ commodity: "spice" }), quote({ commodity: "alloy" })])]));
  assert.deepEqual(choices.slice(0, COMMODITIES.length), [...COMMODITIES]);
  assert.deepEqual(choices.slice(COMMODITIES.length), ["alloy", "spice"]);
  assert.deepEqual(marketBodies(markets), [
    { id: "earth", name: "Earth", depot: false },
    { id: "mars", name: "Mars", depot: false },
    { id: "moon", name: "Moon", depot: false },
  ]);
  const depotBook = book("earth_l5", "Earth-Moon L5", [quote({ commodity: "propellant", exchangeStock: 80 })], 0, true, true);
  const depotCell = buildMatrix([depotBook]).find((cell) => cell.commodity === "propellant");
  assert.equal(depotCell?.depot, true);
  assert.equal(marketBodies([depotBook])[0]?.depot, true);
});

test("arbitrage ranks the widest book and the cross-body bid against the ask", () => {
  const markets = [
    book("earth", "Earth", [quote({ commodity: "water_ice", midPrice: 100, referencePrice: 80, bestBid: 100, bestAsk: 110, exchangeStock: 40 })]),
    book("moon", "Moon", [quote({ commodity: "water_ice", midPrice: 70, referencePrice: 80, bestBid: 50, bestAsk: 80, exchangeStock: 8 })]),
    book("mars", "Mars", [quote({ commodity: "water_ice", midPrice: 90, referencePrice: 80, bestBid: null, bestAsk: null })]),
    book("ceres", "Ceres", [quote({ commodity: "metal_ore", midPrice: 10, bestBid: 1, bestAsk: 2 })]),
  ];
  const view = arbitrage(buildMatrix(markets), "water_ice", 0.01);
  assert.deepEqual(
    view.ranked.map((cell) => cell.bodyId),
    ["moon", "mars", "earth"],
  );
  assert.equal(view.widest?.bodyId, "moon");
  assert.equal(view.widest?.spread, 30);
  assert.equal(view.lowestAsk?.bodyId, "moon");
  assert.equal(view.highestBid?.bodyId, "earth");
  assert.equal(view.sameBody, false);
  assert.equal(view.cross?.buyBodyId, "moon");
  assert.equal(view.cross?.sellBodyId, "earth");
  assert.equal(view.cross?.ask, 80);
  assert.equal(view.cross?.bid, 100);
  assert.ok(view.cross && Math.abs(view.cross.gross - 20) < 1e-9);
  assert.ok(view.cross && Math.abs(view.cross.net - 19.2) < 1e-9);
  assert.equal(view.cross?.grossPct, 0.25);
  assert.equal(view.cross?.opportunity, true);

  const tied = arbitrage(
    buildMatrix([
      book("moon", "Moon", [quote({ commodity: "water_ice", bestBid: 90, bestAsk: 100 })]),
      book("mars", "Mars", [quote({ commodity: "water_ice", bestBid: 90, bestAsk: 100 })]),
    ]),
    "water_ice",
    0,
  );
  assert.equal(tied.widest?.bodyId, "mars");
  assert.equal(tied.lowestAsk?.bodyId, "mars");
  assert.equal(tied.highestBid?.bodyId, "mars");

  const local = arbitrage(
    buildMatrix([book("earth", "Earth", [quote({ commodity: "water_ice", bestBid: 90, bestAsk: 100 })])]),
    "water_ice",
    0.01,
  );
  assert.equal(local.cross, null);
  assert.equal(local.sameBody, true);

  const feeEatsIt = arbitrage(
    buildMatrix([
      book("earth", "Earth", [quote({ commodity: "water_ice", bestBid: 100.5, bestAsk: 200 })]),
      book("moon", "Moon", [quote({ commodity: "water_ice", bestBid: 10, bestAsk: 100 })]),
    ]),
    "water_ice",
    0.01,
  );
  assert.equal(feeEatsIt.cross?.buyBodyId, "moon");
  assert.equal(feeEatsIt.cross?.sellBodyId, "earth");
  assert.ok(feeEatsIt.cross && feeEatsIt.cross.net < 0);
  assert.equal(feeEatsIt.cross?.opportunity, false);

  const flat = arbitrage(
    buildMatrix([
      book("earth", "Earth", [quote({ commodity: "water_ice", bestBid: 50, bestAsk: 100 })]),
      book("moon", "Moon", [quote({ commodity: "water_ice", bestBid: 100, bestAsk: 140 })]),
    ]),
    "water_ice",
    0,
  );
  assert.equal(flat.cross?.gross, 0);
  assert.equal(flat.cross?.opportunity, false);
  assert.equal(arbitrage(buildMatrix(markets), "electronics", 0.01).cross, null);
});

test("history sparklines and the trade tape keep time order", () => {
  const points = parseMarketHistory({
    points: [
      { simTime: 30, bodyId: "earth", commodity: "water_ice", midPrice: 90 },
      { simTime: 10, bodyId: "earth", commodity: "water_ice", midPrice: 80 },
      { simTime: 20, bodyId: "moon", commodity: "water_ice", midPrice: 70 },
      { simTime: 15, bodyId: "earth", commodity: "metal_ore", midPrice: 50 },
    ],
  });
  assert.ok(points);
  assert.deepEqual(sparklineValues(points ?? [], "earth", "water_ice"), [80, 90]);
  assert.deepEqual(historyPoints(points ?? [], "earth", "water_ice"), [
    { x: 10, y: 80 },
    { x: 30, y: 90 },
  ]);
  const indexed = indexHistory(points ?? []);
  assert.equal(indexed.size, 3);
  assert.deepEqual(
    commodityMids(points ?? [], "water_ice").map((row) => row.bodyId),
    ["earth", "moon"],
  );
  const trades: TradePrint[] = [
    { id: 1, simTime: 10, iso: null, message: "", bodyId: "earth", commodity: "water_ice", tons: 1, price: 80, notional: 80, fee: 0.8, buyerName: "A", sellerName: "B" },
    { id: 3, simTime: 30, iso: null, message: "", bodyId: "moon", commodity: "water_ice", tons: 2, price: null, notional: null, fee: null, buyerName: null, sellerName: null },
    { id: 2, simTime: 30, iso: null, message: "", bodyId: "earth", commodity: "water_ice", tons: 1, price: 95, notional: 95, fee: 1, buyerName: "C", sellerName: "D" },
    { id: 4, simTime: 40, iso: null, message: "", bodyId: "earth", commodity: "metal_ore", tons: 1, price: 60, notional: 60, fee: 0.6, buyerName: null, sellerName: null },
  ];
  assert.deepEqual(
    tradeTape(trades, "earth", "water_ice").map((trade) => trade.id),
    [2, 1],
  );
  assert.deepEqual(
    tradeTape(trades, null, "water_ice").map((trade) => trade.id),
    [3, 2, 1],
  );
  assert.deepEqual(tradeSeries(trades, null, "water_ice"), [
    { x: 10, y: 80 },
    { x: 30, y: 95 },
  ]);
  assert.deepEqual(tradeSeries(trades, "moon", "water_ice"), []);
});

test("markets and the briefing render a depot mark", () => {
  const badge = readFileSync(new URL("../src/kindBadge.tsx", import.meta.url), "utf8");
  const markets = readFileSync(new URL("../src/marketsPanel.tsx", import.meta.url), "utf8");
  const command = readFileSync(new URL("../src/command.tsx", import.meta.url), "utf8");
  assert.match(badge, /data-depot="true"/);
  assert.match(badge, />\s*Depot\s*</);
  assert.match(markets, /cell\.depot && <DepotMark \/>/);
  assert.match(command, /site\.depot \? <DepotMark \/> : null/);
});
