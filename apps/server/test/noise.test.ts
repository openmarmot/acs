import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  CITY_RESIDENT_CAPACITY,
  CITY_TAX_PER_RESIDENT_DAY,
  EXCHANGE_MINT_PURSE_CAP_PER_SITE,
  STANDING_MIN_ORDER_TONS,
  siteCapsFor,
} from "../src/content.js";
import { createApp, type AppContext } from "../src/http.js";

const open: AppContext[] = [];

afterEach(async () => {
  while (open.length) {
    const ctx = open.pop();
    if (ctx) await ctx.close();
  }
});

async function boot(): Promise<AppContext> {
  const dir = mkdtempSync(path.join(tmpdir(), "acs-noise-"));
  const ctx = await createApp({ dbPath: path.join(dir, "acs.db"), tick: false, worldSeed: 3 });
  open.push(ctx);
  return ctx;
}

function auth(token: string) {
  return { authorization: `Bearer ${token}` };
}

async function register(ctx: AppContext, name: string): Promise<{ token: string; id: string }> {
  const res = await ctx.app.inject({ method: "POST", url: "/api/corporations", payload: { name } });
  expect(res.statusCode, res.body).toBe(200);
  return { token: res.json().token as string, id: res.json().corporation.id as string };
}

function stockAt(ctx: AppContext, corpId: string, bodyId: string, goods: Record<string, number>): void {
  const boxId = `box_${corpId}_${bodyId}`;
  const existing = ctx.sim.db.prepare("SELECT id FROM containers WHERE id = ?").get(boxId);
  if (!existing) {
    ctx.sim.db
      .prepare(
        "INSERT INTO containers (id, kind, body_id, owner_corp_id, capacity_tons, warehouse_id, lease_id, ship_id) VALUES (?, 'warehouse_owner', ?, ?, 5000, NULL, NULL, NULL)",
      )
      .run(boxId, bodyId, corpId);
  }
  for (const [commodity, qty] of Object.entries(goods)) {
    const lotId = `lot_${boxId}_${commodity}`;
    const row = ctx.sim.db.prepare("SELECT id FROM lots WHERE id = ?").get(lotId);
    if (row) ctx.sim.db.prepare("UPDATE lots SET tons = ?, reserved_tons = 0 WHERE id = ?").run(qty, lotId);
    else ctx.sim.db.prepare("INSERT INTO lots (id, container_id, commodity, tons, reserved_tons) VALUES (?, ?, ?, ?, 0)").run(lotId, boxId, commodity, qty);
  }
}

function creditsOf(ctx: AppContext, corpId: string): number {
  return (ctx.sim.db.prepare("SELECT credits FROM corporations WHERE id = ?").get(corpId) as { credits: number }).credits;
}

function cityTaxEvents(ctx: AppContext): number {
  return (ctx.sim.db.prepare("SELECT COUNT(*) AS n FROM events WHERE type = 'city_tax'").get() as { n: number }).n;
}

describe("log and trade noise", () => {
  it("collects a day of city tax into cityTaxPerDay without writing a city_tax event", async () => {
    const ctx = await boot();
    const corp = await register(ctx, "Tax Brief");
    ctx.sim.db
      .prepare(
        "INSERT INTO facilities (id, body_id, owner_corp_id, kind, name, capacity, active, ask_price, condition, created_sim_time, residents) VALUES ('fac_noise_city', 'vesta', ?, 'city', 'Noise Hab', ?, 1, NULL, 1, ?, ?)",
      )
      .run(corp.id, CITY_RESIDENT_CAPACITY, ctx.sim.simTime, CITY_RESIDENT_CAPACITY);
    stockAt(ctx, corp.id, "vesta", { life_support: 20, machinery_parts: 5, electronics: 2, biotech: 2 });
    const cap = EXCHANGE_MINT_PURSE_CAP_PER_SITE * siteCapsFor("vesta").sites;
    ctx.sim.db.prepare("UPDATE body_purses SET credits = ?, reserved_credits = 0 WHERE body_id = 'vesta'").run(cap * 0.5);
    const before = await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(corp.token) });
    expect(before.json().corp.cityTaxPerDay).toBeCloseTo(CITY_RESIDENT_CAPACITY * CITY_TAX_PER_RESIDENT_DAY, 4);
    const creditsBefore = creditsOf(ctx, corp.id);
    ctx.sim.advance(86400);
    expect(creditsOf(ctx, corp.id)).toBeGreaterThan(creditsBefore);
    const after = await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(corp.token) });
    expect(after.json().corp.cityTaxPerDay).toBeGreaterThan(0);
    expect(after.json().corp.residents[0].cities[0].taxPerDay).toBeGreaterThan(0);
    expect(cityTaxEvents(ctx)).toBe(0);
  });

  it("does not bump transit_upkeep_short count on every tick and resolves when supplied or arrived", async () => {
    const ctx = await boot();
    const corp = await register(ctx, "Coast Short");
    const stamp = ctx.sim.simTime;
    const flight = (arriveAt: number) =>
      JSON.stringify({
        toBodyId: "mars",
        fromBodyId: "earth",
        departAt: stamp - 100,
        arriveAt,
        deltaV: 1,
        deltaVDepart: 0.5,
        deltaVArrive: 0.5,
        burnedTons: 1,
        frameId: "sun",
        mu: 1.327e11,
        r0: [1.5e8, 0, 0],
        v0: [0, 30, 0],
        preference: "min_delta_v",
        propellantPerTonneDry: 0.1,
      });
    ctx.sim.db
      .prepare(
        `INSERT INTO ships (id, owner_corp_id, name, class, state, body_id, dry_mass_tons, isp_s, tank_tons, tank_capacity, cargo_capacity, crew, ask_price, flight_json, condition, created_sim_time)
         VALUES ('ship_noise_coast', ?, 'Noise Coast', 'tug', 'in_transit', 'earth', 28, 900, 0, 90, 12, 4, NULL, ?, 1, ?)`,
      )
      .run(corp.id, flight(stamp + 1e9), stamp);
    ctx.sim.db
      .prepare(
        "INSERT INTO containers (id, kind, body_id, owner_corp_id, capacity_tons, warehouse_id, lease_id, ship_id) VALUES ('box_noise_coast', 'hold', 'earth', ?, 12, NULL, NULL, 'ship_noise_coast')",
      )
      .run(corp.id);

    const ticks = 40;
    for (let i = 0; i < ticks; i++) ctx.sim.advance(96);
    const openShort = ctx.sim.db
      .prepare("SELECT event_key, count, open FROM events WHERE type = 'transit_upkeep_short' AND corp_id = ?")
      .all(corp.id) as Array<{ event_key: string; count: number; open: number }>;
    expect(openShort.length).toBeGreaterThan(0);
    expect(openShort.every((row) => row.count < ticks)).toBe(true);
    expect(openShort.some((row) => row.open === 1)).toBe(true);
    const maxCount = Math.max(...openShort.map((row) => row.count));
    expect(maxCount).toBeLessThanOrEqual(2);

    for (const [commodity, qty] of Object.entries({ life_support: 5, electronics: 1, machinery_parts: 5 })) {
      ctx.sim.db
        .prepare("INSERT INTO lots (id, container_id, commodity, tons, reserved_tons) VALUES (?, 'box_noise_coast', ?, ?, 0)")
        .run(`lot_noise_${commodity}`, commodity, qty);
    }
    ctx.sim.advance(96);
    const afterSupply = ctx.sim.db
      .prepare("SELECT open FROM events WHERE type = 'transit_upkeep_short' AND corp_id = ?")
      .all(corp.id) as Array<{ open: number }>;
    expect(afterSupply.every((row) => row.open === 0)).toBe(true);
    const resolved = ctx.sim.db
      .prepare("SELECT COUNT(*) AS n FROM events WHERE type = 'transit_upkeep_short_resolved' AND corp_id = ?")
      .get(corp.id) as { n: number };
    expect(resolved.n).toBeGreaterThan(0);

    ctx.sim.db.prepare("DELETE FROM lots WHERE container_id = 'box_noise_coast'").run();
    for (let i = 0; i < 8; i++) ctx.sim.advance(96);
    const shortAgain = ctx.sim.db
      .prepare("SELECT COUNT(*) AS n FROM events WHERE type = 'transit_upkeep_short' AND corp_id = ? AND open = 1")
      .get(corp.id) as { n: number };
    expect(shortAgain.n).toBeGreaterThan(0);
    ctx.sim.db.prepare("UPDATE ships SET flight_json = ? WHERE id = 'ship_noise_coast'").run(flight(ctx.sim.simTime + 200));
    ctx.sim.advance(400);
    const ship = ctx.sim.db.prepare("SELECT state FROM ships WHERE id = 'ship_noise_coast'").get() as { state: string };
    expect(ship.state).toBe("orbiting");
    const stillOpen = ctx.sim.db
      .prepare("SELECT COUNT(*) AS n FROM events WHERE type = 'transit_upkeep_short' AND corp_id = ? AND open = 1")
      .get(corp.id) as { n: number };
    expect(stillOpen.n).toBe(0);
  });

  it("does not bump shortage count on every tick while a plant stays short", async () => {
    const ctx = await boot();
    const corp = await register(ctx, "Dry Parts");
    ctx.sim.db
      .prepare(
        "INSERT INTO facilities (id, body_id, owner_corp_id, kind, name, capacity, active, ask_price, condition, created_sim_time) VALUES ('fac_noise_pit_a', 'vesta', ?, 'mine_metal', 'Noise Pit A', 10, 1, NULL, 1, ?)",
      )
      .run(corp.id, ctx.sim.simTime);
    ctx.sim.db
      .prepare(
        "INSERT INTO facilities (id, body_id, owner_corp_id, kind, name, capacity, active, ask_price, condition, created_sim_time) VALUES ('fac_noise_pit_b', 'vesta', ?, 'mine_metal', 'Noise Pit B', 10, 1, NULL, 1, ?)",
      )
      .run(corp.id, ctx.sim.simTime);
    stockAt(ctx, corp.id, "vesta", { life_support: 20, electronics: 2, biotech: 2 });
    const ticks = 30;
    for (let i = 0; i < ticks; i++) ctx.sim.advance(6 * 3600);
    const rows = ctx.sim.db
      .prepare("SELECT count FROM events WHERE type = 'shortage' AND corp_id = ? AND event_key LIKE '%machinery_parts'")
      .all(corp.id) as Array<{ count: number }>;
    expect(rows.length).toBeGreaterThan(0);
    expect(Math.max(...rows.map((row) => row.count))).toBeLessThan(ticks);
  });

  it("holds a standing sell through dust drips and dispatches at the minimum gap", async () => {
    expect(STANDING_MIN_ORDER_TONS).toBe(0.5);
    const ctx = await boot();
    const corp = await register(ctx, "Dust Seller");
    stockAt(ctx, corp.id, "earth", { machinery_parts: 10 });
    const posted = await ctx.app.inject({
      method: "POST",
      url: "/api/standing-orders",
      headers: auth(corp.token),
      payload: { bodyId: "earth", commodity: "machinery_parts", side: "sell", targetTons: 10, limitPrice: 1_000_000, batchTons: 5 },
    });
    expect(posted.statusCode, posted.body).toBe(200);
    const standingId = posted.json().id as string;
    const childCount = () =>
      (ctx.sim.db.prepare("SELECT COUNT(*) AS n FROM orders WHERE standing_id = ?").get(standingId) as { n: number }).n;
    expect(childCount()).toBe(0);

    for (let i = 0; i < 12; i++) {
      stockAt(ctx, corp.id, "earth", { machinery_parts: 10 + (i + 1) * 0.001 });
      ctx.sim.advance(96);
    }
    expect(childCount()).toBe(0);
    const dust = ctx.sim.db
      .prepare("SELECT qty_remaining FROM orders WHERE standing_id = ?")
      .all(standingId) as Array<{ qty_remaining: number }>;
    expect(dust.every((row) => row.qty_remaining >= STANDING_MIN_ORDER_TONS - 1e-9)).toBe(true);

    stockAt(ctx, corp.id, "earth", { machinery_parts: 10 + STANDING_MIN_ORDER_TONS });
    ctx.sim.advance(96);
    const child = ctx.sim.db
      .prepare("SELECT qty_remaining, status FROM orders WHERE standing_id = ? ORDER BY created_sim_time DESC LIMIT 1")
      .get(standingId) as { qty_remaining: number; status: string } | undefined;
    expect(child).toBeTruthy();
    expect(child!.qty_remaining).toBeCloseTo(STANDING_MIN_ORDER_TONS, 6);
  });
});
