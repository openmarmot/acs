import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  EXCHANGE_IMPORT_FRACTION,
  EXCHANGE_IMPORT_LINE,
  EXCHANGE_SURPLUS_STOCK_CAP,
  REFERENCE_PRICES,
  exchangeDailyConsumption,
  exchangePurseCap,
  exchangeTargetStock,
  siteCapsFor,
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

async function boot(): Promise<AppContext> {
  const dir = mkdtempSync(path.join(tmpdir(), "acs-market-"));
  const ctx = await createApp({ dbPath: path.join(dir, "acs.db"), tick: false, worldSeed: 125 });
  open.push(ctx);
  return ctx;
}

function corps(ctx: AppContext): { a: string; b: string } {
  const rows = ctx.sim.db.prepare("SELECT id FROM corporations ORDER BY id LIMIT 2").all() as { id: string }[];
  if (!rows[0] || !rows[1]) throw new Error("need two corporations");
  return { a: rows[0].id, b: rows[1].id };
}

function exchangeTons(ctx: AppContext, bodyId: string, commodity: string): number {
  const row = ctx.sim.db.prepare("SELECT tons AS n FROM body_stock WHERE body_id = ? AND commodity = ?").get(bodyId, commodity) as { n: number } | undefined;
  return row?.n ?? 0;
}

function midOf(ctx: AppContext, bodyId: string, commodity: string): number {
  const row = ctx.sim.db.prepare("SELECT mid_price AS n FROM body_mids WHERE body_id = ? AND commodity = ?").get(bodyId, commodity) as { n: number };
  return row.n;
}

function setExchangeStock(ctx: AppContext, bodyId: string, commodity: string, qty: number, reserved = 0): void {
  ctx.sim.db.prepare("DELETE FROM body_stock WHERE body_id = ? AND commodity = ?").run(bodyId, commodity);
  if (qty > 0 || reserved > 0) {
    ctx.sim.db.prepare("INSERT INTO body_stock (body_id, commodity, tons, reserved_tons) VALUES (?, ?, ?, ?)").run(bodyId, commodity, qty, reserved);
  }
}

/** Hold the event slot so a random shortage cannot move the commodity under test. */
function holdEvent(ctx: AppContext, bodyId: string): void {
  ctx.sim.db.prepare("DELETE FROM demand_events WHERE body_id = ?").run(bodyId);
  ctx.sim.db
    .prepare("INSERT INTO demand_events (body_id, commodity, kind, started_at, ends_at, days) VALUES (?, 'luxury_goods', 'glut', ?, ?, 40)")
    .run(bodyId, ctx.sim.simTime, ctx.sim.simTime + 40 * 86400);
}

function clearBook(ctx: AppContext, bodyId: string, commodity: string): void {
  ctx.sim.db.prepare("DELETE FROM orders WHERE body_id = ? AND commodity = ?").run(bodyId, commodity);
}

function listSell(ctx: AppContext, corpId: string, bodyId: string, commodity: string, qty: number): void {
  ctx.sim.db
    .prepare(
      "INSERT INTO orders (id, body_id, corp_id, commodity, side, qty_remaining, price, status, standing_id, created_sim_time, exchange) VALUES (?, ?, ?, ?, 'sell', ?, 1000000, 'open', NULL, ?, 0)",
    )
    .run(`ord_list_${bodyId}_${commodity}_${qty}`, bodyId, corpId, commodity, qty, ctx.sim.simTime);
}

function hoard(ctx: AppContext, corpId: string, bodyId: string, goods: Record<string, number>): void {
  const box = `box_hoard_${bodyId}`;
  ctx.sim.db
    .prepare(
      "INSERT INTO containers (id, kind, body_id, owner_corp_id, capacity_tons, warehouse_id, lease_id, ship_id) VALUES (?, 'warehouse_owner', ?, ?, 20000, NULL, NULL, NULL)",
    )
    .run(box, bodyId, corpId);
  for (const [commodity, qty] of Object.entries(goods)) {
    ctx.sim.db
      .prepare("INSERT INTO lots (id, container_id, commodity, tons, reserved_tons) VALUES (?, ?, ?, ?, 0)")
      .run(`lot_${box}_${commodity}`, box, commodity, qty);
  }
}

function offerGoods(ctx: AppContext, fromId: string, toId: string, bodyId: string, commodity: string, qty: number): void {
  ctx.sim.db
    .prepare(
      "INSERT INTO offers (id, from_corp_id, to_corp_id, body_id, credits_offered, credits_requested, goods_offered_json, goods_requested_json, note, status, created_sim_time, expires_at, expiry_warned) VALUES (?, ?, ?, ?, 0, 0, ?, '[]', NULL, 'open', ?, ?, 0)",
    )
    .run(`off_${bodyId}_${commodity}`, fromId, toId, bodyId, JSON.stringify([{ commodity, tons: qty }]), ctx.sim.simTime, ctx.sim.simTime + 30 * 86400);
}

function contractGoods(ctx: AppContext, posterId: string, bodyId: string, commodity: string, qty: number): void {
  ctx.sim.db
    .prepare(
      "INSERT INTO contracts (id, poster_corp_id, commodity, tons, filled_tons, from_body_id, to_body_id, credits_per_ton, escrow_credits, deadline_days, deadline_at, trip_days, status, created_sim_time) VALUES (?, ?, ?, ?, 0, 'earth', ?, 100, 0, 400, ?, 20, 'open', ?)",
    )
    .run(`con_${bodyId}_${commodity}`, posterId, commodity, qty, bodyId, ctx.sim.simTime + 400 * 86400, ctx.sim.simTime);
}

function prepareMoonFuel(ctx: AppContext): { target: number; line: number } {
  ctx.sim.db.prepare("UPDATE body_tastes SET taste = 1 WHERE body_id = 'moon' AND commodity = 'propellant'").run();
  ctx.sim.db.prepare("UPDATE body_mids SET mid_price = ? WHERE body_id = 'moon' AND commodity = 'propellant'").run(REFERENCE_PRICES.propellant);
  holdEvent(ctx, "moon");
  clearBook(ctx, "moon", "propellant");
  const target = exchangeTargetStock(siteCapsFor("moon").sites, "propellant", 1, 1);
  return { target, line: target * EXCHANGE_IMPORT_LINE };
}

describe("market stock", () => {
  it("imports, lifts the mid, and bids when a corp hoards unlisted propellant", async () => {
    const ctx = await boot();
    const { a, b } = corps(ctx);
    const { target } = prepareMoonFuel(ctx);
    expect(target).toBe(120);
    setExchangeStock(ctx, "moon", "propellant", 0);
    hoard(ctx, a, "moon", { propellant: 600 });
    ctx.sim.db.prepare("UPDATE ships SET tank_tons = 600 WHERE body_id = 'moon'").run();
    offerGoods(ctx, a, b, "moon", "propellant", 600);
    contractGoods(ctx, a, "moon", "propellant", 600);

    ctx.sim.advance(86400);

    const imported = tons(target * EXCHANGE_IMPORT_FRACTION);
    expect(exchangeTons(ctx, "moon", "propellant")).toBeCloseTo(imported, 4);
    expect(midOf(ctx, "moon", "propellant")).toBeGreaterThan(REFERENCE_PRICES.propellant);
    const bid = ctx.sim.db
      .prepare("SELECT qty_remaining AS qty FROM orders WHERE body_id = 'moon' AND commodity = 'propellant' AND side = 'buy' AND status = 'open' AND exchange = 1")
      .get() as { qty: number } | undefined;
    expect(bid?.qty ?? 0).toBeGreaterThan(0);
  });

  it("stops the trickle at half of target once the propellant is listed, and the mid falls", async () => {
    const atLine = await boot();
    const under = await boot();
    const listedHoard = await boot();
    const mixed = await boot();
    const seller = corps(atLine).a;

    const line = prepareMoonFuel(atLine).line;
    expect(line).toBe(60);
    setExchangeStock(atLine, "moon", "propellant", 0);
    listSell(atLine, seller, "moon", "propellant", line);
    atLine.sim.advance(86400);
    expect(exchangeTons(atLine, "moon", "propellant")).toBe(0);

    prepareMoonFuel(under);
    setExchangeStock(under, "moon", "propellant", 0);
    listSell(under, corps(under).a, "moon", "propellant", line - 1);
    under.sim.advance(86400);
    expect(exchangeTons(under, "moon", "propellant")).toBeCloseTo(tons(120 * EXCHANGE_IMPORT_FRACTION), 4);

    prepareMoonFuel(listedHoard);
    setExchangeStock(listedHoard, "moon", "propellant", 0);
    listSell(listedHoard, corps(listedHoard).a, "moon", "propellant", 600);
    listedHoard.sim.advance(86400);
    expect(exchangeTons(listedHoard, "moon", "propellant")).toBe(0);
    expect(midOf(listedHoard, "moon", "propellant")).toBeLessThan(REFERENCE_PRICES.propellant);

    const target = prepareMoonFuel(mixed).target;
    const exchange = 20;
    const listed = 50;
    setExchangeStock(mixed, "moon", "propellant", exchange);
    listSell(mixed, corps(mixed).a, "moon", "propellant", listed);
    mixed.sim.advance(86400);
    const take = exchangeDailyConsumption(exchange, 1, 1);
    expect(exchange + listed - take).toBeGreaterThan(target * EXCHANGE_IMPORT_LINE);
    expect(exchangeTons(mixed, "moon", "propellant")).toBeCloseTo(exchange - take, 4);
  });

  it("weights scarcity and caps surplus bids from listed stock, not unlisted hoards", async () => {
    const ctx = await boot();
    const bodyId = "pallas";
    const { a, b } = corps(ctx);
    ctx.sim.db.prepare("UPDATE body_tastes SET taste = 1 WHERE body_id = ?").run(bodyId);
    const cap = siteCapsFor(bodyId).sites;
    const commodities = [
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
    for (const commodity of commodities) {
      if (commodity === "water_ice") continue;
      setExchangeStock(ctx, bodyId, commodity, exchangeTargetStock(cap, commodity, 1, 1));
    }
    const metalTarget = exchangeTargetStock(cap, "metal_ore", 1, 1);
    const listed = 10;
    hoard(ctx, a, bodyId, { water_ice: 5000, metal_ore: 5000 });
    listSell(ctx, a, bodyId, "metal_ore", listed);
    offerGoods(ctx, a, b, bodyId, "metal_ore", 5000);
    contractGoods(ctx, a, bodyId, "metal_ore", 5000);
    const purseCap = exchangePurseCap(cap);
    ctx.sim.db.prepare("UPDATE body_purses SET credits = ?, reserved_credits = 0 WHERE body_id = ?").run(purseCap * 5, bodyId);

    ctx.sim.advance(1);

    const market = await ctx.app.inject({ method: "GET", url: `/api/markets/${bodyId}` });
    expect(market.statusCode, market.body).toBe(200);
    const waterBids = market.json().commodities.water_ice.bids as Array<{ marketMaker: boolean; surplus: boolean; qty: number }>;
    const scarce = waterBids.filter((level) => level.marketMaker && !level.surplus);
    expect(scarce.length).toBeGreaterThan(0);
    expect(scarce[0]!.qty).toBeGreaterThan(0);
    expect(waterBids.filter((level) => level.surplus)).toHaveLength(0);

    const metal = market.json().commodities.metal_ore;
    const surplus = (metal.bids as Array<{ marketMaker: boolean; surplus: boolean; qty: number }>).filter((level) => level.marketMaker && level.surplus);
    const room = EXCHANGE_SURPLUS_STOCK_CAP * metalTarget - (metalTarget + listed);
    expect(room).toBe(metalTarget * 2 - metalTarget - listed);
    expect(surplus).toHaveLength(1);
    expect(surplus[0]!.qty).toBeCloseTo(room, 4);
    expect(metal.depth.surplusBidTons).toBeCloseTo(room, 4);
    expect((metal.bids as Array<{ marketMaker: boolean; surplus: boolean }>).filter((level) => level.marketMaker && !level.surplus)).toHaveLength(0);
  });

  it("does not count the exchange's own ask twice", async () => {
    const ctx = await boot();
    prepareMoonFuel(ctx);
    const piled = 40;
    setExchangeStock(ctx, "moon", "propellant", piled, piled);
    ctx.sim.db
      .prepare(
        "INSERT INTO orders (id, body_id, corp_id, commodity, side, qty_remaining, price, status, standing_id, created_sim_time, exchange) VALUES ('ord_moon_ask', 'moon', NULL, 'propellant', 'sell', ?, 187, 'open', NULL, ?, 1)",
      )
      .run(piled, ctx.sim.simTime);

    ctx.sim.advance(86400);

    const take = exchangeDailyConsumption(piled, 1, 1);
    const imported = tons(120 * EXCHANGE_IMPORT_FRACTION);
    // Counting the ask again would see 80 t, which is over the 60 t import line, so the trickle would not run.
    expect(exchangeTons(ctx, "moon", "propellant")).toBeCloseTo(piled - take + imported, 4);
    // The same double count would leave the drifted mid under 182. One count of the pile lands above it.
    expect(midOf(ctx, "moon", "propellant")).toBeGreaterThan(182);
  });

  it("publishes the listed-stock sentence in the rules note and the player manual", async () => {
    const ctx = await boot();
    const sentence = "The exchange prices from what is listed for sale on this body. Goods held in your warehouse don't move the price until you list them.";
    const rules = await ctx.app.inject({ method: "GET", url: "/api/world/recipes" });
    expect(rules.json().localExchange.note).toContain(sentence);
    expect(rules.json().localExchange.note).not.toContain("unreserved tonnes in warehouses and rented bays");
    const play = await ctx.app.inject({ method: "GET", url: "/play.md" });
    expect(play.body).toContain(sentence);
    expect(play.body).not.toContain("unreserved warehouse and bay tonnes");
  });
});
