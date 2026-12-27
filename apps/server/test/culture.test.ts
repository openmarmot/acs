import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  CITY_RESIDENT_CAPACITY,
  CULTURE_CITY_WEIGHT,
  CULTURE_DAILY_RATE,
  CULTURE_MIGRATION_CAP_FRACTION,
  CULTURE_MIGRATION_DEADBAND,
  CULTURE_MIGRATION_FLOOR_FRACTION,
  LABOR_POOL_PAYROLL_RELIEF,
  WORKERS,
  cityResidentCount,
  cityTaxPerDay,
  cultureExpansionComponent,
  culturePayrollScale,
  cultureStep,
  cultureStrandedPenalty,
  cultureTarget,
  cultureUpkeepComponent,
  laborPoolCoveredWorkers,
  newCityResidents,
  payrollBillPeople,
  payrollPerPersonDay,
} from "../src/content.js";
import { createApp, type AppContext } from "../src/http.js";

const open: AppContext[] = [];

async function boot(): Promise<AppContext> {
  const dir = mkdtempSync(path.join(tmpdir(), "acs-culture-"));
  const ctx = await createApp({ dbPath: path.join(dir, "acs.db"), tick: false, worldSeed: 1 });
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

function insertFacility(
  ctx: AppContext,
  id: string,
  corpId: string,
  bodyId: string,
  kind: string,
  capacity: number,
  condition: number,
  active = 1,
  residents: number | null = kind === "city" ? cityResidentCount(capacity, condition) : null,
): void {
  ctx.sim.db
    .prepare(
      "INSERT INTO facilities (id, body_id, owner_corp_id, kind, name, capacity, active, ask_price, condition, created_sim_time, residents) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)",
    )
    .run(id, bodyId, corpId, kind, id, capacity, active, condition, ctx.sim.simTime, residents);
}

function insertShip(ctx: AppContext, id: string, corpId: string, bodyId: string, tank: number, condition = 1): void {
  ctx.sim.db
    .prepare(
      "INSERT INTO ships (id, owner_corp_id, name, class, state, body_id, dry_mass_tons, isp_s, tank_tons, tank_capacity, cargo_capacity, crew, ask_price, flight_json, condition, created_sim_time) VALUES (?, ?, ?, 'hauler', 'orbiting', ?, 40, 900, ?, 160, 50, 6, NULL, NULL, ?, ?)",
    )
    .run(id, corpId, id, bodyId, tank, condition, ctx.sim.simTime);
  ctx.sim.db
    .prepare(
      "INSERT INTO containers (id, kind, body_id, owner_corp_id, capacity_tons, warehouse_id, lease_id, ship_id) VALUES (?, 'hold', ?, ?, 50, NULL, NULL, ?)",
    )
    .run(`box_${id}`, bodyId, corpId, id);
}

function setCulture(ctx: AppContext, corpId: string, culture: number, home: string | null = "earth"): void {
  ctx.sim.db.prepare("UPDATE corporations SET culture = ?, home_body_id = ? WHERE id = ?").run(culture, home, corpId);
}

function cultureOf(ctx: AppContext, corpId: string): number {
  return (ctx.sim.db.prepare("SELECT culture FROM corporations WHERE id = ?").get(corpId) as { culture: number }).culture;
}

function residentsOf(ctx: AppContext, facilityId: string): number {
  return (ctx.sim.db.prepare("SELECT residents FROM facilities WHERE id = ?").get(facilityId) as { residents: number }).residents;
}

function stockCity(ctx: AppContext, corpId: string, bodyId: string): void {
  const boxId = `box_${corpId}_${bodyId}`;
  ctx.sim.db
    .prepare(
      "INSERT INTO containers (id, kind, body_id, owner_corp_id, capacity_tons, warehouse_id, lease_id, ship_id) VALUES (?, 'warehouse_owner', ?, ?, 5000, NULL, NULL, NULL)",
    )
    .run(boxId, bodyId, corpId);
  for (const [commodity, qty] of [
    ["life_support", 40],
    ["machinery_parts", 10],
    ["electronics", 4],
    ["biotech", 4],
  ] as const) {
    ctx.sim.db
      .prepare("INSERT INTO lots (id, container_id, commodity, tons, reserved_tons) VALUES (?, ?, ?, ?, 0)")
      .run(`lot_${boxId}_${commodity}`, boxId, commodity, qty);
  }
}

describe("culture formulas", () => {
  it("maps upkeep, stranded ships, expansion, payroll, and the daily rate", () => {
    expect(cultureUpkeepComponent(1)).toBeCloseTo(15, 8);
    expect(cultureUpkeepComponent(0.75)).toBeCloseTo(0, 8);
    expect(cultureUpkeepComponent(0.25)).toBeCloseTo(-30, 8);
    expect(cultureUpkeepComponent(null)).toBe(0);
    expect(cultureStrandedPenalty(0)).toBe(0);
    expect(cultureStrandedPenalty(2)).toBe(-10);
    expect(cultureStrandedPenalty(4)).toBe(-15);
    expect(cultureExpansionComponent(0)).toBe(0);
    expect(cultureExpansionComponent(2)).toBe(20);
    expect(cultureExpansionComponent(4)).toBe(35);
    expect(cultureTarget(15, 0, 0)).toBe(65);
    expect(cultureTarget(15, 0, 20)).toBe(85);
    expect(cultureTarget(15, 0, 40)).toBe(100);
    expect(cultureTarget(-30, -15, 0)).toBe(5);
    expect(culturePayrollScale(100)).toBeCloseTo(0.8, 8);
    expect(culturePayrollScale(50)).toBeCloseTo(1, 8);
    expect(culturePayrollScale(0)).toBeCloseTo(1.4, 8);
    expect(culturePayrollScale(75)).toBeCloseTo(0.9, 8);
    expect(culturePayrollScale(25)).toBeCloseTo(1.2, 8);
    expect(cultureStep(50, 80, 1)).toBe(52);
    expect(cultureStep(50, 20, 1)).toBe(48);
    expect(cultureStep(50, 51, 1)).toBe(51);
    expect(cultureStep(50, 80, 0.25)).toBe(50.5);
    expect(CULTURE_DAILY_RATE).toBe(2);
    expect(CULTURE_CITY_WEIGHT).toBe(10);
    expect(newCityResidents(CITY_RESIDENT_CAPACITY)).toBe(100);
  });
});

describe("culture drivers and smoothing", () => {
  it("caps turtling at 65, reaches 85–100 with healthy expansion, and drops below 50 with neglect and stranded ships", async () => {
    const ctx = await boot();
    const turtle = await register(ctx, "Home Turtle");
    insertFacility(ctx, "fac_turtle", turtle.id, "earth", "mine_metal", 10, 1);
    insertShip(ctx, "ship_turtle", turtle.id, "earth", 160, 1);
    setCulture(ctx, turtle.id, 50, "earth");
    const turtleView = ctx.sim.cultureView(turtle.id);
    expect(turtleView.drivers.upkeep).toBeCloseTo(15, 6);
    expect(turtleView.drivers.expansion).toBe(0);
    expect(turtleView.target).toBeCloseTo(65, 6);
    expect(turtleView.healthyExpansionBodies).toEqual([]);

    const expand = await register(ctx, "Clean Expand");
    insertFacility(ctx, "fac_exp_home", expand.id, "earth", "mine_metal", 10, 1);
    insertFacility(ctx, "fac_exp_phobos", expand.id, "phobos", "mine_metal", 10, 1);
    insertFacility(ctx, "fac_exp_ceres", expand.id, "ceres", "mine_water", 10, 1);
    insertShip(ctx, "ship_exp", expand.id, "earth", 160, 1);
    setCulture(ctx, expand.id, 50, "earth");
    const expandView = ctx.sim.cultureView(expand.id);
    expect(expandView.healthyExpansionBodies).toEqual(["ceres", "phobos"]);
    expect(expandView.drivers.expansion).toBe(20);
    expect(expandView.target).toBeGreaterThanOrEqual(85);
    expect(expandView.target).toBeLessThanOrEqual(100);

    const wide = await register(ctx, "Wide Expand");
    insertFacility(ctx, "fac_wide_home", wide.id, "earth", "mine_metal", 10, 1);
    for (const [i, body] of ["phobos", "deimos", "ceres", "vesta"].entries()) {
      insertFacility(ctx, `fac_wide_${i}`, wide.id, body, "mine_metal", 10, 1);
    }
    setCulture(ctx, wide.id, 50, "earth");
    expect(ctx.sim.cultureView(wide.id).target).toBe(100);

    const neglect = await register(ctx, "Worn Fleet");
    insertFacility(ctx, "fac_neglect", neglect.id, "earth", "mine_metal", 10, 0.3);
    insertShip(ctx, "ship_neglect_a", neglect.id, "ceres", 0, 0.3);
    insertShip(ctx, "ship_neglect_b", neglect.id, "vesta", 0, 0.3);
    setCulture(ctx, neglect.id, 50, "earth");
    const neglectView = ctx.sim.cultureView(neglect.id);
    expect(neglectView.drivers.upkeep).toBeLessThan(0);
    expect(neglectView.drivers.strandedPenalty).toBe(-10);
    expect(neglectView.target).toBeLessThan(50);
  });

  it("excludes idle facilities and rate-limits culture to ±2 per day", async () => {
    const ctx = await boot();
    const corp = await register(ctx, "Idle Mix");
    insertFacility(ctx, "fac_run", corp.id, "earth", "mine_metal", 10, 1, 1);
    insertFacility(ctx, "fac_idle", corp.id, "phobos", "mine_metal", 10, 0.25, 0);
    setCulture(ctx, corp.id, 50, "earth");
    const view = ctx.sim.cultureView(corp.id);
    expect(view.drivers.upkeep).toBeCloseTo(15, 6);
    expect(view.healthyExpansionBodies).toEqual([]);
    expect(view.target).toBeCloseTo(65, 6);

    const aligned = Math.ceil(ctx.sim.simTime / 86400) * 86400;
    ctx.sim.simTime = aligned;
    ctx.sim.db.prepare("UPDATE clock SET sim_time = ? WHERE id = 1").run(aligned);
    ctx.sim.advance(86400);
    expect(cultureOf(ctx, corp.id)).toBeCloseTo(52, 6);
    ctx.sim.db.prepare("UPDATE facilities SET condition = 0.25 WHERE id = 'fac_run'").run();
    ctx.sim.advance(86400);
    expect(cultureOf(ctx, corp.id)).toBeCloseTo(50, 6);
  });
});

describe("culture payroll", () => {
  it("applies culturePayrollScale in chargePayroll and still grants labor-pool relief", async () => {
    const ctx = await boot();
    const corp = await register(ctx, "Culture Pay");
    insertFacility(ctx, "fac_pay_pit", corp.id, "vesta", "mine_metal", 10, 1);
    insertFacility(ctx, "fac_pay_city", corp.id, "vesta", "city", CITY_RESIDENT_CAPACITY, 1, 1, 400);
    setCulture(ctx, corp.id, 100, "vesta");
    const workers = WORKERS.mine_metal ?? 0;
    const rate = payrollPerPersonDay(workers);
    const billed = payrollBillPeople(workers, workers, 400);
    expect(laborPoolCoveredWorkers(workers, 400)).toBe(workers);
    expect(billed).toBeCloseTo(workers - workers * LABOR_POOL_PAYROLL_RELIEF, 8);

    const beforeHigh = (ctx.sim.db.prepare("SELECT credits FROM corporations WHERE id = ?").get(corp.id) as { credits: number }).credits;
    ctx.sim.advance(86400);
    const highPaid = beforeHigh - (ctx.sim.db.prepare("SELECT credits FROM corporations WHERE id = ?").get(corp.id) as { credits: number }).credits;
    const highScale = culturePayrollScale(cultureOf(ctx, corp.id) > 99 ? 100 : cultureOf(ctx, corp.id));
    expect(highPaid).toBeGreaterThan(0);

    const low = await register(ctx, "Low Culture Pay");
    insertFacility(ctx, "fac_low_pit", low.id, "vesta", "mine_metal", 10, 1);
    insertFacility(ctx, "fac_low_city", low.id, "vesta", "city", CITY_RESIDENT_CAPACITY, 1, 1, 400);
    setCulture(ctx, low.id, 0, "vesta");
    const profile = await ctx.app.inject({ method: "GET", url: `/api/corporations/${low.id}` });
    expect(profile.json().culture).toBe(0);
    expect(profile.json().payrollPerDay).toBeCloseTo(rate * billed * culturePayrollScale(0), 4);
    expect(profile.json().payrollPerDay).toBeGreaterThan(rate * billed);

    const mid = await register(ctx, "Mid Culture Pay");
    insertFacility(ctx, "fac_mid_pit", mid.id, "vesta", "mine_metal", 10, 1);
    insertFacility(ctx, "fac_mid_city", mid.id, "vesta", "city", CITY_RESIDENT_CAPACITY, 1, 1, 400);
    setCulture(ctx, mid.id, 50, "vesta");
    const midProfile = await ctx.app.inject({ method: "GET", url: `/api/corporations/${mid.id}` });
    expect(midProfile.json().payrollPerDay).toBeCloseTo(rate * billed * culturePayrollScale(50), 4);
    void highScale;
    void highPaid;
  });
});

describe("population migration", () => {
  it("holds inside the ±3 deadband, caps flow at 0.5% of capacity, and keeps the 20% housing floor", async () => {
    const ctx = await boot();
    const low = await register(ctx, "Low Culture City");
    const high = await register(ctx, "High Culture City");
    const mid = await register(ctx, "Mean Culture City");
    insertFacility(ctx, "fac_low_hab", low.id, "ceres", "city", CITY_RESIDENT_CAPACITY, 1, 1, 800);
    insertFacility(ctx, "fac_high_hab", high.id, "vesta", "city", CITY_RESIDENT_CAPACITY, 1, 1, 200);
    insertFacility(ctx, "fac_mid_hab", mid.id, "pallas", "city", CITY_RESIDENT_CAPACITY, 1, 1, 500);
    stockCity(ctx, low.id, "ceres");
    stockCity(ctx, high.id, "vesta");
    stockCity(ctx, mid.id, "pallas");
    ctx.sim.db.prepare("UPDATE corporations SET culture = 50").run();
    setCulture(ctx, low.id, 40, "ceres");
    setCulture(ctx, high.id, 70, "vesta");
    setCulture(ctx, mid.id, 50, "pallas");

    const beforeLow = residentsOf(ctx, "fac_low_hab");
    const beforeHigh = residentsOf(ctx, "fac_high_hab");
    const beforeMid = residentsOf(ctx, "fac_mid_hab");
    ctx.sim.advance(6 * 3600);
    expect(residentsOf(ctx, "fac_mid_hab")).toBeCloseTo(beforeMid, 4);
    expect(beforeLow - residentsOf(ctx, "fac_low_hab")).toBeGreaterThan(0);
    expect(beforeLow - residentsOf(ctx, "fac_low_hab")).toBeLessThanOrEqual(CITY_RESIDENT_CAPACITY * CULTURE_MIGRATION_CAP_FRACTION * 0.25 + 1e-6);
    expect(residentsOf(ctx, "fac_high_hab") - beforeHigh).toBeGreaterThan(0);
    expect(residentsOf(ctx, "fac_high_hab") - beforeHigh).toBeLessThanOrEqual(CITY_RESIDENT_CAPACITY * CULTURE_MIGRATION_CAP_FRACTION * 0.25 + 1e-6);
    ctx.sim.db.prepare("UPDATE corporations SET culture = 50").run();
    setCulture(ctx, low.id, 20, "ceres");
    setCulture(ctx, high.id, 90, "vesta");
    const dayLow = residentsOf(ctx, "fac_low_hab");
    const dayHigh = residentsOf(ctx, "fac_high_hab");
    ctx.sim.advance(86400);
    expect(dayLow - residentsOf(ctx, "fac_low_hab")).toBeLessThanOrEqual(CITY_RESIDENT_CAPACITY * CULTURE_MIGRATION_CAP_FRACTION + 1e-6);
    expect(residentsOf(ctx, "fac_high_hab") - dayHigh).toBeLessThanOrEqual(CITY_RESIDENT_CAPACITY * CULTURE_MIGRATION_CAP_FRACTION + 1e-6);

    const floorCorp = await register(ctx, "Floor City");
    insertFacility(ctx, "fac_floor_hab", floorCorp.id, "eros", "city", CITY_RESIDENT_CAPACITY, 1, 1, 200);
    stockCity(ctx, floorCorp.id, "eros");
    setCulture(ctx, floorCorp.id, 10, "eros");
    for (let i = 0; i < 8; i++) {
      setCulture(ctx, floorCorp.id, 10, "eros");
      setCulture(ctx, high.id, 90, "vesta");
      ctx.sim.advance(86400);
    }
    const housing = cityResidentCount(CITY_RESIDENT_CAPACITY, 1);
    expect(residentsOf(ctx, "fac_floor_hab")).toBeGreaterThanOrEqual(CULTURE_MIGRATION_FLOOR_FRACTION * housing - 1e-6);

    ctx.sim.db.prepare("UPDATE facilities SET residents = 1000, condition = 1 WHERE id = 'fac_high_hab'").run();
    setCulture(ctx, high.id, 95, "vesta");
    setCulture(ctx, low.id, 10, "ceres");
    ctx.sim.db.prepare("UPDATE facilities SET residents = 800 WHERE id = 'fac_low_hab'").run();
    const fullBefore = residentsOf(ctx, "fac_high_hab");
    ctx.sim.advance(86400);
    expect(residentsOf(ctx, "fac_high_hab")).toBeLessThanOrEqual(cityResidentCount(CITY_RESIDENT_CAPACITY, 1) + 1e-6);
    expect(residentsOf(ctx, "fac_high_hab")).toBeCloseTo(fullBefore, 4);
    expect(CULTURE_MIGRATION_DEADBAND).toBe(3);
  });

  it("reads stored residents in residentCount, city tax, and labor-pool coverage", async () => {
    const ctx = await boot();
    const corp = await register(ctx, "Stored Census");
    insertFacility(ctx, "fac_store_pit", corp.id, "vesta", "mine_metal", 10, 1);
    insertFacility(ctx, "fac_store_hab", corp.id, "vesta", "city", CITY_RESIDENT_CAPACITY, 1, 1, 250);
    stockCity(ctx, corp.id, "vesta");
    ctx.sim.db.prepare("UPDATE body_purses SET credits = 50000, reserved_credits = 0 WHERE body_id = 'vesta'").run();
    expect(ctx.sim.residentCount(corp.id, "vesta")).toBe(250);
    const workers = WORKERS.mine_metal ?? 0;
    expect(laborPoolCoveredWorkers(workers, ctx.sim.residentCount(corp.id, "vesta"))).toBe(workers);
    const card = await ctx.app.inject({ method: "GET", url: "/api/facilities/fac_store_hab" });
    expect(card.json().residents).toBe(250);
    expect(card.json().taxPerDay).toBeGreaterThan(0);
    expect(cityTaxPerDay(250, card.json().amenity)).toBeCloseTo(card.json().taxPerDay, 4);
    expect(cityTaxPerDay(1000, card.json().amenity)).toBeGreaterThan(card.json().taxPerDay);

    ctx.sim.db.prepare("UPDATE facilities SET condition = 0.2, residents = 250 WHERE id = 'fac_store_hab'").run();
    expect(ctx.sim.residentCount(corp.id, "vesta")).toBe(cityResidentCount(CITY_RESIDENT_CAPACITY, 0.2));
  });
});

describe("culture briefing, public view, and alerts", () => {
  it("publishes the culture block, public culture, and a single culture_low transition", async () => {
    const ctx = await boot();
    const corp = await register(ctx, "Brief Culture");
    insertFacility(ctx, "fac_brief", corp.id, "earth", "mine_metal", 10, 1);
    setCulture(ctx, corp.id, 50, "earth");
    const brief = await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(corp.token) });
    expect(brief.statusCode, brief.body).toBe(200);
    const block = brief.json().culture;
    expect(block.score).toBe(50);
    expect(block.target).toBeCloseTo(65, 6);
    expect(block.dailyDelta).toBeCloseTo(2, 6);
    expect(block.payrollMultiplier).toBeCloseTo(1, 6);
    expect(block.drivers).toEqual({ upkeep: 15, strandedPenalty: 0, expansion: 0 });
    expect(block.healthyExpansionBodies).toEqual([]);
    expect(brief.json().corp.culture).toBe(50);

    const profile = await ctx.app.inject({ method: "GET", url: `/api/corporations/${corp.id}` });
    expect(profile.json().culture).toBe(50);
    const board = await ctx.app.inject({ method: "GET", url: "/api/leaderboard" });
    expect(board.json().find((row: { id: string }) => row.id === corp.id).culture).toBe(50);

    setCulture(ctx, corp.id, 34, "earth");
    ctx.sim.advance(6 * 3600);
    const low = ctx.sim.db
      .prepare("SELECT type, severity, open FROM events WHERE corp_id = ? AND type = 'culture_low' ORDER BY id DESC")
      .all(corp.id) as Array<{ type: string; severity: string; open: number }>;
    expect(low).toHaveLength(1);
    expect(low[0]?.severity).toBe("warning");
    expect(low[0]?.open).toBe(1);
    ctx.sim.advance(86400);
    const again = ctx.sim.db.prepare("SELECT COUNT(*) AS n FROM events WHERE corp_id = ? AND type = 'culture_low'").get(corp.id) as { n: number };
    expect(again.n).toBe(1);

    setCulture(ctx, corp.id, 46, "earth");
    ctx.sim.advance(6 * 3600);
    const resolved = ctx.sim.db
      .prepare("SELECT type FROM events WHERE corp_id = ? AND type = 'culture_low_resolved'")
      .all(corp.id) as Array<{ type: string }>;
    expect(resolved).toHaveLength(1);
    const stillOpen = ctx.sim.db.prepare("SELECT open FROM events WHERE corp_id = ? AND type = 'culture_low'").get(corp.id) as { open: number };
    expect(stillOpen.open).toBe(0);

    const daily = ctx.sim.db.prepare("SELECT COUNT(*) AS n FROM events WHERE corp_id = ? AND type = 'culture'").get(corp.id) as { n: number };
    expect(daily.n).toBe(0);
  });
});
