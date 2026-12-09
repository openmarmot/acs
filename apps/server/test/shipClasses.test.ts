import { DatabaseSync } from "node:sqlite";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DEFAULT_EPOCH_S, planRoutes, propellantForDeltaV } from "@acs/astro";
import { afterEach, describe, expect, it } from "vitest";
import {
  BUILD,
  DEFAULT_SPEED,
  SEEDED_YARD_PRICES,
  SHIP_ACCEL_CONDITION_BASE,
  SHIP_CLASSES,
  SHIP_ISP_CONDITION_BASE,
  accelConditionFactor,
  effectiveAccel,
  effectiveIsp,
  ispConditionFactor,
  fixedBuildCredits,
  shipClassIds,
  worldRules,
} from "../src/content.js";
import { createApp, type AppContext } from "../src/http.js";

const open: AppContext[] = [];

async function boot(): Promise<AppContext> {
  const dir = mkdtempSync(path.join(tmpdir(), "acs-ships-"));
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
  const body = res.json();
  return { token: body.token, id: body.corporation.id };
}

function auth(token: string) {
  return { authorization: `Bearer ${token}` };
}

function stockAt(ctx: AppContext, corpId: string, bodyId: string, goods: Record<string, number>): void {
  const boxId = `box_${corpId}_${bodyId}`;
  const existing = ctx.sim.db.prepare("SELECT id FROM containers WHERE id = ?").get(boxId) as { id: string } | undefined;
  if (!existing) {
    ctx.sim.db
      .prepare(
        "INSERT INTO containers (id, kind, body_id, owner_corp_id, capacity_tons, warehouse_id, lease_id, ship_id) VALUES (?, 'warehouse_owner', ?, ?, 8000, NULL, NULL, NULL)",
      )
      .run(boxId, bodyId, corpId);
  }
  for (const [commodity, qty] of Object.entries(goods)) {
    const lotId = `lot_${boxId}_${commodity}`;
    const lot = ctx.sim.db.prepare("SELECT id, tons FROM lots WHERE id = ?").get(lotId) as { id: string; tons: number } | undefined;
    if (lot) ctx.sim.db.prepare("UPDATE lots SET tons = ? WHERE id = ?").run(lot.tons + qty, lot.id);
    else ctx.sim.db.prepare("INSERT INTO lots (id, container_id, commodity, tons, reserved_tons) VALUES (?, ?, ?, ?, 0)").run(lotId, boxId, commodity, qty);
  }
}

const ROSTER: Record<string, { dry: number; tank: number; cargo: number; isp: number; accel: number; crew: number; days: number; credits: number; materials: Record<string, number> }> = {
  skiff: { dry: 16, tank: 35, cargo: 8, isp: 500, accel: 0.05, crew: 2, days: 10, credits: 5000, materials: { refined_metals: 6, machinery_parts: 2 } },
  barge: { dry: 55, tank: 95, cargo: 45, isp: 400, accel: 0.02, crew: 4, days: 15, credits: 9000, materials: { refined_metals: 18, machinery_parts: 5 } },
  hopper: { dry: 24, tank: 55, cargo: 25, isp: 600, accel: 0.06, crew: 3, days: 14, credits: 11000, materials: { refined_metals: 12, machinery_parts: 4, electronics: 1 } },
  tug: { dry: 28, tank: 90, cargo: 12, isp: 900, accel: 0.08, crew: 4, days: 15, credits: 14000, materials: { refined_metals: 14, machinery_parts: 6, electronics: 1 } },
  hauler: { dry: 40, tank: 160, cargo: 50, isp: 900, accel: 0.04, crew: 6, days: 30, credits: 20000, materials: { refined_metals: 25, machinery_parts: 10, electronics: 2 } },
  tanker: { dry: 55, tank: 280, cargo: 20, isp: 900, accel: 0.03, crew: 5, days: 35, credits: 28000, materials: { refined_metals: 30, machinery_parts: 12, electronics: 2 } },
  clipper: { dry: 22, tank: 140, cargo: 15, isp: 1000, accel: 0.1, crew: 3, days: 28, credits: 26000, materials: { refined_metals: 18, machinery_parts: 10, electronics: 4 } },
  scout: { dry: 18, tank: 180, cargo: 6, isp: 1400, accel: 0.09, crew: 2, days: 35, credits: 32000, materials: { refined_metals: 14, machinery_parts: 8, electronics: 6 } },
  bulk_freighter: { dry: 110, tank: 380, cargo: 200, isp: 950, accel: 0.025, crew: 10, days: 70, credits: 65000, materials: { refined_metals: 75, machinery_parts: 28, electronics: 6 } },
  supertanker: { dry: 120, tank: 650, cargo: 30, isp: 950, accel: 0.02, crew: 8, days: 75, credits: 75000, materials: { refined_metals: 80, machinery_parts: 30, electronics: 6 } },
  ion_freighter: { dry: 65, tank: 180, cargo: 90, isp: 2000, accel: 0.012, crew: 6, days: 85, credits: 90000, materials: { refined_metals: 45, machinery_parts: 22, electronics: 14 } },
  superfreighter: { dry: 220, tank: 700, cargo: 450, isp: 1100, accel: 0.022, crew: 16, days: 140, credits: 160000, materials: { refined_metals: 160, machinery_parts: 60, electronics: 16, helium_3: 2 } },
  deep_liner: { dry: 140, tank: 450, cargo: 160, isp: 2800, accel: 0.045, crew: 12, days: 160, credits: 220000, materials: { refined_metals: 110, machinery_parts: 50, electronics: 30, helium_3: 4 } },
};

describe("ship classes", () => {
  it("publishes all 13 classes with their stats and build times", () => {
    expect(shipClassIds()).toEqual(Object.keys(ROSTER));
    const rules = worldRules();
    const classes = rules.shipClasses as Record<string, { dryMassTons: number; tankCapacity: number; cargoCapacity: number; ispS: number; accel: number; crew: number; role: string }>;
    const build = rules.build as Array<{ id: string; kind: string; days: number; credits: number; materials: Record<string, number>; shipClass?: string }>;
    for (const [id, spec] of Object.entries(ROSTER)) {
      expect(SHIP_CLASSES[id]).toMatchObject({ dry: spec.dry, tank: spec.tank, cargo: spec.cargo, isp: spec.isp, accel: spec.accel, crew: spec.crew });
      expect(BUILD[id]).toMatchObject({ kind: "ship", shipClass: id, days: spec.days, credits: spec.credits, materials: spec.materials, requiresShipyard: true });
      expect(BUILD[id]?.materials.electronics ?? 0).toBe(spec.materials.electronics ?? 0);
      if (!spec.materials.electronics) expect(BUILD[id]?.materials).not.toHaveProperty("electronics");
      expect(classes[id]).toMatchObject({
        dryMassTons: spec.dry,
        tankCapacity: spec.tank,
        fuelCapacity: spec.tank,
        cargoCapacity: spec.cargo,
        ispS: spec.isp,
        accel: spec.accel,
        crew: spec.crew,
      });
      expect(typeof classes[id]?.role).toBe("string");
      const recipe = build.find((row) => row.id === id);
      expect(recipe).toMatchObject({ kind: "ship", shipClass: id, days: spec.days, credits: spec.credits, materials: spec.materials });
      expect(SEEDED_YARD_PRICES[id]).toBe(Math.round(spec.credits * 1.25));
    }
    expect(fixedBuildCredits()).toEqual(Object.fromEntries(Object.entries(ROSTER).map(([id, spec]) => [id, spec.credits])));
    const yards = rules.shipyards as { classes: string[]; fixedBuildCredits: Record<string, number> };
    expect(yards.classes).toEqual(shipClassIds());
    expect(yards.fixedBuildCredits).toEqual(fixedBuildCredits());
    expect(BUILD.tug?.days).toBe(15);
    expect(BUILD.hauler?.days).toBe(30);
    expect(BUILD.tanker?.days).toBe(35);
  });

  it("keeps class ratings at condition 1 and uses 0.8875× Isp and 0.85× acceleration at the floor", () => {
    expect(SHIP_ISP_CONDITION_BASE).toBe(0.85);
    expect(SHIP_ACCEL_CONDITION_BASE).toBe(0.8);
    expect(ispConditionFactor(1)).toBeCloseTo(1, 8);
    expect(accelConditionFactor(1)).toBeCloseTo(1, 8);
    expect(ispConditionFactor(0.25)).toBeCloseTo(0.8875, 8);
    expect(accelConditionFactor(0.25)).toBeCloseTo(0.85, 8);
    const rules = worldRules().shipCondition as {
      ispConditionBase: number;
      accelConditionBase: number;
      ispFactor: string;
      accelFactor: string;
      effectiveIsp: string;
      effectiveAccel: string;
    };
    expect(rules.ispConditionBase).toBe(SHIP_ISP_CONDITION_BASE);
    expect(rules.accelConditionBase).toBe(SHIP_ACCEL_CONDITION_BASE);
    expect(rules.ispFactor).toBe("0.85 + 0.15 * condition");
    expect(rules.accelFactor).toBe("0.8 + 0.2 * condition");
    expect(rules.effectiveIsp).toBe("shipClass.isp * (0.85 + 0.15 * condition)");
    expect(rules.effectiveAccel).toBe("shipClass.accel * (0.8 + 0.2 * condition)");
    for (const id of ["hopper", "hauler", "tanker"] as const) {
      const spec = SHIP_CLASSES[id]!;
      expect(effectiveIsp(spec.isp, 1)).toBeCloseTo(spec.isp, 8);
      expect(effectiveAccel(spec.accel, 1)).toBeCloseTo(spec.accel, 8);
      expect(effectiveIsp(spec.isp, 0.25)).toBeCloseTo(spec.isp * 0.8875, 6);
      expect(effectiveAccel(spec.accel, 0.25)).toBeCloseTo(spec.accel * 0.85, 6);
    }
  });

  it("softens empty exact-load propellant on Earth-Moon and Earth-Mars", () => {
    const oldIsp = (condition: number) => 0.6 + 0.4 * condition;
    const routes = [
      ["earth", "moon"],
      ["moon", "earth"],
      ["earth", "mars"],
    ] as const;
    for (const [from, to] of routes) {
      const option = planRoutes(from, to, DEFAULT_EPOCH_S).find((row) => row.kind === "min_delta_v");
      expect(option).toBeTruthy();
      const deltaV = option!.deltaV;
      for (const id of ["hopper", "hauler", "tanker"] as const) {
        const spec = SHIP_CLASSES[id]!;
        const burn = (isp: number) => propellantForDeltaV(spec.dry, deltaV, isp).propellantTons;
        const fresh = burn(spec.isp);
        const half = burn(effectiveIsp(spec.isp, 0.5));
        const floor = burn(effectiveIsp(spec.isp, 0.25));
        expect(fresh).toBeCloseTo(burn(effectiveIsp(spec.isp, 1)), 8);
        expect(floor).toBeCloseTo(burn(spec.isp * 0.8875), 6);
        expect(half).toBeGreaterThan(fresh);
        expect(floor).toBeGreaterThan(half);
        expect(floor).toBeLessThan(burn(spec.isp * oldIsp(0.25)));
        expect(half).toBeLessThan(burn(spec.isp * oldIsp(0.5)));
        expect(fresh).toBeCloseTo(burn(spec.isp * oldIsp(1)), 8);
      }
    }
  });

  it("burns less propellant in high-Isp hulls and more in low-Isp hulls on the same route and payload", () => {
    const payload = 5;
    const route = planRoutes("earth", "ceres", DEFAULT_EPOCH_S).reduce((best, option) => (option.deltaV < best.deltaV ? option : best));
    expect(route.deltaV).toBeGreaterThan(3.6);
    const burn = (id: string) => propellantForDeltaV(SHIP_CLASSES[id]!.dry + payload, route.deltaV, SHIP_CLASSES[id]!.isp).propellantTons;
    const hauler = burn("hauler");
    expect(burn("ion_freighter")).toBeLessThan(hauler);
    expect(burn("deep_liner")).toBeLessThan(hauler);
    expect(burn("barge")).toBeGreaterThan(hauler);
    expect(burn("skiff")).toBeGreaterThan(hauler);
  });

  it("starts a new world at 240× and keeps a stored 60× clock with a legacy yard price row", async () => {
    const fresh = await boot();
    expect(fresh.sim.speed).toBe(DEFAULT_SPEED);
    expect(DEFAULT_SPEED).toBe(240);
    const health = await fresh.app.inject({ method: "GET", url: "/api/health" });
    expect(health.json().speed).toBe(240);

    const dir = mkdtempSync(path.join(tmpdir(), "acs-old-yard-"));
    const dbPath = path.join(dir, "acs.db");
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
      INSERT INTO clock (id, sim_time, speed, paused) VALUES (1, 820454400, 60, 0);
      CREATE TABLE facilities (
        id TEXT PRIMARY KEY,
        body_id TEXT NOT NULL,
        owner_corp_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        name TEXT NOT NULL,
        capacity REAL NOT NULL,
        active INTEGER NOT NULL DEFAULT 1,
        ask_price REAL,
        condition REAL NOT NULL DEFAULT 1,
        created_sim_time REAL NOT NULL,
        price_hauler REAL,
        price_tanker REAL,
        price_tug REAL
      );
      INSERT INTO facilities (id, body_id, owner_corp_id, kind, name, capacity, active, ask_price, condition, created_sim_time, price_hauler, price_tanker, price_tug)
      VALUES ('fac_old', 'earth', 'corp_old', 'shipyard', 'Legacy Yard', 1, 1, NULL, 1, 820454400, 25000, 35000, 17500);
    `);
    db.close();
    const ctx = await createApp({ dbPath, tick: false });
    open.push(ctx);
    expect(ctx.sim.speed).toBe(60);
    ctx.sim.db
      .prepare(
        "INSERT INTO corporations (id, name, token_hash, token, credits, reserved_credits, unpaid_fees, legacy, created_sim_time, last_active_ms, color) VALUES ('corp_old', 'Old Yard', 'hash_old_yard', 'acs_oldyard', 100000, 0, 0, 0, 820454400, NULL, '#123456')",
      )
      .run();
    const column = ctx.sim.db.prepare("SELECT prices_json FROM facilities WHERE id = 'fac_old'").get() as { prices_json: string | null };
    expect(column.prices_json).toBeNull();
    const market = await ctx.app.inject({ method: "GET", url: "/api/markets/earth" });
    expect(market.statusCode, market.body).toBe(200);
    const yard = market.json().shipyards.find((row: { id: string }) => row.id === "fac_old");
    expect(yard.prices.hauler).toBe(25000);
    expect(yard.prices.tanker).toBe(35000);
    expect(yard.prices.tug).toBe(17500);
    expect(yard.prices.skiff).toBeNull();
    expect(yard.prices.deep_liner).toBeNull();
    expect(Object.keys(yard.prices)).toEqual(shipClassIds());
  });

  it("loads a prices JSON that only names the original three classes, and builds every class", async () => {
    const ctx = await boot();
    const buyer = await register(ctx, "Slip Buyer");
    const terra = ctx.sim.db.prepare("SELECT id, token FROM corporations WHERE name = 'Terra Directorate'").get() as { id: string; token: string };
    const kourou = ctx.sim.db.prepare("SELECT id FROM facilities WHERE name = 'Kourou Yard'").get() as { id: string };
    ctx.sim.db.prepare("UPDATE facilities SET prices_json = ? WHERE id = ?").run(JSON.stringify({ hauler: 25000, tanker: 35000, tug: 17500 }), kourou.id);
    const partial = await ctx.app.inject({ method: "GET", url: "/api/markets/earth" });
    const closed = partial.json().shipyards.find((row: { id: string }) => row.id === kourou.id);
    expect(closed.prices.hauler).toBe(25000);
    expect(closed.prices.skiff).toBeNull();
    expect(closed.prices.ion_freighter).toBeNull();
    stockAt(ctx, buyer.id, "earth", { refined_metals: 40, machinery_parts: 20 });
    const denied = await ctx.app.inject({
      method: "POST",
      url: "/api/construction",
      headers: auth(buyer.token),
      payload: { bodyId: "earth", recipe: "skiff", yardId: kourou.id },
    });
    expect(denied.statusCode, denied.body).toBe(400);
    expect(denied.json().error).toBe("yard_closed");

    const reopened = await ctx.app.inject({
      method: "PATCH",
      url: `/api/facilities/${kourou.id}/shipyard-prices`,
      headers: auth(terra.token),
      payload: Object.fromEntries(shipClassIds().map((id) => [id, SEEDED_YARD_PRICES[id]])),
    });
    expect(reopened.statusCode, reopened.body).toBe(200);
    expect(Object.keys(reopened.json().prices)).toEqual(shipClassIds());
    for (const id of shipClassIds()) expect(reopened.json().prices[id]).toBe(SEEDED_YARD_PRICES[id]);

    const seeded = await ctx.app.inject({ method: "GET", url: "/api/markets/mars" });
    const mariner = seeded.json().shipyards.find((row: { name: string }) => row.name === "Mariner Yard");
    expect(mariner.prices).toEqual(SEEDED_YARD_PRICES);

    for (const id of ["skiff", "barge"] as const) {
      const job = await ctx.app.inject({
        method: "POST",
        url: "/api/construction",
        headers: auth(buyer.token),
        payload: { bodyId: "earth", recipe: id, yardId: kourou.id, name: `No Elec ${id}` },
      });
      expect(job.statusCode, job.body).toBe(200);
      expect(job.json().creditsPaid).toBe(SEEDED_YARD_PRICES[id]);
      const cancel = await ctx.app.inject({ method: "DELETE", url: `/api/construction/${job.json().id}`, headers: auth(buyer.token) });
      expect(cancel.statusCode, cancel.body).toBe(200);
      expect(cancel.json().materials.electronics).toBeUndefined();
    }

    ctx.sim.db.prepare("UPDATE corporations SET credits = 5000000 WHERE id = ?").run(buyer.id);
    stockAt(ctx, buyer.id, "earth", { refined_metals: 400, machinery_parts: 200, electronics: 80, helium_3: 6 });
    for (const id of shipClassIds()) {
      const before = ctx.sim.simTime;
      const job = await ctx.app.inject({
        method: "POST",
        url: "/api/construction",
        headers: auth(buyer.token),
        payload: { bodyId: "earth", recipe: id, yardId: kourou.id },
      });
      expect(job.statusCode, job.body).toBe(200);
      expect(job.json().creditsPaid).toBe(SEEDED_YARD_PRICES[id]);
      expect((job.json().completesAt - before) / 86400).toBeCloseTo(BUILD[id]!.days, 5);
      const cancel = await ctx.app.inject({ method: "DELETE", url: `/api/construction/${job.json().id}`, headers: auth(buyer.token) });
      expect(cancel.statusCode, cancel.body).toBe(200);
    }

    const quoteIds: string[] = [];
    for (const id of ["hauler", "ion_freighter", "deep_liner", "barge", "skiff"]) {
      const spec = SHIP_CLASSES[id]!;
      const shipId = `ship_burn_${id}`;
      quoteIds.push(shipId);
      ctx.sim.db
        .prepare(
          "INSERT INTO ships (id, owner_corp_id, name, class, state, body_id, dry_mass_tons, isp_s, tank_tons, tank_capacity, cargo_capacity, crew, ask_price, flight_json, created_sim_time) VALUES (?, ?, ?, ?, 'orbiting', 'earth', ?, ?, 0, ?, ?, ?, NULL, NULL, ?)",
        )
        .run(shipId, buyer.id, `Burn ${id}`, id, spec.dry, spec.isp, spec.tank, spec.cargo, spec.crew, ctx.sim.simTime);
      const boxId = `box_${shipId}`;
      ctx.sim.db
        .prepare("INSERT INTO containers (id, kind, body_id, owner_corp_id, capacity_tons, warehouse_id, lease_id, ship_id) VALUES (?, 'hold', 'earth', ?, ?, NULL, NULL, ?)")
        .run(boxId, buyer.id, spec.cargo, shipId);
      ctx.sim.db.prepare("INSERT INTO lots (id, container_id, commodity, tons, reserved_tons) VALUES (?, ?, 'water_ice', 5, 0)").run(`lot_${shipId}`, boxId);
    }
    const burns = new Map<string, { burn: number; deltaV: number }>();
    for (const id of ["hauler", "ion_freighter", "deep_liner", "barge", "skiff"]) {
      const quoted = await ctx.app.inject({
        method: "GET",
        url: `/api/ships/ship_burn_${id}/quote?to=ceres`,
        headers: auth(buyer.token),
      });
      expect(quoted.statusCode, quoted.body).toBe(200);
      expect(quoted.json().cargoTons).toBe(5);
      burns.set(id, { burn: quoted.json().selected.propellantBurn, deltaV: quoted.json().selected.deltaV });
    }
    const haulerBurn = burns.get("hauler")!;
    for (const id of ["ion_freighter", "deep_liner", "barge", "skiff"]) {
      expect(burns.get(id)!.deltaV).toBeCloseTo(haulerBurn.deltaV, 6);
    }
    expect(burns.get("ion_freighter")!.burn).toBeLessThan(haulerBurn.burn);
    expect(burns.get("deep_liner")!.burn).toBeLessThan(haulerBurn.burn);
    expect(burns.get("barge")!.burn).toBeGreaterThan(haulerBurn.burn);
    expect(burns.get("skiff")!.burn).toBeGreaterThan(haulerBurn.burn);
    expect(quoteIds).toHaveLength(5);
  });
});
