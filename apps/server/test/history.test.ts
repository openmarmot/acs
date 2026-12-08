import { mkdtempSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { COMMODITIES, FEE, REFERENCE_PRICES, exchangeBodyIds } from "../src/content.js";
import { createApp, type AppContext } from "../src/http.js";

const open: AppContext[] = [];

async function boot(): Promise<AppContext> {
  const dir = mkdtempSync(path.join(tmpdir(), "acs-hist-"));
  const ctx = await createApp({ dbPath: path.join(dir, "acs.db"), tick: false });
  open.push(ctx);
  return ctx;
}

afterEach(async () => {
  while (open.length) {
    const ctx = open.pop();
    if (ctx) await ctx.close();
  }
});

async function register(ctx: AppContext, name: string): Promise<{ token: string; id: string }> {
  const res = await ctx.app.inject({ method: "POST", url: "/api/corporations", payload: { name } });
  expect(res.statusCode, res.body).toBe(200);
  return { token: res.json().token as string, id: res.json().corporation.id as string };
}

function auth(token: string) {
  return { authorization: `Bearer ${token}` };
}

function stockAt(ctx: AppContext, corpId: string, bodyId: string, goods: Record<string, number>): void {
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

function distinctTimes(ctx: AppContext, table: "market_history" | "corp_history"): number[] {
  const rows = ctx.sim.db.prepare(`SELECT DISTINCT sim_time FROM ${table} ORDER BY sim_time`).all() as Array<{ sim_time: number }>;
  return rows.map((row) => row.sim_time);
}

function markedInventory(ctx: AppContext, corpId: string): number {
  const lots = ctx.sim.db
    .prepare(
      `SELECT c.body_id AS body_id, l.commodity AS commodity, SUM(l.tons) AS tons
       FROM lots l JOIN containers c ON c.id = l.container_id
       WHERE c.owner_corp_id = ?
       GROUP BY c.body_id, l.commodity`,
    )
    .all(corpId) as Array<{ body_id: string; commodity: string; tons: number }>;
  let value = 0;
  for (const lot of lots) {
    const mid = ctx.sim.db.prepare("SELECT mid_price FROM body_mids WHERE body_id = ? AND commodity = ?").get(lot.body_id, lot.commodity) as
      | { mid_price: number }
      | undefined;
    const price = mid && Number.isFinite(mid.mid_price) ? mid.mid_price : (REFERENCE_PRICES[lot.commodity as keyof typeof REFERENCE_PRICES] ?? 0);
    value += lot.tons * price;
  }
  return value;
}

describe("market aggregate, trades, and daily history", () => {
  it("returns every exchange in one call and leaves the single-body book unchanged", async () => {
    const ctx = await boot();
    const allMarkets = await ctx.app.inject({ method: "GET", url: "/api/markets" });
    expect(allMarkets.statusCode, allMarkets.body).toBe(200);
    const body = allMarkets.json();
    expect(body.simTime).toBe(ctx.sim.simTime);
    expect(body.fee).toBe(FEE);
    const ids = exchangeBodyIds();
    expect(ids).toHaveLength(29);
    expect(ids).toContain("earth_l5");
    expect(body.markets.map((market: { bodyId: string }) => market.bodyId)).toEqual(ids);
    const earth = body.markets.find((market: { bodyId: string }) => market.bodyId === "earth");
    expect(earth.name).toBe("Earth");
    expect(earth.localExchange.name).toBe("Local Exchange");
    expect(earth.localExchange.active).toBe(true);
    expect(earth.commodities.map((row: { commodity: string }) => row.commodity)).toEqual([...COMMODITIES]);
    const one = await ctx.app.inject({ method: "GET", url: "/api/markets/earth" });
    expect(one.statusCode).toBe(200);
    expect(Array.isArray(one.json().commodities)).toBe(false);
    const ice = earth.commodities.find((row: { commodity: string }) => row.commodity === "water_ice");
    const single = one.json().commodities.water_ice;
    expect(ice.referencePrice).toBe(REFERENCE_PRICES.water_ice);
    expect(ice.midPrice).toBe(single.midPrice);
    expect(ice.exchangeStock).toBe(single.exchangeStock);
    expect(ice.bestBid).toBe(single.depth.bestBid);
    expect(ice.bestAsk).toBe(single.depth.bestAsk);
    expect(ice.bidDepth).toBe(single.depth.totalBidTons);
    expect(ice.askDepth).toBe(single.depth.totalAskTons);
    expect(earth.localExchange.purse).toBe(one.json().localExchange.purse);
    expect(earth.localExchange.active).toBe(one.json().localExchange.active);
    if (ice.bestBid == null || ice.bestAsk == null) expect(ice.spread).toBeNull();
    else expect(ice.spread).toBeCloseTo(ice.bestAsk - ice.bestBid, 6);

    const schema = await ctx.app.inject({ method: "GET", url: "/api/schema" });
    const routes = schema.json().routes as Array<{ method: string; path: string; authRequired: boolean }>;
    for (const pathName of ["/api/markets", "/api/trades", "/api/history/markets", "/api/history/corporations"]) {
      const route = routes.find((row) => row.method === "GET" && row.path === pathName);
      expect(route, pathName).toBeTruthy();
      expect(route?.authRequired).toBe(false);
    }
  });

  it("lists public trades newest first and ignores other events", async () => {
    const ctx = await boot();
    const seller = await register(ctx, "Tape Seller");
    const buyer = await register(ctx, "Tape Buyer");
    stockAt(ctx, seller.id, "earth", { water_ice: 5 });
    stockAt(ctx, buyer.id, "earth", { metal_ore: 1 });
    ctx.sim.db
      .prepare(
        "INSERT INTO events (sim_time, type, corp_id, public, message, payload_json, participants_json) VALUES (?, 'trade', ?, 0, 'private fill', ?, ?)",
      )
      .run(ctx.sim.simTime - 50, seller.id, JSON.stringify({ bodyId: "earth", commodity: "water_ice", buyerId: buyer.id, sellerId: seller.id }), JSON.stringify([seller.id]));
    ctx.sim.db
      .prepare(
        "INSERT INTO events (sim_time, type, corp_id, public, message, payload_json, participants_json) VALUES (?, 'launch', ?, 1, 'not a trade', '{}', ?)",
      )
      .run(ctx.sim.simTime - 40, seller.id, JSON.stringify([seller.id]));
    ctx.sim.db
      .prepare(
        "INSERT INTO events (sim_time, type, corp_id, public, message, payload_json, participants_json) VALUES (?, 'trade', ?, 1, 'older mars fill', ?, ?)",
      )
      .run(
        ctx.sim.simTime - 30,
        seller.id,
        JSON.stringify({
          bodyId: "mars",
          commodity: "metal_ore",
          tons: 1,
          price: 10,
          notional: 10,
          fee: 0.1,
          buyerId: buyer.id,
          sellerId: seller.id,
          buyerName: "Tape Buyer",
          sellerName: "Tape Seller",
        }),
        JSON.stringify([buyer.id, seller.id]),
      );
    const sold = await ctx.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: auth(seller.token),
      payload: { bodyId: "earth", commodity: "water_ice", side: "sell", quantity: 2, price: 50 },
    });
    expect(sold.statusCode, sold.body).toBe(200);
    const bought = await ctx.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: auth(buyer.token),
      payload: { bodyId: "earth", commodity: "water_ice", side: "buy", quantity: 2, price: 50 },
    });
    expect(bought.statusCode, bought.body).toBe(200);

    const trades = await ctx.app.inject({ method: "GET", url: "/api/trades" });
    expect(trades.statusCode, trades.body).toBe(200);
    const rows = trades.json().trades as Array<{ bodyId: string; commodity: string; buyerId: string; sellerId: string; tons: number; price: number; simTime: number }>;
    expect(rows.map((row) => row.message).some((message) => message === "private fill" || message === "not a trade")).toBe(false);
    expect(rows.some((row) => row.bodyId === "mars")).toBe(true);
    expect(rows[0]?.bodyId).toBe("earth");
    expect(rows[0]?.commodity).toBe("water_ice");
    expect(rows[0]?.buyerId).toBe(buyer.id);
    expect(rows[0]?.sellerId).toBe(seller.id);
    expect(rows[0]?.tons).toBeCloseTo(2, 4);
    expect(rows[0]?.price).toBeCloseTo(50, 4);
    for (let i = 1; i < rows.length; i++) expect(rows[i - 1]!.simTime).toBeGreaterThanOrEqual(rows[i]!.simTime);

    const filtered = await ctx.app.inject({
      method: "GET",
      url: `/api/trades?bodyId=earth&commodity=water_ice&corpId=${encodeURIComponent(seller.id)}&limit=10`,
    });
    expect(filtered.statusCode, filtered.body).toBe(200);
    expect(filtered.json().trades).toHaveLength(1);
    expect(filtered.json().trades[0].sellerId).toBe(seller.id);
    const buyerSide = await ctx.app.inject({ method: "GET", url: `/api/trades?corpId=${encodeURIComponent(buyer.id)}&commodity=water_ice` });
    expect(buyerSide.json().trades[0].buyerId).toBe(buyer.id);
    const later = await ctx.app.inject({ method: "GET", url: `/api/trades?since=${rows[0]!.simTime}` });
    expect(later.json().trades.every((row: { simTime: number }) => row.simTime >= rows[0]!.simTime)).toBe(true);
    expect(later.json().trades.some((row: { bodyId: string }) => row.bodyId === "mars")).toBe(false);

    expect((await ctx.app.inject({ method: "GET", url: "/api/trades?limit=501" })).statusCode).toBe(400);
    expect((await ctx.app.inject({ method: "GET", url: "/api/trades?limit=0" })).statusCode).toBe(400);
    expect((await ctx.app.inject({ method: "GET", url: "/api/trades?since=-1" })).statusCode).toBe(400);
    expect((await ctx.app.inject({ method: "GET", url: "/api/trades?bodyId=nope" })).statusCode).toBe(400);
    expect((await ctx.app.inject({ method: "GET", url: "/api/trades?corpId=corp_missing" })).statusCode).toBe(404);
    const index = ctx.sim.db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_events_type_time'").get() as { name: string };
    expect(index.name).toBe("idx_events_type_time");
  });

  it("samples market and corporation history once per sim day and prunes a year", async () => {
    const ctx = await boot();
    const terra = ctx.sim.db.prepare("SELECT id, credits FROM corporations WHERE name = 'Terra Directorate'").get() as { id: string; credits: number };
    const baseline = ctx.sim.db.prepare("SELECT credits, net_worth, population, ships, facilities, warehouses FROM corp_history WHERE corp_id = ?").get(terra.id) as {
      credits: number;
      net_worth: number;
      population: number;
      ships: number;
      facilities: number;
      warehouses: number;
    };
    expect(baseline.credits).toBeCloseTo(terra.credits, 4);
    expect(baseline.net_worth).toBeCloseTo(terra.credits + markedInventory(ctx, terra.id), 3);
    expect(baseline.net_worth).toBeGreaterThan(baseline.credits);
    expect(baseline.ships).toBeGreaterThan(0);
    expect(baseline.facilities).toBeGreaterThan(0);
    expect(baseline.warehouses).toBeGreaterThan(0);
    expect(distinctTimes(ctx, "market_history")).toHaveLength(1);
    const marketCount = (ctx.sim.db.prepare("SELECT COUNT(*) AS n FROM market_history").get() as { n: number }).n;
    expect(marketCount).toBe(exchangeBodyIds().length * COMMODITIES.length);

    const start = ctx.sim.simTime;
    const day = Math.floor(start / 86400);
    const toNext = (day + 1) * 86400 - start + 5;
    expect(toNext).toBeGreaterThan(10);
    expect(toNext).toBeLessThan(86400);
    ctx.sim.advance(toNext / 2);
    expect(distinctTimes(ctx, "market_history")).toHaveLength(1);

    const corp = await register(ctx, "Marked Lots");
    ctx.sim.db.prepare("UPDATE body_mids SET mid_price = ? WHERE body_id = 'earth' AND commodity = 'electronics'").run(123.25);
    stockAt(ctx, corp.id, "earth", { electronics: 4 });
    ctx.sim.db.prepare("DELETE FROM body_mids WHERE body_id = 'ceres' AND commodity = 'rare_minerals'").run();
    stockAt(ctx, corp.id, "ceres", { rare_minerals: 2 });
    const ancient = start - 400 * 86400;
    const recent = start - 10 * 86400;
    ctx.sim.db
      .prepare("INSERT INTO market_history (sim_time, body_id, commodity, mid_price, exchange_stock, purse_credits) VALUES (?, 'earth', 'water_ice', 1, 1, 1)")
      .run(ancient);
    ctx.sim.db
      .prepare("INSERT INTO market_history (sim_time, body_id, commodity, mid_price, exchange_stock, purse_credits) VALUES (?, 'earth', 'water_ice', 2, 2, 2)")
      .run(recent);
    ctx.sim.db
      .prepare(
        "INSERT INTO corp_history (sim_time, corp_id, credits, net_worth, population, ships, facilities, warehouses) VALUES (?, ?, 1, 1, 0, 0, 0, 0)",
      )
      .run(ancient, terra.id);

    ctx.sim.advance(toNext / 2 + 1);
    expect(distinctTimes(ctx, "market_history").length).toBeGreaterThanOrEqual(2);
    expect(
      (ctx.sim.db.prepare("SELECT COUNT(*) AS n FROM market_history WHERE sim_time = ?").get(ancient) as { n: number }).n,
    ).toBe(0);
    expect((ctx.sim.db.prepare("SELECT COUNT(*) AS n FROM corp_history WHERE sim_time = ?").get(ancient) as { n: number }).n).toBe(0);
    expect((ctx.sim.db.prepare("SELECT mid_price FROM market_history WHERE sim_time = ? AND body_id = 'earth' AND commodity = 'water_ice'").get(recent) as { mid_price: number }).mid_price).toBe(2);

    const point = ctx.sim.db
      .prepare("SELECT credits, net_worth, population, ships, facilities, warehouses FROM corp_history WHERE corp_id = ? ORDER BY sim_time DESC LIMIT 1")
      .get(corp.id) as { credits: number; net_worth: number; population: number; ships: number; facilities: number; warehouses: number };
    const credits = (ctx.sim.db.prepare("SELECT credits FROM corporations WHERE id = ?").get(corp.id) as { credits: number }).credits;
    expect(point.credits).toBeCloseTo(credits, 4);
    expect(point.net_worth).toBeCloseTo(credits + 4 * 123.25 + 2 * REFERENCE_PRICES.rare_minerals, 3);
    expect(point.population).toBe(0);
    expect(point.ships).toBe(0);
    expect(point.facilities).toBe(0);
    expect(point.warehouses).toBe(0);

    const markets = await ctx.app.inject({ method: "GET", url: "/api/history/markets?bodyId=earth&commodity=water_ice&limit=10" });
    expect(markets.statusCode, markets.body).toBe(200);
    const marketPoints = markets.json().points as Array<{ simTime: number; commodity: string; bodyId: string; midPrice: number }>;
    expect(marketPoints.length).toBeGreaterThanOrEqual(2);
    expect(marketPoints.every((row) => row.bodyId === "earth" && row.commodity === "water_ice")).toBe(true);
    for (let i = 1; i < marketPoints.length; i++) expect(marketPoints[i]!.simTime).toBeGreaterThanOrEqual(marketPoints[i - 1]!.simTime);
    const newest = marketPoints[marketPoints.length - 1]!.simTime;
    const since = await ctx.app.inject({ method: "GET", url: `/api/history/markets?bodyId=earth&commodity=water_ice&since=${newest}` });
    expect(since.json().points.every((row: { simTime: number }) => row.simTime >= newest)).toBe(true);

    const corps = await ctx.app.inject({ method: "GET", url: `/api/history/corporations?corpId=${encodeURIComponent(corp.id)}` });
    expect(corps.statusCode, corps.body).toBe(200);
    expect(corps.json().points.at(-1).netWorth).toBeCloseTo(point.net_worth, 3);
    expect(corps.json().points.at(-1).name).toBe("Marked Lots");
    expect((await ctx.app.inject({ method: "GET", url: "/api/history/markets?limit=5001" })).statusCode).toBe(400);
    expect((await ctx.app.inject({ method: "GET", url: "/api/history/markets?commodity=not_a_thing" })).statusCode).toBe(400);
    expect((await ctx.app.inject({ method: "GET", url: "/api/history/corporations?corpId=corp_missing" })).statusCode).toBe(404);
  });

  it("opens a pre-migration database in place and keeps every existing row", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "acs-old-"));
    const dbPath = path.join(dir, "acs.db");
    const simTime = 900_000_123.5;
    const db = new DatabaseSync(dbPath);
    db.exec(`
      CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      INSERT INTO meta (key, value) VALUES ('seeded', '1');
      CREATE TABLE clock (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        sim_time REAL NOT NULL,
        speed REAL NOT NULL,
        paused INTEGER NOT NULL
      );
      INSERT INTO clock (id, sim_time, speed, paused) VALUES (1, ${simTime}, 17, 1);
      CREATE TABLE corporations (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        token_hash TEXT NOT NULL UNIQUE,
        token TEXT,
        credits REAL NOT NULL,
        reserved_credits REAL NOT NULL DEFAULT 0,
        unpaid_fees REAL NOT NULL DEFAULT 0,
        legacy INTEGER NOT NULL DEFAULT 0,
        created_sim_time REAL NOT NULL,
        last_active_ms INTEGER,
        color TEXT
      );
      INSERT INTO corporations (id, name, token_hash, token, credits, reserved_credits, unpaid_fees, legacy, created_sim_time, last_active_ms, color)
      VALUES ('corp_old', 'Old Hands', 'hash_old_hands', 'acs_oldtoken', 424242, 15, 0, 0, ${simTime}, NULL, '#123456');
      CREATE TABLE events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        sim_time REAL NOT NULL,
        type TEXT NOT NULL,
        corp_id TEXT,
        public INTEGER NOT NULL,
        message TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        participants_json TEXT NOT NULL DEFAULT '[]',
        event_key TEXT,
        count INTEGER NOT NULL DEFAULT 1,
        first_seen REAL,
        last_seen REAL,
        severity TEXT NOT NULL DEFAULT 'info',
        open INTEGER NOT NULL DEFAULT 0
      );
      INSERT INTO events (sim_time, type, corp_id, public, message, payload_json)
      VALUES (${simTime}, 'trade', 'corp_old', 1, 'Old Hands bought 1 t of water_ice from Luna Compact at earth.',
        '{"bodyId":"earth","commodity":"water_ice","tons":1,"price":80,"notional":80,"fee":0.8,"buyerId":"corp_old","sellerId":"corp_luna","buyerName":"Old Hands","sellerName":"Luna Compact"}');
      CREATE TABLE containers (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        body_id TEXT NOT NULL,
        owner_corp_id TEXT NOT NULL,
        capacity_tons REAL NOT NULL,
        warehouse_id TEXT,
        lease_id TEXT,
        ship_id TEXT
      );
      INSERT INTO containers (id, kind, body_id, owner_corp_id, capacity_tons, warehouse_id, lease_id, ship_id)
      VALUES ('box_old', 'warehouse_owner', 'ceres', 'corp_old', 100, NULL, NULL, NULL);
      CREATE TABLE lots (
        id TEXT PRIMARY KEY,
        container_id TEXT NOT NULL,
        commodity TEXT NOT NULL,
        tons REAL NOT NULL,
        reserved_tons REAL NOT NULL DEFAULT 0,
        UNIQUE(container_id, commodity)
      );
      INSERT INTO lots (id, container_id, commodity, tons, reserved_tons) VALUES ('lot_old', 'box_old', 'electronics', 2, 0.25);
    `);
    db.close();

    const ctx = await createApp({ dbPath, tick: false });
    open.push(ctx);
    const corp = ctx.sim.db.prepare("SELECT name, credits, reserved_credits, color, token FROM corporations WHERE id = 'corp_old'").get() as {
      name: string;
      credits: number;
      reserved_credits: number;
      color: string;
      token: string;
    };
    expect(corp).toEqual({ name: "Old Hands", credits: 424242, reserved_credits: 15, color: "#123456", token: "acs_oldtoken" });
    expect((ctx.sim.db.prepare("SELECT COUNT(*) AS n FROM corporations").get() as { n: number }).n).toBe(1);
    const lot = ctx.sim.db.prepare("SELECT tons, reserved_tons FROM lots WHERE id = 'lot_old'").get() as { tons: number; reserved_tons: number };
    expect(lot).toEqual({ tons: 2, reserved_tons: 0.25 });
    const event = ctx.sim.db.prepare("SELECT message, public FROM events WHERE type = 'trade'").get() as { message: string; public: number };
    expect(event.message).toContain("Old Hands bought 1 t");
    expect(event.public).toBe(1);
    expect(ctx.sim.simTime).toBe(simTime);
    expect(ctx.sim.speed).toBe(17);
    expect(ctx.sim.paused).toBe(true);
    expect((ctx.sim.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'market_history'").get() as { name: string }).name).toBe("market_history");
    expect((ctx.sim.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'corp_history'").get() as { name: string }).name).toBe("corp_history");
    expect((ctx.sim.db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_events_type_time'").get() as { name: string }).name).toBe("idx_events_type_time");
    const worth = ctx.sim.db.prepare("SELECT credits, net_worth FROM corp_history WHERE corp_id = 'corp_old'").get() as { credits: number; net_worth: number };
    expect(worth.credits).toBe(424242);
    expect(worth.net_worth).toBeCloseTo(424242 + 2 * REFERENCE_PRICES.electronics, 4);

    const markets = await ctx.app.inject({ method: "GET", url: "/api/markets" });
    expect(markets.statusCode, markets.body).toBe(200);
    expect(markets.json().markets).toHaveLength(29);
    const frontier = (markets.json().markets as Array<{ bodyId: string; localExchange: { active: boolean; inactiveReason: string | null; purse: number } }>).filter(
      (market) => market.bodyId === "bennu" || market.bodyId === "eros" || market.bodyId === "hektor" || market.bodyId === "chariklo" || market.bodyId === "eris",
    );
    expect(frontier.map((market) => market.bodyId).sort()).toEqual(["bennu", "chariklo", "eris", "eros", "hektor"]);
    expect(
      frontier.every(
        (market) =>
          market.localExchange.active === false &&
          market.localExchange.inactiveReason === "no_sites_in_use" &&
          market.localExchange.purse === 0,
      ),
    ).toBe(true);
    const trades = await ctx.app.inject({ method: "GET", url: "/api/trades?corpId=corp_old" });
    expect(trades.statusCode, trades.body).toBe(200);
    expect(trades.json().trades).toHaveLength(1);
    expect(trades.json().trades[0].buyerName).toBe("Old Hands");
    const after = ctx.sim.db.prepare("SELECT credits FROM corporations WHERE id = 'corp_old'").get() as { credits: number };
    expect(after.credits).toBe(424242);
    expect((ctx.sim.db.prepare("SELECT tons FROM lots WHERE id = 'lot_old'").get() as { tons: number }).tons).toBe(2);
  });
});
