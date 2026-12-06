import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  COMMODITIES,
  EXCHANGE_ASK_FACTOR,
  EXCHANGE_BID_FACTOR,
  EXCHANGE_RICH_BID_FACTOR,
  EXCHANGE_SURPLUS_BID_FACTOR,
  EXCHANGE_SURPLUS_BID_SHARE,
  EXCHANGE_SURPLUS_STOCK_CAP,
  FEE,
  REFERENCE_PRICES,
  exchangePurseCap,
  exchangeTargetStock,
  exchangeWealthBidFactor,
  siteCapsFor,
  type Commodity,
} from "../src/content.js";
import { tons } from "../src/errors.js";
import { createApp, type AppContext } from "../src/http.js";

interface Level {
  qty: number;
  price: number;
  marketMaker: boolean;
  surplus: boolean;
}

interface CommodityBook {
  midPrice: number;
  targetStock: number;
  exchangeStock: number;
  bids: Level[];
  asks: Level[];
  depth: {
    bestBid: number | null;
    bestAsk: number | null;
    bidCount: number;
    surplusBidCount: number;
    surplusBidTons: number;
  };
}

interface MarketBook {
  localExchange: {
    active: boolean;
    purse: number;
    bidFactor: number;
    richBidFactor: number;
    surplusBidFactor: number;
    surplusBidShare: number;
    surplusStockCap: number;
  };
  commodities: Record<string, CommodityBook>;
}

const BODIES = ["ceres", "psyche", "vesta", "eros", "pallas", "bennu", "deimos"] as const;

let ctx: AppContext;
const books: Record<string, MarketBook> = {};
let overviewMarkets: Array<{ bodyId: string; localExchange: MarketBook["localExchange"] }> = [];

function capOf(bodyId: string): number {
  return exchangePurseCap(siteCapsFor(bodyId).sites);
}

function targetOf(bodyId: string, commodity: Commodity): number {
  return exchangeTargetStock(siteCapsFor(bodyId).sites, commodity, 1, 1);
}

function makerBids(book: MarketBook, commodity: string, surplus: boolean): Level[] {
  return book.commodities[commodity]!.bids.filter((level) => level.marketMaker && level.surplus === surplus);
}

function surplusBids(book: MarketBook): Array<{ commodity: string; level: Level }> {
  const rows: Array<{ commodity: string; level: Level }> = [];
  for (const commodity of COMMODITIES) {
    for (const level of makerBids(book, commodity, true)) rows.push({ commodity, level });
  }
  return rows;
}

function reserved(levels: Level[]): number {
  return levels.reduce((sum, level) => sum + level.qty * level.price * (1 + FEE), 0);
}

async function boot(): Promise<AppContext> {
  const dir = mkdtempSync(path.join(tmpdir(), "acs-rich-"));
  return createApp({ dbPath: path.join(dir, "acs.db"), tick: false, worldSeed: 111 });
}

function setTaste(bodyId: string): void {
  ctx.sim.db.prepare("UPDATE body_tastes SET taste = 1 WHERE body_id = ?").run(bodyId);
}

function setPurse(bodyId: string, credits: number): void {
  ctx.sim.db.prepare("UPDATE body_purses SET credits = ?, reserved_credits = 0 WHERE body_id = ?").run(credits, bodyId);
}

function setStock(bodyId: string, commodity: string, qty: number): void {
  ctx.sim.db.prepare("INSERT INTO body_stock (body_id, commodity, tons, reserved_tons) VALUES (?, ?, ?, 0)").run(bodyId, commodity, qty);
}

function openSite(bodyId: string): void {
  const corp = ctx.sim.db.prepare("SELECT id FROM corporations ORDER BY id LIMIT 1").get() as { id: string };
  ctx.sim.db
    .prepare(
      "INSERT INTO containers (id, kind, body_id, owner_corp_id, capacity_tons, warehouse_id, lease_id, ship_id) VALUES (?, 'warehouse_owner', ?, ?, 1, NULL, NULL, NULL)",
    )
    .run(`box_touch_${bodyId}`, bodyId, corp.id);
}

/** One commodity empty, the rest sitting on target, so scarcity has a single weight. */
function stockOneScarce(bodyId: string, scarce: Commodity): void {
  for (const commodity of COMMODITIES) {
    if (commodity === scarce) continue;
    setStock(bodyId, commodity, targetOf(bodyId, commodity));
  }
}

function stockAt(corpId: string, bodyId: string, goods: Record<string, number>): void {
  const boxId = `box_${corpId}_${bodyId}`;
  ctx.sim.db
    .prepare(
      "INSERT INTO containers (id, kind, body_id, owner_corp_id, capacity_tons, warehouse_id, lease_id, ship_id) VALUES (?, 'warehouse_owner', ?, ?, 5000, NULL, NULL, NULL)",
    )
    .run(boxId, bodyId, corpId);
  for (const [commodity, qty] of Object.entries(goods)) {
    ctx.sim.db
      .prepare("INSERT INTO lots (id, container_id, commodity, tons, reserved_tons) VALUES (?, ?, ?, ?, 0)")
      .run(`lot_${boxId}_${commodity}`, boxId, commodity, qty);
  }
}

async function register(name: string): Promise<{ token: string; id: string }> {
  const res = await ctx.app.inject({ method: "POST", url: "/api/corporations", payload: { name } });
  expect(res.statusCode, res.body).toBe(200);
  const body = res.json();
  return { token: body.token, id: body.corporation.id };
}

function auth(token: string) {
  return { authorization: `Bearer ${token}` };
}

describe("exchange wealth bid factor", () => {
  const siteCap = 4;
  const purseCap = exchangePurseCap(siteCap);

  it("stays at 0.9 while the purse is at or below the mint cap", () => {
    expect(exchangeWealthBidFactor(0, siteCap)).toBeCloseTo(EXCHANGE_BID_FACTOR, 8);
    expect(exchangeWealthBidFactor(purseCap, siteCap)).toBeCloseTo(0.9, 8);
    expect(exchangeWealthBidFactor(purseCap - 1, siteCap)).toBeCloseTo(0.9, 8);
    expect(exchangeWealthBidFactor(1_000_000, 0)).toBeCloseTo(0.9, 8);
  });

  it("ramps from 0.9 to 1.0 as the excess goes from nothing to one times the cap", () => {
    expect(exchangeWealthBidFactor(purseCap * 1.5, siteCap)).toBeCloseTo(0.95, 8);
    expect(exchangeWealthBidFactor(purseCap * 2, siteCap)).toBeCloseTo(EXCHANGE_RICH_BID_FACTOR, 8);
    expect(exchangeWealthBidFactor(purseCap * 3, siteCap)).toBeCloseTo(1, 8);
    expect(EXCHANGE_SURPLUS_BID_FACTOR).toBeLessThan(EXCHANGE_BID_FACTOR);
    expect(EXCHANGE_RICH_BID_FACTOR).toBeLessThan(EXCHANGE_ASK_FACTOR);
  });
});

describe("rich local exchange bids", () => {
  beforeAll(async () => {
    ctx = await boot();
    for (const bodyId of BODIES) setTaste(bodyId);
    stockOneScarce("ceres", "water_ice");
    stockOneScarce("psyche", "water_ice");
    stockOneScarce("vesta", "water_ice");
    stockOneScarce("eros", "water_ice");
    stockOneScarce("pallas", "water_ice");
    setStock("bennu", "metal_ore", targetOf("bennu", "metal_ore"));
    for (const commodity of COMMODITIES) setStock("deimos", commodity, targetOf("deimos", commodity) * 3);
    setPurse("ceres", capOf("ceres"));
    setPurse("psyche", 1000);
    setPurse("vesta", capOf("vesta") * 1.5);
    setPurse("eros", capOf("eros") * 2);
    setPurse("pallas", capOf("pallas") * 3);
    setPurse("bennu", capOf("bennu") * 2);
    setPurse("deimos", capOf("deimos") * 2);
    for (const bodyId of BODIES) openSite(bodyId);
    ctx.sim.advance(1);
    for (const bodyId of BODIES) {
      const res = await ctx.app.inject({ method: "GET", url: `/api/markets/${bodyId}` });
      expect(res.statusCode, res.body).toBe(200);
      books[bodyId] = res.json() as MarketBook;
    }
    const overview = await ctx.app.inject({ method: "GET", url: "/api/markets" });
    expect(overview.statusCode, overview.body).toBe(200);
    overviewMarkets = overview.json().markets;
  });

  afterAll(async () => {
    if (ctx) await ctx.close();
  });

  it("bids 0.9 times mid on scarce goods and posts no surplus bids at or below the cap", () => {
    for (const bodyId of ["ceres", "psyche"] as const) {
      const book = books[bodyId]!;
      expect(book.localExchange.purse).toBeLessThanOrEqual(capOf(bodyId) + 1e-6);
      expect(book.localExchange.bidFactor).toBeCloseTo(0.9, 8);
      const water = book.commodities.water_ice!;
      const scarce = makerBids(book, "water_ice", false);
      expect(scarce).toHaveLength(1);
      expect(scarce[0]!.price).toBeCloseTo(water.midPrice * 0.9, 4);
      expect(scarce[0]!.surplus).toBe(false);
      expect(makerBids(book, "water_ice", true)).toHaveLength(0);
      expect(surplusBids(book)).toHaveLength(0);
      for (const commodity of COMMODITIES) {
        expect(book.commodities[commodity]!.depth.surplusBidCount).toBe(0);
        expect(book.commodities[commodity]!.depth.surplusBidTons).toBe(0);
        if (commodity === "water_ice") continue;
        expect(book.commodities[commodity]!.bids.filter((level) => level.marketMaker)).toHaveLength(0);
      }
    }
  });

  it("bids 0.95 times mid at 1.5 times the cap and 1.0 times mid at twice the cap or more", () => {
    const vesta = books.vesta!;
    const eros = books.eros!;
    const pallas = books.pallas!;
    expect(vesta.localExchange.bidFactor).toBeCloseTo(0.95, 8);
    expect(makerBids(vesta, "water_ice", false)[0]!.price).toBeCloseTo(vesta.commodities.water_ice!.midPrice * 0.95, 4);
    expect(eros.localExchange.bidFactor).toBeCloseTo(1, 8);
    expect(makerBids(eros, "water_ice", false)[0]!.price).toBeCloseTo(eros.commodities.water_ice!.midPrice, 4);
    expect(pallas.localExchange.bidFactor).toBeCloseTo(1, 8);
    expect(makerBids(pallas, "water_ice", false)[0]!.price).toBeCloseTo(pallas.commodities.water_ice!.midPrice, 4);
    expect(pallas.localExchange.bidFactor).toBeLessThanOrEqual(EXCHANGE_RICH_BID_FACTOR + 1e-9);
  });

  it("posts 0.85 times mid surplus bids funded by half the excess, and a corporation can sell into them", async () => {
    const book = books.vesta!;
    const excess = book.localExchange.purse - capOf("vesta");
    expect(excess).toBeCloseTo(capOf("vesta") * 0.5, 4);
    const posted = surplusBids(book);
    expect(posted).toHaveLength(COMMODITIES.length - 1);
    expect(posted.some((row) => row.commodity === "water_ice")).toBe(false);
    for (const row of posted) {
      const mid = book.commodities[row.commodity]!.midPrice;
      expect(row.level.price).toBeCloseTo(mid * EXCHANGE_SURPLUS_BID_FACTOR, 4);
      const scarce = makerBids(book, "water_ice", false)[0]!;
      expect(row.level.price / mid).toBeLessThan(scarce.price / book.commodities.water_ice!.midPrice);
      expect(book.commodities[row.commodity]!.depth.surplusBidCount).toBe(1);
      expect(book.commodities[row.commodity]!.depth.surplusBidTons).toBeCloseTo(row.level.qty, 4);
    }
    const pool = excess * EXCHANGE_SURPLUS_BID_SHARE;
    expect(reserved(posted.map((row) => row.level))).toBeCloseTo(pool, 2);
    const waterReserve = reserved(makerBids(book, "water_ice", false));
    expect(waterReserve).toBeCloseTo(book.localExchange.purse - pool, 2);
    expect(waterReserve + reserved(posted.map((row) => row.level))).toBeLessThanOrEqual(book.localExchange.purse + 1e-4);

    const metal = posted.find((row) => row.commodity === "metal_ore")!;
    const qty = Math.min(1, metal.level.qty);
    expect(qty).toBeGreaterThan(0);
    const seller = await register("Vesta Surplus Seller");
    stockAt(seller.id, "vesta", { metal_ore: qty });
    const creditsBefore = (ctx.sim.db.prepare("SELECT credits AS n FROM corporations WHERE id = ?").get(seller.id) as { n: number }).n;
    const purseBefore = (ctx.sim.db.prepare("SELECT credits AS n FROM body_purses WHERE body_id = 'vesta'").get() as { n: number }).n;
    const stockBefore = (ctx.sim.db.prepare("SELECT tons AS n FROM body_stock WHERE body_id = 'vesta' AND commodity = 'metal_ore'").get() as { n: number }).n;
    const sold = await ctx.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: auth(seller.token),
      payload: { bodyId: "vesta", commodity: "metal_ore", side: "sell", quantity: qty, price: metal.level.price },
    });
    expect(sold.statusCode, sold.body).toBe(200);
    expect(sold.json().filled).toBeCloseTo(qty, 4);
    expect(sold.json().sellerReceived).toBeCloseTo(sold.json().notional, 4);
    const creditsAfter = (ctx.sim.db.prepare("SELECT credits AS n FROM corporations WHERE id = ?").get(seller.id) as { n: number }).n;
    expect(creditsAfter).toBeCloseTo(creditsBefore + sold.json().sellerReceived, 3);
    expect(creditsAfter).toBeGreaterThan(creditsBefore);
    const purseAfter = (ctx.sim.db.prepare("SELECT credits AS n FROM body_purses WHERE body_id = 'vesta'").get() as { n: number }).n;
    expect(purseAfter).toBeCloseTo(purseBefore - sold.json().notional - sold.json().fee, 3);
    const stockAfter = (ctx.sim.db.prepare("SELECT tons AS n FROM body_stock WHERE body_id = 'vesta' AND commodity = 'metal_ore'").get() as { n: number }).n;
    expect(stockAfter).toBeCloseTo(stockBefore + qty, 4);
  });

  it("never lets a surplus bid take local stock past twice the target", async () => {
    const book = books.bennu!;
    const target = book.commodities.metal_ore!.targetStock;
    expect(book.commodities.metal_ore!.exchangeStock).toBeCloseTo(target, 4);
    const posted = surplusBids(book);
    expect(posted).toHaveLength(1);
    expect(posted[0]!.commodity).toBe("metal_ore");
    const room = EXCHANGE_SURPLUS_STOCK_CAP * target - book.commodities.metal_ore!.exchangeStock;
    expect(posted[0]!.level.qty).toBeCloseTo(room, 4);
    expect(posted[0]!.level.qty).toBeLessThan(room + 1e-6);
    const halfExcess = (book.localExchange.purse - capOf("bennu")) * EXCHANGE_SURPLUS_BID_SHARE;
    expect(reserved([posted[0]!.level])).toBeLessThan(halfExcess);
    for (const commodity of COMMODITIES) {
      if (commodity === "metal_ore") continue;
      expect(makerBids(book, commodity, true)).toHaveLength(0);
    }

    const seller = await register("Bennu Cap Seller");
    stockAt(seller.id, "bennu", { metal_ore: posted[0]!.level.qty });
    const sold = await ctx.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: auth(seller.token),
      payload: { bodyId: "bennu", commodity: "metal_ore", side: "sell", quantity: posted[0]!.level.qty, price: posted[0]!.level.price },
    });
    expect(sold.statusCode, sold.body).toBe(200);
    expect(sold.json().filled).toBeCloseTo(posted[0]!.level.qty, 4);
    const stock = (ctx.sim.db.prepare("SELECT tons AS n FROM body_stock WHERE body_id = 'bennu' AND commodity = 'metal_ore'").get() as { n: number }).n;
    expect(stock).toBeCloseTo(EXCHANGE_SURPLUS_STOCK_CAP * target, 4);
    expect(stock).toBeLessThanOrEqual(EXCHANGE_SURPLUS_STOCK_CAP * target + 1e-6);
  });

  it("splits a rich purse in equal weights and posts no surplus bids when every commodity is at or above target", () => {
    const book = books.deimos!;
    expect(book.localExchange.bidFactor).toBeCloseTo(1, 8);
    expect(surplusBids(book)).toHaveLength(0);
    for (const commodity of COMMODITIES) {
      const bids = makerBids(book, commodity, false);
      expect(bids).toHaveLength(1);
      expect(bids[0]!.price).toBeCloseTo(book.commodities[commodity]!.midPrice * EXCHANGE_RICH_BID_FACTOR, 4);
      expect(bids[0]!.price).not.toBeCloseTo(book.commodities[commodity]!.midPrice * EXCHANGE_SURPLUS_BID_FACTOR, 2);
      expect(book.commodities[commodity]!.depth.surplusBidCount).toBe(0);
    }
  });

  it("never posts a bid at or above the ask", () => {
    for (const bodyId of BODIES) {
      const book = books[bodyId]!;
      for (const commodity of COMMODITIES) {
        const row = book.commodities[commodity]!;
        const askPrice = tons(row.midPrice * EXCHANGE_ASK_FACTOR);
        for (const bid of row.bids) {
          expect(bid.price).toBeLessThan(askPrice);
          if (row.asks.length > 0) {
            const bestAsk = Math.min(...row.asks.map((level) => level.price));
            expect(bid.price).toBeLessThan(bestAsk);
          }
        }
        if (row.depth.bestBid != null && row.depth.bestAsk != null) expect(row.depth.bestBid).toBeLessThan(row.depth.bestAsk);
      }
    }
    const crossed = ctx.sim.db
      .prepare(
        `SELECT body_id, commodity,
            MAX(CASE WHEN side = 'buy' THEN price END) AS bid,
            MIN(CASE WHEN side = 'sell' THEN price END) AS ask
         FROM orders WHERE status = 'open' AND body_id IN (${BODIES.map(() => "?").join(", ")})
         GROUP BY body_id, commodity`,
      )
      .all(...BODIES) as Array<{ body_id: string; commodity: string; bid: number | null; ask: number | null }>;
    for (const row of crossed) {
      if (row.bid != null && row.ask != null) expect(row.bid).toBeLessThan(row.ask);
    }
  });

  it("publishes the constants and the live per-body bid factor", async () => {
    const rules = await ctx.app.inject({ method: "GET", url: "/api/world/recipes" });
    expect(rules.json().localExchange).toMatchObject({
      bidFactor: EXCHANGE_BID_FACTOR,
      richBidFactor: EXCHANGE_RICH_BID_FACTOR,
      surplusBidFactor: EXCHANGE_SURPLUS_BID_FACTOR,
      surplusBidShare: EXCHANGE_SURPLUS_BID_SHARE,
      surplusStockCap: EXCHANGE_SURPLUS_STOCK_CAP,
    });
    expect(rules.json().localExchange.richBidFactor).toBe(1);
    expect(rules.json().localExchange.surplusBidFactor).toBe(0.85);
    expect(rules.json().localExchange.surplusBidShare).toBe(0.5);
    expect(rules.json().localExchange.surplusStockCap).toBe(2);
    expect(rules.json().localExchange.note).toMatch(/richBidFactor/);
    expect(rules.json().localExchange.note).toMatch(/surplusBidFactor/);
    expect(rules.json().localExchange.note).toMatch(/surplusBidShare/);
    expect(rules.json().localExchange.note).toMatch(/surplusStockCap/);
    const schema = await ctx.app.inject({ method: "GET", url: "/api/schema" });
    const recipes = schema.json().routes.find((route: { path: string }) => route.path === "/api/world/recipes");
    expect(recipes.exampleResponse.localExchange.richBidFactor).toBe(1);
    expect(recipes.exampleResponse.localExchange.surplusBidFactor).toBe(0.85);
    expect(recipes.exampleResponse.localExchange.surplusBidShare).toBe(0.5);
    expect(recipes.exampleResponse.localExchange.surplusStockCap).toBe(2);
    const marketRoute = schema.json().routes.find((route: { method: string; path: string }) => route.method === "GET" && route.path === "/api/markets/:bodyId");
    expect(marketRoute.exampleResponse.localExchange.bidFactor).toBe(0.9);
    expect(marketRoute.exampleResponse.commodities.water_ice.bids[0].surplus).toBe(true);
    expect(marketRoute.exampleResponse.commodities.water_ice.depth.surplusBidCount).toBe(1);
    const vesta = overviewMarkets.find((row) => row.bodyId === "vesta");
    const ceres = overviewMarkets.find((row) => row.bodyId === "ceres");
    expect(vesta.localExchange.bidFactor).toBeCloseTo(0.95, 8);
    expect(ceres.localExchange.bidFactor).toBeCloseTo(0.9, 8);
    expect(vesta.localExchange).toMatchObject({
      richBidFactor: 1,
      surplusBidFactor: 0.85,
      surplusBidShare: 0.5,
      surplusStockCap: 2,
    });
    expect(books.vesta!.localExchange.bidFactor).toBeCloseTo(vesta.localExchange.bidFactor, 8);
    expect(REFERENCE_PRICES.water_ice).toBe(80);
  });
});

describe("inactive local exchange with a rich purse", () => {
  it("stays empty, with no bids at all, across full days", async () => {
    const idle = await boot();
    try {
      const purseCap = capOf("eris");
      idle.sim.db.prepare("UPDATE body_tastes SET taste = 1 WHERE body_id = 'eris'").run();
      idle.sim.db.prepare("UPDATE body_purses SET credits = ?, reserved_credits = 0 WHERE body_id = 'eris'").run(purseCap * 3);
      for (const commodity of COMMODITIES) {
        idle.sim.db
          .prepare("INSERT INTO body_stock (body_id, commodity, tons, reserved_tons) VALUES ('eris', ?, ?, 0)")
          .run(commodity, targetOf("eris", commodity));
      }
      idle.sim.advance(3 * 86400);
      const market = await idle.app.inject({ method: "GET", url: "/api/markets/eris" });
      expect(market.json().localExchange.active).toBe(false);
      expect(market.json().localExchange.inactiveReason).toBe("no_sites_in_use");
      expect(market.json().localExchange.bidFactor).toBeCloseTo(1, 8);
      expect(market.json().localExchange.purse).toBeCloseTo(purseCap * 3, 4);
      for (const commodity of COMMODITIES) {
        const book = market.json().commodities[commodity];
        expect(book.bids).toEqual([]);
        expect(book.asks).toEqual([]);
        expect(book.depth.bidCount).toBe(0);
        expect(book.depth.askCount).toBe(0);
        expect(book.depth.surplusBidCount).toBe(0);
      }
      const reserved = idle.sim.db.prepare("SELECT reserved_credits AS n FROM body_purses WHERE body_id = 'eris'").get() as { n: number };
      expect(reserved.n).toBe(0);
      const orders = idle.sim.db.prepare("SELECT COUNT(*) AS n FROM orders WHERE body_id = 'eris' AND status = 'open'").get() as { n: number };
      expect(orders.n).toBe(0);
    } finally {
      await idle.close();
    }
  });
});
