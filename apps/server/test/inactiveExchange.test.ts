import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { COMMODITIES, FEE, REFERENCE_PRICES, type Commodity } from "../src/content.js";
import { createApp, type AppContext } from "../src/http.js";

const open: AppContext[] = [];

afterEach(async () => {
  while (open.length) {
    const ctx = open.pop();
    if (ctx) await ctx.close();
  }
});

async function boot(seed = 100): Promise<AppContext> {
  const dir = mkdtempSync(path.join(tmpdir(), "acs-idle-"));
  const ctx = await createApp({ dbPath: path.join(dir, "acs.db"), tick: false, worldSeed: seed });
  open.push(ctx);
  return ctx;
}

/** Same ~96 s steps the live server uses. The total is exact. */
function advanceLive(sim: { advance(dt: number): void }, seconds: number): void {
  const base = 96;
  let left = seconds;
  let i = 0;
  while (left > 1e-9) {
    const wobble = ((i % 7) - 3) * 6;
    const step = Math.min(left, Math.max(48, base + wobble));
    sim.advance(step);
    left -= step;
    i += 1;
  }
}

function auth(token: string) {
  return { authorization: `Bearer ${token}` };
}

async function register(ctx: AppContext, name: string): Promise<{ token: string; id: string }> {
  const res = await ctx.app.inject({ method: "POST", url: "/api/corporations", payload: { name } });
  expect(res.statusCode, res.body).toBe(200);
  const body = res.json();
  return { token: body.token, id: body.corporation.id };
}

function purseOf(ctx: AppContext, bodyId: string): { credits: number; reserved: number } {
  const row = ctx.sim.db.prepare("SELECT credits, reserved_credits AS reserved FROM body_purses WHERE body_id = ?").get(bodyId) as
    | { credits: number; reserved: number }
    | undefined;
  return row ?? { credits: 0, reserved: 0 };
}

function stockTons(ctx: AppContext, bodyId: string, commodity: string): { tons: number; reserved: number } {
  const row = ctx.sim.db.prepare("SELECT tons, reserved_tons AS reserved FROM body_stock WHERE body_id = ? AND commodity = ?").get(bodyId, commodity) as
    | { tons: number; reserved: number }
    | undefined;
  return row ?? { tons: 0, reserved: 0 };
}

function openOrders(ctx: AppContext, bodyId: string): number {
  return (ctx.sim.db.prepare("SELECT COUNT(*) AS n FROM orders WHERE body_id = ? AND status = 'open'").get(bodyId) as { n: number }).n;
}

function activityAbout(ctx: AppContext, bodyId: string): number {
  const name = bodyId.charAt(0).toUpperCase() + bodyId.slice(1);
  return (
    ctx.sim.db
      .prepare(
        `SELECT COUNT(*) AS n FROM events
         WHERE json_extract(payload_json, '$.bodyId') = ?
            OR message LIKE ?
            OR message LIKE ?`,
      )
      .get(bodyId, `%${name}%`, `% ${bodyId}%`) as { n: number }
  ).n;
}

function plantExchangeStock(ctx: AppContext, bodyId: string, tons: number): void {
  for (const commodity of COMMODITIES) {
    ctx.sim.db.prepare("INSERT INTO body_stock (body_id, commodity, tons, reserved_tons) VALUES (?, ?, ?, 0)").run(bodyId, commodity, tons);
  }
  ctx.sim.db.prepare("UPDATE body_purses SET credits = 500, reserved_credits = 0 WHERE body_id = ?").run(bodyId);
}

async function expectDormant(ctx: AppContext, bodyId: string): Promise<void> {
  const market = await ctx.app.inject({ method: "GET", url: `/api/markets/${bodyId}` });
  expect(market.statusCode, market.body).toBe(200);
  expect(market.json().localExchange.active).toBe(false);
  expect(market.json().localExchange.inactiveReason).toBe("no_sites_in_use");
  expect(market.json().localExchange.demandEvent).toBeNull();
  for (const commodity of COMMODITIES) {
    const book = market.json().commodities[commodity];
    expect(book.bids).toEqual([]);
    expect(book.asks).toEqual([]);
    expect(book.depth.bidCount).toBe(0);
    expect(book.depth.askCount).toBe(0);
    expect(book.midPrice).toBe(REFERENCE_PRICES[commodity]);
    expect(stockTons(ctx, bodyId, commodity)).toEqual({ tons: 40, reserved: 0 });
  }
  expect(openOrders(ctx, bodyId)).toBe(0);
  expect(purseOf(ctx, bodyId)).toEqual({ credits: 500, reserved: 0 });
  expect(ctx.sim.db.prepare("SELECT 1 AS n FROM demand_events WHERE body_id = ?").get(bodyId)).toBeUndefined();
  expect(activityAbout(ctx, bodyId)).toBe(0);
}

describe("inactive local exchange", () => {
  it("keeps an uninhabited book empty, with no exchange activity, across full days and live steps", async () => {
    const daily = await boot();
    const live = await boot();
    plantExchangeStock(daily, "eris", 40);
    plantExchangeStock(live, "eris", 40);
    await expectDormant(daily, "eris");

    for (let day = 0; day < 3; day++) daily.sim.advance(86400);
    advanceLive(live.sim, 3 * 86400);

    await expectDormant(daily, "eris");
    await expectDormant(live, "eris");
    const earth = await daily.app.inject({ method: "GET", url: "/api/markets/earth" });
    expect(earth.json().localExchange.active).toBe(true);
    expect(earth.json().localExchange.inactiveReason).toBeNull();
    const earthBids = earth.json().commodities.water_ice.depth.bidCount as number;
    const earthAsks = earth.json().commodities.water_ice.depth.askCount as number;
    expect(earthBids + earthAsks).toBeGreaterThan(0);
  }, 240_000);

  it("trades on a body that has a site in use", async () => {
    const ctx = await boot();
    const seller = await register(ctx, "Earth Stall");
    ctx.sim.advance(86400);
    const market = await ctx.app.inject({ method: "GET", url: "/api/markets/earth" });
    expect(market.json().localExchange.active).toBe(true);
    const commodity = COMMODITIES.find((name) =>
      (market.json().commodities[name].bids as Array<{ marketMaker: boolean }>).some((level) => level.marketMaker),
    );
    expect(commodity).toBeTruthy();
    const bid = (market.json().commodities[commodity as Commodity].bids as Array<{ marketMaker: boolean; qty: number; price: number }>).find(
      (level) => level.marketMaker,
    );
    expect(bid).toBeTruthy();
    const qty = Math.min(1, bid!.qty);
    ctx.sim.db
      .prepare(
        "INSERT INTO containers (id, kind, body_id, owner_corp_id, capacity_tons, warehouse_id, lease_id, ship_id) VALUES ('box_stall', 'warehouse_owner', 'earth', ?, 100, NULL, NULL, NULL)",
      )
      .run(seller.id);
    ctx.sim.db.prepare("INSERT INTO lots (id, container_id, commodity, tons, reserved_tons) VALUES ('lot_stall', 'box_stall', ?, ?, 0)").run(commodity, qty);
    const purseBefore = purseOf(ctx, "earth").credits;
    const sold = await ctx.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: auth(seller.token),
      payload: { bodyId: "earth", commodity, side: "sell", quantity: qty, price: bid!.price },
    });
    expect(sold.statusCode, sold.body).toBe(200);
    expect(sold.json().filled).toBeCloseTo(qty, 4);
    expect(sold.json().sellerReceived).toBeGreaterThan(0);
    expect(purseOf(ctx, "earth").credits).toBeLessThan(purseBefore);
  });

  it("cancels and refunds when the body becomes unused, then quotes again when a site is in use", async () => {
    const ctx = await boot();
    const corp = await register(ctx, "Ceres Camper");
    ctx.sim.db
      .prepare(
        "INSERT INTO containers (id, kind, body_id, owner_corp_id, capacity_tons, warehouse_id, lease_id, ship_id) VALUES ('box_camp', 'warehouse_owner', 'ceres', ?, 100, NULL, NULL, NULL)",
      )
      .run(corp.id);
    ctx.sim.db.prepare("INSERT INTO lots (id, container_id, commodity, tons, reserved_tons) VALUES ('lot_camp', 'box_camp', 'water_ice', 30, 0)").run();
    ctx.sim.db.prepare("UPDATE body_purses SET credits = 800, reserved_credits = 0 WHERE body_id = 'ceres'").run();
    ctx.sim.db.prepare("INSERT INTO body_stock (body_id, commodity, tons, reserved_tons) VALUES ('ceres', 'metal_ore', 15, 0)").run();

    const sell = await ctx.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: auth(corp.token),
      payload: { bodyId: "ceres", commodity: "water_ice", side: "sell", quantity: 5, price: 1_000_000 },
    });
    expect(sell.statusCode, sell.body).toBe(200);
    expect(sell.json().resting).toBeCloseTo(5, 4);
    const buy = await ctx.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: auth(corp.token),
      payload: { bodyId: "ceres", commodity: "water_ice", side: "buy", quantity: 1, price: 0.01 },
    });
    expect(buy.statusCode, buy.body).toBe(200);
    expect(buy.json().resting).toBeCloseTo(1, 4);
    const reserve = 1 * 0.01 * (1 + FEE);
    const corpRow = () =>
      ctx.sim.db.prepare("SELECT credits, reserved_credits FROM corporations WHERE id = ?").get(corp.id) as {
        credits: number;
        reserved_credits: number;
      };
    expect(corpRow().reserved_credits).toBeCloseTo(reserve, 4);
    const creditsBefore = corpRow().credits;

    ctx.sim.advance(100);
    expect(openOrders(ctx, "ceres")).toBeGreaterThan(2);
    const purseWhileUsed = purseOf(ctx, "ceres").credits;
    expect(ctx.sim.db.prepare("SELECT tons, reserved_tons FROM lots WHERE id = 'lot_camp'").get()).toMatchObject({ tons: 30, reserved_tons: 5 });

    ctx.sim.db.prepare("DELETE FROM containers WHERE id = 'box_camp'").run();
    ctx.sim.advance(100);

    expect(openOrders(ctx, "ceres")).toBe(0);
    expect(corpRow().reserved_credits).toBeCloseTo(0, 4);
    expect(corpRow().credits).toBeCloseTo(creditsBefore, 4);
    expect(ctx.sim.db.prepare("SELECT tons, reserved_tons FROM lots WHERE id = 'lot_camp'").get()).toEqual({ tons: 30, reserved_tons: 0 });
    expect(purseOf(ctx, "ceres").reserved).toBe(0);
    expect(purseOf(ctx, "ceres").credits).toBeCloseTo(purseWhileUsed, 4);
    expect(stockTons(ctx, "ceres", "metal_ore").reserved).toBe(0);
    expect(stockTons(ctx, "ceres", "metal_ore").tons).toBeCloseTo(15, 4);
    const closed = await ctx.app.inject({ method: "GET", url: "/api/markets/ceres" });
    expect(closed.json().localExchange.active).toBe(false);
    expect(closed.json().localExchange.inactiveReason).toBe("no_sites_in_use");
    const refused = await ctx.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: auth(corp.token),
      payload: { bodyId: "ceres", commodity: "water_ice", side: "buy", quantity: 1, price: 1 },
    });
    expect(refused.statusCode).toBe(400);
    expect(refused.json().error).toBe("exchange_inactive");

    ctx.sim.db
      .prepare(
        "INSERT INTO containers (id, kind, body_id, owner_corp_id, capacity_tons, warehouse_id, lease_id, ship_id) VALUES ('box_camp', 'warehouse_owner', 'ceres', ?, 100, NULL, NULL, NULL)",
      )
      .run(corp.id);
    ctx.sim.advance(100);
    const reopened = await ctx.app.inject({ method: "GET", url: "/api/markets/ceres" });
    expect(reopened.json().localExchange.active).toBe(true);
    expect(reopened.json().localExchange.inactiveReason).toBeNull();
    const quoted = COMMODITIES.some((commodity) => {
      const book = reopened.json().commodities[commodity];
      return book.depth.bidCount > 0 || book.depth.askCount > 0;
    });
    expect(quoted).toBe(true);
    expect(openOrders(ctx, "ceres")).toBeGreaterThan(0);
  });

  it("drops stale orders on an unused body when an existing database opens", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "acs-stale-"));
    const dbPath = path.join(dir, "acs.db");
    const first = await createApp({ dbPath, tick: false, worldSeed: 100 });
    const corp = await register(first, "Stale Book");
    const buyReserve = 10 * 20 * (1 + FEE);
    first.sim.db.prepare("UPDATE corporations SET reserved_credits = ? WHERE id = ?").run(buyReserve, corp.id);
    first.sim.db
      .prepare(
        "INSERT INTO orders (id, body_id, corp_id, commodity, side, qty_remaining, price, status, standing_id, created_sim_time, exchange) VALUES ('ord_stale_buy', 'eris', ?, 'water_ice', 'buy', 10, 20, 'open', NULL, ?, 0)",
      )
      .run(corp.id, first.sim.simTime);
    const askReserve = 1 * 10 * (1 + FEE);
    first.sim.db.prepare("UPDATE body_purses SET credits = 400, reserved_credits = ? WHERE body_id = 'eris'").run(askReserve);
    first.sim.db.prepare("INSERT INTO body_stock (body_id, commodity, tons, reserved_tons) VALUES ('eris', 'metal_ore', 12, 4)").run();
    first.sim.db
      .prepare(
        "INSERT INTO orders (id, body_id, corp_id, commodity, side, qty_remaining, price, status, standing_id, created_sim_time, exchange) VALUES ('ord_stale_ask', 'eris', NULL, 'metal_ore', 'sell', 4, 100, 'open', NULL, ?, 1)",
      )
      .run(first.sim.simTime);
    first.sim.db
      .prepare(
        "INSERT INTO orders (id, body_id, corp_id, commodity, side, qty_remaining, price, status, standing_id, created_sim_time, exchange) VALUES ('ord_stale_bid', 'eris', NULL, 'water_ice', 'buy', 1, 10, 'open', NULL, ?, 1)",
      )
      .run(first.sim.simTime);
    first.sim.db
      .prepare("INSERT INTO demand_events (body_id, commodity, kind, started_at, ends_at, days) VALUES ('eris', 'water_ice', 'shortage', ?, ?, 30)")
      .run(first.sim.simTime, first.sim.simTime + 30 * 86400);
    await first.close();

    const second = await createApp({ dbPath, tick: false, worldSeed: 100 });
    open.push(second);
    const reserved = second.sim.db.prepare("SELECT reserved_credits AS n FROM corporations WHERE id = ?").get(corp.id) as { n: number };
    expect(reserved.n).toBeCloseTo(0, 4);
    expect(second.sim.db.prepare("SELECT status, qty_remaining FROM orders WHERE id = 'ord_stale_buy'").get()).toEqual({
      status: "cancelled",
      qty_remaining: 0,
    });
    expect(second.sim.db.prepare("SELECT status FROM orders WHERE id = 'ord_stale_ask'").get()).toEqual({ status: "cancelled" });
    expect(stockTons(second, "eris", "metal_ore")).toEqual({ tons: 12, reserved: 0 });
    expect(purseOf(second, "eris")).toEqual({ credits: 400, reserved: 0 });
    expect(second.sim.db.prepare("SELECT 1 AS n FROM demand_events WHERE body_id = 'eris'").get()).toBeUndefined();
    const market = await second.app.inject({ method: "GET", url: "/api/markets/eris" });
    expect(market.json().localExchange.active).toBe(false);
    expect(market.json().commodities.water_ice.bids).toEqual([]);
    expect(market.json().commodities.metal_ore.asks).toEqual([]);
  });
});
