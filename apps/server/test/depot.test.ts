import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  COMMODITIES,
  EXCHANGE_DEPOT_BODIES,
  EXCHANGE_DEPOT_COMMODITIES,
  EXCHANGE_IMPORT_FRACTION_DEPOT,
  EXCHANGE_IMPORT_LINE,
  SHIP_CLASSES,
  exchangeDailyConsumption,
  exchangeTargetStock,
  isDepotBody,
  isDepotCommodity,
  siteCapsFor,
  type Commodity,
} from "../src/content.js";
import { tons } from "../src/errors.js";
import { createApp, type AppContext } from "../src/http.js";

const open: AppContext[] = [];

afterEach(async () => {
  while (open.length) {
    const ctx = open.pop();
    if (ctx) await ctx.close();
  }
});

async function boot(seed = 128): Promise<AppContext> {
  const dir = mkdtempSync(path.join(tmpdir(), "acs-depot-"));
  const ctx = await createApp({ dbPath: path.join(dir, "acs.db"), tick: false, worldSeed: seed });
  open.push(ctx);
  return ctx;
}

function auth(token: string) {
  return { authorization: `Bearer ${token}` };
}

function exchangeTons(ctx: AppContext, bodyId: string, commodity: string): number {
  const row = ctx.sim.db.prepare("SELECT tons AS n FROM body_stock WHERE body_id = ? AND commodity = ?").get(bodyId, commodity) as { n: number } | undefined;
  return row?.n ?? 0;
}

function tasteOf(ctx: AppContext, bodyId: string, commodity: string): number {
  const row = ctx.sim.db.prepare("SELECT taste AS n FROM body_tastes WHERE body_id = ? AND commodity = ?").get(bodyId, commodity) as { n: number };
  return row.n;
}

function openingTarget(ctx: AppContext, bodyId: string, commodity: Commodity): number {
  return tons(exchangeTargetStock(siteCapsFor(bodyId).sites, commodity, tasteOf(ctx, bodyId, commodity), 1));
}

function setExchangeStock(ctx: AppContext, bodyId: string, commodity: string, qty: number): void {
  ctx.sim.db.prepare("DELETE FROM body_stock WHERE body_id = ? AND commodity = ?").run(bodyId, commodity);
  if (qty > 0) {
    ctx.sim.db.prepare("INSERT INTO body_stock (body_id, commodity, tons, reserved_tons) VALUES (?, ?, ?, 0)").run(bodyId, commodity, qty);
  }
}

/** Hold the event slot so a random shortage cannot move the commodity under test. */
function holdEvent(ctx: AppContext, bodyId: string, days: number): void {
  ctx.sim.db.prepare("DELETE FROM demand_events WHERE body_id = ?").run(bodyId);
  ctx.sim.db
    .prepare("INSERT INTO demand_events (body_id, commodity, kind, started_at, ends_at, days) VALUES (?, 'luxury_goods', 'glut', ?, ?, ?)")
    .run(bodyId, ctx.sim.simTime, ctx.sim.simTime + days * 86400, days);
}

function listSell(ctx: AppContext, corpId: string, bodyId: string, commodity: string, qty: number): void {
  ctx.sim.db
    .prepare(
      "INSERT INTO orders (id, body_id, corp_id, commodity, side, qty_remaining, price, status, standing_id, created_sim_time, exchange) VALUES (?, ?, ?, ?, 'sell', ?, 1000000, 'open', NULL, ?, 0)",
    )
    .run(`ord_list_${bodyId}_${commodity}_${qty}`, bodyId, corpId, commodity, qty, ctx.sim.simTime);
}

describe("Earth-Moon L5 depot", () => {
  it("seeds L5 at target for propellant, life support, and parts, and no other opening stock", async () => {
    const ctx = await boot();
    expect(isDepotBody("earth_l5")).toBe(true);
    expect(isDepotBody("earth")).toBe(false);
    expect(isDepotBody("moon")).toBe(false);
    expect(EXCHANGE_DEPOT_BODIES).toEqual(["earth_l5"]);
    expect(EXCHANGE_DEPOT_COMMODITIES).toEqual(["propellant", "life_support", "machinery_parts"]);
    expect(ctx.sim.db.prepare("SELECT value FROM meta WHERE key = 'exchange_depot_stock'").get()).toEqual({ value: "1" });

    const market = await ctx.app.inject({ method: "GET", url: "/api/markets/earth_l5" });
    expect(market.statusCode, market.body).toBe(200);
    expect(market.json().depot).toBe(true);
    expect(market.json().localExchange.active).toBe(true);
    for (const commodity of COMMODITIES) {
      const row = market.json().commodities[commodity] as {
        exchangeStock: number;
        targetStock: number;
        depth: { askCount: number; totalAskTons: number };
      };
      if (isDepotCommodity(commodity)) {
        expect(row.exchangeStock).toBeGreaterThan(0);
        expect(row.exchangeStock).toBeCloseTo(row.targetStock, 4);
        expect(row.exchangeStock).toBeCloseTo(openingTarget(ctx, "earth_l5", commodity), 4);
        expect(row.depth.askCount).toBeGreaterThan(0);
        expect(row.depth.totalAskTons).toBeCloseTo(row.exchangeStock, 4);
      } else {
        expect(row.exchangeStock).toBe(0);
        expect(row.depth.askCount).toBe(0);
      }
    }

    const earth = await ctx.app.inject({ method: "GET", url: "/api/markets/earth" });
    expect(earth.json().depot).toBe(false);
    const overview = await ctx.app.inject({ method: "GET", url: "/api/markets" });
    const rows = overview.json().markets as Array<{ bodyId: string; depot: boolean }>;
    expect(rows.find((row) => row.bodyId === "earth_l5")?.depot).toBe(true);
    expect(rows.filter((row) => row.depot).map((row) => row.bodyId)).toEqual(["earth_l5"]);

    const rules = await ctx.app.inject({ method: "GET", url: "/api/world/recipes" });
    expect(rules.json().localExchange).toMatchObject({
      importFractionDepot: EXCHANGE_IMPORT_FRACTION_DEPOT,
      depotBodies: ["earth_l5"],
      depotCommodities: ["propellant", "life_support", "machinery_parts"],
    });
    const schema = await ctx.app.inject({ method: "GET", url: "/api/schema" });
    const recipes = schema.json().routes.find((route: { path: string }) => route.path === "/api/world/recipes");
    expect(recipes.exampleResponse.localExchange.importFractionDepot).toBe(EXCHANGE_IMPORT_FRACTION_DEPOT);
    expect(recipes.exampleResponse.localExchange.depotBodies).toEqual(["earth_l5"]);
    const play = await ctx.app.inject({ method: "GET", url: "/play.md" });
    expect(play.body).toContain("importFractionDepot");
    expect(play.body).toContain("`earth_l5`");
  });

  it("refills a depot commodity at 2% of target per day after listed stock is under half, and leaves other goods alone", async () => {
    const ctx = await boot();
    ctx.sim.db.prepare("UPDATE body_tastes SET taste = 1 WHERE body_id = 'earth_l5'").run();
    holdEvent(ctx, "earth_l5", 5);
    const corp = ctx.sim.db.prepare("SELECT id FROM corporations LIMIT 1").get() as { id: string };
    const piled = 10;
    for (const commodity of EXCHANGE_DEPOT_COMMODITIES) setExchangeStock(ctx, "earth_l5", commodity, piled);
    setExchangeStock(ctx, "earth_l5", "water_ice", 1);
    setExchangeStock(ctx, "earth_l5", "luxury_goods", 0);

    ctx.sim.advance(86400);

    for (const commodity of EXCHANGE_DEPOT_COMMODITIES) {
      const target = exchangeTargetStock(siteCapsFor("earth_l5").sites, commodity, 1, 1);
      const take = exchangeDailyConsumption(piled, 1, 1);
      expect(target * EXCHANGE_IMPORT_LINE).toBeGreaterThan(piled);
      expect(exchangeTons(ctx, "earth_l5", commodity)).toBeCloseTo(piled - take + tons(target * EXCHANGE_IMPORT_FRACTION_DEPOT), 4);
    }
    const waterTake = exchangeDailyConsumption(1, 1, 1);
    expect(exchangeTons(ctx, "earth_l5", "water_ice")).toBeCloseTo(1 - waterTake, 4);
    expect(exchangeTons(ctx, "earth_l5", "luxury_goods")).toBe(0);
    expect(exchangeTons(ctx, "ceres", "propellant")).toBe(0);
  });

  it("does not trickle propellant while listed stock is at half of target, and does when a listed sell leaves it short", async () => {
    const atLine = await boot();
    const under = await boot();
    for (const ctx of [atLine, under]) {
      ctx.sim.db.prepare("UPDATE body_tastes SET taste = 1 WHERE body_id = 'earth_l5' AND commodity = 'propellant'").run();
      holdEvent(ctx, "earth_l5", 5);
      setExchangeStock(ctx, "earth_l5", "propellant", 0);
    }
    const seller = (atLine.sim.db.prepare("SELECT id FROM corporations LIMIT 1").get() as { id: string }).id;
    const underSeller = (under.sim.db.prepare("SELECT id FROM corporations LIMIT 1").get() as { id: string }).id;
    const target = exchangeTargetStock(siteCapsFor("earth_l5").sites, "propellant", 1, 1);
    const line = target * EXCHANGE_IMPORT_LINE;
    listSell(atLine, seller, "earth_l5", "propellant", line);
    listSell(under, underSeller, "earth_l5", "propellant", line - 1);

    atLine.sim.advance(86400);
    under.sim.advance(86400);

    expect(exchangeTons(atLine, "earth_l5", "propellant")).toBe(0);
    expect(exchangeTons(under, "earth_l5", "propellant")).toBeCloseTo(tons(target * EXCHANGE_IMPORT_FRACTION_DEPOT), 4);
  });

  it("lets a hopper at L5 with an empty tank buy enough propellant to reach the Moon on the first day", async () => {
    const ctx = await boot();
    const started = ctx.sim.simTime;
    const created = await ctx.app.inject({ method: "POST", url: "/api/corporations", payload: { name: "L5 Hopper Co" } });
    expect(created.statusCode, created.body).toBe(200);
    const token = created.json().token as string;
    const corpId = created.json().corporation.id as string;
    const spec = SHIP_CLASSES.hopper;
    if (!spec) throw new Error("hopper missing");
    const shipId = "ship_l5_hopper";
    ctx.sim.db
      .prepare(
        "INSERT INTO ships (id, owner_corp_id, name, class, state, body_id, dry_mass_tons, isp_s, tank_tons, tank_capacity, cargo_capacity, crew, ask_price, flight_json, condition, created_sim_time) VALUES (?, ?, 'L5 Hopper', 'hopper', 'orbiting', 'earth_l5', ?, ?, 0, ?, ?, ?, NULL, NULL, 1, ?)",
      )
      .run(shipId, corpId, spec.dry, spec.isp, spec.tank, spec.cargo, spec.crew, ctx.sim.simTime);
    ctx.sim.db
      .prepare(
        "INSERT INTO containers (id, kind, body_id, owner_corp_id, capacity_tons, warehouse_id, lease_id, ship_id) VALUES ('hold_l5_hopper', 'hold', 'earth_l5', ?, ?, NULL, NULL, ?)",
      )
      .run(corpId, spec.cargo, shipId);

    const dry = await ctx.app.inject({ method: "GET", url: `/api/ships/${shipId}/quote?to=moon`, headers: auth(token) });
    expect(dry.statusCode, dry.body).toBe(200);
    expect(dry.json().feasible).toBe(false);
    expect(dry.json().fromBodyId).toBe("earth_l5");
    expect(dry.json().toBodyId).toBe("moon");
    const need = dry.json().selected.shortfall as number;
    expect(need).toBeGreaterThan(1);
    expect(need).toBeLessThan(5);
    const buyTons = 5;
    const stock = exchangeTons(ctx, "earth_l5", "propellant");
    expect(stock).toBeGreaterThan(buyTons);

    const book = await ctx.app.inject({ method: "GET", url: "/api/markets/earth_l5" });
    const ask = book.json().commodities.propellant.depth.bestAsk as number;
    expect(ask).toBeGreaterThan(0);
    const buy = await ctx.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: auth(token),
      payload: { bodyId: "earth_l5", commodity: "propellant", side: "buy", quantity: buyTons, price: ask },
    });
    expect(buy.statusCode, buy.body).toBe(200);
    expect(buy.json().filled).toBeCloseTo(buyTons, 4);
    const tank = (ctx.sim.db.prepare("SELECT tank_tons AS n FROM ships WHERE id = ?").get(shipId) as { n: number }).n;
    expect(tank).toBeCloseTo(buyTons, 4);

    const fueled = await ctx.app.inject({ method: "GET", url: `/api/ships/${shipId}/quote?to=moon`, headers: auth(token) });
    expect(fueled.statusCode, fueled.body).toBe(200);
    expect(fueled.json().feasible).toBe(true);
    expect(fueled.json().selected.kind).toBe("min_delta_v");
    expect(fueled.json().selected.shortfall).toBe(0);
    expect(fueled.json().tankTons).toBeCloseTo(buyTons, 4);
    expect(ctx.sim.simTime).toBe(started);

    const briefing = await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(token) });
    expect(briefing.statusCode, briefing.body).toBe(200);
    const site = (briefing.json().sites as Array<{ bodyId: string; depot: boolean }>).find((row) => row.bodyId === "earth_l5");
    expect(site?.depot).toBe(true);
    expect((briefing.json().sites as Array<{ bodyId: string; depot: boolean }>).filter((row) => row.bodyId !== "earth_l5").every((row) => row.depot === false)).toBe(true);
  });

  it("tops an existing world up to depot stock once and does not touch other commodities", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "acs-depot-migrate-"));
    const dbPath = path.join(dir, "acs.db");
    const first = await createApp({ dbPath, tick: false, worldSeed: 128 });
    const target = openingTarget(first, "earth_l5", "propellant");
    expect(exchangeTons(first, "earth_l5", "propellant")).toBeCloseTo(target, 4);
    setExchangeStock(first, "earth_l5", "propellant", 1);
    setExchangeStock(first, "earth_l5", "water_ice", 4);
    setExchangeStock(first, "earth", "water_ice", 3);
    first.sim.db.prepare("DELETE FROM meta WHERE key = 'exchange_depot_stock'").run();
    await first.close();

    const second = await createApp({ dbPath, tick: false, worldSeed: 128 });
    open.push(second);
    expect(exchangeTons(second, "earth_l5", "propellant")).toBeCloseTo(target, 4);
    expect(exchangeTons(second, "earth_l5", "water_ice")).toBeCloseTo(4, 6);
    expect(exchangeTons(second, "earth", "water_ice")).toBeCloseTo(3, 6);
    expect(second.sim.db.prepare("SELECT value FROM meta WHERE key = 'exchange_depot_stock'").get()).toEqual({ value: "1" });
    const market = await second.app.inject({ method: "GET", url: "/api/markets/earth_l5" });
    const ask = (market.json().commodities.propellant.asks as Array<{ marketMaker: boolean; qty: number }>).find((level) => level.marketMaker);
    expect(ask?.qty).toBeCloseTo(target, 4);

    setExchangeStock(second, "earth_l5", "machinery_parts", 100_000);
    second.sim.db.prepare("DELETE FROM meta WHERE key = 'exchange_depot_stock'").run();
    await second.close();
    open.pop();

    const third = await createApp({ dbPath, tick: false, worldSeed: 128 });
    open.push(third);
    expect(exchangeTons(third, "earth_l5", "machinery_parts")).toBeCloseTo(100_000, 4);
    expect(exchangeTons(third, "earth_l5", "propellant")).toBeCloseTo(target, 4);
  });
});
