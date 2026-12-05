import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  CONDITION_RECOVER_PER_DAY,
  ELEC_PER_PERSON_DAY,
  LIFE_PER_PERSON_DAY,
  PARTS_PER_SHIP_DAY,
  SHIP_CLASSES,
  SHIP_CONDITION_DROP_PER_DAY,
  SHIP_RECOVER_PER_DAY,
  SHIP_REPAIR_PARTS_PER_CONDITION,
  SHIP_REPAIR_PARTS_PER_DAY,
  SHIP_TRANSIT_WEAR_PER_DAY,
  SHIPYARD_REPAIR_FACTOR,
} from "../src/content.js";
import { quantumFraction, settleQuantum } from "../src/errors.js";
import { createApp, type AppContext } from "../src/http.js";

const open: AppContext[] = [];

afterEach(async () => {
  while (open.length) {
    const ctx = open.pop();
    if (ctx) await ctx.close();
  }
});

async function boot(seed = 98): Promise<AppContext> {
  const dir = mkdtempSync(path.join(tmpdir(), "acs-live-"));
  const ctx = await createApp({ dbPath: path.join(dir, "acs.db"), tick: false, worldSeed: seed });
  open.push(ctx);
  return ctx;
}

/**
 * Advance the sim the way the live server does: ~96 game-seconds per step
 * (400 ms wall clock at the default speed of 240), with deterministic jitter.
 * The steps sum to `seconds` exactly, so a one-day run crosses the same
 * exchange-day boundary as `advance(86400)`.
 */
export function advanceLive(sim: { advance(dt: number): void }, seconds: number): void {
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

function conditionOf(ctx: AppContext, table: "ships" | "facilities", id: string): number {
  return (ctx.sim.db.prepare(`SELECT condition AS n FROM ${table} WHERE id = ?`).get(id) as { n: number }).n;
}

function lotTons(ctx: AppContext, containerId: string, commodity: string): number {
  const row = ctx.sim.db
    .prepare("SELECT COALESCE(SUM(tons), 0) AS n FROM lots WHERE container_id = ? AND commodity = ?")
    .get(containerId, commodity) as { n: number };
  return row.n;
}

function insertFacility(ctx: AppContext, id: string, corpId: string, bodyId: string, kind: string, capacity: number, condition: number): void {
  ctx.sim.db
    .prepare(
      "INSERT INTO facilities (id, body_id, owner_corp_id, kind, name, capacity, active, ask_price, condition, created_sim_time) VALUES (?, ?, ?, ?, ?, ?, 1, NULL, ?, ?)",
    )
    .run(id, bodyId, corpId, kind, id, capacity, condition, ctx.sim.simTime);
}

function stockWarehouse(ctx: AppContext, corpId: string, bodyId: string, goods: Record<string, number>): string {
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
  return boxId;
}

describe("quantum remainder", () => {
  it("keeps a 96 s life-support draw on the daily rate and does not treat an empty pile as met", () => {
    const want = 2 * LIFE_PER_PERSON_DAY * (96 / 86400);
    expect(want).toBeGreaterThan(1e-6);
    expect(Math.round(want * 1e6) / 1e6).toBeLessThan(want);

    let pending = 0;
    let taken = 0;
    for (let i = 0; i < 900; i++) {
      const step = settleQuantum(pending, want, 10);
      pending = step.pending;
      taken += step.take;
      expect(step.covered).toBeCloseTo(want, 12);
    }
    expect(taken + pending).toBeCloseTo(2 * LIFE_PER_PERSON_DAY, 9);
    expect(Math.abs(taken - 2 * LIFE_PER_PERSON_DAY)).toBeLessThan(1e-6);

    const empty = settleQuantum(0, want, 0);
    expect(empty.covered).toBe(0);
    expect(empty.take).toBe(0);
    expect(quantumFraction(want, empty.covered)).toBe(0);
    expect(quantumFraction(want, want)).toBe(1);
    // The rounded draw is a micro-unit short of the real need. That is still full.
    expect(quantumFraction(want, Math.round(want * 1e6) / 1e6)).toBe(1);
  });

  it("does not let a sub-quantum electronics draw round to a permanent zero", () => {
    const want = 2 * ELEC_PER_PERSON_DAY * (96 / 86400);
    expect(Math.round(want * 1e6) / 1e6).toBe(0);
    let pending = 0;
    let taken = 0;
    const steps = Math.ceil(86400 / 96);
    for (let i = 0; i < steps; i++) {
      const step = settleQuantum(pending, want, 5);
      pending = step.pending;
      taken += step.take;
      expect(quantumFraction(want, step.covered)).toBe(1);
    }
    expect(taken).toBeGreaterThan(0);
    expect(Math.abs(taken + pending - 2 * ELEC_PER_PERSON_DAY)).toBeLessThan(1e-6);
  });
});

describe("live steps versus a full day", () => {
  async function prepare(ctx: AppContext): Promise<{
    corpId: string;
    bayId: string;
    yardOwner: string;
  }> {
    const corp = await register(ctx, "Live Hauler");
    const market = await ctx.app.inject({ method: "GET", url: "/api/markets/earth" });
    const ask = market.json().space.asks[0];
    expect(ask.tons).toBeGreaterThan(20);
    const lease = await ctx.app.inject({
      method: "POST",
      url: "/api/leases",
      headers: auth(corp.token),
      payload: { warehouseId: ask.warehouseId, tons: 20 },
    });
    expect(lease.statusCode, lease.body).toBe(200);
    const bayId = (ctx.sim.db.prepare("SELECT id FROM containers WHERE lease_id = ?").get(lease.json().leaseId) as { id: string }).id;
    const goods: Record<string, number> = { life_support: 2, machinery_parts: 5, electronics: 1, biotech: 1 };
    for (const [commodity, qty] of Object.entries(goods)) {
      ctx.sim.db
        .prepare("INSERT INTO lots (id, container_id, commodity, tons, reserved_tons) VALUES (?, ?, ?, ?, 0)")
        .run(`lot_${bayId}_${commodity}`, bayId, commodity, qty);
    }
    const yard = ctx.sim.db
      .prepare(
        `SELECT corporations.name AS owner FROM facilities
         JOIN corporations ON corporations.id = facilities.owner_corp_id
         WHERE facilities.body_id = 'earth' AND facilities.kind = 'shipyard' AND facilities.active = 1
         ORDER BY facilities.id LIMIT 1`,
      )
      .get() as { owner: string };
    expect(yard.owner).not.toBe("Live Hauler");

    const spec = SHIP_CLASSES.skiff!;
    ctx.sim.db
      .prepare(
        "INSERT INTO ships (id, owner_corp_id, name, class, state, body_id, dry_mass_tons, isp_s, tank_tons, tank_capacity, cargo_capacity, crew, ask_price, flight_json, condition, created_sim_time) VALUES ('ship_skiff', ?, 'US Skiff 1', 'skiff', 'orbiting', 'earth', ?, ?, 0, ?, ?, ?, NULL, NULL, 0.25, ?)",
      )
      .run(corp.id, spec.dry, spec.isp, spec.tank, spec.cargo, spec.crew, ctx.sim.simTime);
    ctx.sim.db
      .prepare("INSERT INTO containers (id, kind, body_id, owner_corp_id, capacity_tons, warehouse_id, lease_id, ship_id) VALUES ('box_skiff', 'hold', 'earth', ?, ?, NULL, NULL, 'ship_skiff')")
      .run(corp.id, spec.cargo);

    const upkeep = { life_support: 20, electronics: 2, biotech: 2, machinery_parts: 20, refined_metals: 10 };
    insertFacility(ctx, "fac_heal", corp.id, "deimos", "mine_metal", 8, 0.4);
    stockWarehouse(ctx, corp.id, "deimos", upkeep);
    insertFacility(ctx, "fac_mine", corp.id, "psyche", "mine_metal", 10, 1);
    stockWarehouse(ctx, corp.id, "psyche", upkeep);
    insertFacility(ctx, "fac_parts", corp.id, "vesta", "factory_parts", 2, 1);
    stockWarehouse(ctx, corp.id, "vesta", upkeep);

    const dry = SHIP_CLASSES.skiff!;
    ctx.sim.db
      .prepare(
        "INSERT INTO ships (id, owner_corp_id, name, class, state, body_id, dry_mass_tons, isp_s, tank_tons, tank_capacity, cargo_capacity, crew, ask_price, flight_json, condition, created_sim_time) VALUES ('ship_dry', ?, 'Dry Skiff', 'skiff', 'orbiting', 'bennu', ?, ?, 0, ?, ?, ?, NULL, NULL, 0.6, ?)",
      )
      .run(corp.id, dry.dry, dry.isp, dry.tank, dry.cargo, dry.crew, ctx.sim.simTime);
    ctx.sim.db
      .prepare("INSERT INTO containers (id, kind, body_id, owner_corp_id, capacity_tons, warehouse_id, lease_id, ship_id) VALUES ('box_dry', 'hold', 'bennu', ?, ?, NULL, NULL, 'ship_dry')")
      .run(corp.id, dry.cargo);

    const tug = SHIP_CLASSES.tug!;
    const flight = JSON.stringify({
      toBodyId: "mars",
      fromBodyId: "vesta",
      departAt: ctx.sim.simTime - 100,
      arriveAt: ctx.sim.simTime + 1e9,
      deltaV: 1,
      deltaVDepart: 0.5,
      deltaVArrive: 0.5,
      burnedTons: 1,
      frameId: "sun",
      mu: 1.327e11,
      r0: [2.2e8, 0, 0],
      v0: [0, 22, 0],
      preference: "min_delta_v",
      propellantPerTonneDry: 0.1,
      coastRate: 1,
    });
    ctx.sim.db
      .prepare(
        "INSERT INTO ships (id, owner_corp_id, name, class, state, body_id, dry_mass_tons, isp_s, tank_tons, tank_capacity, cargo_capacity, crew, ask_price, flight_json, condition, created_sim_time) VALUES ('ship_coast', ?, 'Coast', 'tug', 'in_transit', 'vesta', ?, ?, 0, ?, ?, ?, NULL, ?, 1, ?)",
      )
      .run(corp.id, tug.dry, tug.isp, tug.tank, tug.cargo, tug.crew, flight, ctx.sim.simTime);
    ctx.sim.db
      .prepare("INSERT INTO containers (id, kind, body_id, owner_corp_id, capacity_tons, warehouse_id, lease_id, ship_id) VALUES ('box_coast', 'hold', 'vesta', ?, ?, NULL, NULL, 'ship_coast')")
      .run(corp.id, tug.cargo);
    for (const commodity of ["life_support", "electronics", "machinery_parts"]) {
      ctx.sim.db
        .prepare("INSERT INTO lots (id, container_id, commodity, tons, reserved_tons) VALUES (?, 'box_coast', ?, 1, 0)")
        .run(`lot_coast_${commodity}`, commodity);
    }

    return { corpId: corp.id, bayId, yardOwner: yard.owner };
  }

  function snapshot(ctx: AppContext, bayId: string) {
    const credits = (ctx.sim.db.prepare("SELECT credits AS n FROM corporations WHERE name = 'Live Hauler'").get() as { n: number }).n;
    return {
      credits,
      skiff: conditionOf(ctx, "ships", "ship_skiff"),
      dry: conditionOf(ctx, "ships", "ship_dry"),
      coast: conditionOf(ctx, "ships", "ship_coast"),
      heal: conditionOf(ctx, "facilities", "fac_heal"),
      mine: conditionOf(ctx, "facilities", "fac_mine"),
      partsPlant: conditionOf(ctx, "facilities", "fac_parts"),
      bayLife: lotTons(ctx, bayId, "life_support"),
      bayParts: lotTons(ctx, bayId, "machinery_parts"),
      bayElec: lotTons(ctx, bayId, "electronics"),
      coastLife: lotTons(ctx, "box_coast", "life_support"),
      coastParts: lotTons(ctx, "box_coast", "machinery_parts"),
      coastElec: lotTons(ctx, "box_coast", "electronics"),
      ore: lotTons(ctx, `box_${(ctx.sim.db.prepare("SELECT id FROM corporations WHERE name = 'Live Hauler'").get() as { id: string }).id}_psyche`, "metal_ore"),
      made: lotTons(ctx, `box_${(ctx.sim.db.prepare("SELECT id FROM corporations WHERE name = 'Live Hauler'").get() as { id: string }).id}_vesta`, "machinery_parts"),
      oreFeed: lotTons(ctx, `box_${(ctx.sim.db.prepare("SELECT id FROM corporations WHERE name = 'Live Hauler'").get() as { id: string }).id}_vesta`, "refined_metals"),
    };
  }

  it("matches advance(86400) on upkeep, repair, production, rent, and transit", async () => {
    const daily = await boot();
    const live = await boot();
    const dailyPrep = await prepare(daily);
    const livePrep = await prepare(live);
    expect(livePrep.yardOwner).toBe(dailyPrep.yardOwner);
    expect(livePrep.yardOwner).not.toBe("Live Hauler");

    daily.sim.advance(86400);
    advanceLive(live.sim, 86400);

    const a = snapshot(daily, dailyPrep.bayId);
    const b = snapshot(live, livePrep.bayId);
    expect(b.skiff).toBeCloseTo(a.skiff, 3);
    expect(b.dry).toBeCloseTo(a.dry, 3);
    expect(b.coast).toBeCloseTo(a.coast, 3);
    expect(b.heal).toBeCloseTo(a.heal, 3);
    expect(b.mine).toBeCloseTo(a.mine, 4);
    expect(b.partsPlant).toBeCloseTo(a.partsPlant, 4);
    expect(b.bayLife).toBeCloseTo(a.bayLife, 4);
    expect(b.bayParts).toBeCloseTo(a.bayParts, 4);
    expect(b.bayElec).toBeCloseTo(a.bayElec, 5);
    expect(b.coastLife).toBeCloseTo(a.coastLife, 4);
    expect(b.coastParts).toBeCloseTo(a.coastParts, 4);
    expect(b.coastElec).toBeCloseTo(a.coastElec, 5);
    expect(b.ore).toBeCloseTo(a.ore, 3);
    expect(b.made).toBeCloseTo(a.made, 3);
    expect(b.oreFeed).toBeCloseTo(a.oreFeed, 3);
    expect(b.credits).toBeCloseTo(a.credits, 2);

    const crew = SHIP_CLASSES.tug!.crew;
    expect(a.coast).toBeCloseTo(1 - SHIP_TRANSIT_WEAR_PER_DAY, 3);
    expect(a.coastParts).toBeCloseTo(1 - PARTS_PER_SHIP_DAY, 3);
    expect(a.coastLife).toBeCloseTo(1 - crew * LIFE_PER_PERSON_DAY, 3);
    expect(a.coastElec).toBeCloseTo(1 - crew * ELEC_PER_PERSON_DAY, 4);
    expect(a.dry).toBeCloseTo(0.6 - SHIP_CONDITION_DROP_PER_DAY, 3);
    expect(a.skiff).toBeCloseTo(0.25 + SHIP_RECOVER_PER_DAY * SHIPYARD_REPAIR_FACTOR, 3);
    expect(a.heal).toBeCloseTo(0.4 + CONDITION_RECOVER_PER_DAY, 3);
    expect(a.bayElec).toBeLessThan(1);
    expect(a.bayLife).toBeCloseTo(2 - SHIP_CLASSES.skiff!.crew * LIFE_PER_PERSON_DAY, 3);
  }, 120_000);

  it("repairs a stocked skiff in a rented bay and a worn facility on 96 s steps", async () => {
    const ctx = await boot();
    const prep = await prepare(ctx);
    expect(prep.yardOwner).not.toBe("Live Hauler");
    const days = 4;
    advanceLive(ctx.sim, days * 86400);

    const skiff = conditionOf(ctx, "ships", "ship_skiff");
    expect(skiff).toBeGreaterThanOrEqual(0.65 - 1e-6);
    expect(skiff).toBeCloseTo(0.25 + days * SHIP_RECOVER_PER_DAY * SHIPYARD_REPAIR_FACTOR, 2);

    const partsLeft = lotTons(ctx, prep.bayId, "machinery_parts");
    const repairDraw = days * (PARTS_PER_SHIP_DAY + SHIP_REPAIR_PARTS_PER_DAY * SHIPYARD_REPAIR_FACTOR);
    expect(partsLeft).toBeLessThan(5 - 0.5);
    expect(partsLeft).toBeCloseTo(5 - repairDraw, 3);
    expect(lotTons(ctx, prep.bayId, "life_support")).toBeCloseTo(2 - days * SHIP_CLASSES.skiff!.crew * LIFE_PER_PERSON_DAY, 4);
    expect(lotTons(ctx, prep.bayId, "electronics")).toBeCloseTo(1 - days * SHIP_CLASSES.skiff!.crew * ELEC_PER_PERSON_DAY, 4);
    expect(lotTons(ctx, prep.bayId, "electronics")).toBeLessThan(1);

    const healed = conditionOf(ctx, "facilities", "fac_heal");
    expect(healed).toBeGreaterThan(0.4 + days * CONDITION_RECOVER_PER_DAY * 0.9);
    expect(healed).toBeCloseTo(0.4 + days * CONDITION_RECOVER_PER_DAY, 2);

    const dry = conditionOf(ctx, "ships", "ship_dry");
    expect(dry).toBeCloseTo(Math.max(0.25, 0.6 - days * SHIP_CONDITION_DROP_PER_DAY), 2);
    expect(dry).toBeLessThan(0.6);
  }, 180_000);

  it("uses 1.5 t of parts per 1.0 condition on daily and live steps", async () => {
    const days = 2;
    const repair = SHIP_REPAIR_PARTS_PER_CONDITION * SHIP_RECOVER_PER_DAY * days;
    const stock = PARTS_PER_SHIP_DAY * days + repair + 1;
    async function run(mode: "daily" | "live") {
      const ctx = await boot(77);
      stripWorld(ctx);
      const corp = await register(ctx, "Ratio Hull");
      const spec = SHIP_CLASSES.hauler!;
      ctx.sim.db
        .prepare(
          "INSERT INTO ships (id, owner_corp_id, name, class, state, body_id, dry_mass_tons, isp_s, tank_tons, tank_capacity, cargo_capacity, crew, ask_price, flight_json, condition, created_sim_time) VALUES ('ship_ratio', ?, 'Ratio', 'hauler', 'orbiting', 'vesta', ?, ?, 0, ?, ?, ?, NULL, NULL, 0.5, ?)",
        )
        .run(corp.id, spec.dry, spec.isp, spec.tank, spec.cargo, spec.crew, ctx.sim.simTime);
      ctx.sim.db
        .prepare("INSERT INTO containers (id, kind, body_id, owner_corp_id, capacity_tons, warehouse_id, lease_id, ship_id) VALUES ('box_ratio', 'hold', 'vesta', ?, ?, NULL, NULL, 'ship_ratio')")
        .run(corp.id, spec.cargo);
      stockWarehouse(ctx, corp.id, "vesta", { life_support: 5, electronics: 1, biotech: 1, machinery_parts: stock });
      if (mode === "daily") ctx.sim.advance(days * 86400);
      else advanceLive(ctx.sim, days * 86400);
      const condition = conditionOf(ctx, "ships", "ship_ratio");
      const left = lotTons(ctx, `box_${corp.id}_vesta`, "machinery_parts");
      return { condition, spent: stock - left };
    }
    const daily = await run("daily");
    const live = await run("live");
    const gained = daily.condition - 0.5;
    expect(gained).toBeCloseTo(days * SHIP_RECOVER_PER_DAY, 3);
    expect(live.condition).toBeCloseTo(daily.condition, 4);
    expect(daily.spent - PARTS_PER_SHIP_DAY * days).toBeCloseTo(repair, 4);
    expect((daily.spent - PARTS_PER_SHIP_DAY * days) / gained).toBeCloseTo(1.5, 3);
    expect(live.spent).toBeCloseTo(daily.spent, 4);
  }, 120_000);

  it("arrives a 282-day transit near 0.72 with no spare parts and at 1.0 with spare parts", async () => {
    const transitDays = 282;
    const horizonDays = 300;
    const wear = SHIP_TRANSIT_WEAR_PER_DAY * transitDays;
    const spare = wear * SHIP_REPAIR_PARTS_PER_CONDITION;
    const routineLeft = PARTS_PER_SHIP_DAY * (horizonDays - transitDays);
    const daily = await coastTransit("daily", transitDays, horizonDays, routineFor(horizonDays), spare);
    const micro = await coastTransit("micro", transitDays, horizonDays, routineFor(horizonDays), spare);
    expect(spare).toBeGreaterThan(0.42);
    expect(spare).toBeLessThan(0.43);
    expect(daily.bare).toBeCloseTo(1 - wear, 3);
    expect(daily.bare).toBeCloseTo(0.72, 2);
    expect(daily.spared).toBeCloseTo(1, 4);
    expect(daily.bareParts).toBeCloseTo(routineLeft, 3);
    expect(daily.spareParts).toBeCloseTo(routineLeft, 3);
    // 96-second steps through the same hold draw. A full advanceLive of 282 days
    // is hundreds of thousands of world ticks; this loop is that step size on the
    // transit draw, and the next test checks advanceLive against advance.
    expect(micro.bare).toBeCloseTo(daily.bare, 3);
    expect(micro.spared).toBeCloseTo(daily.spared, 4);
    expect(micro.bareParts).toBeCloseTo(daily.bareParts, 4);
    expect(micro.spareParts).toBeCloseTo(daily.spareParts, 4);
  }, 180_000);

  it("matches advanceLive to advance on in-transit spare parts", async () => {
    const days = 2;
    const horizonDays = 20;
    const spare = SHIP_TRANSIT_WEAR_PER_DAY * days * SHIP_REPAIR_PARTS_PER_CONDITION;
    const routine = routineFor(horizonDays);
    const daily = await coastTransit("daily", days, horizonDays, routine, spare);
    const live = await coastTransit("live", days, horizonDays, routine, spare);
    const micro = await coastTransit("micro", days, horizonDays, routine, spare);
    expect(daily.spared).toBeCloseTo(1, 4);
    expect(daily.bare).toBeCloseTo(1 - SHIP_TRANSIT_WEAR_PER_DAY * days, 4);
    expect(live.bare).toBeCloseTo(daily.bare, 4);
    expect(live.spared).toBeCloseTo(daily.spared, 4);
    expect(live.bareParts).toBeCloseTo(daily.bareParts, 4);
    expect(live.spareParts).toBeCloseTo(daily.spareParts, 4);
    expect(micro.bareParts).toBeCloseTo(live.bareParts, 4);
    expect(micro.spareParts).toBeCloseTo(live.spareParts, 4);
    expect(micro.bare).toBeCloseTo(live.bare, 4);
    expect(micro.spared).toBeCloseTo(live.spared, 4);
  }, 120_000);
});

/** Drop the seeded economy so a long coast is not paying for every legacy plant. */
function stripWorld(ctx: AppContext): void {
  for (const table of [
    "orders",
    "reservations",
    "standing_orders",
    "constructions",
    "sites",
    "facilities",
    "leases",
    "offers",
    "space_bids",
    "lots",
    "ships",
    "containers",
    "warehouses",
  ]) {
    ctx.sim.db.exec(`DELETE FROM ${table}`);
  }
}

function routineFor(days: number): number {
  return PARTS_PER_SHIP_DAY * days;
}

/**
 * Two tugs on one coast. `ship_bare` carries routine machinery_parts for the filed
 * horizon and no spare. `ship_spare` also carries enough spare to cancel `spare`
 * tonnes of wear. `micro` steps the transit draw at 96 game-seconds, which is the
 * live tick, without also ticking the rest of the economy.
 */
async function coastTransit(
  mode: "daily" | "live" | "micro",
  transitDays: number,
  horizonDays: number,
  routine: number,
  spare: number,
): Promise<{ bare: number; spared: number; bareParts: number; spareParts: number }> {
  const ctx = await boot(76);
  stripWorld(ctx);
  const corp = await register(ctx, `Coast ${mode}`);
  const spec = SHIP_CLASSES.tug!;
  const life = spec.crew * LIFE_PER_PERSON_DAY * (horizonDays + 2);
  const elec = spec.crew * ELEC_PER_PERSON_DAY * (horizonDays + 2);
  const plant = (id: string, parts: number) => {
    const flight = JSON.stringify({
      toBodyId: "mars",
      fromBodyId: "vesta",
      departAt: ctx.sim.simTime - 100,
      arriveAt: ctx.sim.simTime + horizonDays * 86400,
      deltaV: 1,
      deltaVDepart: 0.5,
      deltaVArrive: 0.5,
      burnedTons: 1,
      frameId: "sun",
      mu: 1.327e11,
      r0: [2.2e8, 0, 0],
      v0: [0, 22, 0],
      preference: "min_delta_v",
      propellantPerTonneDry: 0.1,
      coastRate: 1,
      conditionAtDeparture: 1,
    });
    ctx.sim.db
      .prepare(
        "INSERT INTO ships (id, owner_corp_id, name, class, state, body_id, dry_mass_tons, isp_s, tank_tons, tank_capacity, cargo_capacity, crew, ask_price, flight_json, condition, created_sim_time) VALUES (?, ?, ?, 'tug', 'in_transit', 'vesta', ?, ?, 0, ?, ?, ?, NULL, ?, 1, ?)",
      )
      .run(id, corp.id, id, spec.dry, spec.isp, spec.tank, spec.cargo, spec.crew, flight, ctx.sim.simTime);
    ctx.sim.db
      .prepare("INSERT INTO containers (id, kind, body_id, owner_corp_id, capacity_tons, warehouse_id, lease_id, ship_id) VALUES (?, 'hold', 'vesta', ?, ?, NULL, NULL, ?)")
      .run(`box_${id}`, corp.id, spec.cargo, id);
    for (const [commodity, qty] of [
      ["life_support", life],
      ["electronics", elec],
      ["machinery_parts", parts],
    ] as const) {
      ctx.sim.db
        .prepare("INSERT INTO lots (id, container_id, commodity, tons, reserved_tons) VALUES (?, ?, ?, ?, 0)")
        .run(`lot_${id}_${commodity}`, `box_${id}`, commodity, qty);
    }
  };
  plant("ship_bare", routine);
  plant("ship_spare", routine + spare);
  if (mode === "daily") ctx.sim.advance(transitDays * 86400);
  else if (mode === "live") advanceLive(ctx.sim, transitDays * 86400);
  else {
    const ships = ctx.sim.db.prepare("SELECT * FROM ships WHERE id IN ('ship_bare', 'ship_spare')").all();
    const draw = ctx.sim as unknown as { drawTransitUpkeep(ship: unknown, days: number): void };
    const steps = Math.round((transitDays * 86400) / 96);
    const dt = 96 / 86400;
    ctx.sim.db.exec("BEGIN");
    for (let i = 0; i < steps; i++) {
      ctx.sim.simTime += 96;
      for (const ship of ships) draw.drawTransitUpkeep(ship, dt);
      if (i % 900 === 899) {
        ctx.sim.db.exec("COMMIT");
        ctx.sim.db.exec("BEGIN");
      }
    }
    ctx.sim.db.exec("COMMIT");
  }
  return {
    bare: conditionOf(ctx, "ships", "ship_bare"),
    spared: conditionOf(ctx, "ships", "ship_spare"),
    bareParts: lotTons(ctx, "box_ship_bare", "machinery_parts"),
    spareParts: lotTons(ctx, "box_ship_spare", "machinery_parts"),
  };
}

describe("exchange import on live steps", () => {
  function prepareWater(ctx: AppContext): void {
    ctx.sim.db.prepare("UPDATE body_tastes SET taste = 1 WHERE body_id = 'earth' AND commodity = 'water_ice'").run();
    ctx.sim.db.prepare("DELETE FROM demand_events WHERE body_id = 'earth'").run();
    ctx.sim.db
      .prepare("INSERT INTO demand_events (body_id, commodity, kind, started_at, ends_at, days) VALUES ('earth', 'luxury_goods', 'glut', ?, ?, 30)")
      .run(ctx.sim.simTime, ctx.sim.simTime + 30 * 86400);
    ctx.sim.db
      .prepare(
        `DELETE FROM lots WHERE commodity = 'water_ice' AND container_id IN (
           SELECT id FROM containers WHERE body_id = 'earth' AND kind IN ('warehouse_owner', 'bay')
         )`,
      )
      .run();
    ctx.sim.db.prepare("DELETE FROM body_stock WHERE body_id = 'earth' AND commodity = 'water_ice'").run();
    ctx.sim.db.prepare("INSERT INTO body_stock (body_id, commodity, tons, reserved_tons) VALUES ('earth', 'water_ice', 10, 0)").run();
  }

  function waterTons(ctx: AppContext): number {
    const row = ctx.sim.db.prepare("SELECT tons AS n FROM body_stock WHERE body_id = 'earth' AND commodity = 'water_ice'").get() as { n: number } | undefined;
    return row?.n ?? 0;
  }

  it("adds the daily import once, matching advance(86400) rather than once per 96 s step", async () => {
    const daily = await boot(105);
    const live = await boot(105);
    prepareWater(daily);
    prepareWater(live);
    daily.sim.advance(86400);
    advanceLive(live.sim, 86400);

    const take = 10 * 0.01 + 0.1;
    const imported = 180 * 0.01;
    expect(waterTons(daily)).toBeCloseTo(10 - take + imported, 4);
    expect(waterTons(live)).toBeCloseTo(waterTons(daily), 6);
    expect(waterTons(live)).toBeGreaterThan(10 - take);
  }, 120_000);
});
