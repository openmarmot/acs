import { readFileSync, mkdtempSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BODIES, cross, dot, escapeDeltaV, getBody, norm, propellantForDeltaV, propellantForLoadedTank, relativeState, semiMajorAxisAu, sunDistanceAu } from "@acs/astro";
import { afterEach, describe, expect, it } from "vitest";
import { ACTIVITY_GREEN_MS, ACTIVITY_WRITE_INTERVAL_MS, ACTIVITY_YELLOW_MS, activityBand } from "../src/activity.js";
import {
  BACKSTORY_MAX,
  BIOTECH_PER_PERSON_DAY,
  BUILD,
  CITY_RESIDENT_CAPACITY,
  ELECTRONICS_PER_RESIDENT_DAY,
  EXCHANGE_CLAMP_MAX,
  EXCHANGE_CONSUME_FLOOR,
  EXCHANGE_CONSUME_FRACTION,
  EXCHANGE_DAILY_NOISE,
  EXCHANGE_IMPORT_FRACTION,
  EXCHANGE_IMPORT_LINE,
  EXCHANGE_OPENING_BODIES,
  EXCHANGE_EVENT_DAILY_CHANCE,
  EXCHANGE_EVENT_MAX_DAYS,
  EXCHANGE_EVENT_MIN_DAYS,
  EXCHANGE_GLUT_CONSUMPTION,
  EXCHANGE_GLUT_TARGET,
  EXCHANGE_MINT_PER_RESIDENT_DAY,
  EXCHANGE_SHORTAGE_CONSUMPTION,
  EXCHANGE_SHORTAGE_TARGET,
  EXCHANGE_TASTE_MAX,
  EXCHANGE_TASTE_MIN,
  clampExchangeMid,
  demandEventMultipliers,
  exchangeDailyConsumption,
  exchangeNoiseFactor,
  LABOR_POOL_PAYROLL_RELIEF,
  COMMODITIES,
  CONDITION_DROP_PER_DAY,
  CONDITION_FLOOR,
  CONDITION_RECOVER_PER_DAY,
  CONDITION_REPAIR_THRESHOLD,
  DEFAULT_SPEED,
  DEPOSITS,
  ELEC_PER_PERSON_DAY,
  EXCHANGE_MINT_PER_WORKER_DAY,
  EXCHANGE_MINT_PURSE_CAP_PER_SITE,
  FACILITY_KINDS,
  FACILITY_REPAIR_PARTS_PER_DAY,
  LEGACY_BACKSTORIES,
  RETIRED_LEGACY_BACKSTORIES,
  LEGACY_FACILITY_CONDITION,
  LEGACY_SHIP_CONDITION,
  LIFE_PER_PERSON_DAY,
  LUXURY_MINT_BONUS,
  LUXURY_PER_RESIDENT_DAY,
  LUXURY_RECOVERY_BONUS,
  MINE_DEPOSITS,
  PARTS_PER_FACILITY_DAY,
  PARTS_PER_SHIP_DAY,
  REFERENCE_PRICES,
  SCRAPPABLE,
  SEEDED_CITIES,
  SEEDED_HOPPERS,
  SITE_FEE_ADDON,
  CITY_AMENITY_MIN,
  CITY_TAX_PER_RESIDENT_DAY,
  CITY_TAX_PURSE_FLOOR,
  cityAmenityScale,
  cityTaxPerDay,
  cityTaxPurseScale,
  cityResidentCount,
  cityRecoveryPerDay,
  luxuryFulfillment,
  residentMintScale,
  payrollBillPeople,
  SEEDED_YARD_PRICES,
  SHIP_ACCEL_CONDITION_BASE,
  SHIP_CLASSES,
  SHIP_CONDITION_DROP_PER_DAY,
  SHIP_CONDITION_FLOOR,
  SHIP_DOCKED_PARTS_PER_DAY,
  SHIP_ISP_CONDITION_BASE,
  SHIP_RECOVER_PER_DAY,
  SHIP_REPAIR_PARTS_PER_CONDITION,
  SHIP_REPAIR_PARTS_PER_DAY,
  SHIP_TRANSIT_WEAR_PER_DAY,
  accelConditionFactor,
  effectiveAccel,
  effectiveIsp,
  ispConditionFactor,
  projectTransitArrival,
  SHIPYARD_REPAIR_FACTOR,
  SITE_CAPS,
  TRANSFORMS,
  WORKERS,
  dailySiteFee,
  depositOf,
  OUTPUT_FLOOR,
  outputEfficiency,
  outputFactor,
  payrollPerPersonDay,
  driftExchangeMid,
  exchangeAskPrice,
  exchangeBidPrice,
  exchangeBodyIds,
  exchangeMintCredits,
  exchangeTargetMid,
  exchangeTargetStock,
  siteCapsFor,
  type Commodity,
  fixedBuildCredits,
  isShipClass,
  mineCapFor,
  shipClassIds,
  worldRules,
} from "../src/content.js";
import { LUNA_COLOR, MARS_COLOR, TERRA_COLOR, colorDistance, nextCorpColor } from "../src/colors.js";
import { openDatabase } from "../src/db.js";
import { createApp, type AppContext } from "../src/http.js";
import { apiSchema } from "../src/schema.js";
import { creditsNegativeMessage } from "../src/sim.js";

const open: AppContext[] = [];

async function boot(now?: () => number, worldSeed?: number): Promise<AppContext> {
  const dir = mkdtempSync(path.join(tmpdir(), "acs-"));
  const ctx = await createApp({ dbPath: path.join(dir, "acs.db"), tick: false, now, worldSeed });
  open.push(ctx);
  return ctx;
}

afterEach(async () => {
  while (open.length) {
    const ctx = open.pop();
    if (ctx) await ctx.close();
  }
});

async function register(ctx: AppContext, name: string): Promise<{ token: string; id: string; credits: number; color: string }> {
  const res = await ctx.app.inject({ method: "POST", url: "/api/corporations", payload: { name } });
  expect(res.statusCode, res.body).toBe(200);
  const body = res.json();
  return { token: body.token, id: body.corporation.id, credits: body.corporation.credits, color: body.corporation.color };
}

function auth(token: string) {
  return { authorization: `Bearer ${token}` };
}

function creditLedger(ctx: AppContext): { sum: number; rows: Array<{ id: string; credits: number; reserved_credits: number }> } {
  const rows = ctx.sim.db.prepare("SELECT id, credits, reserved_credits FROM corporations").all() as Array<{
    id: string;
    credits: number;
    reserved_credits: number;
  }>;
  return { sum: rows.reduce((total, row) => total + row.credits, 0), rows };
}

function stockHauler(ctx: AppContext, corpId: string): void {
  const box = ctx.sim.db.prepare("SELECT id FROM containers WHERE owner_corp_id = ? AND body_id = 'earth' AND kind = 'bay'").get(corpId) as {
    id: string;
  };
  for (const [commodity, qty] of [
    ["refined_metals", 25],
    ["machinery_parts", 10],
    ["electronics", 2],
  ] as const) {
    const lot = ctx.sim.db
      .prepare("SELECT id FROM lots WHERE container_id = ? AND commodity = ?")
      .get(box.id, commodity) as { id: string } | undefined;
    if (lot) ctx.sim.db.prepare("UPDATE lots SET tons = ?, reserved_tons = 0 WHERE id = ?").run(qty, lot.id);
    else {
      ctx.sim.db
        .prepare("INSERT INTO lots (id, container_id, commodity, tons, reserved_tons) VALUES (?, ?, ?, ?, 0)")
        .run(`lot_${corpId}_${commodity}`, box.id, commodity, qty);
    }
  }
}

describe("acs world", () => {
  it("lists every player route from http.ts except the clock and the token", () => {
    const source = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "../src/http.ts"), "utf8");
    const found = [...source.matchAll(/app\.(get|post|patch|delete)\(\s*"([^"]+)"/g)].map((match) => ({
      method: match[1]!.toUpperCase(),
      path: match[2]!,
    }));
    expect(found.length).toBeGreaterThan(40);
    const skip = new Set(["POST /api/sim/clock", "GET /api/corporations/:id/token"]);
    const listed = new Set(apiSchema().routes.map((route) => `${route.method} ${route.path}`));
    for (const route of found) {
      const key = `${route.method} ${route.path}`;
      if (skip.has(key)) {
        expect(listed.has(key)).toBe(false);
        continue;
      }
      expect(listed.has(key), key).toBe(true);
    }
    for (const key of listed) {
      expect(found.some((route) => `${route.method} ${route.path}` === key), key).toBe(true);
    }
  });

  it("returns live and mean heliocentric AU on each body", async () => {
    const ctx = await boot();
    const res = await ctx.app.inject({ method: "GET", url: "/api/world/bodies" });
    expect(res.statusCode).toBe(200);
    const rows = res.json() as Array<{ id: string; sunDistanceAu: number; semiMajorAxisAu: number }>;
    expect(rows).toHaveLength(36);
    const byId = new Map(rows.map((row) => [row.id, row]));
    const t = ctx.sim.simTime;
    const sun = byId.get("sun");
    const earth = byId.get("earth");
    const moon = byId.get("moon");
    expect(sun?.sunDistanceAu).toBe(0);
    expect(sun?.semiMajorAxisAu).toBe(0);
    expect(earth?.sunDistanceAu).toBeGreaterThan(0.9);
    expect(earth?.sunDistanceAu).toBeLessThan(1.1);
    expect(earth?.semiMajorAxisAu).toBeCloseTo(1, 2);
    expect(Math.abs((moon?.sunDistanceAu ?? 0) - (earth?.sunDistanceAu ?? 0))).toBeLessThan(0.01);
    expect(moon?.semiMajorAxisAu).toBeCloseTo(earth?.semiMajorAxisAu ?? 0, 6);
    expect(moon?.semiMajorAxisAu).toBeGreaterThan(0.5);
    for (const id of ["mercury", "mars", "bennu", "eros", "didymos", "ceres", "pallas", "psyche", "hektor", "chariklo", "jupiter", "saturn", "uranus", "neptune", "pluto", "eris", "io", "titan"]) {
      const row = byId.get(id);
      expect(row?.sunDistanceAu).toBeCloseTo(sunDistanceAu(id, t), 8);
      expect(row?.semiMajorAxisAu).toBeCloseTo(semiMajorAxisAu(id, t), 8);
    }
    expect(byId.get("jupiter")?.semiMajorAxisAu).toBeGreaterThan(5);
    expect(byId.get("jupiter")?.semiMajorAxisAu).toBeLessThan(5.5);
    expect(byId.get("neptune")?.sunDistanceAu).toBeGreaterThan(29);
    expect(byId.get("neptune")?.sunDistanceAu).toBeLessThan(31);
    expect(byId.get("pluto")?.semiMajorAxisAu).toBeCloseTo(39.482, 2);
    expect(byId.get("pluto")?.sunDistanceAu).toBeGreaterThan(29);
    expect(byId.get("pluto")?.sunDistanceAu).toBeLessThan(50);
    const schema = await ctx.app.inject({ method: "GET", url: "/api/schema" });
    const route = schema.json().routes.find((row: { path: string }) => row.path === "/api/world/bodies");
    expect(route.summary).toMatch(/sunDistanceAu/);
    expect(route.exampleResponse.bodies[0].sunDistanceAu).toEqual(expect.any(Number));
    expect(route.exampleResponse.bodies[0].semiMajorAxisAu).toEqual(expect.any(Number));
  });

  it("returns a concise educational description for every body without dropping gameplay fields", async () => {
    const ctx = await boot();
    const res = await ctx.app.inject({ method: "GET", url: "/api/world/bodies" });
    expect(res.statusCode).toBe(200);
    const rows = res.json() as Array<{
      id: string;
      description: string;
      grokipediaUrl: string;
      deposits: Record<string, number>;
      depositsDeplete: boolean;
      facilitySites: { cap: number };
      sunDistanceAu: number;
      semiMajorAxisAu: number;
      depositNote: string;
    }>;
    expect(rows.map((row) => row.id).sort()).toEqual(BODIES.map((body) => body.id).sort());
    for (const row of rows) {
      const body = getBody(row.id);
      const text = body.description;
      expect(row.description).toBe(text);
      expect(row.grokipediaUrl).toBe(body.grokipediaUrl);
      expect(row.grokipediaUrl).toMatch(/^https:\/\/grokipedia\.com\/page\/[A-Za-z0-9_()]+$/);
      expect(text.length).toBeGreaterThanOrEqual(80);
      expect(text.length).toBeLessThanOrEqual(320);
      const sentences = text.split(/[.!?](?=\s|$)/).filter((part) => part.trim() !== "");
      expect(sentences.length).toBeGreaterThanOrEqual(1);
      expect(sentences.length).toBeLessThanOrEqual(2);
      expect(row.depositsDeplete).toBe(false);
      expect(row.depositNote).toMatch(/do not deplete/i);
      expect(row.facilitySites.cap).toEqual(expect.any(Number));
      expect(row.sunDistanceAu).toEqual(expect.any(Number));
      expect(row.semiMajorAxisAu).toEqual(expect.any(Number));
      expect(row.deposits).toEqual(expect.any(Object));
    }
    const schema = await ctx.app.inject({ method: "GET", url: "/api/schema" });
    const route = schema.json().routes.find((row: { path: string }) => row.path === "/api/world/bodies");
    expect(route.summary).toMatch(/description/);
    expect(route.summary).toMatch(/grokipediaUrl/);
    expect(route.exampleResponse.bodies[0].description).toBe(getBody("earth").description);
    expect(route.exampleResponse.bodies[0].grokipediaUrl).toBe(getBody("earth").grokipediaUrl);
  });

  it("serves the playbook and rejects a missing token", async () => {
    const ctx = await boot();
    const play = await ctx.app.inject({ method: "GET", url: "/play.md" });
    expect(play.statusCode).toBe(200);
    expect(play.body).toContain("/api/corporations/");
    expect(play.body).toContain("POST /api/corporations");
    expect(play.body).toContain("Do not call POST /api/sim/clock or GET /api/corporations/:id/token.");
    expect(play.body).toContain("curl");
    const briefing = await ctx.app.inject({ method: "GET", url: "/api/me/briefing" });
    expect(briefing.statusCode).toBe(401);
    expect(briefing.json().message).toMatch(/Bearer/);
    const missing = await ctx.app.inject({ method: "GET", url: "/api/no-such" });
    expect(missing.statusCode).toBe(404);
    expect(missing.json().error).toBe("not_found");
    const home = await ctx.app.inject({ method: "GET", url: "/" });
    if (home.statusCode === 200) {
      expect(String(home.headers["content-type"])).toMatch(/html/);
      expect(home.body).toContain("ACS");
    } else {
      expect(home.statusCode).toBe(404);
    }
    const escaped = await ctx.app.inject({ method: "GET", url: "/../package.json" });
    expect(escaped.body).not.toContain("\"name\": \"acs\"");
  });

  it("keeps corporations and the sim clock across a restart, ignoring downtime", async () => {
    let wall = 1_700_000_000_000;
    const dir = mkdtempSync(path.join(tmpdir(), "acs-"));
    const dbPath = path.join(dir, "acs.db");
    const first = await createApp({ dbPath, tick: false, now: () => wall });
    const created = await register(first, "Persistence Mining");
    const before = first.sim.simTime;
    await first.close();
    wall += 120_000;
    const second = await createApp({ dbPath, tick: false, now: () => wall });
    open.push(second);
    expect(Math.abs(second.sim.simTime - before)).toBeLessThan(1);
    const briefing = await second.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(created.token) });
    expect(briefing.statusCode).toBe(200);
    expect(briefing.json().corp.name).toBe("Persistence Mining");
  });

  it("buys a starter ship and a listed facility", async () => {
    const ctx = await boot();
    const corp = await register(ctx, "Kepler Cartage");
    const earth = await ctx.app.inject({ method: "GET", url: "/api/markets/earth" });
    const ship = earth.json().assets.find((asset: { assetType: string }) => asset.assetType === "ship");
    expect(ship).toBeTruthy();
    const bought = await ctx.app.inject({
      method: "POST",
      url: "/api/assets/buy",
      headers: auth(corp.token),
      payload: { assetType: "ship", assetId: ship.assetId },
    });
    expect(bought.statusCode, bought.body).toBe(200);
    const moon = await ctx.app.inject({ method: "GET", url: "/api/markets/moon" });
    const facility = moon.json().assets.find((asset: { assetType: string }) => asset.assetType === "facility");
    expect(facility).toBeTruthy();
    const boughtFac = await ctx.app.inject({
      method: "POST",
      url: "/api/assets/buy",
      headers: auth(corp.token),
      payload: { assetType: "facility", assetId: facility.assetId },
    });
    expect(boughtFac.statusCode, boughtFac.body).toBe(200);
    const briefing = await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(corp.token) });
    const sites = briefing.json().sites as Array<{ ships: unknown[]; facilities: Array<{ id: string }> }>;
    expect(sites.some((site) => site.ships.length > 0)).toBe(true);
    expect(sites.some((site) => site.facilities.some((fac) => fac.id === facility.assetId))).toBe(true);
    expect(briefing.json().corp.population).toBeGreaterThan(0);
  });

  it("rents warehouse space and pays rent as time advances", async () => {
    const ctx = await boot();
    const corp = await register(ctx, "Bay and Bale");
    const market = await ctx.app.inject({ method: "GET", url: "/api/markets/earth" });
    const ask = market.json().space.asks[0];
    expect(ask.tons).toBeGreaterThan(50);
    const before = (await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(corp.token) })).json().corp.credits as number;
    const lease = await ctx.app.inject({
      method: "POST",
      url: "/api/leases",
      headers: auth(corp.token),
      payload: { warehouseId: ask.warehouseId, tons: 50 },
    });
    expect(lease.statusCode, lease.body).toBe(200);
    ctx.sim.advance(86400);
    const briefing = await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(corp.token) });
    const site = briefing.json().sites.find((row: { bodyId: string }) => row.bodyId === "earth");
    expect(site.freeStorageTons).toBeGreaterThanOrEqual(50);
    expect(site.leases[0].tons).toBe(50);
    expect(site.leases[0].warehouseName).toBe(ask.name);
    expect(site.leases[0].storedTons).toBe(0);
    const station = await ctx.app.inject({ method: "GET", url: `/api/warehouses/${ask.warehouseId}` });
    const listedLease = station.json().leases.find((row: { id: string }) => row.id === lease.json().leaseId);
    expect(listedLease).toMatchObject({ tenantName: "Bay and Bale", tons: 50, storedTons: 0, seizable: false });
    const terra = (await ctx.app.inject({ method: "GET", url: "/api/leaderboard" })).json().find((row: { name: string }) => row.name === "Terra Directorate") as { id: string };
    const terraToken = (await ctx.app.inject({ method: "GET", url: `/api/corporations/${terra.id}/token` })).json().token as string;
    const ownerBrief = await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(terraToken) });
    const owned = ownerBrief.json().sites.find((row: { bodyId: string }) => row.bodyId === "earth").warehousesOwned.find((row: { id: string }) => row.id === ask.warehouseId);
    expect(owned.leases[0].id).toBe(lease.json().leaseId);
    expect(owned.storedTons).toBeGreaterThan(0);
    expect(owned.leasedTons).toBeGreaterThanOrEqual(50);
    const expected = 50 * ask.rate;
    expect(before - briefing.json().corp.credits).toBeCloseTo(expected, 4);
  });

  it("fills a local market order and settles a bilateral deal at the same body", async () => {
    const ctx = await boot();
    const alpha = await register(ctx, "Alpha Exchange");
    const beta = await register(ctx, "Beta Exchange");
    const market = await ctx.app.inject({ method: "GET", url: "/api/markets/earth" });
    const ask = market.json().space.asks[0];
    const prop = market.json().commodities.propellant.asks[0];
    expect(prop.price).toBeGreaterThan(0);
    for (const token of [alpha.token, beta.token]) {
      const lease = await ctx.app.inject({
        method: "POST",
        url: "/api/leases",
        headers: auth(token),
        payload: { warehouseId: ask.warehouseId, tons: 40 },
      });
      expect(lease.statusCode, lease.body).toBe(200);
    }
    const buy = await ctx.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: auth(alpha.token),
      payload: { bodyId: "earth", commodity: "propellant", side: "buy", quantity: 12, price: prop.price },
    });
    expect(buy.statusCode, buy.body).toBe(200);
    expect(buy.json().filled).toBeCloseTo(12, 4);
    const offer = await ctx.app.inject({
      method: "POST",
      url: "/api/offers",
      headers: auth(alpha.token),
      payload: {
        toCorpId: beta.id,
        bodyId: "earth",
        goodsOffered: [{ commodity: "propellant", tons: 4 }],
        creditsRequested: 1500,
        note: "four tonnes, earth side",
      },
    });
    expect(offer.statusCode, offer.body).toBe(200);
    const accept = await ctx.app.inject({
      method: "POST",
      url: `/api/offers/${offer.json().id}/accept`,
      headers: auth(beta.token),
    });
    expect(accept.statusCode, accept.body).toBe(200);
    const alphaBrief = (await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(alpha.token) })).json();
    const betaBrief = (await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(beta.token) })).json();
    const alphaEarth = alphaBrief.sites.find((site: { bodyId: string }) => site.bodyId === "earth");
    const betaEarth = betaBrief.sites.find((site: { bodyId: string }) => site.bodyId === "earth");
    expect(alphaEarth.inventory.propellant).toBeCloseTo(8, 4);
    expect(betaEarth.inventory.propellant).toBeCloseTo(4, 4);
    expect(betaBrief.corp.credits).toBeLessThan(beta.credits);
    expect(alphaBrief.corp.credits).toBeGreaterThan(0);
  });

  it("refuses an underfueled launch with a corrective message, then flies a fueled ship to arrival", async () => {
    const ctx = await boot();
    const corp = await register(ctx, "Transit Line");
    const market = await ctx.app.inject({ method: "GET", url: "/api/markets/earth" });
    const ship = market.json().assets.find((asset: { assetType: string }) => asset.assetType === "ship");
    const ask = market.json().space.asks[0];
    const bought = await ctx.app.inject({
      method: "POST",
      url: "/api/assets/buy",
      headers: auth(corp.token),
      payload: { assetType: "ship", assetId: ship.assetId },
    });
    expect(bought.statusCode, bought.body).toBe(200);
    const leased = await ctx.app.inject({
      method: "POST",
      url: "/api/leases",
      headers: auth(corp.token),
      payload: { warehouseId: ask.warehouseId, tons: 200 },
    });
    expect(leased.statusCode, leased.body).toBe(200);
    const dumped = await ctx.app.inject({
      method: "POST",
      url: `/api/ships/${ship.assetId}/unload`,
      headers: auth(corp.token),
      payload: { commodity: "propellant", tons: 160 },
    });
    expect(dumped.statusCode, dumped.body).toBe(200);
    const dry = await ctx.app.inject({
      method: "POST",
      url: `/api/ships/${ship.assetId}/launch`,
      headers: auth(corp.token),
      payload: { toBodyId: "moon", preference: "min_delta_v" },
    });
    expect(dry.statusCode).toBe(400);
    expect(dry.json().error).toBe("insufficient_propellant");
    expect(dry.json().message).toMatch(/propellant/i);
    expect(dry.json().message).toMatch(/load/i);

    const reloaded = await ctx.app.inject({
      method: "POST",
      url: `/api/ships/${ship.assetId}/load`,
      headers: auth(corp.token),
      payload: { commodity: "propellant", tons: 160 },
    });
    expect(reloaded.statusCode, reloaded.body).toBe(200);
    const launch = await ctx.app.inject({
      method: "POST",
      url: `/api/ships/${ship.assetId}/launch`,
      headers: auth(corp.token),
      payload: { toBodyId: "moon", preference: "min_delta_v" },
    });
    expect(launch.statusCode, launch.body).toBe(200);
    const plan = launch.json();
    expect(plan.arriveAt).toBeGreaterThan(plan.departAt);
    ctx.sim.advance(plan.arriveAt - ctx.sim.simTime + 10);
    const briefing = await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(corp.token) });
    const moon = briefing.json().sites.find((site: { bodyId: string }) => site.bodyId === "moon");
    expect(moon).toBeTruthy();
    expect(moon.ships.some((row: { id: string; state: string }) => row.id === ship.assetId && row.state === "orbiting")).toBe(true);
    const events = await ctx.app.inject({ method: "GET", url: "/api/me/events?since=0", headers: auth(corp.token) });
    expect(events.json().events.some((event: { type: string }) => event.type === "arrival")).toBe(true);
  });

  it("classifies last-active age at 5 and 10 minutes", () => {
    expect(ACTIVITY_GREEN_MS).toBe(5 * 60 * 1000);
    expect(ACTIVITY_YELLOW_MS).toBe(10 * 60 * 1000);
    expect(ACTIVITY_WRITE_INTERVAL_MS).toBeGreaterThanOrEqual(2_000);
    expect(ACTIVITY_WRITE_INTERVAL_MS).toBeLessThanOrEqual(10_000);
    const t0 = 1_700_000_000_000;
    expect(activityBand(null, t0)).toBe("red");
    expect(activityBand(Number.NaN, t0)).toBe("red");
    expect(activityBand(t0, t0)).toBe("green");
    expect(activityBand(t0, t0 + ACTIVITY_GREEN_MS)).toBe("green");
    expect(activityBand(t0, t0 + ACTIVITY_GREEN_MS + 1)).toBe("yellow");
    expect(activityBand(t0, t0 + ACTIVITY_YELLOW_MS)).toBe("yellow");
    expect(activityBand(t0, t0 + ACTIVITY_YELLOW_MS + 1)).toBe("red");
    const observer = readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../web/src/activity.ts"), "utf8");
    expect(observer).toContain("5 * 60 * 1000");
    expect(observer).toContain("10 * 60 * 1000");
    expect(observer).toContain("never connected");
    expect(observer).toContain("active ${minutes} min ago");
  });

  it("records last activity when a token is used and throttles the write", async () => {
    let wall = 1_700_000_000_000;
    const ctx = await boot(() => wall);
    const corp = await register(ctx, "Signal Corps");
    const other = await register(ctx, "Quiet Books");

    const row = async (id: string) => {
      const res = await ctx.app.inject({ method: "GET", url: "/api/leaderboard" });
      expect(res.statusCode).toBe(200);
      const found = res.json().find((entry: { id: string }) => entry.id === id);
      expect(found).toBeTruthy();
      return found as { id: string; lastActiveMs: number | null };
    };

    expect((await row(corp.id)).lastActiveMs).toBeNull();
    expect((await row(other.id)).lastActiveMs).toBeNull();

    const briefing = await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(corp.token) });
    expect(briefing.statusCode).toBe(200);
    expect((await row(corp.id)).lastActiveMs).toBe(wall);
    expect((await row(other.id)).lastActiveMs).toBeNull();
    expect(activityBand(wall, wall)).toBe("green");

    const stamped = wall;
    wall += ACTIVITY_WRITE_INTERVAL_MS - 1;
    const events = await ctx.app.inject({ method: "GET", url: "/api/me/events?since=0", headers: auth(corp.token) });
    expect(events.statusCode).toBe(200);
    expect((await row(corp.id)).lastActiveMs).toBe(stamped);

    wall += 1;
    const denied = await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth("acs_not_a_token") });
    expect(denied.statusCode).toBe(401);
    const revealed = await ctx.app.inject({ method: "GET", url: `/api/corporations/${corp.id}/token` });
    expect(revealed.statusCode).toBe(200);
    expect(revealed.json()).toEqual({ id: corp.id, name: "Signal Corps", token: corp.token });
    expect((await row(corp.id)).lastActiveMs).toBe(stamped);

    const missed = await ctx.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: auth(corp.token),
      payload: {},
    });
    expect(missed.statusCode).toBe(400);
    expect((await row(corp.id)).lastActiveMs).toBe(wall);

    const snapshot = await ctx.app.inject({ method: "GET", url: "/api/world/snapshot" });
    const profile = await ctx.app.inject({ method: "GET", url: `/api/corporations/${corp.id}` });
    expect(snapshot.json().leaderboard.find((entry: { id: string }) => entry.id === corp.id).lastActiveMs).toBe(wall);
    expect(profile.json().lastActiveMs).toBe(wall);
    expect(snapshot.body).not.toContain(corp.token);
    expect(profile.body).not.toContain(corp.token);
    expect((await ctx.app.inject({ method: "GET", url: "/api/leaderboard" })).body).not.toContain(corp.token);

    wall += 50;
    const otherBrief = await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(other.token) });
    expect(otherBrief.statusCode).toBe(200);
    expect((await row(other.id)).lastActiveMs).toBe(wall);
    expect((await row(corp.id)).lastActiveMs).toBe(wall - 50);
  });

  it("keeps a previously issued token working after a stored token is added", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "acs-"));
    const dbPath = path.join(dir, "acs.db");
    const first = await createApp({ dbPath, tick: false, now: () => 5_000 });
    const created = await register(first, "Old Token Mining");
    await first.close();

    const raw = new DatabaseSync(dbPath);
    raw.prepare("UPDATE corporations SET token = NULL WHERE id = ?").run(created.id);
    raw.close();

    const second = await createApp({ dbPath, tick: false, now: () => 9_000 });
    open.push(second);
    const briefing = await second.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(created.token) });
    expect(briefing.statusCode, briefing.body).toBe(200);
    expect(briefing.json().corp.name).toBe("Old Token Mining");

    const revealed = await second.app.inject({ method: "GET", url: `/api/corporations/${created.id}/token` });
    expect(revealed.statusCode).toBe(200);
    expect(revealed.json().token).not.toBe(created.token);
    expect(String(revealed.json().token)).toMatch(/^acs_[0-9a-f]+$/);
    const again = await second.app.inject({
      method: "GET",
      url: "/api/me/briefing",
      headers: auth(revealed.json().token as string),
    });
    expect(again.statusCode, again.body).toBe(200);
    const board = await second.app.inject({ method: "GET", url: "/api/leaderboard" });
    expect(board.json().find((entry: { id: string }) => entry.id === created.id).lastActiveMs).toBe(9_000);
  });

  it("adds token and last-active columns when opening an older database", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "acs-"));
    const dbPath = path.join(dir, "acs.db");
    const raw = new DatabaseSync(dbPath);
    raw.exec(`CREATE TABLE corporations (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      token_hash TEXT NOT NULL UNIQUE,
      credits REAL NOT NULL,
      reserved_credits REAL NOT NULL DEFAULT 0,
      legacy INTEGER NOT NULL DEFAULT 0,
      created_sim_time REAL NOT NULL
    )`);
    raw.prepare(
      "INSERT INTO corporations (id, name, token_hash, credits, reserved_credits, legacy, created_sim_time) VALUES (?, ?, ?, ?, 0, 0, 0)",
    ).run("corp_old", "Old Books", "abc", 1);
    raw.close();

    const db = openDatabase(dbPath);
    const names = (db.prepare("PRAGMA table_info(corporations)").all() as { name: string }[]).map((column) => column.name);
    expect(names).toContain("token");
    expect(names).toContain("last_active_ms");
    expect(names).toContain("color");
    expect(names).toContain("backstory");
    const row = db.prepare("SELECT name, token, last_active_ms, color FROM corporations WHERE id = ?").get("corp_old") as {
      name: string;
      token: string | null;
      last_active_ms: number | null;
      color: string | null;
    };
    expect(row).toEqual({ name: "Old Books", token: null, last_active_ms: null, color: null });
    const story = db.prepare("SELECT backstory FROM corporations WHERE id = ?").get("corp_old") as { backstory: string };
    expect(story.backstory).toBe("");
    db.close();
  });

  it("cancels leftover city standing buys and releases their reserved credits", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "acs-"));
    const dbPath = path.join(dir, "acs.db");
    const first = await createApp({ dbPath, tick: false });
    open.push(first);
    const terra = first.sim.db.prepare("SELECT id FROM corporations WHERE name = 'Terra Directorate'").get() as { id: string };
    first.sim.db.exec("ALTER TABLE standing_orders ADD COLUMN city_demand INTEGER NOT NULL DEFAULT 0");
    first.sim.db
      .prepare("INSERT INTO standing_orders (id, corp_id, body_id, commodity, side, target_tons, limit_price, batch_tons, active, city_demand) VALUES ('std_city', ?, 'earth', 'biotech', 'buy', 1, 100, 1, 1, 1)")
      .run(terra.id);
    first.sim.db
      .prepare(
        "INSERT INTO orders (id, body_id, corp_id, commodity, side, qty_remaining, price, status, standing_id, created_sim_time, exchange) VALUES ('ord_city', 'earth', ?, 'biotech', 'buy', 1, 100, 'open', 'std_city', ?, 0)",
      )
      .run(terra.id, first.sim.simTime);
    first.sim.db.prepare("UPDATE corporations SET reserved_credits = 101 WHERE id = ?").run(terra.id);
    await first.close();
    open.pop();
    const second = await createApp({ dbPath, tick: false });
    open.push(second);
    const reserved = second.sim.db.prepare("SELECT reserved_credits FROM corporations WHERE id = ?").get(terra.id) as { reserved_credits: number };
    const standing = second.sim.db.prepare("SELECT COUNT(*) AS n FROM standing_orders").get() as { n: number };
    const order = second.sim.db.prepare("SELECT status FROM orders WHERE id = 'ord_city'").get() as { status: string };
    const columns = second.sim.db.prepare("PRAGMA table_info(standing_orders)").all() as { name: string }[];
    expect(reserved.reserved_credits).toBe(0);
    expect(standing.n).toBe(0);
    expect(order.status).toBe("cancelled");
    expect(columns.some((column) => column.name === "city_demand")).toBe(false);
  });

  it("refuses a database that still has the residents table", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "acs-"));
    const dbPath = path.join(dir, "acs.db");
    const raw = new DatabaseSync(dbPath);
    raw.exec("CREATE TABLE residents (corp_id TEXT, body_id TEXT, count INTEGER)");
    raw.close();
    expect(() => openDatabase(dbPath)).toThrow(/residents table/);
  });

  it("lists ships and a corporation's locations and events without tokens", async () => {
    const ctx = await boot();
    const listed = await ctx.app.inject({ method: "GET", url: "/api/ships" });
    expect(listed.statusCode).toBe(200);
    const ships = listed.json().ships as Array<{
      id: string;
      name: string;
      class: string;
      ownerName: string;
      status: string;
      bodyId: string;
      flight: null | { r0?: unknown; fromBodyId: string; toBodyId: string; departIso: string; arriveIso: string };
    }>;
    expect(ships.map((ship) => `${ship.name}:${ship.class}`).sort()).toEqual([
      "Authority Hauler:hauler",
      "Compact Tanker:tanker",
      "Directorate Runner:hauler",
      "Kourou Hopper:hopper",
      "Shackleton Hopper:hopper",
      "Surplus Hauler:hauler",
      "Tharsis Tug:tug",
    ]);
    const snap = await ctx.app.inject({ method: "GET", url: "/api/world/snapshot" });
    const snapShips = snap.json().ships as Array<{ name: string; class: string }>;
    expect(snapShips.map((ship) => `${ship.name}:${ship.class}`).sort()).toEqual([
      "Authority Hauler:hauler",
      "Compact Tanker:tanker",
      "Directorate Runner:hauler",
      "Kourou Hopper:hopper",
      "Shackleton Hopper:hopper",
      "Surplus Hauler:hauler",
      "Tharsis Tug:tug",
    ]);
    const recipes = await ctx.app.inject({ method: "GET", url: "/api/world/recipes" });
    const tug = (recipes.json().build as Array<{ id: string; kind: string; shipClass?: string }>).find((recipe) => recipe.id === "tug");
    expect(tug?.kind).toBe("ship");
    expect(tug?.shipClass).toBe("tug");
    expect(ships.every((ship) => ship.status === "orbiting" && ship.flight === null)).toBe(true);
    expect(listed.body).not.toMatch(/"token"/);

    const board = await ctx.app.inject({ method: "GET", url: "/api/leaderboard" });
    const terra = board.json().find((entry: { name: string }) => entry.name === "Terra Directorate") as { id: string };
    const luna = board.json().find((entry: { name: string }) => entry.name === "Luna Compact") as { id: string };
    const profile = await ctx.app.inject({ method: "GET", url: `/api/corporations/${terra.id}` });
    expect(profile.statusCode).toBe(200);
    const terraBody = profile.json();
    expect(terraBody.credits).toBe(5_000_000);
    expect(terraBody.population).toBeGreaterThan(0);
    expect(terraBody.shipCount).toBe(3);
    expect(terraBody.facilityCount).toBe(19);
    const earth = terraBody.locations.find((location: { bodyId: string | null }) => location.bodyId === "earth");
    expect(earth.name).toBe("Earth");
    expect(earth.warehouses[0].name).toBe("Quito Depot");
    expect(earth.warehouses[0].inventory.propellant).toBeGreaterThan(0);
    expect(earth.inventory.metal_ore).toBeGreaterThan(0);
    expect(earth.facilities.some((facility: { kind: string }) => facility.kind === "shipyard")).toBe(true);
    expect(earth.ships.map((ship: { name: string }) => ship.name).sort()).toEqual(["Directorate Runner", "Kourou Hopper", "Surplus Hauler"]);
    expect(terraBody.locations.some((location: { kind: string }) => location.kind === "in_transit")).toBe(false);
    expect(profile.body).not.toContain("token");

    const quiet = await ctx.app.inject({ method: "GET", url: `/api/corporations/${terra.id}/events` });
    expect(quiet.statusCode).toBe(200);
    expect(quiet.json().events).toEqual([]);
    const missing = await ctx.app.inject({ method: "GET", url: "/api/corporations/corp_missing/events" });
    expect(missing.statusCode).toBe(404);
    const bad = await ctx.app.inject({ method: "GET", url: `/api/corporations/${terra.id}/events?limit=0` });
    expect(bad.statusCode).toBe(400);
    const huge = await ctx.app.inject({ method: "GET", url: `/api/corporations/${terra.id}/events?limit=201` });
    expect(huge.statusCode).toBe(400);

    const alpha = await register(ctx, "Observer Line");
    const beta = await register(ctx, "Observer Books");
    const moon = await ctx.app.inject({ method: "GET", url: "/api/markets/moon" });
    const facility = moon.json().assets.find((asset: { assetType: string }) => asset.assetType === "facility");
    const boughtFac = await ctx.app.inject({
      method: "POST",
      url: "/api/assets/buy",
      headers: auth(alpha.token),
      payload: { assetType: "facility", assetId: facility.assetId },
    });
    expect(boughtFac.statusCode, boughtFac.body).toBe(200);

    const market = await ctx.app.inject({ method: "GET", url: "/api/markets/earth" });
    const ask = market.json().space.asks[0];
    const prop = market.json().commodities.propellant.asks[0];
    const ship = market.json().assets.find((asset: { assetType: string }) => asset.assetType === "ship");
    for (const token of [alpha.token, beta.token]) {
      const lease = await ctx.app.inject({
        method: "POST",
        url: "/api/leases",
        headers: auth(token),
        payload: { warehouseId: ask.warehouseId, tons: 40 },
      });
      expect(lease.statusCode, lease.body).toBe(200);
    }
    const buy = await ctx.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: auth(alpha.token),
      payload: { bodyId: "earth", commodity: "propellant", side: "buy", quantity: 12, price: prop.price },
    });
    expect(buy.statusCode, buy.body).toBe(200);
    const afterTrade = await ctx.app.inject({ method: "GET", url: `/api/corporations/${alpha.id}` });
    const rented = afterTrade.json().locations.find((location: { bodyId: string | null }) => location.bodyId === "earth");
    expect(rented.bays[0].tons).toBe(40);
    expect(rented.bays[0].inventory.propellant).toBeCloseTo(12, 4);
    const ownedMoon = afterTrade.json().locations.find((location: { bodyId: string | null }) => location.bodyId === "moon");
    expect(ownedMoon.facilities.some((row: { id: string }) => row.id === facility.assetId)).toBe(true);

    const offer = await ctx.app.inject({
      method: "POST",
      url: "/api/offers",
      headers: auth(alpha.token),
      payload: {
        toCorpId: beta.id,
        bodyId: "earth",
        goodsOffered: [{ commodity: "propellant", tons: 4 }],
        creditsRequested: 1500,
      },
    });
    expect(offer.statusCode, offer.body).toBe(200);
    const accept = await ctx.app.inject({
      method: "POST",
      url: `/api/offers/${offer.json().id}/accept`,
      headers: auth(beta.token),
    });
    expect(accept.statusCode, accept.body).toBe(200);

    const boughtShip = await ctx.app.inject({
      method: "POST",
      url: "/api/assets/buy",
      headers: auth(alpha.token),
      payload: { assetType: "ship", assetId: ship.assetId },
    });
    expect(boughtShip.statusCode, boughtShip.body).toBe(200);
    const launch = await ctx.app.inject({
      method: "POST",
      url: `/api/ships/${ship.assetId}/launch`,
      headers: auth(alpha.token),
      payload: { toBodyId: "moon", preference: "min_delta_v" },
    });
    expect(launch.statusCode, launch.body).toBe(200);

    const again = await ctx.app.inject({ method: "GET", url: "/api/ships" });
    const flying = again.json().ships.find((row: { id: string }) => row.id === ship.assetId);
    expect(["in_transit", "departing"]).toContain(flying.status);
    expect(flying.ownerId).toBe(alpha.id);
    expect(flying.ownerName).toBe("Observer Line");
    expect(flying.flight.fromBodyId).toBe("earth");
    expect(flying.flight.toBodyId).toBe("moon");
    expect(flying.flight.departIso).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(flying.flight.arriveIso).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(flying.flight).not.toHaveProperty("r0");
    expect(again.body).not.toContain(alpha.token);

    const events = await ctx.app.inject({ method: "GET", url: `/api/corporations/${alpha.id}/events?limit=20` });
    expect(events.statusCode).toBe(200);
    const rows = events.json().events as Array<{ id: number; iso: string; type: string; message: string }>;
    expect(rows.length).toBeGreaterThan(1);
    expect(rows[0].type).toBe("launch");
    expect(rows[0].iso).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(rows[0].message).toMatch(/moon/i);
    expect(rows.map((row) => row.id)).toEqual([...rows.map((row) => row.id)].sort((a, b) => b - a));
    expect(rows.some((row) => row.type === "asset_sale" && row.message.includes("facility"))).toBe(true);
    expect(rows.some((row) => row.type === "trade" && row.message.includes("propellant"))).toBe(true);
    expect(rows.some((row) => row.type === "offer")).toBe(true);
    expect(rows.some((row) => row.type === "deal" && /accepted/i.test(row.message))).toBe(true);
    const one = await ctx.app.inject({ method: "GET", url: `/api/corporations/${alpha.id}/events?limit=1` });
    expect(one.json().events).toHaveLength(1);
    expect(events.body).not.toContain(alpha.token);

    const accepted = await ctx.app.inject({ method: "GET", url: `/api/corporations/${beta.id}/events?limit=10` });
    expect(accepted.json().events.some((row: { type: string; message: string }) => row.type === "deal" && /accepted/i.test(row.message))).toBe(true);

    const seller = await ctx.app.inject({ method: "GET", url: `/api/corporations/${luna.id}/events?limit=10` });
    expect(seller.json().events.some((row: { type: string; message: string }) => row.type === "asset_sale" && row.message.includes("sold facility"))).toBe(true);

    const detail = await ctx.app.inject({ method: "GET", url: `/api/corporations/${alpha.id}` });
    expect(detail.body).not.toContain(alpha.token);
    const home = detail.json().locations.find((location: { kind: string; ships: Array<{ id: string; flight: { toBodyId: string } | null }> }) =>
      location.ships.some((row) => row.id === ship.assetId),
    );
    expect(home.ships.find((row: { id: string }) => row.id === ship.assetId).flight.toBodyId).toBe("moon");
    if (flying.status === "in_transit") expect(home.kind).toBe("in_transit");

    ctx.sim.advance(86400);
    const privateFeed = await ctx.app.inject({ method: "GET", url: "/api/me/events?since=0", headers: auth(alpha.token) });
    expect(privateFeed.json().events.some((row: { type: string }) => row.type === "shortage")).toBe(true);
    const summary = await ctx.app.inject({ method: "GET", url: `/api/corporations/${alpha.id}/events?limit=40` });
    expect(summary.json().events.some((row: { type: string }) => row.type === "shortage")).toBe(false);
    expect(summary.json().events.some((row: { type: string }) => row.type === "launch")).toBe(true);
  });

  it("speaks camelCase and serves the playbook", async () => {
    const ctx = await boot();
    const play = await ctx.app.inject({ method: "GET", url: "/play.md" });
    expect(play.headers["content-type"]).toMatch(/markdown/);
    expect(play.body).toContain("## Getting started");
    expect(play.body).not.toContain("ARCHITECTURE.md");

    const snake = await ctx.app.inject({
      method: "POST",
      url: "/api/standing-orders",
      headers: { ...auth((await register(ctx, "Snake Case Mining")).token), "content-type": "application/json" },
      payload: { body_id: "earth", commodity: "water_ice", side: "buy", target_tons: 10, limit_price: 1, batch_tons: 5 },
    });
    expect(snake.statusCode).toBe(400);
    expect(snake.json().error).toBe("snake_case");

    const bodies = await ctx.app.inject({ method: "GET", url: "/api/world/bodies" });
    const earth = bodies.json().find((body: { id: string }) => body.id === "earth");
    expect(earth.depositsDeplete).toBe(false);
    expect(earth.depositNote).toMatch(/do not deplete/i);

    const rules = await ctx.app.inject({ method: "GET", url: "/api/world/recipes" });
    const sheet = rules.json();
    expect(sheet.exchangeFee).toBe(0.01);
    expect(sheet.population.lifeSupportTonnesPerPersonPerDay).toBe(0.002);
    expect(sheet.population.electronicsTonnesPerPersonPerDay).toBe(0.00008);
    expect(sheet.upkeep.machineryPartsTonnesPerFacilityPerDay).toBe(0.04);
    expect(sheet.condition.floor).toBe(CONDITION_FLOOR);
    expect(sheet.condition.repairThreshold).toBe(CONDITION_REPAIR_THRESHOLD);
    expect(sheet.condition.repairThreshold).toBe(0.5);
    expect(sheet.condition.note).toMatch(/Condition and upkeep/);
    expect(sheet.condition.dropPerDayAtZeroMaintenance).toBe(CONDITION_DROP_PER_DAY);
    expect(sheet.condition.dropPerDayAtZeroMaintenance).toBe(0.1);
    expect(sheet.condition.recoveryPerDay).toBe(CONDITION_RECOVER_PER_DAY);
    expect(sheet.condition.recoveryPerDay).toBe(0.02);
    expect(sheet.condition.repairPartsTonnesPerFacilityPerDay).toBe(FACILITY_REPAIR_PARTS_PER_DAY);
    expect(sheet.condition.repairPartsTonnesPerFacilityPerDay).toBe(0.2);
    expect(sheet.condition.legacySeed).toEqual([
      { owner: "Terra Directorate", bodyId: "earth", condition: 0.45 },
      { owner: "Luna Compact", bodyId: "moon", condition: 0.5 },
      { owner: "Mars Authority", bodyId: "mars", condition: 0.5 },
    ]);
    expect(sheet.condition.note).toMatch(/Condition and upkeep/);
    const playRules = await ctx.app.inject({ method: "GET", url: "/play.md" });
    expect(playRules.body).toMatch(/does not change condition|do not move/);
    expect(sheet.shipClasses.tanker.fuelCapacity).toBeGreaterThan(sheet.shipClasses.tanker.cargoCapacity);
    expect(sheet.shipClasses.tanker.note).toMatch(/propellant tank/i);
    const propellant = sheet.production.find((row: { facilityKind: string }) => row.facilityKind === "refinery_propellant");
    expect(propellant.inputsPerTonneOutput.water_ice).toBe(1.6);
    expect(propellant.machineryPartsTonnesPerDay).toBe(0.04);

    const market = await ctx.app.inject({ method: "GET", url: "/api/markets/earth" });
    const book = market.json().commodities;
    expect(book.propellant.depth.totalAskTons).toBeGreaterThan(0);
    expect(book.propellant.depth.bestAsk).toBeGreaterThan(0);
    expect(book.propellant.depth.askCount).toBeGreaterThan(0);
    expect(book.propellant.referencePrice).toBe(170);
    expect(book.propellant.midPrice).toBe(170);
    expect(book.propellant.asks[0].marketMaker).toBe(true);
    expect(book.propellant.asks[0].ownerName).toBe("Local Exchange");
    expect(book.propellant.asks[0].corpId).toBeNull();
    expect(book.water_ice.depth.bidCount).toBe(0);
    expect(book.water_ice.depth.bestBid).toBeNull();
    expect(book.electronics.depth.totalBidTons).toBe(0);
    expect(book.electronics.depth.bestBid).toBeNull();
    expect(market.json().localExchange.name).toBe("Local Exchange");
    expect(market.json().localExchange.purse).toBe(0);
    expect(market.json().fee).toBe(0.01);
    expect(badKeys(market.json())).toEqual([]);

    const board = await ctx.app.inject({ method: "GET", url: "/api/leaderboard" });
    const terra = board.json().find((entry: { name: string }) => entry.name === "Terra Directorate") as { id: string };
    const token = (await ctx.app.inject({ method: "GET", url: `/api/corporations/${terra.id}/token` })).json().token as string;
    const briefing = await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(token) });
    expect(briefing.statusCode).toBe(200);
    const body = briefing.json();
    expect(badKeys(body)).toEqual([]);
    expect(body.standingOrders).toEqual([]);
    const posted = await ctx.app.inject({
      method: "POST",
      url: "/api/standing-orders",
      headers: auth(token),
      payload: { bodyId: "earth", commodity: "water_ice", side: "buy", targetTons: 1000, limitPrice: 1, batchTons: 5 },
    });
    expect(posted.statusCode, posted.body).toBe(200);
    const withStanding = await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(token) });
    const standing = withStanding.json().standingOrders.find((row: { commodity: string; side: string }) => row.commodity === "water_ice" && row.side === "buy");
    expect(standing.bodyId).toBe("earth");
    expect(standing.targetTons).toBe(1000);
    expect(standing.limitPrice).toBe(1);
    expect(standing.batchTons).toBe(5);
    expect(standing.fillableNow).toBe(false);
    expect(standing.reason).toMatch(/best ask/);
    expect(standing).not.toHaveProperty("body_id");
    expect(standing).not.toHaveProperty("target_tons");

    const site = body.sites.find((row: { bodyId: string }) => row.bodyId === "earth");
    for (const commodity of COMMODITIES) {
      expect(site.inventory[commodity]).toEqual(expect.any(Number));
      for (const container of site.containers) expect(container.inventory[commodity]).toEqual(expect.any(Number));
    }
    for (const commodity of Object.keys(site.inventory)) {
      const sum = site.containers.reduce((total: number, container: { inventory: Record<string, number> }) => total + container.inventory[commodity], 0);
      expect(sum).toBeCloseTo(site.inventory[commodity], 4);
    }
    const listed = site.ships.find((ship: { forSale: { askPrice: number } | null }) => ship.forSale != null);
    expect(listed.forSale.askPrice).toBeGreaterThan(0);
    expect(listed.dryMassTons).toBeGreaterThan(0);
    expect(listed.fuelCapacity).toBe(listed.tankCapacity);
    expect(listed.ispS).toBeGreaterThan(0);

    const ships = await ctx.app.inject({ method: "GET", url: "/api/ships" });
    const hull = ships.json().ships.find((ship: { id: string }) => ship.id === listed.id);
    expect(hull.dryMassTons).toBe(listed.dryMassTons);
    expect(hull.cargoCapacity).toBeGreaterThan(0);
    expect(badKeys(ships.json())).toEqual([]);

    const snapshot = await ctx.app.inject({ method: "GET", url: "/api/world/snapshot" });
    expect(snapshot.json().events[0]).toHaveProperty("simTime");
    expect(snapshot.json().events[0]).not.toHaveProperty("sim_time");
    expect(snapshot.json().events[0]).not.toHaveProperty("t");
    expect(badKeys(snapshot.json())).toEqual([]);

    const unlisted = await ctx.app.inject({
      method: "POST",
      url: "/api/assets/unlist",
      headers: auth(token),
      payload: { assetType: "ship", assetId: listed.id },
    });
    expect(unlisted.statusCode, unlisted.body).toBe(200);
    const again = await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(token) });
    const shipAfter = again.json().sites.flatMap((row: { ships: Array<{ id: string; forSale: unknown }> }) => row.ships).find((ship: { id: string }) => ship.id === listed.id);
    expect(shipAfter.forSale).toBeNull();
  });

  it("dedupes a trade, reserves credits, and treats since as an exclusive filtered cursor", async () => {
    const ctx = await boot();
    const alpha = await register(ctx, "Once Only Books");
    const beta = await register(ctx, "Gap Reader");
    const market = await ctx.app.inject({ method: "GET", url: "/api/markets/earth" });
    const ask = market.json().space.asks[0];
    const prop = market.json().commodities.propellant.asks[0];
    const leased = await ctx.app.inject({
      method: "POST",
      url: "/api/leases",
      headers: auth(alpha.token),
      payload: { warehouseId: ask.warehouseId, tons: 40 },
    });
    expect(leased.statusCode, leased.body).toBe(200);
    const before = (await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(alpha.token) })).json().corp.credits as number;
    const buy = await ctx.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: auth(alpha.token),
      payload: { bodyId: "earth", commodity: "propellant", side: "buy", quantity: 12, price: prop.price },
    });
    expect(buy.statusCode, buy.body).toBe(200);
    expect(buy.json().feeRate).toBe(0.01);
    expect(buy.json().buyerPaid).toBeCloseTo(buy.json().notional + buy.json().fee, 4);
    const afterBrief = (await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(alpha.token) })).json();
    expect(before - afterBrief.corp.credits).toBeCloseTo(buy.json().buyerPaid, 4);

    const feed = await ctx.app.inject({ method: "GET", url: "/api/me/events?since=0", headers: auth(alpha.token) });
    const trades = feed.json().events.filter((event: { type: string }) => event.type === "trade");
    expect(trades).toHaveLength(1);
    expect(trades[0].payload.buyerPaid).toBeCloseTo(buy.json().buyerPaid, 4);
    expect(trades[0].payload.sellerReceived).toBeCloseTo(buy.json().notional, 4);
    expect(trades[0].simTime).toEqual(expect.any(Number));
    expect(trades[0]).not.toHaveProperty("t");
    const ids = feed.json().events.map((event: { id: number }) => event.id);
    expect(ids).toEqual([...ids].sort((a: number, b: number) => a - b));
    const cursor = trades[0].id as number;
    const next = await ctx.app.inject({ method: "GET", url: `/api/me/events?since=${cursor}`, headers: auth(alpha.token) });
    expect(next.json().events.some((event: { id: number }) => event.id <= cursor)).toBe(false);

    const quiet = await ctx.app.inject({
      method: "POST",
      url: "/api/messages",
      headers: auth(alpha.token),
      payload: { toCorpId: beta.id, text: "private note" },
    });
    expect(quiet.statusCode, quiet.body).toBe(200);
    const betaFeed = await ctx.app.inject({ method: "GET", url: "/api/me/events?since=0", headers: auth(beta.token) });
    const betaIds = betaFeed.json().events.map((event: { id: number }) => event.id) as number[];
    expect(betaIds.some((id, index) => index > 0 && id - betaIds[index - 1]! > 1) || betaFeed.json().events.some((event: { type: string }) => event.type === "message")).toBe(true);
    expect(betaFeed.json().events.filter((event: { type: string }) => event.type === "trade")).toHaveLength(1);

    const resting = await ctx.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: auth(alpha.token),
      payload: { bodyId: "earth", commodity: "propellant", side: "buy", quantity: 10, price: 1 },
    });
    expect(resting.statusCode, resting.body).toBe(200);
    expect(resting.json().filled).toBe(0);
    const reserved = (await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(alpha.token) })).json();
    const line = reserved.corp.creditReservations.find((row: { id: string }) => row.id === resting.json().id);
    expect(line.amount).toBeCloseTo(10 * 1 * 1.01, 4);
    const sum = reserved.corp.creditReservations.reduce((total: number, row: { amount: number }) => total + row.amount, 0);
    expect(sum).toBeCloseTo(reserved.corp.reservedCredits, 4);

    const sell = await ctx.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: auth(alpha.token),
      payload: { bodyId: "earth", commodity: "propellant", side: "sell", quantity: 4, price: 10000 },
    });
    expect(sell.statusCode, sell.body).toBe(200);
    const goods = (await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(alpha.token) })).json();
    const held = goods.corp.goodsReservations.find((row: { id: string }) => row.id === sell.json().id);
    expect(held.tons).toBeCloseTo(4, 4);
    expect(held.commodity).toBe("propellant");
  });

  it("buys with a credit offer, expires the escrow, cancels construction, and quotes a dry run", async () => {
    const ctx = await boot();
    const alpha = await register(ctx, "Credit Bidder");
    const beta = await register(ctx, "Goods Seller");
    const market = await ctx.app.inject({ method: "GET", url: "/api/markets/earth" });
    const ask = market.json().space.asks[0];
    const prop = market.json().commodities.propellant.asks[0];
    const ship = market.json().assets.find((asset: { assetType: string }) => asset.assetType === "ship");
    for (const token of [alpha.token, beta.token]) {
      const lease = await ctx.app.inject({
        method: "POST",
        url: "/api/leases",
        headers: auth(token),
        payload: { warehouseId: ask.warehouseId, tons: 40 },
      });
      expect(lease.statusCode, lease.body).toBe(200);
    }
    const stocked = await ctx.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: auth(beta.token),
      payload: { bodyId: "earth", commodity: "propellant", side: "buy", quantity: 12, price: prop.price },
    });
    expect(stocked.statusCode, stocked.body).toBe(200);
    const alphaCredits = (await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(alpha.token) })).json().corp.credits as number;
    const betaCredits = (await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(beta.token) })).json().corp.credits as number;
    const offer = await ctx.app.inject({
      method: "POST",
      url: "/api/offers",
      headers: auth(alpha.token),
      payload: {
        toCorpId: beta.id,
        bodyId: "earth",
        creditsOffered: 2000,
        goodsRequested: [{ commodity: "propellant", tons: 4 }],
      },
    });
    expect(offer.statusCode, offer.body).toBe(200);
    expect(offer.json().reservedCredits).toBe(2000);
    expect(offer.json().reservedGoods).toEqual([]);
    expect(offer.json().goodsRequested).toEqual([{ commodity: "propellant", tons: 4 }]);
    expect(offer.json().expiresAt).toBeGreaterThan(ctx.sim.simTime + 4 * 86400);
    const reservedNow = (await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(alpha.token) })).json();
    expect(reservedNow.corp.reservedCredits).toBeCloseTo(2000, 4);
    const accept = await ctx.app.inject({
      method: "POST",
      url: `/api/offers/${offer.json().id}/accept`,
      headers: { ...auth(beta.token), "content-type": "application/json" },
      payload: "",
    });
    expect(accept.statusCode, accept.body).toBe(200);
    const alphaAfter = (await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(alpha.token) })).json();
    const betaAfter = (await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(beta.token) })).json();
    expect(alphaAfter.sites.find((site: { bodyId: string }) => site.bodyId === "earth").inventory.propellant).toBeCloseTo(4, 4);
    expect(betaAfter.sites.find((site: { bodyId: string }) => site.bodyId === "earth").inventory.propellant).toBeCloseTo(8, 4);
    expect(alphaCredits - alphaAfter.corp.credits).toBeCloseTo(2000, 4);
    expect(betaAfter.corp.credits - betaCredits).toBeCloseTo(2000, 4);
    const alphaDeals = (await ctx.app.inject({ method: "GET", url: "/api/me/events?since=0", headers: auth(alpha.token) })).json().events.filter(
      (event: { type: string }) => event.type === "deal",
    );
    expect(alphaDeals).toHaveLength(1);
    expect(alphaDeals[0].payload.creditsFromPaid).toBe(2000);
    expect(alphaDeals[0].payload.creditsToPaid).toBe(0);

    const expiring = await ctx.app.inject({
      method: "POST",
      url: "/api/offers",
      headers: auth(alpha.token),
      payload: {
        toCorpId: beta.id,
        bodyId: "earth",
        creditsOffered: 500,
        goodsRequested: [{ commodity: "propellant", tons: 1 }],
        expiresAt: ctx.sim.simTime + 30,
      },
    });
    expect(expiring.statusCode, expiring.body).toBe(200);
    expect((await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(alpha.token) })).json().corp.reservedCredits).toBeCloseTo(500, 4);
    ctx.sim.advance(31);
    const released = await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(alpha.token) });
    expect(released.json().corp.reservedCredits).toBeCloseTo(0, 4);
    expect(released.json().offers.outgoing).toEqual([]);
    const expired = (await ctx.app.inject({ method: "GET", url: "/api/me/events?since=0", headers: auth(alpha.token) })).json().events.filter(
      (event: { type: string }) => event.type === "offer_expired",
    );
    expect(expired).toHaveLength(1);

    const board = await ctx.app.inject({ method: "GET", url: "/api/leaderboard" });
    const terra = board.json().find((entry: { name: string }) => entry.name === "Terra Directorate") as { id: string };
    const terraToken = (await ctx.app.inject({ method: "GET", url: `/api/corporations/${terra.id}/token` })).json().token as string;
    const terraBefore = (await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(terraToken) })).json();
    const metalsBefore = terraBefore.sites.find((site: { bodyId: string }) => site.bodyId === "earth").inventory.refined_metals as number;
    const creditsBefore = terraBefore.corp.credits as number;
    const job = await ctx.app.inject({
      method: "POST",
      url: "/api/construction",
      headers: auth(terraToken),
      payload: { bodyId: "earth", recipe: "warehouse_small" },
    });
    expect(job.statusCode, job.body).toBe(200);
    const mid = (await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(terraToken) })).json();
    expect(mid.corp.credits).toBeCloseTo(creditsBefore - 6000, 4);
    expect(mid.sites.find((site: { bodyId: string }) => site.bodyId === "earth").inventory.refined_metals).toBeCloseTo(metalsBefore - 12, 4);
    const cancelled = await ctx.app.inject({
      method: "DELETE",
      url: `/api/construction/${job.json().id}`,
      headers: auth(terraToken),
    });
    expect(cancelled.statusCode, cancelled.body).toBe(200);
    expect(cancelled.json().refundedCredits).toBe(6000);
    expect(cancelled.json().materials.refined_metals).toBe(12);
    const restored = (await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(terraToken) })).json();
    expect(restored.corp.credits).toBeCloseTo(creditsBefore, 4);
    expect(restored.sites.find((site: { bodyId: string }) => site.bodyId === "earth").inventory.refined_metals).toBeCloseTo(metalsBefore, 4);
    expect(restored.constructions).toEqual([]);

    const bought = await ctx.app.inject({
      method: "POST",
      url: "/api/assets/buy",
      headers: auth(alpha.token),
      payload: { assetType: "ship", assetId: ship.assetId },
    });
    expect(bought.statusCode, bought.body).toBe(200);
    expect(bought.json().fee).toBeCloseTo(bought.json().price * 0.01, 4);
    expect(bought.json().buyerPaid).toBeCloseTo(bought.json().price + bought.json().fee, 4);
    expect(bought.json().conveyed.tankTons).toBeGreaterThan(0);
    expect(bought.json().conveyed.cargo).toHaveProperty("propellant");
    const saleEvents = (await ctx.app.inject({ method: "GET", url: "/api/me/events?since=0", headers: auth(alpha.token) })).json().events.filter(
      (event: { type: string }) => event.type === "asset_sale",
    );
    expect(saleEvents).toHaveLength(1);
    expect(saleEvents[0].payload.conveyed.tankTons).toBe(bought.json().conveyed.tankTons);
    expect(saleEvents[0].message).toMatch(/propellant/);

    const tankBefore = (await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(alpha.token) })).json().sites
      .flatMap((site: { ships: Array<{ id: string; tankTons: number }> }) => site.ships)
      .find((row: { id: string }) => row.id === ship.assetId).tankTons as number;
    const quote = await ctx.app.inject({
      method: "GET",
      url: `/api/ships/${ship.assetId}/quote?to=moon&preference=min_delta_v`,
      headers: auth(alpha.token),
    });
    expect(quote.statusCode, quote.body).toBe(200);
    expect(quote.json().dryRun).toBe(true);
    expect(quote.json().selected.propellantBurn).toBeGreaterThan(0);
    expect(quote.json().selected.departAt).toBeLessThan(quote.json().selected.arriveAt);
    expect(quote.json().fuelCapacity).toBe(quote.json().tankCapacity);
    expect(quote.json().cargoCapacity).toBeGreaterThan(0);
    const tankAfter = (await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(alpha.token) })).json().sites
      .flatMap((site: { ships: Array<{ id: string; tankTons: number; state: string }> }) => site.ships)
      .find((row: { id: string }) => row.id === ship.assetId);
    expect(tankAfter.tankTons).toBeCloseTo(tankBefore, 4);
    expect(tankAfter.state).toBe("orbiting");
    const dryLaunch = await ctx.app.inject({
      method: "POST",
      url: `/api/ships/${ship.assetId}/launch`,
      headers: auth(alpha.token),
      payload: { toBodyId: "moon", preference: "min_delta_v", dryRun: true },
    });
    expect(dryLaunch.statusCode, dryLaunch.body).toBe(200);
    expect(dryLaunch.json().dryRun).toBe(true);
    expect(dryLaunch.json().selected.propellantBurn).toBeCloseTo(quote.json().selected.propellantBurn, 4);
    const launch = await ctx.app.inject({
      method: "POST",
      url: `/api/ships/${ship.assetId}/launch`,
      headers: auth(alpha.token),
      payload: { toBodyId: "moon", preference: "min_delta_v" },
    });
    expect(launch.statusCode, launch.body).toBe(200);
    expect(launch.json().propellantBurn).toBeCloseTo(quote.json().selected.propellantBurn, 4);
    expect(launch.json().dryRun).toBe(false);
  });

  it("clamps a load to what fits and accepts an empty JSON cancel", async () => {
    const ctx = await boot();
    const corp = await register(ctx, "Clamp Line");
    const market = await ctx.app.inject({ method: "GET", url: "/api/markets/earth" });
    const ask = market.json().space.asks[0];
    const ship = market.json().assets.find((asset: { assetType: string; kind: string }) => asset.assetType === "ship" && asset.kind === "hauler");
    const bought = await ctx.app.inject({
      method: "POST",
      url: "/api/assets/buy",
      headers: auth(corp.token),
      payload: { assetType: "ship", assetId: ship.assetId },
    });
    expect(bought.statusCode, bought.body).toBe(200);
    const leased = await ctx.app.inject({
      method: "POST",
      url: "/api/leases",
      headers: auth(corp.token),
      payload: { warehouseId: ask.warehouseId, tons: 100 },
    });
    expect(leased.statusCode, leased.body).toBe(200);
    const dumped = await ctx.app.inject({
      method: "POST",
      url: `/api/ships/${ship.assetId}/unload`,
      headers: auth(corp.token),
      payload: { commodity: "propellant", tons: 25 },
    });
    expect(dumped.statusCode, dumped.body).toBe(200);
    expect(dumped.json().unloaded).toBeCloseTo(25, 4);
    expect(dumped.json().clamped).toBe(false);
    const loaded = await ctx.app.inject({
      method: "POST",
      url: `/api/ships/${ship.assetId}/load`,
      headers: auth(corp.token),
      payload: { commodity: "propellant", tons: 80 },
    });
    expect(loaded.statusCode, loaded.body).toBe(200);
    expect(loaded.json().loaded).toBeCloseTo(25, 4);
    expect(loaded.json().requested).toBe(80);
    expect(loaded.json().clamped).toBe(true);
    expect(loaded.json().fuelCapacity).toBe(loaded.json().tankCapacity);

    const offer = await ctx.app.inject({
      method: "POST",
      url: "/api/offers",
      headers: auth(corp.token),
      payload: { toCorpId: (await register(ctx, "Empty Body Books")).id, bodyId: "earth", creditsOffered: 100 },
    });
    expect(offer.statusCode, offer.body).toBe(200);
    const cancel = await ctx.app.inject({
      method: "POST",
      url: `/api/offers/${offer.json().id}/cancel`,
      headers: { ...auth(corp.token), "content-type": "application/json" },
      payload: "",
    });
    expect(cancel.statusCode, cancel.body).toBe(200);
    expect((await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(corp.token) })).json().corp.reservedCredits).toBeCloseTo(0, 4);
  });

  it("gives every corporation a distinct stored color, including rows that predate the column", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "acs-"));
    const dbPath = path.join(dir, "acs.db");
    const first = await createApp({ dbPath, tick: false });
    const created = await register(first, "Palette Mining");
    expect(created.color).toMatch(/^#[0-9a-f]{6}$/);
    const seen = new Set<string>([TERRA_COLOR, LUNA_COLOR, MARS_COLOR, created.color]);
    expect(seen.size).toBe(4);
    for (let i = 0; i < 10; i++) {
      const next = await register(first, `Palette ${i} Mining`);
      expect(seen.has(next.color)).toBe(false);
      expect(colorDistance(next.color, "#7ee0ff")).toBeGreaterThan(24);
      seen.add(next.color);
    }
    const board = await first.app.inject({ method: "GET", url: "/api/leaderboard" });
    const rows = board.json() as Array<{ id: string; name: string; color: string }>;
    const colors = rows.map((row) => row.color);
    expect(new Set(colors).size).toBe(colors.length);
    expect(rows.find((row) => row.name === "Terra Directorate")?.color).toBe(TERRA_COLOR);
    expect(rows.find((row) => row.name === "Luna Compact")?.color).toBe(LUNA_COLOR);
    expect(rows.find((row) => row.name === "Mars Authority")?.color).toBe(MARS_COLOR);
    const terra = rows.find((row) => row.name === "Terra Directorate");
    const profile = await first.app.inject({ method: "GET", url: `/api/corporations/${terra?.id}` });
    expect(profile.json().color).toBe(TERRA_COLOR);
    const snapshot = await first.app.inject({ method: "GET", url: "/api/world/snapshot" });
    expect(snapshot.json().leaderboard.find((row: { name: string }) => row.name === "Luna Compact").color).toBe(LUNA_COLOR);
    const briefing = await first.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(created.token) });
    expect(briefing.json().corp.color).toBe(created.color);
    expect(briefing.body).not.toContain(created.token);
    expect(nextCorpColor("Palette Mining", colors.filter((color) => color !== created.color))).toBe(created.color);
    await first.close();

    const raw = new DatabaseSync(dbPath);
    raw.prepare("UPDATE corporations SET color = NULL WHERE id = ?").run(created.id);
    raw.close();
    const second = await createApp({ dbPath, tick: false });
    open.push(second);
    const restored = await second.app.inject({ method: "GET", url: `/api/corporations/${created.id}` });
    expect(restored.json().color).toBe(created.color);
    const again = (await second.app.inject({ method: "GET", url: "/api/leaderboard" })).json() as Array<{ name: string; color: string }>;
    expect(new Set(again.map((row) => row.color)).size).toBe(again.length);
    expect(again.find((row) => row.name === "Mars Authority")?.color).toBe(MARS_COLOR);
    expect(again.find((row) => row.name === "Terra Directorate")?.color).toBe(TERRA_COLOR);
  });

  it("serves facility, warehouse, and bay details without a token", async () => {
    const ctx = await boot();
    const board = await ctx.app.inject({ method: "GET", url: "/api/leaderboard" });
    const terra = board.json().find((entry: { name: string }) => entry.name === "Terra Directorate") as { id: string };
    const profile = await ctx.app.inject({ method: "GET", url: `/api/corporations/${terra.id}` });
    const earth = profile.json().locations.find((location: { bodyId: string | null }) => location.bodyId === "earth");
    const mine = earth.facilities.find((facility: { name: string }) => facility.name === "Atacama Open Pit");
    const refinery = earth.facilities.find((facility: { name: string }) => facility.name === "Escondida Metals");
    const yard = earth.facilities.find((facility: { name: string }) => facility.name === "Kourou Yard");
    const depot = earth.warehouses[0];

    const mined = await ctx.app.inject({ method: "GET", url: `/api/facilities/${mine.id}` });
    expect(mined.statusCode).toBe(200);
    expect(mined.json()).toMatchObject({
      id: mine.id,
      assetType: "facility",
      name: "Atacama Open Pit",
      kind: "mine_metal",
      ownerName: "Terra Directorate",
      bodyId: "earth",
      bodyName: "Earth",
      capacity: 18,
      active: true,
      output: "metal_ore",
      inputs: {},
      inventory: null,
      askPrice: null,
      forSale: null,
    });
    expect(mined.json().condition).toBeCloseTo(LEGACY_FACILITY_CONDITION["Terra Directorate"] ?? 0, 6);
    expect(mined.json().nominalTonnesPerDay).toBeCloseTo(18 * 0.2 * 0.45, 4);
    expect(mined.json().events).toEqual([]);
    expect(mined.body).not.toMatch(/token/);

    const refined = await ctx.app.inject({ method: "GET", url: `/api/facilities/${refinery.id}` });
    expect(refined.json()).toMatchObject({
      kind: "refinery_metals",
      output: "refined_metals",
      inputs: { metal_ore: 2 },
      active: true,
    });
    expect(refined.json().condition).toBeCloseTo(0.45, 6);
    expect(refined.json().nominalTonnesPerDay).toBeCloseTo(8 * 0.45, 4);
    const shipyard = await ctx.app.inject({ method: "GET", url: `/api/facilities/${yard.id}` });
    expect(shipyard.json().output).toBeNull();
    expect(shipyard.json().nominalTonnesPerDay).toBeNull();
    expect(shipyard.json().productionNote).toMatch(/shipyard/i);

    const station = await ctx.app.inject({ method: "GET", url: `/api/warehouses/${depot.id}` });
    expect(station.statusCode).toBe(200);
    expect(station.json()).toMatchObject({
      assetType: "warehouse",
      name: "Quito Depot",
      kind: "warehouse",
      ownerName: "Terra Directorate",
      bodyId: "earth",
      capacity: 12000,
    });
    expect(station.json().inventory.propellant).toBeGreaterThan(0);
    expect(station.json().listedTons).toBeGreaterThan(0);
    expect(station.body).not.toMatch(/token/);

    const moon = await ctx.app.inject({ method: "GET", url: "/api/markets/moon" });
    const listed = moon.json().assets.find((asset: { assetType: string }) => asset.assetType === "facility");
    const before = await ctx.app.inject({ method: "GET", url: `/api/facilities/${listed.assetId}` });
    expect(before.json().name).toBe("Retired Prospector");
    expect(before.json().forSale).toEqual({ askPrice: 28000 });
    const buyer = await register(ctx, "Detail Reader");
    const bought = await ctx.app.inject({
      method: "POST",
      url: "/api/assets/buy",
      headers: auth(buyer.token),
      payload: { assetType: "facility", assetId: listed.assetId },
    });
    expect(bought.statusCode, bought.body).toBe(200);
    const after = await ctx.app.inject({ method: "GET", url: `/api/facilities/${listed.assetId}` });
    expect(after.json().ownerId).toBe(buyer.id);
    expect(after.json().askPrice).toBeNull();
    expect(after.json().forSale).toBeNull();
    expect(after.json().events.some((event: { type: string; message: string }) => event.type === "asset_sale" && event.message.includes("Retired Prospector"))).toBe(true);

    const market = await ctx.app.inject({ method: "GET", url: "/api/markets/earth" });
    const ask = market.json().space.asks[0];
    const lease = await ctx.app.inject({
      method: "POST",
      url: "/api/leases",
      headers: auth(buyer.token),
      payload: { warehouseId: ask.warehouseId, tons: 40 },
    });
    expect(lease.statusCode, lease.body).toBe(200);
    const bay = await ctx.app.inject({ method: "GET", url: `/api/leases/${lease.json().leaseId}` });
    expect(bay.statusCode).toBe(200);
    expect(bay.json()).toMatchObject({
      assetType: "bay",
      kind: "bay",
      ownerId: buyer.id,
      ownerName: "Detail Reader",
      landlordName: "Terra Directorate",
      warehouseName: "Quito Depot",
      bodyId: "earth",
      capacity: 40,
      active: true,
      askPrice: null,
    });
    expect(bay.json().inventory.propellant).toBe(0);
    expect(bay.json().storedTons).toBe(0);
    expect(bay.json().seizable).toBe(false);
    expect(bay.json().events.some((event: { type: string; message: string }) => event.type === "lease" && event.message.includes("Quito Depot"))).toBe(true);
    const stationAfter = await ctx.app.inject({ method: "GET", url: `/api/warehouses/${ask.warehouseId}` });
    expect(stationAfter.json().events.some((event: { type: string }) => event.type === "lease")).toBe(true);
    expect(bay.body).not.toMatch(/"token"/);

    expect((await ctx.app.inject({ method: "GET", url: "/api/facilities/fac_missing" })).statusCode).toBe(404);
    expect((await ctx.app.inject({ method: "GET", url: "/api/warehouses/wh_missing" })).statusCode).toBe(404);
    expect((await ctx.app.inject({ method: "GET", url: "/api/leases/lease_missing" })).statusCode).toBe(404);
  });

  it("reads one ship with no token, including a coast and a filed departure", async () => {
    const ctx = await boot();
    const missing = await ctx.app.inject({ method: "GET", url: "/api/ships/ship_missing" });
    expect(missing.statusCode).toBe(404);

    const list = await ctx.app.inject({ method: "GET", url: "/api/ships" });
    const listed = list.json().ships.find((row: { name: string }) => row.name === "Surplus Hauler");
    const sale = await ctx.app.inject({ method: "GET", url: `/api/ships/${listed.id}` });
    expect(sale.statusCode).toBe(200);
    expect(sale.json()).toMatchObject({
      id: listed.id,
      name: "Surplus Hauler",
      class: "hauler",
      state: "orbiting",
      status: "orbiting",
      bodyId: "earth",
      bodyName: "Earth",
      crew: 6,
      askPrice: 35000,
      forSale: { askPrice: 35000 },
      flight: null,
    });
    expect(sale.json().fuelCapacity).toBe(sale.json().tankCapacity);
    expect(sale.json().cargoCapacity).toBeGreaterThan(0);
    expect(sale.json().dryMassTons).toBeGreaterThan(0);
    expect(sale.json().ispS).toBeGreaterThan(0);
    expect(sale.json().ownerColor).toMatch(/^#[0-9a-f]{6}$/);
    expect(Object.keys(sale.json().cargo).sort()).toEqual([...COMMODITY_KEYS].sort());
    expect(sale.body).not.toMatch(/token/i);
    expect(badKeys(sale.json())).toEqual([]);

    const board = await ctx.app.inject({ method: "GET", url: "/api/leaderboard" });
    const terra = board.json().find((row: { name: string }) => row.name === "Terra Directorate") as { id: string };
    const token = (await ctx.app.inject({ method: "GET", url: `/api/corporations/${terra.id}/token` })).json().token as string;
    const runner = list.json().ships.find((row: { name: string }) => row.name === "Directorate Runner") as { id: string };
    const loaded = await ctx.app.inject({
      method: "POST",
      url: `/api/ships/${runner.id}/load`,
      headers: auth(token),
      payload: { commodity: "water_ice", tons: 4 },
    });
    expect(loaded.statusCode, loaded.body).toBe(200);
    const launch = await ctx.app.inject({
      method: "POST",
      url: `/api/ships/${runner.id}/launch`,
      headers: auth(token),
      payload: { toBodyId: "moon", preference: "min_delta_v" },
    });
    expect(launch.statusCode, launch.body).toBe(200);

    const filed = await ctx.app.inject({ method: "GET", url: `/api/ships/${runner.id}` });
    expect(filed.statusCode).toBe(200);
    const filedBody = filed.json();
    expect(filedBody.flight.fromBodyId).toBe("earth");
    expect(filedBody.flight.toBodyId).toBe("moon");
    expect(filedBody.flight.departIso).toMatch(/^\d{4}-/);
    expect(filedBody.flight.arriveIso).toMatch(/^\d{4}-/);
    expect(filedBody.cargo.water_ice).toBeCloseTo(4, 3);
    expect(filedBody.askPrice).toBeNull();
    expect(filedBody.forSale).toBeNull();
    expect(filedBody.flight).not.toHaveProperty("r0");
    expect(filedBody.crew).toBe(6);
    if (filedBody.status === "departing") {
      expect(filedBody.state).toBe("orbiting");
      expect(filedBody.flight.departAt).toBeGreaterThan(ctx.sim.simTime);
    } else {
      expect(filedBody.status).toBe("in_transit");
      expect(filedBody.state).toBe("in_transit");
    }

    const departAt = filedBody.flight.departAt as number;
    ctx.sim.advance(Math.max(0, departAt - ctx.sim.simTime) + 120);
    const coast = await ctx.app.inject({ method: "GET", url: `/api/ships/${runner.id}` });
    expect(coast.statusCode).toBe(200);
    expect(coast.json()).toMatchObject({
      state: "in_transit",
      status: "in_transit",
      bodyName: "Earth",
    });
    expect(coast.json().flight.fromBodyId).toBe("earth");
    expect(coast.json().flight.toBodyId).toBe("moon");
    expect(coast.json().tankTons).toBeLessThan(coast.json().fuelCapacity);
    expect(coast.json().events.some((event: { type: string }) => event.type === "launch" || event.type === "departure")).toBe(true);
    expect(coast.body).not.toContain(token);
    expect(badKeys(coast.json())).toEqual([]);
  });

  it("counts leftover propellant in the quote, the dry run, and the launch", async () => {
    const ctx = await boot();
    const corp = await register(ctx, "Wet Mass Line");
    const market = await ctx.app.inject({ method: "GET", url: "/api/markets/earth" });
    const ship = market.json().assets.find((asset: { assetType: string; kind: string }) => asset.assetType === "ship" && asset.kind === "hauler");
    const bought = await ctx.app.inject({
      method: "POST",
      url: "/api/assets/buy",
      headers: auth(corp.token),
      payload: { assetType: "ship", assetId: ship.assetId },
    });
    expect(bought.statusCode, bought.body).toBe(200);
    const quote = await ctx.app.inject({
      method: "GET",
      url: `/api/ships/${ship.assetId}/quote?to=moon`,
      headers: auth(corp.token),
    });
    expect(quote.statusCode, quote.body).toBe(200);
    const body = quote.json();
    const dry = body.dryMassTons + body.cargoTons;
    const isp = body.effectiveIspS as number;
    expect(isp).toBeCloseTo(effectiveIsp(body.ispS, body.condition), 6);
    expect(isp).toBeCloseTo(body.ispS * (SHIP_ISP_CONDITION_BASE + (1 - SHIP_ISP_CONDITION_BASE) * body.condition), 6);
    expect(body.condition).toBeCloseTo(0.5, 6);
    const exact = propellantForDeltaV(dry, body.selected.deltaV, isp);
    const wet = propellantForLoadedTank(dry, body.tankTons, body.selected.deltaV, isp);
    expect(wet.feasible).toBe(true);
    expect(wet.propellantTons).toBeGreaterThan(exact.propellantTons + 1);
    expect(body.selected.propellantBurn).toBeCloseTo(wet.propellantTons, 4);
    expect(body.selected.tankAfter).toBeCloseTo(wet.tankAfter, 4);
    const dryRun = await ctx.app.inject({
      method: "POST",
      url: `/api/ships/${ship.assetId}/launch`,
      headers: auth(corp.token),
      payload: { toBodyId: "moon", dryRun: true },
    });
    expect(dryRun.json().selected.propellantBurn).toBeCloseTo(body.selected.propellantBurn, 4);
    expect(dryRun.json().selected.departIso).toBe(body.selected.departIso);
    const launch = await ctx.app.inject({
      method: "POST",
      url: `/api/ships/${ship.assetId}/launch`,
      headers: auth(corp.token),
      payload: { toBodyId: "moon" },
    });
    expect(launch.statusCode, launch.body).toBe(200);
    expect(launch.json().propellantBurn).toBeCloseTo(body.selected.propellantBurn, 4);
    expect(launch.json().tankAfter).toBeCloseTo(body.selected.tankAfter, 4);
    expect(launch.json().departIso).toBe(body.selected.departIso);
    expect(launch.json().arriveIso).toBe(body.selected.arriveIso);
    expect(launch.json().askPrice).toBeNull();
    expect(launch.json().dryRun).toBe(false);
    const plan = await ctx.app.inject({ method: "GET", url: "/api/routes/plan?from=earth&to=moon" });
    expect(plan.statusCode).toBe(200);
    expect(plan.json().options[0].notShipSpecific).toBe(true);
    expect(plan.json().options[0].referencePropellantPerTonneDry).toBeGreaterThan(0);
    expect(plan.json().options[0].propellantPerTonneDry).toBeUndefined();
  });

  it("keeps a filed hold out of site upkeep and lets the crew draw it in transit", async () => {
    const ctx = await boot();
    const board = await ctx.app.inject({ method: "GET", url: "/api/leaderboard" });
    const terra = board.json().find((row: { name: string }) => row.name === "Terra Directorate") as { id: string };
    const token = (await ctx.app.inject({ method: "GET", url: `/api/corporations/${terra.id}/token` })).json().token as string;
    const ships = (await ctx.app.inject({ method: "GET", url: "/api/ships" })).json().ships as Array<{ id: string; name: string }>;
    const runner = ships.find((row) => row.name === "Directorate Runner");
    expect(runner).toBeTruthy();
    const loaded = await ctx.app.inject({
      method: "POST",
      url: `/api/ships/${runner!.id}/load`,
      headers: auth(token),
      payload: { commodity: "life_support", tons: 10 },
    });
    expect(loaded.statusCode, loaded.body).toBe(200);
    const before = (await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(token) })).json();
    const earthBefore = before.sites.find((site: { bodyId: string }) => site.bodyId === "earth");
    const shipBefore = earthBefore.ships.find((row: { id: string }) => row.id === runner!.id);
    expect(shipBefore.cargo.life_support).toBeCloseTo(10, 3);
    expect(shipBefore.cargoCountedInSiteInventory).toBe(true);
    const launch = await ctx.app.inject({
      method: "POST",
      url: `/api/ships/${runner!.id}/launch`,
      headers: auth(token),
      payload: { toBodyId: "moon", preference: "min_delta_v" },
    });
    expect(launch.statusCode, launch.body).toBe(200);
    const filed = (await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(token) })).json();
    const earthFiled = filed.sites.find((site: { bodyId: string }) => site.bodyId === "earth");
    const shipFiled = earthFiled.ships.find((row: { id: string }) => row.id === runner!.id);
    expect(shipFiled.cargo.life_support).toBeCloseTo(10, 3);
    expect(shipFiled.cargoCountedInSiteInventory).toBe(false);
    expect(earthFiled.inventory.life_support).toBeCloseTo(earthBefore.inventory.life_support - 10, 3);
    expect(shipFiled.flight.departIso).toBe(launch.json().departIso);
    expect(shipFiled.flight.arriveIso).toBe(launch.json().arriveIso);
    expect(shipFiled.flight.propellantBurn).toBeCloseTo(launch.json().propellantBurn, 4);
    expect(shipFiled.flight.tankAfter).toBeCloseTo(launch.json().tankAfter, 4);
    const fleet = filed.fleet.find((row: { id: string }) => row.id === runner!.id);
    expect(fleet.state).toBe(shipFiled.state);
    expect(fleet.from).toBe("earth");
    expect(fleet.to).toBe("moon");
    expect(fleet.cargo).toBeCloseTo(10, 3);
    expect(fleet.capacity).toBeGreaterThan(0);
    expect(fleet.dryMass).toBeGreaterThan(0);
    expect(fleet.tank).toBeCloseTo(launch.json().tankAfter, 4);
    if (shipFiled.state === "orbiting") {
      const slice = Math.min(1800, (shipFiled.flight.departAt - ctx.sim.simTime) / 2);
      expect(slice).toBeGreaterThan(0);
      ctx.sim.advance(slice);
      const waited = (await ctx.app.inject({ method: "GET", url: `/api/ships/${runner!.id}` })).json();
      expect(waited.state).toBe("orbiting");
      expect(waited.cargo.life_support).toBeCloseTo(10, 3);
    }
    ctx.sim.advance(Math.max(0, launch.json().departAt - ctx.sim.simTime) + 3 * 86400);
    const coast = (await ctx.app.inject({ method: "GET", url: `/api/ships/${runner!.id}` })).json();
    expect(coast.state).toBe("in_transit");
    expect(coast.cargo.life_support).toBeLessThan(10);
    const events = (await ctx.app.inject({ method: "GET", url: "/api/me/events?since=0", headers: auth(token) })).json().events as Array<{
      type: string;
      message: string;
    }>;
    expect(events.some((event) => event.type === "transit_upkeep_short" && event.message.includes("failed an upkeep draw"))).toBe(true);
    const brief = (await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(token) })).json();
    expect(brief.alerts.some((row: { message: string }) => row.message.includes("Directorate Runner") && row.message.includes("upkeep"))).toBe(true);
  });

  it("alerts when reserved stock blocks a plant and itemizes the warehouse", async () => {
    const ctx = await boot();
    const board = (await ctx.app.inject({ method: "GET", url: "/api/leaderboard" })).json() as Array<{ id: string; name: string }>;
    const luna = board.find((row) => row.name === "Luna Compact");
    expect(luna).toBeTruthy();
    const token = (await ctx.app.inject({ method: "GET", url: `/api/corporations/${luna!.id}/token` })).json().token as string;
    const before = (await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(token) })).json();
    const moon = before.sites.find((site: { bodyId: string }) => site.bodyId === "moon");
    const locked = before.corp.goodsReservations
      .filter((row: { commodity: string }) => row.commodity === "water_ice")
      .reduce((sum: number, row: { tons: number }) => sum + row.tons, 0);
    const free = moon.inventory.water_ice - locked;
    expect(free).toBeGreaterThan(10);
    const sell = await ctx.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: auth(token),
      payload: { bodyId: "moon", commodity: "water_ice", side: "sell", quantity: free, price: 100000 },
    });
    expect(sell.statusCode, sell.body).toBe(200);
    expect(sell.json().resting).toBeGreaterThan(0);
    const blocked = (await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(token) })).json();
    const alert = blocked.alerts.find((row: { message: string }) => row.message.includes("Peak Electrolysis")) as { message: string };
    expect(alert.message).toMatch(/idle/);
    expect(alert.message).toMatch(/water_ice/);
    expect(alert.message).toContain(sell.json().id);
    const warehouse = blocked.sites
      .find((site: { bodyId: string }) => site.bodyId === "moon")
      .containers.find((row: { kind: string }) => row.kind === "warehouse");
    const line = warehouse.reservations.find((row: { orderId: string }) => row.orderId === sell.json().id);
    expect(line.side).toBe("sell");
    expect(line.price).toBe(100000);
    expect(line.bodyId).toBe("moon");
    expect(line.tons).toBeCloseTo(free, 3);
    const facility = moon.facilities.find((row: { name: string }) => row.name === "Peak Electrolysis");
    expect(facility.capacity).toBe(6);
    const profile = (await ctx.app.inject({ method: "GET", url: `/api/corporations/${luna!.id}` })).json();
    const listed = profile.facilities.find((row: { name: string }) => row.name === "Peak Electrolysis");
    expect(listed.capacity).toBe(6);
    expect(listed.condition).toBeCloseTo(0.5, 6);
    expect(listed.nominalTonnesPerDay).toBeCloseTo(3, 4);
    const detail = await ctx.app.inject({ method: "GET", url: `/api/facilities/${listed.id}` });
    expect(detail.json().capacity).toBe(6);
    expect(detail.json().condition).toBeCloseTo(0.5, 6);
    expect(detail.json().nominalTonnesPerDay).toBeCloseTo(3, 4);
    const cancelled = await ctx.app.inject({ method: "DELETE", url: `/api/orders/${sell.json().id}`, headers: auth(token) });
    expect(cancelled.statusCode).toBe(200);
    const freed = (await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(token) })).json();
    expect(freed.alerts.some((row: { message: string }) => row.message.includes("Peak Electrolysis"))).toBe(false);
  });

  it("returns JSON 404s for unknown API and .json paths, and serves a schema", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "acs-web-"));
    writeFileSync(path.join(dir, "index.html"), "<html>ACS observer</html>");
    const ctx = await createApp({ dbPath: path.join(dir, "acs.db"), tick: false, observerRoot: dir });
    open.push(ctx);
    const openapi = await ctx.app.inject({ method: "GET", url: "/openapi.json" });
    expect(openapi.statusCode).toBe(404);
    expect(String(openapi.headers["content-type"])).toMatch(/json/);
    expect(openapi.json().error).toBe("not_found");
    expect(openapi.body).not.toContain("ACS observer");
    const nested = await ctx.app.inject({ method: "GET", url: "/api/does-not-exist.json" });
    expect(nested.statusCode).toBe(404);
    expect(nested.json().error).toBe("not_found");
    expect(String(nested.headers["content-type"])).toMatch(/json/);
    const home = await ctx.app.inject({ method: "GET", url: "/" });
    expect(home.statusCode).toBe(200);
    expect(String(home.headers["content-type"])).toMatch(/html/);
    expect(home.body).toContain("ACS observer");
    const schema = await ctx.app.inject({ method: "GET", url: "/api/schema" });
    expect(schema.statusCode).toBe(200);
    const routes = schema.json().routes as Array<{
      method: string;
      path: string;
      authRequired: boolean;
      exampleRequest: unknown;
      exampleResponse: unknown;
    }>;
    expect(routes.length).toBeGreaterThan(40);
    for (const route of routes) {
      expect(route.method).toMatch(/^(GET|POST|PATCH|DELETE)$/);
      expect(route.path.startsWith("/")).toBe(true);
      expect(typeof route.authRequired).toBe("boolean");
      expect(route).toHaveProperty("exampleRequest");
      expect(route.exampleResponse).toBeTruthy();
    }
    expect(routes.some((route) => route.path.includes("ARCHITECTURE"))).toBe(false);
    const listed = (method: string, path: string) => routes.some((route) => route.method === method && route.path === path);
    expect(listed("PATCH", "/api/facilities/:id/shipyard-prices")).toBe(true);
    expect(listed("POST", "/api/corporations")).toBe(true);
    expect(listed("GET", "/api/corporations/:id/token")).toBe(false);
    expect(listed("POST", "/api/sim/clock")).toBe(false);
    expect(listed("GET", "/api/corporations/:id")).toBe(true);
    expect(listed("GET", "/api/corporations/:id/events")).toBe(true);
    expect(listed("GET", "/api/health")).toBe(true);
    expect(listed("GET", "/api/world/snapshot")).toBe(true);
    expect(listed("GET", "/ws")).toBe(true);
    expect(routes.find((route) => route.path === "/api/routes/plan")?.authRequired).toBe(false);
    expect(routes.find((route) => route.method === "GET" && route.path === "/api/messages")?.authRequired).toBe(true);
    const denied = await ctx.app.inject({ method: "POST", url: "/api/sim/clock", payload: { paused: true } });
    expect(denied.statusCode).toBe(401);
    const corp = await register(ctx, "Clock Hand");
    const paused = await ctx.app.inject({
      method: "POST",
      url: "/api/sim/clock",
      headers: auth(corp.token),
      payload: { paused: true },
    });
    expect(paused.statusCode, paused.body).toBe(200);
    expect(paused.json().paused).toBe(true);
    const snap = await ctx.app.inject({ method: "GET", url: "/api/world/snapshot" });
    expect(snap.statusCode).toBe(200);
    expect(snap.json().clock.paused).toBe(true);
  });

  it("accepts a two-year offer, warns both parties, and shows sent mail", async () => {
    const ctx = await boot();
    const alpha = await register(ctx, "Long Offer");
    const beta = await register(ctx, "Long Counter");
    const far = await ctx.app.inject({
      method: "POST",
      url: "/api/offers",
      headers: auth(alpha.token),
      payload: { toCorpId: beta.id, bodyId: "earth", creditsOffered: 10, expiresAt: ctx.sim.simTime + 700 * 86400 },
    });
    expect(far.statusCode, far.body).toBe(200);
    const tooFar = await ctx.app.inject({
      method: "POST",
      url: "/api/offers",
      headers: auth(alpha.token),
      payload: { toCorpId: beta.id, bodyId: "earth", creditsOffered: 10, expiresAt: ctx.sim.simTime + 800 * 86400 },
    });
    expect(tooFar.statusCode).toBe(400);
    expect(tooFar.json().error).toBe("bad_expiry");
    const cancelled = await ctx.app.inject({
      method: "POST",
      url: `/api/offers/${far.json().id}/cancel`,
      headers: auth(alpha.token),
      payload: {},
    });
    expect(cancelled.statusCode, cancelled.body).toBe(200);
    const soon = await ctx.app.inject({
      method: "POST",
      url: "/api/offers",
      headers: auth(alpha.token),
      payload: { toCorpId: beta.id, bodyId: "earth", creditsOffered: 10, expiresAt: ctx.sim.simTime + 2 * 86400 },
    });
    expect(soon.statusCode, soon.body).toBe(200);
    ctx.sim.advance(1.5 * 86400);
    const alphaEvents = (await ctx.app.inject({ method: "GET", url: "/api/me/events?since=0", headers: auth(alpha.token) })).json().events as Array<{
      type: string;
    }>;
    const betaEvents = (await ctx.app.inject({ method: "GET", url: "/api/me/events?since=0", headers: auth(beta.token) })).json().events as Array<{
      type: string;
    }>;
    expect(alphaEvents.filter((event) => event.type === "offer_expiring")).toHaveLength(1);
    expect(betaEvents.filter((event) => event.type === "offer_expiring")).toHaveLength(1);
    const note = await ctx.app.inject({
      method: "POST",
      url: "/api/messages",
      headers: auth(alpha.token),
      payload: { toCorpId: beta.id, text: "still good" },
    });
    expect(note.statusCode, note.body).toBe(200);
    const sent = await ctx.app.inject({ method: "GET", url: "/api/messages?box=sent", headers: auth(alpha.token) });
    expect(sent.statusCode).toBe(200);
    expect(sent.json().messages.some((row: { text: string; toCorpId: string }) => row.text === "still good" && row.toCorpId === beta.id)).toBe(true);
    const brief = (await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(alpha.token) })).json();
    expect(brief.sent.some((row: { text: string }) => row.text === "still good")).toBe(true);
    const inbox = (await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(beta.token) })).json();
    expect(inbox.messages.some((row: { text: string }) => row.text === "still good")).toBe(true);
    expect(inbox.sent.some((row: { text: string }) => row.text === "still good")).toBe(false);
  });

  it("loads propellant out of a ship's own hold and unloads the tank before that hold", async () => {
    const ctx = await boot();
    const corp = await register(ctx, "Hold Fuel");
    const { surplusId, runnerId } = await buyEarthHaulers(ctx, corp.token);
    const market = await ctx.app.inject({ method: "GET", url: "/api/markets/earth" });
    const space = market.json().space.asks[0];
    const leased = await ctx.app.inject({
      method: "POST",
      url: "/api/leases",
      headers: auth(corp.token),
      payload: { warehouseId: space.warehouseId, tons: 20 },
    });
    expect(leased.statusCode, leased.body).toBe(200);
    putInHold(ctx, runnerId, "propellant", 10);
    const parked = await ctx.app.inject({
      method: "POST",
      url: `/api/ships/${surplusId}/unload`,
      headers: auth(corp.token),
      payload: { commodity: "propellant", tons: 4 },
    });
    expect(parked.statusCode, parked.body).toBe(200);
    expect(parked.json().tankTons).toBeCloseTo(156, 4);

    const loaded = await ctx.app.inject({
      method: "POST",
      url: `/api/ships/${runnerId}/load`,
      headers: auth(corp.token),
      payload: { commodity: "propellant", tons: 12 },
    });
    expect(loaded.statusCode, loaded.body).toBe(200);
    expect(loaded.json().loaded).toBeCloseTo(12, 4);
    expect(loaded.json().tankTons).toBeCloseTo(92, 4);
    let site = await earthSite(ctx, corp.token);
    expect(container(site, (box) => box.kind === "bay").inventory.propellant).toBe(0);
    expect(container(site, (box) => box.shipId === runnerId).inventory.propellant).toBeCloseTo(2, 4);
    expect(container(site, (box) => box.shipId === surplusId).inventory.propellant).toBe(0);

    const fromTank = await ctx.app.inject({
      method: "POST",
      url: `/api/ships/${runnerId}/unload`,
      headers: auth(corp.token),
      payload: { commodity: "propellant", tons: 5 },
    });
    expect(fromTank.statusCode, fromTank.body).toBe(200);
    expect(fromTank.json().unloaded).toBeCloseTo(5, 4);
    expect(fromTank.json().tankTons).toBeCloseTo(87, 4);
    site = await earthSite(ctx, corp.token);
    expect(container(site, (box) => box.kind === "bay").inventory.propellant).toBeCloseTo(5, 4);
    expect(container(site, (box) => box.shipId === runnerId).inventory.propellant).toBeCloseTo(2, 4);

    setTank(ctx, runnerId, 4);
    const drained = await ctx.app.inject({
      method: "POST",
      url: `/api/ships/${runnerId}/unload`,
      headers: auth(corp.token),
      payload: { commodity: "propellant", tons: 20 },
    });
    expect(drained.statusCode, drained.body).toBe(200);
    expect(drained.json().unloaded).toBeCloseTo(6, 4);
    expect(drained.json().tankTons).toBeCloseTo(0, 4);
    site = await earthSite(ctx, corp.token);
    expect(container(site, (box) => box.kind === "bay").inventory.propellant).toBeCloseTo(11, 4);
    expect(container(site, (box) => box.shipId === runnerId).inventory.propellant).toBe(0);
    expect(container(site, (box) => box.shipId === surplusId).inventory.propellant).toBe(0);
    expect(shipTank(ctx, surplusId)).toBeCloseTo(156, 4);
  });

  it("unloads propellant into a bay before another ship's tank, and other cargo into a hold", async () => {
    const ctx = await boot();
    const corp = await register(ctx, "Bay Before Hold");
    const { surplusId, runnerId } = await buyEarthHaulers(ctx, corp.token);
    const market = await ctx.app.inject({ method: "GET", url: "/api/markets/earth" });
    const space = market.json().space.asks[0];
    const partsAsk = market.json().commodities.machinery_parts.asks[0];
    const leased = await ctx.app.inject({
      method: "POST",
      url: "/api/leases",
      headers: auth(corp.token),
      payload: { warehouseId: space.warehouseId, tons: 10 },
    });
    expect(leased.statusCode, leased.body).toBe(200);

    const before = await earthSite(ctx, corp.token);
    const bayBefore = container(before, (box) => box.kind === "bay");
    const runnerBefore = container(before, (box) => box.shipId === runnerId);
    expect(bayBefore.capacityTons).toBeCloseTo(10, 4);
    expect(bayBefore.inventory.propellant).toBe(0);
    expect(runnerBefore.inventory.propellant).toBe(0);
    expect(runnerBefore.capacityTons).toBeGreaterThan(10);

    const fuel = await ctx.app.inject({
      method: "POST",
      url: `/api/ships/${surplusId}/unload`,
      headers: auth(corp.token),
      payload: { commodity: "propellant", tons: 4, containerId: runnerBefore.id },
    });
    expect(fuel.statusCode, fuel.body).toBe(200);
    expect(fuel.json().unloaded).toBeCloseTo(4, 4);
    expect(fuel.json().tankTons).toBeCloseTo(156, 4);

    const bought = await ctx.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: auth(corp.token),
      payload: { bodyId: "earth", commodity: "machinery_parts", side: "buy", quantity: 3, price: partsAsk.price },
    });
    expect(bought.statusCode, bought.body).toBe(200);
    expect(bought.json().filled).toBeCloseTo(3, 4);
    const loaded = await ctx.app.inject({
      method: "POST",
      url: `/api/ships/${surplusId}/load`,
      headers: auth(corp.token),
      payload: { commodity: "machinery_parts", tons: 3 },
    });
    expect(loaded.statusCode, loaded.body).toBe(200);
    expect(loaded.json().loaded).toBeCloseTo(3, 4);
    const goods = await ctx.app.inject({
      method: "POST",
      url: `/api/ships/${surplusId}/unload`,
      headers: auth(corp.token),
      payload: { commodity: "machinery_parts", tons: 3, containerId: runnerBefore.id },
    });
    expect(goods.statusCode, goods.body).toBe(200);
    expect(goods.json().unloaded).toBeCloseTo(3, 4);

    const preferred = await earthSite(ctx, corp.token);
    expect(container(preferred, (box) => box.kind === "bay").inventory.propellant).toBeCloseTo(4, 4);
    expect(container(preferred, (box) => box.kind === "bay").inventory.machinery_parts).toBeCloseTo(3, 4);
    expect(container(preferred, (box) => box.shipId === runnerId).inventory.propellant).toBe(0);
    expect(container(preferred, (box) => box.shipId === runnerId).inventory.machinery_parts).toBe(0);
    expect(container(preferred, (box) => box.shipId === surplusId).inventory.machinery_parts).toBe(0);

    const fill = await ctx.app.inject({
      method: "POST",
      url: `/api/ships/${surplusId}/unload`,
      headers: auth(corp.token),
      payload: { commodity: "propellant", tons: 3 },
    });
    expect(fill.statusCode, fill.body).toBe(200);
    expect(fill.json().unloaded).toBeCloseTo(3, 4);
    let site = await earthSite(ctx, corp.token);
    expect(container(site, (box) => box.kind === "bay").inventory.propellant).toBeCloseTo(7, 4);
    expect(container(site, (box) => box.shipId === runnerId).inventory.propellant).toBe(0);

    const spillFuel = await ctx.app.inject({
      method: "POST",
      url: `/api/ships/${surplusId}/unload`,
      headers: auth(corp.token),
      payload: { commodity: "propellant", tons: 2 },
    });
    expect(spillFuel.statusCode, spillFuel.body).toBe(200);
    expect(spillFuel.json().unloaded).toBeCloseTo(2, 4);
    const recovered = await ctx.app.inject({
      method: "POST",
      url: `/api/ships/${surplusId}/load`,
      headers: auth(corp.token),
      payload: { commodity: "machinery_parts", tons: 3 },
    });
    expect(recovered.statusCode, recovered.body).toBe(200);
    expect(recovered.json().loaded).toBeCloseTo(3, 4);
    const topUp = await ctx.app.inject({
      method: "POST",
      url: `/api/ships/${surplusId}/unload`,
      headers: auth(corp.token),
      payload: { commodity: "propellant", tons: 3 },
    });
    expect(topUp.statusCode, topUp.body).toBe(200);
    expect(topUp.json().unloaded).toBeCloseTo(3, 4);
    const dumped = await ctx.app.inject({
      method: "POST",
      url: `/api/ships/${surplusId}/unload`,
      headers: auth(corp.token),
      payload: { commodity: "machinery_parts", tons: 3 },
    });
    expect(dumped.statusCode, dumped.body).toBe(200);
    expect(dumped.json().unloaded).toBeCloseTo(3, 4);

    site = await earthSite(ctx, corp.token);
    const bay = container(site, (box) => box.kind === "bay");
    const runner = container(site, (box) => box.shipId === runnerId);
    const surplus = container(site, (box) => box.shipId === surplusId);
    expect(bay.inventory.propellant).toBeCloseTo(10, 4);
    expect(bay.inventory.machinery_parts).toBe(0);
    expect(runner.inventory.propellant).toBe(0);
    expect(shipTank(ctx, runnerId)).toBeCloseTo(82, 4);
    expect(runner.inventory.machinery_parts).toBeCloseTo(3, 4);
    expect(surplus.inventory.propellant).toBe(0);
    expect(surplus.inventory.machinery_parts).toBe(0);
  });

  it("unloads propellant into a warehouse, a bay, then another tank, and dry cargo into a hold", async () => {
    const ctx = await boot();
    const corp = await register(ctx, "Storage Order");
    const tenant = await register(ctx, "Shed Tenant");
    const terra = await legacyToken(ctx, "Terra Directorate");
    const market = await ctx.app.inject({ method: "GET", url: "/api/markets/earth" });
    const space = market.json().space.asks[0];
    const partsAsk = market.json().commodities.machinery_parts.asks[0];
    const leased = await ctx.app.inject({
      method: "POST",
      url: "/api/leases",
      headers: auth(corp.token),
      payload: { warehouseId: space.warehouseId, tons: 20 },
    });
    expect(leased.statusCode, leased.body).toBe(200);
    const metals = await ctx.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: auth(terra),
      payload: { bodyId: "earth", commodity: "refined_metals", side: "sell", quantity: 12, price: 100 },
    });
    expect(metals.statusCode, metals.body).toBe(200);
    const buyMetals = await ctx.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: auth(corp.token),
      payload: { bodyId: "earth", commodity: "refined_metals", side: "buy", quantity: 12, price: 100 },
    });
    expect(buyMetals.statusCode, buyMetals.body).toBe(200);
    expect(buyMetals.json().filled).toBeCloseTo(12, 4);
    const buyParts = await ctx.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: auth(corp.token),
      payload: { bodyId: "earth", commodity: "machinery_parts", side: "buy", quantity: 3, price: partsAsk.price },
    });
    expect(buyParts.statusCode, buyParts.body).toBe(200);
    expect(buyParts.json().filled).toBeCloseTo(3, 4);
    const job = await ctx.app.inject({
      method: "POST",
      url: "/api/construction",
      headers: auth(corp.token),
      payload: { bodyId: "earth", recipe: "warehouse_small", name: "Pad Shed" },
    });
    expect(job.statusCode, job.body).toBe(200);
    ctx.sim.advance(3 * 86400);

    const built = await earthSite(ctx, corp.token);
    const shed = built.warehousesOwned.find((row) => row.name === "Pad Shed");
    expect(shed?.capacity).toBe(400);
    const listed = await ctx.app.inject({
      method: "POST",
      url: `/api/warehouses/${shed!.id}/list`,
      headers: auth(corp.token),
      payload: { tons: 397, rate: 1 },
    });
    expect(listed.statusCode, listed.body).toBe(200);
    const took = await ctx.app.inject({
      method: "POST",
      url: "/api/leases",
      headers: auth(tenant.token),
      payload: { warehouseId: shed!.id, tons: 397 },
    });
    expect(took.statusCode, took.body).toBe(200);
    const { surplusId, runnerId } = await buyEarthHaulers(ctx, corp.token);
    const ready = await earthSite(ctx, corp.token);
    const warehouse = container(ready, (box) => box.kind === "warehouse" && box.name === "Pad Shed");
    const bay = container(ready, (box) => box.kind === "bay");
    expect(warehouse.capacityTons).toBeCloseTo(3, 4);
    expect(bay.capacityTons).toBeCloseTo(20, 4);
    expect(warehouse.inventory.propellant).toBe(0);
    expect(bay.inventory.propellant).toBe(0);

    const fuel = await ctx.app.inject({
      method: "POST",
      url: `/api/ships/${surplusId}/unload`,
      headers: auth(corp.token),
      payload: { commodity: "propellant", tons: 30, containerId: runnerId },
    });
    expect(fuel.statusCode, fuel.body).toBe(200);
    expect(fuel.json().unloaded).toBeCloseTo(30, 4);
    expect(fuel.json().tankTons).toBeCloseTo(130, 4);
    let site = await earthSite(ctx, corp.token);
    expect(container(site, (box) => box.kind === "warehouse").inventory.propellant).toBeCloseTo(3, 4);
    expect(container(site, (box) => box.kind === "bay").inventory.propellant).toBeCloseTo(20, 4);
    expect(container(site, (box) => box.shipId === runnerId).inventory.propellant).toBe(0);
    expect(shipTank(ctx, runnerId)).toBeCloseTo(87, 4);
    expect(container(site, (box) => box.shipId === surplusId).inventory.propellant).toBe(0);

    const reloaded = await ctx.app.inject({
      method: "POST",
      url: `/api/ships/${surplusId}/load`,
      headers: auth(corp.token),
      payload: { commodity: "propellant", tons: 30 },
    });
    expect(reloaded.statusCode, reloaded.body).toBe(200);
    expect(reloaded.json().loaded).toBeCloseTo(23, 4);
    expect(reloaded.json().clamped).toBe(true);
    expect(reloaded.json().tankTons).toBeCloseTo(153, 4);

    const restocked = await ctx.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: auth(terra),
      payload: { bodyId: "earth", commodity: "machinery_parts", side: "sell", quantity: 40, price: partsAsk.price },
    });
    expect(restocked.statusCode, restocked.body).toBe(200);
    await pullOntoShip(ctx, corp.token, surplusId, "machinery_parts", 30, partsAsk.price);
    const goods = await ctx.app.inject({
      method: "POST",
      url: `/api/ships/${surplusId}/unload`,
      headers: auth(corp.token),
      payload: { commodity: "machinery_parts", tons: 30 },
    });
    expect(goods.statusCode, goods.body).toBe(200);
    expect(goods.json().unloaded).toBeCloseTo(30, 4);
    site = await earthSite(ctx, corp.token);
    expect(container(site, (box) => box.kind === "warehouse").inventory.machinery_parts).toBeCloseTo(3, 4);
    expect(container(site, (box) => box.kind === "bay").inventory.machinery_parts).toBeCloseTo(20, 4);
    expect(container(site, (box) => box.shipId === runnerId).inventory.machinery_parts).toBeCloseTo(7, 4);
    expect(container(site, (box) => box.shipId === surplusId).inventory.machinery_parts).toBe(0);
    expect(container(site, (box) => box.kind === "warehouse").inventory.propellant).toBe(0);
    expect(container(site, (box) => box.kind === "bay").inventory.propellant).toBe(0);

    await pullOntoShip(ctx, corp.token, surplusId, "machinery_parts", 30, partsAsk.price);
    const fill = await ctx.app.inject({
      method: "POST",
      url: `/api/ships/${surplusId}/unload`,
      headers: auth(corp.token),
      payload: { commodity: "propellant", tons: 23 },
    });
    expect(fill.statusCode, fill.body).toBe(200);
    expect(fill.json().unloaded).toBeCloseTo(23, 4);
    const onlyHold = await ctx.app.inject({
      method: "POST",
      url: `/api/ships/${surplusId}/unload`,
      headers: auth(corp.token),
      payload: { commodity: "machinery_parts", tons: 4 },
    });
    expect(onlyHold.statusCode, onlyHold.body).toBe(200);
    expect(onlyHold.json().unloaded).toBeCloseTo(4, 4);
    site = await earthSite(ctx, corp.token);
    expect(container(site, (box) => box.kind === "warehouse").inventory.propellant).toBeCloseTo(3, 4);
    expect(container(site, (box) => box.kind === "bay").inventory.propellant).toBeCloseTo(20, 4);
    expect(container(site, (box) => box.kind === "warehouse").inventory.machinery_parts).toBe(0);
    expect(container(site, (box) => box.kind === "bay").inventory.machinery_parts).toBe(0);
    expect(container(site, (box) => box.shipId === runnerId).inventory.propellant).toBe(0);
    expect(container(site, (box) => box.shipId === runnerId).inventory.machinery_parts).toBeCloseTo(4, 4);
    expect(container(site, (box) => box.shipId === surplusId).inventory.machinery_parts).toBeCloseTo(26, 4);
  });

  it("unloads hold propellant into another parked tank and never a dry hold", async () => {
    const ctx = await boot();
    const corp = await register(ctx, "Tank Spill");
    const { surplusId, runnerId } = await buyEarthHaulers(ctx, corp.token);
    setTank(ctx, surplusId, 0);
    setTank(ctx, runnerId, 160);
    putInHold(ctx, surplusId, "propellant", 9);
    const nowhere = await ctx.app.inject({
      method: "POST",
      url: `/api/ships/${surplusId}/unload`,
      headers: auth(corp.token),
      payload: { commodity: "propellant", tons: 9 },
    });
    expect(nowhere.statusCode, nowhere.body).toBe(400);
    expect(nowhere.json().error).toBe("insufficient_storage");
    let site = await earthSite(ctx, corp.token);
    expect(container(site, (box) => box.shipId === surplusId).inventory.propellant).toBeCloseTo(9, 4);
    expect(container(site, (box) => box.shipId === runnerId).inventory.propellant).toBe(0);

    setTank(ctx, runnerId, 151);
    const spilled = await ctx.app.inject({
      method: "POST",
      url: `/api/ships/${surplusId}/unload`,
      headers: auth(corp.token),
      payload: { commodity: "propellant", tons: 9 },
    });
    expect(spilled.statusCode, spilled.body).toBe(200);
    expect(spilled.json().unloaded).toBeCloseTo(9, 4);
    expect(spilled.json().tankTons).toBeCloseTo(0, 4);
    site = await earthSite(ctx, corp.token);
    expect(container(site, (box) => box.shipId === surplusId).inventory.propellant).toBe(0);
    expect(container(site, (box) => box.shipId === runnerId).inventory.propellant).toBe(0);
    expect(shipTank(ctx, runnerId)).toBeCloseTo(160, 4);
    expect(site.inventory.propellant).toBe(0);
  });

  it("buys and accepts propellant into a warehouse, a bay, then a parked tank", async () => {
    const ctx = await boot();
    const buyer = await register(ctx, "Tank Buyer");
    const seller = await register(ctx, "Tank Offer");
    const { surplusId, runnerId } = await buyEarthHaulers(ctx, buyer.token);
    const market = await ctx.app.inject({ method: "GET", url: "/api/markets/earth" });
    const space = market.json().space.asks[0];
    const ask = market.json().commodities.propellant.asks[0];
    expect((await earthSite(ctx, buyer.token)).freeStorageTons).toBe(100);
    const tooMuch = await ctx.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: auth(buyer.token),
      payload: { bodyId: "earth", commodity: "propellant", side: "buy", quantity: 81, price: 1 },
    });
    expect(tooMuch.statusCode, tooMuch.body).toBe(400);
    expect(tooMuch.json().error).toBe("insufficient_storage");
    expect(tooMuch.json().details.freeTons).toBe(80);

    const leased = await ctx.app.inject({
      method: "POST",
      url: "/api/leases",
      headers: auth(buyer.token),
      payload: { warehouseId: space.warehouseId, tons: 4 },
    });
    expect(leased.statusCode, leased.body).toBe(200);
    const bought = await ctx.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: auth(buyer.token),
      payload: { bodyId: "earth", commodity: "propellant", side: "buy", quantity: 10, price: ask.price },
    });
    expect(bought.statusCode, bought.body).toBe(200);
    expect(bought.json().filled).toBeCloseTo(10, 4);
    let site = await earthSite(ctx, buyer.token);
    expect(container(site, (box) => box.kind === "bay").inventory.propellant).toBeCloseTo(4, 4);
    expect(container(site, (box) => box.shipId === runnerId).inventory.propellant).toBe(0);
    expect(shipTank(ctx, runnerId)).toBeCloseTo(86, 4);
    expect(site.inventory.propellant).toBeCloseTo(4, 4);

    stockAt(ctx, seller.id, "earth", { propellant: 250 });
    const offer = await ctx.app.inject({
      method: "POST",
      url: "/api/offers",
      headers: auth(seller.token),
      payload: { toCorpId: buyer.id, bodyId: "earth", goodsOffered: [{ commodity: "propellant", tons: 6 }], creditsRequested: 100 },
    });
    expect(offer.statusCode, offer.body).toBe(200);
    const accepted = await ctx.app.inject({
      method: "POST",
      url: `/api/offers/${offer.json().id}/accept`,
      headers: auth(buyer.token),
      payload: {},
    });
    expect(accepted.statusCode, accepted.body).toBe(200);
    site = await earthSite(ctx, buyer.token);
    expect(container(site, (box) => box.kind === "bay").inventory.propellant).toBeCloseTo(4, 4);
    expect(container(site, (box) => box.shipId === runnerId).inventory.propellant).toBe(0);
    expect(shipTank(ctx, runnerId)).toBeCloseTo(92, 4);

    const blocked = await ctx.app.inject({
      method: "POST",
      url: "/api/offers",
      headers: auth(seller.token),
      payload: { toCorpId: buyer.id, bodyId: "earth", goodsOffered: [{ commodity: "propellant", tons: 200 }], creditsRequested: 100 },
    });
    expect(blocked.statusCode, blocked.body).toBe(200);
    const refused = await ctx.app.inject({
      method: "POST",
      url: `/api/offers/${blocked.json().id}/accept`,
      headers: auth(buyer.token),
      payload: {},
    });
    expect(refused.statusCode, refused.body).toBe(400);
    expect(refused.json().error).toBe("insufficient_storage");
    site = await earthSite(ctx, buyer.token);
    expect(container(site, (box) => box.shipId === surplusId).inventory.propellant).toBe(0);
    expect(shipTank(ctx, surplusId)).toBeCloseTo(160, 4);
    expect(shipTank(ctx, runnerId)).toBeCloseTo(92, 4);

    const schema = await ctx.app.inject({ method: "GET", url: "/api/schema" });
    const route = (method: string, path: string) =>
      schema.json().routes.find((row: { method: string; path: string }) => row.method === method && row.path === path).summary as string;
    expect(route("POST", "/api/orders")).toMatch(/Trade/);
    expect(route("POST", "/api/ships/:id/load")).toMatch(/Fly/);
    expect(route("POST", "/api/ships/:id/unload")).toMatch(/Fly/);
    expect(route("POST", "/api/offers/:id/accept")).toMatch(/Offers and messages/);
    expect(route("GET", "/api/facilities/:id")).toMatch(/Build/);
    const play = await ctx.app.inject({ method: "GET", url: "/play.md" });
    expect(play.body).toContain("does not go into a dry hold");
    expect(play.body).toContain("this hold");
    expect(play.body).toContain("orbiting ship with no filed flight");
    expect(play.body).toContain("ground storage only");
  });

  it("cancels a propellant bid when the parked tank launches before the fill", async () => {
    const ctx = await boot();
    const buyer = await register(ctx, "Launch Bid");
    const seller = await register(ctx, "Launch Seller");
    const { surplusId, runnerId } = await buyEarthHaulers(ctx, buyer.token);
    setTank(ctx, runnerId, 130);
    const bid = await ctx.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: auth(buyer.token),
      payload: { bodyId: "earth", commodity: "propellant", side: "buy", quantity: 30, price: 1 },
    });
    expect(bid.statusCode, bid.body).toBe(200);
    expect(bid.json().resting).toBeCloseTo(30, 4);
    expect(bid.json().filled).toBe(0);
    const launch = await ctx.app.inject({
      method: "POST",
      url: `/api/ships/${runnerId}/launch`,
      headers: auth(buyer.token),
      payload: { toBodyId: "moon", preference: "min_delta_v" },
    });
    expect(launch.statusCode, launch.body).toBe(200);
    stockAt(ctx, seller.id, "earth", { propellant: 30 });
    const sell = await ctx.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: auth(seller.token),
      payload: { bodyId: "earth", commodity: "propellant", side: "sell", quantity: 30, price: 1 },
    });
    expect(sell.statusCode, sell.body).toBe(200);
    expect(sell.json().filled).toBe(0);
    expect(sell.json().resting).toBeCloseTo(30, 4);
    const order = ctx.sim.db.prepare("SELECT status, qty_remaining FROM orders WHERE id = ?").get(bid.json().id) as {
      status: string;
      qty_remaining: number;
    };
    expect(order.status).toBe("cancelled");
    expect(order.qty_remaining).toBe(0);
    const site = await earthSite(ctx, buyer.token);
    expect(container(site, (box) => box.shipId === surplusId).inventory.propellant).toBe(0);
    expect(site.inventory.propellant).toBe(0);
    const held = ctx.sim.db
      .prepare(
        "SELECT COALESCE(SUM(l.tons), 0) AS n FROM lots l JOIN containers c ON c.id = l.container_id WHERE c.owner_corp_id = ? AND c.body_id = 'earth' AND l.commodity = 'propellant'",
      )
      .get(seller.id) as { n: number };
    expect(held.n).toBeCloseTo(30, 4);
  });

  it("keeps propellant refinery output in ground storage", async () => {
    const ctx = await boot();
    const corp = await register(ctx, "Pad Fuel");
    const { surplusId, runnerId } = await buyEarthHaulers(ctx, corp.token);
    putInHold(ctx, surplusId, "refined_metals", 12);
    putInHold(ctx, surplusId, "machinery_parts", 6);
    vacateSeededPlants(ctx, "earth", ["factory_life_support"]);
    const job = await ctx.app.inject({
      method: "POST",
      url: "/api/construction",
      headers: auth(corp.token),
      payload: { bodyId: "earth", recipe: "refinery_propellant", name: "Pad LOX" },
    });
    expect(job.statusCode, job.body).toBe(200);
    ctx.sim.advance(4 * 86400);
    putInHold(ctx, surplusId, "water_ice", 20);
    const surplusBefore = shipTank(ctx, surplusId);
    const runnerBefore = shipTank(ctx, runnerId);
    ctx.sim.advance(86400);
    let site = await earthSite(ctx, corp.token);
    expect(site.inventory.propellant).toBe(0);
    expect(container(site, (box) => box.shipId === surplusId).inventory.propellant).toBe(0);
    expect(container(site, (box) => box.shipId === runnerId).inventory.propellant).toBe(0);
    expect(container(site, (box) => box.shipId === surplusId).inventory.water_ice).toBeCloseTo(20, 4);
    expect(shipTank(ctx, surplusId)).toBeCloseTo(surplusBefore, 4);
    expect(shipTank(ctx, runnerId)).toBeCloseTo(runnerBefore, 4);

    const market = await ctx.app.inject({ method: "GET", url: "/api/markets/earth" });
    const space = market.json().space.asks[0];
    const leased = await ctx.app.inject({
      method: "POST",
      url: "/api/leases",
      headers: auth(corp.token),
      payload: { warehouseId: space.warehouseId, tons: 3 },
    });
    expect(leased.statusCode, leased.body).toBe(200);
    ctx.sim.advance(86400);
    site = await earthSite(ctx, corp.token);
    const bay = container(site, (box) => box.kind === "bay");
    expect(bay.inventory.propellant).toBeGreaterThan(0);
    expect(bay.inventory.propellant).toBeLessThanOrEqual(3 + 1e-4);
    expect(site.inventory.propellant).toBeCloseTo(bay.inventory.propellant, 4);
    expect(container(site, (box) => box.shipId === surplusId).inventory.propellant).toBe(0);
    expect(container(site, (box) => box.shipId === runnerId).inventory.propellant).toBe(0);
    expect(shipTank(ctx, surplusId)).toBeCloseTo(surplusBefore, 4);
    expect(shipTank(ctx, runnerId)).toBeCloseTo(runnerBefore, 4);
    expect(container(site, (box) => box.shipId === surplusId).inventory.water_ice).toBeLessThan(20);
  });

  it("keeps reserved bay tonnes when the landlord seizes the lease", async () => {
    const ctx = await boot();
    const tenant = await register(ctx, "Holdfast Tenant");
    const buyer = await register(ctx, "Holdfast Buyer");
    const market = await ctx.app.inject({ method: "GET", url: "/api/markets/earth" });
    const ask = market.json().space.asks[0];
    const warehouseId = ask.warehouseId as string;
    const leased = async (token: string, tons: number) => {
      const res = await ctx.app.inject({
        method: "POST",
        url: "/api/leases",
        headers: auth(token),
        payload: { warehouseId, tons },
      });
      expect(res.statusCode, res.body).toBe(200);
      return res.json().leaseId as string;
    };
    const freeLeaseId = await leased(tenant.token, 30);
    const reservedLeaseId = await leased(tenant.token, 80);
    const buyerLeaseId = await leased(buyer.token, 50);
    const bayOf = (leaseId: string) =>
      ctx.sim.db.prepare("SELECT id, owner_corp_id, capacity_tons FROM containers WHERE lease_id = ?").get(leaseId) as {
        id: string;
        owner_corp_id: string;
        capacity_tons: number;
      };
    const freeBay = bayOf(freeLeaseId);
    const reservedBay = bayOf(reservedLeaseId);
    const insertLot = (containerId: string, commodity: string, qty: number) => {
      ctx.sim.db
        .prepare("INSERT INTO lots (id, container_id, commodity, tons, reserved_tons) VALUES (?, ?, ?, ?, 0)")
        .run(`lot_${leaseTail(containerId)}_${commodity}`, containerId, commodity, qty);
    };
    insertLot(freeBay.id, "electronics", 4);
    insertLot(reservedBay.id, "refined_metals", 27);
    insertLot(reservedBay.id, "electronics", 3);
    const sell = await ctx.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: auth(tenant.token),
      payload: { bodyId: "earth", commodity: "refined_metals", side: "sell", quantity: 10, price: 1 },
    });
    expect(sell.statusCode, sell.body).toBe(200);
    expect(sell.json().resting).toBe(10);
    const offerBody = (tons: number) => ({
      toCorpId: buyer.id,
      bodyId: "earth",
      goodsOffered: [{ commodity: "refined_metals", tons }],
      expiresAt: ctx.sim.simTime + 40 * 86400,
    });
    const acceptedOffer = await ctx.app.inject({
      method: "POST",
      url: "/api/offers",
      headers: auth(tenant.token),
      payload: offerBody(5),
    });
    expect(acceptedOffer.statusCode, acceptedOffer.body).toBe(200);
    const cancelledOffer = await ctx.app.inject({
      method: "POST",
      url: "/api/offers",
      headers: auth(tenant.token),
      payload: offerBody(4),
    });
    expect(cancelledOffer.statusCode, cancelledOffer.body).toBe(200);
    const lotBefore = ctx.sim.db.prepare("SELECT id, tons, reserved_tons FROM lots WHERE container_id = ? AND commodity = 'refined_metals'").get(reservedBay.id) as {
      id: string;
      tons: number;
      reserved_tons: number;
    };
    expect(lotBefore.tons).toBeCloseTo(27, 4);
    expect(lotBefore.reserved_tons).toBeCloseTo(19, 4);
    ctx.sim.db.prepare("UPDATE corporations SET credits = 0, reserved_credits = 0 WHERE id = ?").run(tenant.id);
    // The price-1 sell has to keep resting through the unpaid week. Listed exchange
    // stock above twice the target posts no scarcity bid and no surplus bid for it.
    // luxury_goods stays under target, so the book does not fall back to equal weights.
    ctx.sim.db.prepare("DELETE FROM body_stock WHERE body_id = 'earth' AND commodity = 'refined_metals'").run();
    ctx.sim.db.prepare("INSERT INTO body_stock (body_id, commodity, tons, reserved_tons) VALUES ('earth', 'refined_metals', 100000, 0)").run();
    ctx.sim.advance(7 * 86400);
    const reservedView = await ctx.app.inject({ method: "GET", url: `/api/leases/${reservedLeaseId}` });
    expect(reservedView.json().seizable).toBe(true);
    expect((await ctx.app.inject({ method: "GET", url: `/api/leases/${freeLeaseId}` })).json().seizable).toBe(true);
    const stillEscrowed = ctx.sim.db.prepare("SELECT tons, reserved_tons FROM lots WHERE id = ?").get(lotBefore.id) as {
      tons: number;
      reserved_tons: number;
    };
    expect(stillEscrowed.tons).toBeCloseTo(27, 4);
    expect(stillEscrowed.reserved_tons).toBeCloseTo(19, 4);
    const offerStatus = (id: string) => (ctx.sim.db.prepare("SELECT status FROM offers WHERE id = ?").get(id) as { status: string }).status;
    expect(offerStatus(acceptedOffer.json().id)).toBe("open");
    expect(offerStatus(cancelledOffer.json().id)).toBe("open");

    const terra = (await ctx.app.inject({ method: "GET", url: "/api/leaderboard" })).json().find((row: { name: string }) => row.name === "Terra Directorate") as {
      id: string;
    };
    const terraToken = (await ctx.app.inject({ method: "GET", url: `/api/corporations/${terra.id}/token` })).json().token as string;
    const ownerBox = () =>
      ctx.sim.db.prepare("SELECT id, capacity_tons FROM containers WHERE warehouse_id = ? AND kind = 'warehouse_owner'").get(warehouseId) as {
        id: string;
        capacity_tons: number;
      };
    const commodityTons = (containerId: string, commodity: string) => {
      const row = ctx.sim.db.prepare("SELECT COALESCE(SUM(tons), 0) AS s FROM lots WHERE container_id = ? AND commodity = ?").get(containerId, commodity) as {
        s: number;
      };
      return row.s;
    };
    const books = () => {
      const wh = ctx.sim.db.prepare("SELECT capacity_tons FROM warehouses WHERE id = ?").get(warehouseId) as { capacity_tons: number };
      const owner = ownerBox();
      const active = ctx.sim.db.prepare("SELECT COALESCE(SUM(tons), 0) AS s FROM leases WHERE warehouse_id = ? AND status = 'active'").get(warehouseId) as {
        s: number;
      };
      const seized = ctx.sim.db
        .prepare(
          `SELECT COALESCE(SUM(c.capacity_tons), 0) AS s
           FROM containers c JOIN leases l ON l.id = c.lease_id
           WHERE c.warehouse_id = ? AND c.kind = 'bay' AND l.status = 'seized'`,
        )
        .get(warehouseId) as { s: number };
      expect(owner.capacity_tons + active.s + seized.s).toBeCloseTo(wh.capacity_tons, 3);
      const stored = ctx.sim.db.prepare("SELECT COALESCE(SUM(tons), 0) AS s FROM lots WHERE container_id = ?").get(owner.id) as { s: number };
      expect(stored.s).toBeLessThanOrEqual(owner.capacity_tons + 1e-4);
    };
    const reservations = () =>
      ctx.sim.db
        .prepare("SELECT order_id, offer_id, lot_id, corp_id, tons, commodity FROM reservations WHERE corp_id = ? ORDER BY tons, offer_id")
        .all(tenant.id) as Array<{ order_id: string | null; offer_id: string | null; lot_id: string; corp_id: string; tons: number; commodity: string }>;
    books();
    const metalsBefore = commodityTons(ownerBox().id, "refined_metals");
    const electronicsBefore = commodityTons(ownerBox().id, "electronics");
    const creditsBefore = creditLedger(ctx);

    const seizeFree = await ctx.app.inject({
      method: "POST",
      url: `/api/leases/${freeLeaseId}/seize`,
      headers: auth(terraToken),
      payload: {},
    });
    expect(seizeFree.statusCode, seizeFree.body).toBe(200);
    expect(seizeFree.json().seizedTons).toBeCloseTo(4, 4);
    expect(ctx.sim.db.prepare("SELECT COUNT(*) AS n FROM lots WHERE container_id = ?").get(freeBay.id)).toMatchObject({ n: 0 });
    expect(bayOf(freeLeaseId).capacity_tons).toBeCloseTo(0, 4);
    expect(commodityTons(ownerBox().id, "electronics") - electronicsBefore).toBeCloseTo(4, 4);
    expect(creditLedger(ctx).sum).toBeCloseTo(creditsBefore.sum, 4);

    const seizeReserved = await ctx.app.inject({
      method: "POST",
      url: `/api/leases/${reservedLeaseId}/seize`,
      headers: auth(terraToken),
      payload: {},
    });
    expect(seizeReserved.statusCode, seizeReserved.body).toBe(200);
    expect(seizeReserved.json().seizedTons).toBeCloseTo(11, 4);
    const afterSeize = creditLedger(ctx);
    expect(afterSeize.sum).toBeCloseTo(creditsBefore.sum, 4);
    expect(afterSeize.rows).toEqual(creditsBefore.rows);
    expect(commodityTons(ownerBox().id, "refined_metals") - metalsBefore).toBeCloseTo(8, 4);
    expect(commodityTons(ownerBox().id, "electronics") - electronicsBefore).toBeCloseTo(7, 4);
    const kept = ctx.sim.db.prepare("SELECT id, tons, reserved_tons, container_id FROM lots WHERE id = ?").get(lotBefore.id) as {
      id: string;
      tons: number;
      reserved_tons: number;
      container_id: string;
    };
    expect(kept.container_id).toBe(reservedBay.id);
    expect(kept.tons).toBeCloseTo(19, 4);
    expect(kept.reserved_tons).toBeCloseTo(19, 4);
    expect(bayOf(reservedLeaseId)).toMatchObject({ owner_corp_id: tenant.id });
    expect(bayOf(reservedLeaseId).capacity_tons).toBeCloseTo(19, 4);
    const held = reservations();
    expect(held).toHaveLength(3);
    for (const row of held) {
      expect(row.lot_id).toBe(lotBefore.id);
      expect(row.corp_id).toBe(tenant.id);
      expect(row.commodity).toBe("refined_metals");
    }
    expect(held.reduce((sum, row) => sum + row.tons, 0)).toBeCloseTo(19, 4);
    const seizedLease = await ctx.app.inject({ method: "GET", url: `/api/leases/${reservedLeaseId}` });
    expect(seizedLease.json()).toMatchObject({ status: "seized", unpaid: 0, storedTons: 19, seizable: false });
    const orphan = ctx.sim.db
      .prepare("SELECT COUNT(*) AS n FROM reservations r LEFT JOIN lots l ON l.id = r.lot_id WHERE r.corp_id = ? AND l.id IS NULL")
      .get(tenant.id) as { n: number };
    expect(orphan.n).toBe(0);
    books();
    const briefing = await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(tenant.token) });
    const site = briefing.json().sites.find((row: { bodyId: string }) => row.bodyId === "earth");
    const bayCard = site.containers.find((row: { leaseId: string }) => row.leaseId === reservedLeaseId);
    expect(bayCard.capacityTons).toBeCloseTo(19, 4);
    expect(bayCard.inventory.refined_metals).toBeCloseTo(19, 4);
    expect(bayCard.reservations).toHaveLength(3);
    expect(site.leases).toEqual([]);
    const profile = await ctx.app.inject({ method: "GET", url: `/api/corporations/${tenant.id}` });
    const earth = profile.json().locations.find((row: { bodyId: string | null }) => row.bodyId === "earth");
    expect(earth.inventory.refined_metals).toBeCloseTo(19, 4);
    expect(earth.bays.some((row: { id: string }) => row.id === reservedLeaseId)).toBe(false);
    const metalsHeld = commodityTons(ownerBox().id, "refined_metals");

    const cancel = await ctx.app.inject({
      method: "POST",
      url: `/api/offers/${cancelledOffer.json().id}/cancel`,
      headers: auth(tenant.token),
      payload: {},
    });
    expect(cancel.statusCode, cancel.body).toBe(200);
    const afterCancel = ctx.sim.db.prepare("SELECT tons, reserved_tons FROM lots WHERE id = ?").get(lotBefore.id) as {
      tons: number;
      reserved_tons: number;
    };
    expect(afterCancel).toMatchObject({ tons: 19, reserved_tons: 15 });
    expect(bayOf(reservedLeaseId).capacity_tons).toBeCloseTo(19, 4);
    expect(commodityTons(ownerBox().id, "refined_metals")).toBeCloseTo(metalsHeld, 4);
    expect(reservations().some((row) => row.offer_id === cancelledOffer.json().id)).toBe(false);

    const accept = await ctx.app.inject({
      method: "POST",
      url: `/api/offers/${acceptedOffer.json().id}/accept`,
      headers: auth(buyer.token),
      payload: {},
    });
    expect(accept.statusCode, accept.body).toBe(200);
    const afterAccept = ctx.sim.db.prepare("SELECT tons, reserved_tons FROM lots WHERE id = ?").get(lotBefore.id) as {
      tons: number;
      reserved_tons: number;
    };
    expect(afterAccept.tons).toBeCloseTo(14, 4);
    expect(afterAccept.reserved_tons).toBeCloseTo(10, 4);
    expect(bayOf(reservedLeaseId).capacity_tons).toBeCloseTo(14, 4);
    expect(bayOf(reservedLeaseId).owner_corp_id).toBe(tenant.id);
    expect(commodityTons(ownerBox().id, "refined_metals")).toBeCloseTo(metalsHeld, 4);
    const buyerMetals = async () => {
      const body = await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(buyer.token) });
      return body.json().sites.find((row: { bodyId: string }) => row.bodyId === "earth").inventory.refined_metals as number;
    };
    expect(await buyerMetals()).toBeCloseTo(5, 4);
    expect(reservations()).toEqual([
      expect.objectContaining({ order_id: sell.json().id, offer_id: null, lot_id: lotBefore.id, corp_id: tenant.id, tons: 10, commodity: "refined_metals" }),
    ]);
    books();

    const buyReserved = await ctx.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: auth(buyer.token),
      payload: { bodyId: "earth", commodity: "refined_metals", side: "buy", quantity: 10, price: 1 },
    });
    expect(buyReserved.statusCode, buyReserved.body).toBe(200);
    expect(buyReserved.json().filled).toBeCloseTo(10, 4);
    const afterFill = ctx.sim.db.prepare("SELECT tons, reserved_tons FROM lots WHERE id = ?").get(lotBefore.id) as {
      tons: number;
      reserved_tons: number;
    };
    expect(afterFill.tons).toBeCloseTo(4, 4);
    expect(afterFill.reserved_tons).toBeCloseTo(0, 4);
    expect(bayOf(reservedLeaseId).capacity_tons).toBeCloseTo(4, 4);
    expect(reservations()).toEqual([]);
    expect(await buyerMetals()).toBeCloseTo(15, 4);
    expect(commodityTons(ownerBox().id, "refined_metals")).toBeCloseTo(metalsHeld, 4);
    expect(ctx.sim.db.prepare("SELECT status FROM orders WHERE id = ?").get(sell.json().id)).toMatchObject({ status: "filled" });
    books();

    const leftover = await ctx.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: auth(tenant.token),
      payload: { bodyId: "earth", commodity: "refined_metals", side: "sell", quantity: 4, price: 1 },
    });
    expect(leftover.statusCode, leftover.body).toBe(200);
    const buyLeftover = await ctx.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: auth(buyer.token),
      payload: { bodyId: "earth", commodity: "refined_metals", side: "buy", quantity: 4, price: 1 },
    });
    expect(buyLeftover.statusCode, buyLeftover.body).toBe(200);
    expect(buyLeftover.json().filled).toBeCloseTo(4, 4);
    expect(ctx.sim.db.prepare("SELECT COUNT(*) AS n FROM lots WHERE container_id = ?").get(reservedBay.id)).toMatchObject({ n: 0 });
    expect(bayOf(reservedLeaseId).capacity_tons).toBeCloseTo(0, 4);
    expect(await buyerMetals()).toBeCloseTo(19, 4);
    expect(commodityTons(ownerBox().id, "refined_metals")).toBeCloseTo(metalsHeld, 4);
    books();
    expect((await ctx.app.inject({ method: "GET", url: `/api/leases/${buyerLeaseId}` })).json().status).toBe("active");

    const schema = await ctx.app.inject({ method: "GET", url: "/api/schema" });
    const seizeRoute = schema.json().routes.find((route: { method: string; path: string }) => route.method === "POST" && route.path === "/api/leases/:id/seize");
    expect(seizeRoute.summary).toMatch(/Rent storage/);
    const play = await ctx.app.inject({ method: "GET", url: "/play.md" });
    expect(play.body).toContain("Reserved tonnes stay");
    expect(play.body).toContain("No credits are collected");
  });
});

function leaseTail(id: string): string {
  return id.slice(-8);
}

type StorageBox = {
  id: string;
  kind: string;
  name: string | null;
  shipId: string | null;
  capacityTons: number;
  inventory: Record<string, number>;
};

type EarthSite = {
  inventory: Record<string, number>;
  containers: StorageBox[];
  warehousesOwned: Array<{ id: string; name: string; capacity: number }>;
  freeStorageTons: number;
};

async function earthSite(ctx: AppContext, token: string): Promise<EarthSite> {
  const brief = await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(token) });
  expect(brief.statusCode, brief.body).toBe(200);
  const site = brief.json().sites.find((row: { bodyId: string }) => row.bodyId === "earth") as EarthSite | undefined;
  expect(site).toBeTruthy();
  return site!;
}

function container(site: EarthSite, match: (box: StorageBox) => boolean): StorageBox {
  const found = site.containers.find(match);
  expect(found).toBeTruthy();
  return found!;
}

async function legacyToken(ctx: AppContext, name: string): Promise<string> {
  const board = await ctx.app.inject({ method: "GET", url: "/api/leaderboard" });
  const corp = board.json().find((row: { name: string }) => row.name === name) as { id: string };
  return (await ctx.app.inject({ method: "GET", url: `/api/corporations/${corp.id}/token` })).json().token as string;
}

function shipTank(ctx: AppContext, shipId: string): number {
  return (ctx.sim.db.prepare("SELECT tank_tons AS n FROM ships WHERE id = ?").get(shipId) as { n: number }).n;
}

function setTank(ctx: AppContext, shipId: string, qty: number): void {
  ctx.sim.db.prepare("UPDATE ships SET tank_tons = ? WHERE id = ?").run(qty, shipId);
}

function putInHold(ctx: AppContext, shipId: string, commodity: string, qty: number): void {
  const hold = ctx.sim.db.prepare("SELECT id FROM containers WHERE ship_id = ? AND kind = 'hold'").get(shipId) as { id: string };
  ctx.sim.db
    .prepare("INSERT INTO lots (id, container_id, commodity, tons, reserved_tons) VALUES (?, ?, ?, ?, 0)")
    .run(`lot_${shipId}_${commodity}`, hold.id, commodity, qty);
}

async function buyEarthHaulers(ctx: AppContext, token: string): Promise<{ surplusId: string; runnerId: string }> {
  const terra = await legacyToken(ctx, "Terra Directorate");
  const terraBrief = await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(terra) });
  const runner = terraBrief.json().fleet.find((ship: { name: string }) => ship.name === "Directorate Runner") as { id: string };
  const listed = await ctx.app.inject({
    method: "POST",
    url: "/api/assets/list",
    headers: auth(terra),
    payload: { assetType: "ship", assetId: runner.id, price: 1000 },
  });
  expect(listed.statusCode, listed.body).toBe(200);
  const market = await ctx.app.inject({ method: "GET", url: "/api/markets/earth" });
  const surplus = market.json().assets.find((asset: { name: string }) => asset.name === "Surplus Hauler") as { assetId: string };
  const runnerAsk = market.json().assets.find((asset: { name: string }) => asset.name === "Directorate Runner") as { assetId: string };
  for (const assetId of [surplus.assetId, runnerAsk.assetId]) {
    const bought = await ctx.app.inject({
      method: "POST",
      url: "/api/assets/buy",
      headers: auth(token),
      payload: { assetType: "ship", assetId },
    });
    expect(bought.statusCode, bought.body).toBe(200);
  }
  return { surplusId: surplus.assetId, runnerId: runnerAsk.assetId };
}

/** Buy any shortfall at Earth, then load every tonne of this commodity that is not already on the ship. */
async function pullOntoShip(ctx: AppContext, token: string, shipId: string, commodity: string, want: number, price: number): Promise<void> {
  let site = await earthSite(ctx, token);
  let aboard = container(site, (box) => box.shipId === shipId).inventory[commodity] ?? 0;
  let outside = (site.inventory[commodity] ?? 0) - aboard;
  const short = want - aboard - outside;
  if (short > 1e-6) {
    const bought = await ctx.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: auth(token),
      payload: { bodyId: "earth", commodity, side: "buy", quantity: short, price },
    });
    expect(bought.statusCode, bought.body).toBe(200);
    expect(bought.json().filled).toBeCloseTo(short, 4);
    site = await earthSite(ctx, token);
    aboard = container(site, (box) => box.shipId === shipId).inventory[commodity] ?? 0;
    outside = (site.inventory[commodity] ?? 0) - aboard;
  }
  if (outside > 1e-6) {
    const loaded = await ctx.app.inject({
      method: "POST",
      url: `/api/ships/${shipId}/load`,
      headers: auth(token),
      payload: { commodity, tons: outside },
    });
    expect(loaded.statusCode, loaded.body).toBe(200);
    expect(loaded.json().loaded).toBeCloseTo(outside, 4);
  }
  site = await earthSite(ctx, token);
  expect(container(site, (box) => box.shipId === shipId).inventory[commodity]).toBeCloseTo(want, 4);
  for (const box of site.containers) {
    if (box.shipId === shipId) continue;
    expect(box.inventory[commodity] ?? 0).toBeCloseTo(0, 4);
  }
}

const COMMODITY_KEYS = new Set<string>(COMMODITIES);

function badKeys(value: unknown, path = "$"): string[] {
  if (Array.isArray(value)) return value.flatMap((item, index) => badKeys(item, `${path}[${index}]`));
  if (value && typeof value === "object") {
    return Object.entries(value as Record<string, unknown>).flatMap(([key, child]) => {
      const here = `${path}.${key}`;
      const bad = key.includes("_") && !COMMODITY_KEYS.has(key) && !isShipClass(key) ? [here] : [];
      return [...bad, ...badKeys(child, here)];
    });
  }
  return [];
}

function worldMoney(ctx: AppContext): {
  sum: number;
  collector: number;
  combined: number;
  positive: number;
  unpaid: number;
  rows: Array<{ id: string; name: string; credits: number; unpaid_fees: number; reserved_credits: number }>;
} {
  const rows = ctx.sim.db
    .prepare("SELECT id, name, credits, unpaid_fees, reserved_credits FROM corporations")
    .all() as Array<{ id: string; name: string; credits: number; unpaid_fees: number; reserved_credits: number }>;
  const purseRow = ctx.sim.db.prepare("SELECT COALESCE(SUM(credits), 0) AS n FROM body_purses").get() as { n: number };
  const collector = purseRow?.n ?? 0;
  const sum = rows.reduce((total, row) => total + row.credits, 0);
  const positive = rows.reduce((total, row) => total + Math.max(0, row.credits), 0) + collector;
  const unpaid = rows.reduce((total, row) => total + row.unpaid_fees, 0);
  return { sum, collector, combined: sum + collector, positive, unpaid, rows };
}

function quietBooks(ctx: AppContext): void {
  ctx.sim.db.prepare("UPDATE orders SET status = 'cancelled', qty_remaining = 0 WHERE status = 'open'").run();
  ctx.sim.db.prepare("UPDATE standing_orders SET active = 0").run();
  ctx.sim.db.prepare("UPDATE corporations SET reserved_credits = 0").run();
  ctx.sim.db.prepare("DELETE FROM reservations").run();
  ctx.sim.db.prepare("UPDATE lots SET reserved_tons = 0").run();
  ctx.sim.db.prepare("UPDATE body_stock SET reserved_tons = 0").run();
  ctx.sim.db.prepare("UPDATE body_purses SET reserved_credits = 0").run();
}

/** Empty owner storage, so the local exchange is in use without a site fee or a payroll bill. */
function touchSite(ctx: AppContext, bodyId: string): void {
  const corp = ctx.sim.db.prepare("SELECT id FROM corporations ORDER BY id LIMIT 1").get() as { id: string };
  const id = `box_touch_${bodyId}`;
  if (ctx.sim.db.prepare("SELECT id FROM containers WHERE id = ?").get(id)) return;
  ctx.sim.db
    .prepare(
      "INSERT INTO containers (id, kind, body_id, owner_corp_id, capacity_tons, warehouse_id, lease_id, ship_id) VALUES (?, 'warehouse_owner', ?, ?, 1, NULL, NULL, NULL)",
    )
    .run(id, bodyId, corp.id);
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

/** Drop seeded plants so a later claim can land on a body the legacy seed fills. */
function vacateSeededPlants(ctx: AppContext, bodyId: string, kinds: string[]): void {
  for (const kind of kinds) {
    const fac = ctx.sim.db.prepare("SELECT id FROM facilities WHERE body_id = ? AND kind = ? ORDER BY name LIMIT 1").get(bodyId, kind) as
      | { id: string }
      | undefined;
    if (!fac) throw new Error(`No ${kind} on ${bodyId} to vacate.`);
    ctx.sim.db.prepare("DELETE FROM sites WHERE facility_id = ?").run(fac.id);
    ctx.sim.db.prepare("DELETE FROM facilities WHERE id = ?").run(fac.id);
  }
}

function siteCount(ctx: AppContext, bodyId?: string): number {
  if (bodyId) {
    return (ctx.sim.db.prepare("SELECT COUNT(*) AS n FROM sites WHERE body_id = ?").get(bodyId) as { n: number }).n;
  }
  return (ctx.sim.db.prepare("SELECT COUNT(*) AS n FROM sites").get() as { n: number }).n;
}

function siteFeeRows(ctx: AppContext): Array<{
  id: number;
  corp_id: string;
  message: string;
  public: number;
  payload: { unpaidFees: number; credits: number; charged?: number; paid?: number; short?: number };
}> {
  const rows = ctx.sim.db
    .prepare("SELECT id, corp_id, message, public, payload_json AS payload FROM events WHERE type = 'site_fee' ORDER BY id ASC")
    .all() as Array<{ id: number; corp_id: string; message: string; public: number; payload: string }>;
  return rows.map((row) => ({
    id: row.id,
    corp_id: row.corp_id,
    message: row.message,
    public: row.public,
    payload: JSON.parse(row.payload) as { unpaidFees: number; credits: number; charged?: number; paid?: number; short?: number },
  }));
}

describe("facility sites and upkeep", () => {
  it("publishes caps and fees, including Enceladus", async () => {
    const ctx = await boot();
    const rules = await ctx.app.inject({ method: "GET", url: "/api/world/recipes" });
    const enceladus = rules.json().facilitySites.caps.find((row: { bodyId: string }) => row.bodyId === "enceladus");
    expect(enceladus).toEqual({ bodyId: "enceladus", sites: 4, waterMines: 2, metalMines: null, rareMines: null, organicsMines: 1, helium3Mines: null });
    expect(rules.json().facilitySites.baseCreditsPerDay).toBe(25);
    expect(rules.json().facilitySites.addOnCreditsPerDay.shipyard).toBe(400);
    expect(rules.json().facilitySites.addOnCreditsPerDay.extractor_organics).toBe(45);
    expect(rules.json().facilitySites.addOnCreditsPerDay.harvester_helium_3).toBe(60);
    expect(rules.json().facilitySites.addOnCreditsPerDay.factory_biotech).toBe(130);
    const moon = rules.json().facilitySites.caps.find((row: { bodyId: string }) => row.bodyId === "moon");
    expect(moon.rareMines).toBe(2);
    expect(moon.helium3Mines).toBe(1);
    expect(moon.organicsMines).toBeNull();
    const bodies = await ctx.app.inject({ method: "GET", url: "/api/world/bodies" });
    const earth = bodies.json().find((row: { id: string }) => row.id === "earth");
    expect(earth.facilitySites.cap).toBe(18);
    expect(earth.facilitySites.occupied).toBe(18);
    expect(earth.facilitySites.unclaimed).toBe(0);
    const seededMoonRare = ctx.sim.db.prepare("SELECT COUNT(*) AS n FROM facilities WHERE body_id = 'moon' AND kind = 'mine_rare'").get() as { n: number };
    expect(seededMoonRare.n).toBe(2);
    expect(siteCount(ctx, "earth")).toBe(18);
    expect(siteCount(ctx, "moon")).toBe(11);
    expect(siteCount(ctx, "mars")).toBe(12);
    expect(siteCount(ctx, "earth")).toBeLessThanOrEqual(18);
    expect(siteCount(ctx, "moon")).toBeLessThanOrEqual(12);
    expect(siteCount(ctx, "mars")).toBeLessThanOrEqual(13);
    const collector = ctx.sim.db.prepare("SELECT id FROM corporations WHERE name = 'collector' OR id = 'collector'").get();
    expect(collector).toBeUndefined();
  });

  it("packs legacy home bodies with degraded plants that are not for sale", async () => {
    const ctx = await boot();
    expect(CONDITION_RECOVER_PER_DAY).toBe(0.02);
    expect(FACILITY_REPAIR_PARTS_PER_DAY).toBe(0.2);
    expect(SITE_CAPS.earth).toEqual({ sites: 18, water: 2, metal: 4, rare: null, organics: 3, helium: null });
    expect(SITE_CAPS.mars.sites).toBe(13);
    expect(SITE_CAPS.moon.sites).toBe(12);

    const added = [
      { bodyId: "earth", kind: "factory_biotech", name: "Cayenne Biotech", capacity: 1.2, condition: 0.45 },
      { bodyId: "earth", kind: "refinery_propellant", name: "Kourou Electrolysis", capacity: 6, condition: 0.45 },
      { bodyId: "earth", kind: "mine_water", name: "Patagonia Ice", capacity: 10, condition: 0.45 },
      { bodyId: "earth", kind: "factory_life_support", name: "Kourou Greenhouse", capacity: 5, condition: 0.45 },
      { bodyId: "mars", kind: "factory_electronics", name: "Hellas Electronics", capacity: 1.2, condition: 0.5 },
      { bodyId: "mars", kind: "factory_biotech", name: "Hellas Cultures", capacity: 1.2, condition: 0.5 },
      { bodyId: "mars", kind: "factory_parts", name: "Tharsis Machine Works", capacity: 4, condition: 0.5 },
      { bodyId: "mars", kind: "refinery_metals", name: "Tharsis Metals", capacity: 8, condition: 0.5 },
      { bodyId: "moon", kind: "factory_life_support", name: "Shackleton Greenhouse", capacity: 4, condition: 0.5 },
      { bodyId: "moon", kind: "factory_electronics", name: "Aitken Electronics", capacity: 1.2, condition: 0.5 },
      { bodyId: "moon", kind: "factory_biotech", name: "Peak Biotech", capacity: 1.2, condition: 0.5 },
      { bodyId: "mars", kind: "extractor_organics", name: "Valles Biomass", capacity: 8, condition: 0.5 },
      { bodyId: "moon", kind: "factory_parts", name: "Shackleton Machine Works", capacity: 4, condition: 0.5 },
      { bodyId: "earth", kind: "factory_luxury", name: "Quito Atelier", capacity: 1.2, condition: 0.45 },
    ];
    for (const row of added) {
      const fac = ctx.sim.db
        .prepare("SELECT kind, capacity, condition, ask_price, body_id AS bodyId FROM facilities WHERE name = ?")
        .get(row.name) as { kind: string; capacity: number; condition: number; ask_price: number | null; bodyId: string };
      expect(fac.kind).toBe(row.kind);
      expect(fac.bodyId).toBe(row.bodyId);
      expect(fac.ask_price).toBeNull();
      expect(fac.capacity).toBeCloseTo(row.capacity, 6);
      expect(fac.condition).toBeCloseTo(row.condition, 6);
    }

    const bodies = (await ctx.app.inject({ method: "GET", url: "/api/world/bodies" })).json() as Array<{
      id: string;
      facilitySites: { cap: number; occupied: number; unclaimed: number; mineCounts: Record<string, number> };
    }>;
    const sitesOf = (id: string) => {
      const row = bodies.find((body) => body.id === id);
      if (!row) throw new Error(id);
      return row.facilitySites;
    };
    expect(sitesOf("earth")).toMatchObject({ cap: 18, occupied: 18, unclaimed: 0 });
    expect(sitesOf("earth").mineCounts.water_ice).toBe(1);
    expect(sitesOf("mars")).toMatchObject({ cap: 13, occupied: 12, unclaimed: 1 });
    expect(sitesOf("moon")).toMatchObject({ cap: 12, occupied: 11, unclaimed: 1 });
    expect(sitesOf("earth_l5")).toMatchObject({ cap: 6, occupied: 1, unclaimed: 5 });
    const slipway = ctx.sim.db.prepare("SELECT condition, ask_price FROM facilities WHERE name = 'Lagrange Slipway 1'").get() as {
      condition: number;
      ask_price: number;
    };
    expect(slipway.condition).toBeCloseTo(CONDITION_FLOOR, 6);
    expect(slipway.ask_price).toBe(45000);

    const board = (await ctx.app.inject({ method: "GET", url: "/api/leaderboard" })).json() as Array<{
      name: string;
      credits: number;
      payrollPerDay: number;
    }>;
    for (const name of ["Terra Directorate", "Luna Compact", "Mars Authority"]) {
      const corp = board.find((row) => row.name === name);
      if (!corp) throw new Error(name);
      const fees = (ctx.sim.db.prepare("SELECT f.kind AS kind FROM facilities f JOIN corporations c ON c.id = f.owner_corp_id WHERE c.name = ?").all(name) as Array<{ kind: string }>).reduce(
        (sum, row) => sum + dailySiteFee(row.kind),
        0,
      );
      const runwayDays = corp.credits / (corp.payrollPerDay + fees);
      expect(runwayDays).toBeGreaterThan(90);
    }

    const lifeSupport = ctx.sim.db.prepare("SELECT COUNT(*) AS n FROM facilities WHERE body_id = 'earth' AND kind = 'factory_life_support'").get() as { n: number };
    const moonRare = ctx.sim.db.prepare("SELECT COUNT(*) AS n FROM facilities WHERE body_id = 'moon' AND kind = 'mine_rare'").get() as { n: number };
    const earthRare = ctx.sim.db.prepare("SELECT COUNT(*) AS n FROM facilities WHERE body_id = 'earth' AND kind = 'mine_rare'").get() as { n: number };
    const moonOrganics = ctx.sim.db.prepare("SELECT COUNT(*) AS n FROM facilities WHERE body_id = 'moon' AND kind = 'extractor_organics'").get() as { n: number };
    expect(lifeSupport.n).toBe(2);
    expect(moonRare.n).toBe(2);
    expect(earthRare.n).toBe(0);
    expect(moonOrganics.n).toBe(0);
    expect(ctx.sim.db.prepare("SELECT value FROM meta WHERE key = 'home_body_plants'").get()).toEqual({ value: "1" });
  });

  it("adds the three home plants to an old database once, and skips a bay or mine slot that is already full", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "acs-home-plants-"));
    const dbPath = path.join(dir, "acs.db");
    const names = ["Valles Biomass", "Shackleton Machine Works", "Quito Atelier"] as const;
    const dropNamed = (db: AppContext["sim"]["db"], name: string) => {
      const fac = db.prepare("SELECT id FROM facilities WHERE name = ?").get(name) as { id: string } | undefined;
      if (!fac) return;
      db.prepare("DELETE FROM sites WHERE facility_id = ?").run(fac.id);
      db.prepare("DELETE FROM facilities WHERE id = ?").run(fac.id);
    };
    const countNamed = (db: AppContext["sim"]["db"], name: string) =>
      (db.prepare("SELECT COUNT(*) AS n FROM facilities WHERE name = ?").get(name) as { n: number }).n;

    const first = await createApp({ dbPath, tick: false, worldSeed: 107 });
    for (const name of names) dropNamed(first.sim.db, name);
    for (const name of names) expect(countNamed(first.sim.db, name)).toBe(0);
    first.sim.db.prepare("DELETE FROM meta WHERE key = 'home_body_plants'").run();
    await first.close();

    const second = await createApp({ dbPath, tick: false, worldSeed: 107 });
    open.push(second);
    for (const row of [
      { name: "Valles Biomass", bodyId: "mars", kind: "extractor_organics", capacity: 8, condition: 0.5, owner: "Mars Authority" },
      { name: "Shackleton Machine Works", bodyId: "moon", kind: "factory_parts", capacity: 4, condition: 0.5, owner: "Luna Compact" },
      { name: "Quito Atelier", bodyId: "earth", kind: "factory_luxury", capacity: 1.2, condition: 0.45, owner: "Terra Directorate" },
    ]) {
      const fac = second.sim.db
        .prepare(
          `SELECT f.kind, f.capacity, f.condition, f.ask_price, f.body_id AS bodyId, c.name AS owner
           FROM facilities f JOIN corporations c ON c.id = f.owner_corp_id WHERE f.name = ?`,
        )
        .get(row.name) as { kind: string; capacity: number; condition: number; ask_price: number | null; bodyId: string; owner: string };
      expect(fac.kind).toBe(row.kind);
      expect(fac.bodyId).toBe(row.bodyId);
      expect(fac.owner).toBe(row.owner);
      expect(fac.ask_price).toBeNull();
      expect(fac.capacity).toBeCloseTo(row.capacity, 6);
      expect(fac.condition).toBeCloseTo(row.condition, 6);
      expect(countNamed(second.sim.db, row.name)).toBe(1);
    }
    expect(siteCount(second, "earth")).toBe(18);
    expect(siteCount(second, "mars")).toBe(12);
    expect(siteCount(second, "moon")).toBe(11);
    expect(second.sim.db.prepare("SELECT value FROM meta WHERE key = 'home_body_plants'").get()).toEqual({ value: "1" });
    const placed = second.sim.db
      .prepare("SELECT message FROM events WHERE type = 'world' AND message LIKE '% placed %' ORDER BY id")
      .all() as Array<{ message: string }>;
    expect(placed.map((row) => row.message)).toEqual([
      "Mars Authority placed Valles Biomass on Mars (extractor_organics, capacity 8, condition 0.5).",
      "Luna Compact placed Shackleton Machine Works on Moon (factory_parts, capacity 4, condition 0.5).",
      "Terra Directorate placed Quito Atelier on Earth (factory_luxury, capacity 1.2, condition 0.45).",
    ]);
    second.sim.db.prepare("DELETE FROM meta WHERE key = 'home_body_plants'").run();
    await second.close();
    open.pop();

    const third = await createApp({ dbPath, tick: false, worldSeed: 107 });
    open.push(third);
    for (const name of names) expect(countNamed(third.sim.db, name)).toBe(1);
    expect(siteCount(third, "earth")).toBe(18);
    expect(siteCount(third, "mars")).toBe(12);
    expect(siteCount(third, "moon")).toBe(11);
    await third.close();
    open.pop();

    const fourth = await createApp({ dbPath, tick: false, worldSeed: 107 });
    open.push(fourth);
    for (const name of names) expect(countNamed(fourth.sim.db, name)).toBe(1);
    await fourth.close();
    open.pop();

    const filled = await createApp({ dbPath, tick: false, worldSeed: 107 });
    dropNamed(filled.sim.db, "Quito Atelier");
    dropNamed(filled.sim.db, "Valles Biomass");
    dropNamed(filled.sim.db, "Shackleton Machine Works");
    const terra = filled.sim.db.prepare("SELECT id FROM corporations WHERE name = 'Terra Directorate'").get() as { id: string };
    const mars = filled.sim.db.prepare("SELECT id FROM corporations WHERE name = 'Mars Authority'").get() as { id: string };
    filled.sim.db
      .prepare(
        "INSERT INTO sites (id, body_id, owner_corp_id, facility_id, mine_right, ask_price, claim_job_id, created_sim_time) VALUES ('site_earth_taken', 'earth', ?, NULL, NULL, NULL, NULL, ?)",
      )
      .run(terra.id, filled.sim.simTime);
    filled.sim.db
      .prepare(
        "INSERT INTO facilities (id, body_id, owner_corp_id, kind, name, capacity, active, ask_price, condition, created_sim_time) VALUES ('fac_player_org', 'mars', ?, 'extractor_organics', 'Player Pit', 10, 1, NULL, 1, ?)",
      )
      .run(mars.id, filled.sim.simTime);
    filled.sim.db
      .prepare(
        "INSERT INTO sites (id, body_id, owner_corp_id, facility_id, mine_right, ask_price, claim_job_id, created_sim_time) VALUES ('site_player_org', 'mars', ?, 'fac_player_org', 'organics', NULL, NULL, ?)",
      )
      .run(mars.id, filled.sim.simTime);
    expect(siteCount(filled, "earth")).toBe(18);
    expect(siteCount(filled, "mars")).toBe(12);
    filled.sim.db.prepare("DELETE FROM meta WHERE key = 'home_body_plants'").run();
    await filled.close();

    const skipped = await createApp({ dbPath, tick: false, worldSeed: 107 });
    open.push(skipped);
    expect(countNamed(skipped.sim.db, "Quito Atelier")).toBe(0);
    expect(countNamed(skipped.sim.db, "Valles Biomass")).toBe(0);
    expect(countNamed(skipped.sim.db, "Shackleton Machine Works")).toBe(1);
    expect(countNamed(skipped.sim.db, "Player Pit")).toBe(1);
    expect(siteCount(skipped, "earth")).toBe(18);
    expect(siteCount(skipped, "mars")).toBe(12);
    expect(siteCount(skipped, "moon")).toBe(11);
    const skips = skipped.sim.db
      .prepare("SELECT message, payload_json AS payload FROM events WHERE type = 'world' AND message LIKE 'Skipped %' ORDER BY id")
      .all() as Array<{ message: string; payload: string }>;
    expect(skips.map((row) => row.message)).toEqual([
      "Skipped Valles Biomass on Mars: organics mine cap is 1 and the count is 1.",
      "Skipped Quito Atelier on Earth: site cap is 18 and 18 sites are occupied.",
    ]);
    expect(JSON.parse(skips[0]?.payload ?? "{}").reason).toBe("mine_cap");
    expect(JSON.parse(skips[1]?.payload ?? "{}").reason).toBe("site_cap");
    const skipCount = skips.length;
    await skipped.close();
    open.pop();

    const again = await createApp({ dbPath, tick: false, worldSeed: 107 });
    open.push(again);
    expect(countNamed(again.sim.db, "Quito Atelier")).toBe(0);
    expect(countNamed(again.sim.db, "Valles Biomass")).toBe(0);
    expect(countNamed(again.sim.db, "Shackleton Machine Works")).toBe(1);
    expect(siteCount(again, "earth")).toBe(18);
    expect(siteCount(again, "mars")).toBe(12);
    const skipAfter = again.sim.db.prepare("SELECT COUNT(*) AS n FROM events WHERE type = 'world' AND message LIKE 'Skipped %'").get() as { n: number };
    expect(skipAfter.n).toBe(skipCount);
  });

  it("keeps site fees from increasing corp credits plus collector holdings", async () => {
    const ctx = await boot();
    quietBooks(ctx);
    const poor = await register(ctx, "Thin Ledger");
    const payer = await register(ctx, "Wire Payer");
    stockAt(ctx, poor.id, "ceres", { refined_metals: 40, machinery_parts: 20, electronics: 4 });
    const job = await ctx.app.inject({
      method: "POST",
      url: "/api/construction",
      headers: auth(poor.token),
      payload: { bodyId: "ceres", recipe: "mine_water", name: "Thin Ice" },
    });
    expect(job.statusCode, job.body).toBe(200);
    expect(job.json().siteId).toBeTruthy();
    ctx.sim.db.prepare("UPDATE corporations SET credits = 10, reserved_credits = 0 WHERE id = ?").run(poor.id);
    settleMintConditions(ctx);
    const minted = forecastWorkerMint(ctx, 86400);
    const before = worldMoney(ctx);
    ctx.sim.advance(86400);
    const after = worldMoney(ctx);
    expect(after.combined).toBeLessThanOrEqual(before.combined + minted + 1e-6);
    const row = after.rows.find((entry) => entry.id === poor.id);
    expect(row?.credits).toBeCloseTo(-15, 4);
    expect(row?.unpaid_fees).toBeCloseTo(15, 4);
    expect(row?.unpaid_fees).toBeCloseTo(Math.max(0, -(row?.credits ?? 0)), 4);
    expect(after.combined).toBeCloseTo(before.combined - 15 + minted, 3);
    expect(after.positive).toBeCloseTo(before.positive + minted, 3);
    const sites = ctx.sim.db.prepare("SELECT s.facility_id, f.kind FROM sites s LEFT JOIN facilities f ON f.id = s.facility_id").all() as Array<{
      facility_id: string | null;
      kind: string | null;
    }>;
    const expectedFees = sites.reduce((total, site) => total + dailySiteFee(site.facility_id ? site.kind : null), 0);
    const payroll = (
      (await ctx.app.inject({ method: "GET", url: "/api/leaderboard" })).json() as Array<{ payrollPerDay: number }>
    ).reduce((total, row) => total + row.payrollPerDay, 0);
    const tax = before.collector + expectedFees - 15 + payroll + minted - after.collector;
    expect(before.sum - after.sum).toBeCloseTo(expectedFees + payroll - tax, 3);

    const partial = await ctx.app.inject({
      method: "POST",
      url: "/api/offers",
      headers: auth(payer.token),
      payload: { toCorpId: poor.id, bodyId: "ceres", creditsOffered: 6 },
    });
    expect(partial.statusCode, partial.body).toBe(200);
    const mid = worldMoney(ctx);
    const accepted = await ctx.app.inject({
      method: "POST",
      url: `/api/offers/${partial.json().id}/accept`,
      headers: auth(poor.token),
      payload: {},
    });
    expect(accepted.statusCode, accepted.body).toBe(200);
    const paid = worldMoney(ctx);
    const poorPaid = paid.rows.find((entry) => entry.id === poor.id);
    expect(poorPaid?.credits).toBeCloseTo(-9, 4);
    expect(poorPaid?.unpaid_fees).toBeCloseTo(9, 4);
    expect(poorPaid?.unpaid_fees).toBeCloseTo(Math.max(0, -(poorPaid?.credits ?? 0)), 4);
    expect(paid.collector - mid.collector).toBeCloseTo(6, 4);
    expect(paid.combined).toBeCloseTo(mid.combined + 6, 3);
    expect(paid.combined).toBeLessThanOrEqual(before.combined + minted + 1e-4);
    expect(paid.positive).toBeCloseTo(mid.positive, 3);

    const rest = await ctx.app.inject({
      method: "POST",
      url: "/api/offers",
      headers: auth(payer.token),
      payload: { toCorpId: poor.id, bodyId: "ceres", creditsOffered: 20 },
    });
    expect(rest.statusCode, rest.body).toBe(200);
    const cleared = await ctx.app.inject({
      method: "POST",
      url: `/api/offers/${rest.json().id}/accept`,
      headers: auth(poor.token),
      payload: {},
    });
    expect(cleared.statusCode, cleared.body).toBe(200);
    const done = worldMoney(ctx);
    const solvent = done.rows.find((entry) => entry.id === poor.id);
    expect(solvent?.unpaid_fees).toBeCloseTo(0, 4);
    expect(solvent?.credits).toBeCloseTo(11, 4);
    expect(done.combined).toBeCloseTo(before.combined + minted, 3);
    expect(done.positive).toBeCloseTo(before.positive + minted, 3);
  });

  it("releases buy orders lowest price first, then credit offers, and leaves sell orders", async () => {
    const ctx = await boot();
    quietBooks(ctx);
    const corp = await register(ctx, "Parked Bid");
    stockAt(ctx, corp.id, "ceres", { refined_metals: 30, machinery_parts: 10, water_ice: 20 });
    const claimed = await ctx.app.inject({
      method: "POST",
      url: "/api/construction",
      headers: auth(corp.token),
      payload: { bodyId: "ceres", recipe: "mine_water" },
    });
    expect(claimed.statusCode, claimed.body).toBe(200);
    ctx.sim.db.prepare("UPDATE corporations SET credits = 500, reserved_credits = 0 WHERE id = ?").run(corp.id);
    const low = await ctx.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: auth(corp.token),
      payload: { bodyId: "ceres", commodity: "water_ice", side: "buy", quantity: 10, price: 1 },
    });
    expect(low.statusCode, low.body).toBe(200);
    const high = await ctx.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: auth(corp.token),
      payload: { bodyId: "ceres", commodity: "water_ice", side: "buy", quantity: 2, price: 40 },
    });
    expect(high.statusCode, high.body).toBe(200);
    const sell = await ctx.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: auth(corp.token),
      payload: { bodyId: "ceres", commodity: "water_ice", side: "sell", quantity: 5, price: 80 },
    });
    expect(sell.statusCode, sell.body).toBe(200);
    const other = await register(ctx, "Offer Target");
    const offer = await ctx.app.inject({
      method: "POST",
      url: "/api/offers",
      headers: auth(corp.token),
      payload: { toCorpId: other.id, bodyId: "ceres", creditsOffered: 80 },
    });
    expect(offer.statusCode, offer.body).toBe(200);
    const reservedBefore = (ctx.sim.db.prepare("SELECT reserved_credits AS n FROM corporations WHERE id = ?").get(corp.id) as { n: number }).n;
    expect(reservedBefore).toBeGreaterThan(100);
    ctx.sim.db.prepare("UPDATE corporations SET credits = 30 WHERE id = ?").run(corp.id);
    const minted = forecastWorkerMint(ctx, 6 * 3600);
    const before = worldMoney(ctx);
    ctx.sim.advance(6 * 3600);
    const after = worldMoney(ctx);
    expect(after.combined).toBeCloseTo(before.combined + minted, 3);
    const lowRow = ctx.sim.db.prepare("SELECT status, qty_remaining FROM orders WHERE id = ?").get(low.json().id) as { status: string; qty_remaining: number };
    const highRow = ctx.sim.db.prepare("SELECT status, qty_remaining FROM orders WHERE id = ?").get(high.json().id) as { status: string; qty_remaining: number };
    const sellRow = ctx.sim.db.prepare("SELECT status, qty_remaining FROM orders WHERE id = ?").get(sell.json().id) as { status: string; qty_remaining: number };
    const offerRow = ctx.sim.db.prepare("SELECT status, credits_offered FROM offers WHERE id = ?").get(offer.json().id) as { status: string; credits_offered: number };
    expect(lowRow.status).toBe("cancelled");
    expect(sellRow.status).toBe("open");
    expect(sellRow.qty_remaining).toBeCloseTo(5, 4);
    expect(highRow.status === "cancelled" || highRow.qty_remaining < 2).toBe(true);
    expect(offerRow.status === "cancelled" || offerRow.credits_offered < 80).toBe(true);
    const corpRow = after.rows.find((entry) => entry.id === corp.id);
    expect(corpRow?.reserved_credits ?? 0).toBeLessThanOrEqual(Math.max(0, corpRow?.credits ?? 0) + 1e-4);
  });

  it("enforces site caps, mine slots, scrap, and sales", async () => {
    const ctx = await boot();
    const builder = await register(ctx, "Deimos Works");
    const buyer = await register(ctx, "Deimos Buyer");
    stockAt(ctx, builder.id, "deimos", { refined_metals: 80, machinery_parts: 40, electronics: 4 });
    stockAt(ctx, builder.id, "jupiter", { refined_metals: 20, machinery_parts: 10 });
    const blocked = await ctx.app.inject({
      method: "POST",
      url: "/api/construction",
      headers: auth(builder.token),
      payload: { bodyId: "jupiter", recipe: "refinery_propellant" },
    });
    expect(blocked.statusCode).toBe(400);
    expect(blocked.json().error).toBe("no_sites");
    expect(blocked.json().message).toMatch(/site cap 0/);

    const beforeSites = siteCount(ctx);
    const shed = await ctx.app.inject({
      method: "POST",
      url: "/api/construction",
      headers: auth(builder.token),
      payload: { bodyId: "deimos", recipe: "warehouse_small" },
    });
    expect(shed.statusCode, shed.body).toBe(200);
    expect(shed.json().siteId).toBeNull();
    expect(siteCount(ctx)).toBe(beforeSites);
    const ship = await ctx.app.inject({
      method: "POST",
      url: "/api/construction",
      headers: auth(builder.token),
      payload: { bodyId: "earth", recipe: "hauler" },
    });
    expect(ship.statusCode).toBe(400);

    const first = await ctx.app.inject({
      method: "POST",
      url: "/api/construction",
      headers: auth(builder.token),
      payload: { bodyId: "deimos", recipe: "mine_water", name: "Deimos Ice" },
    });
    expect(first.statusCode, first.body).toBe(200);
    const siteId = first.json().siteId as string;
    const secondWater = await ctx.app.inject({
      method: "POST",
      url: "/api/construction",
      headers: auth(builder.token),
      payload: { bodyId: "deimos", recipe: "mine_water" },
    });
    expect(secondWater.statusCode).toBe(400);
    expect(secondWater.json().error).toBe("mine_cap");
    expect(secondWater.json().message).toMatch(/mine cap is 1/);
    expect(secondWater.json().message).toMatch(/count is 1/);
    ctx.sim.advance(4 * 86400);
    const facId = (ctx.sim.db.prepare("SELECT facility_id FROM sites WHERE id = ?").get(siteId) as { facility_id: string }).facility_id;
    expect(facId).toBeTruthy();
    const listed = await ctx.app.inject({
      method: "POST",
      url: "/api/assets/list",
      headers: auth(builder.token),
      payload: { assetType: "facility", assetId: facId, price: 1000 },
    });
    expect(listed.statusCode, listed.body).toBe(200);
    const moneyBeforeSale = worldMoney(ctx);
    const bought = await ctx.app.inject({
      method: "POST",
      url: "/api/assets/buy",
      headers: auth(buyer.token),
      payload: { assetType: "facility", assetId: facId },
    });
    expect(bought.statusCode, bought.body).toBe(200);
    expect(bought.json().fee).toBeCloseTo(10, 4);
    expect(bought.json().buyerPaid).toBeCloseTo(1010, 4);
    const siteOwner = ctx.sim.db.prepare("SELECT owner_corp_id, mine_right, ask_price FROM sites WHERE id = ?").get(siteId) as {
      owner_corp_id: string;
      mine_right: string;
      ask_price: number | null;
    };
    expect(siteOwner.owner_corp_id).toBe(buyer.id);
    expect(siteOwner.mine_right).toBe("water_ice");
    expect(siteOwner.ask_price).toBeNull();
    const afterSale = worldMoney(ctx);
    expect(moneyBeforeSale.sum - afterSale.sum).toBeCloseTo(10, 3);
    expect(afterSale.collector).toBeCloseTo(moneyBeforeSale.collector, 3);

    const outsider = await ctx.app.inject({
      method: "POST",
      url: `/api/facilities/${facId}/scrap`,
      headers: auth(builder.token),
      payload: {},
    });
    expect(outsider.statusCode).toBe(403);
    const scrapped = await ctx.app.inject({
      method: "POST",
      url: `/api/facilities/${facId}/scrap`,
      headers: auth(buyer.token),
      payload: {},
    });
    expect(scrapped.statusCode, scrapped.body).toBe(200);
    expect(scrapped.json().mineRight).toBe("water_ice");
    const empty = ctx.sim.db.prepare("SELECT facility_id, mine_right, owner_corp_id FROM sites WHERE id = ?").get(siteId) as {
      facility_id: string | null;
      mine_right: string;
      owner_corp_id: string;
    };
    expect(empty.facility_id).toBeNull();
    expect(empty.mine_right).toBe("water_ice");
    expect(ctx.sim.db.prepare("SELECT id FROM facilities WHERE id = ?").get(facId)).toBeUndefined();
    const waterSlots = (await ctx.app.inject({ method: "GET", url: "/api/world/bodies" })).json().find((row: { id: string }) => row.id === "deimos").facilitySites
      .mineCounts.water_ice as number;
    expect(waterSlots).toBe(1);

    stockAt(ctx, buyer.id, "deimos", { refined_metals: 80, machinery_parts: 40 });
    const rebuild = await ctx.app.inject({
      method: "POST",
      url: "/api/construction",
      headers: auth(buyer.token),
      payload: { bodyId: "deimos", recipe: "mine_water", siteId },
    });
    expect(rebuild.statusCode, rebuild.body).toBe(200);
    const slotsWhileRebuild = (await ctx.app.inject({ method: "GET", url: "/api/markets/deimos" })).json().facilitySites.mineCounts.water_ice as number;
    expect(slotsWhileRebuild).toBe(1);
    const surprise = await ctx.app.inject({
      method: "POST",
      url: "/api/construction",
      headers: auth(buyer.token),
      payload: { bodyId: "deimos", recipe: "refinery_propellant" },
    });
    expect(surprise.statusCode, surprise.body).toBe(200);
    expect(surprise.json().siteId).not.toBe(siteId);
    const cancelled = await ctx.app.inject({
      method: "DELETE",
      url: `/api/construction/${rebuild.json().id}`,
      headers: auth(buyer.token),
    });
    expect(cancelled.statusCode, cancelled.body).toBe(200);
    const kept = ctx.sim.db.prepare("SELECT id, mine_right, facility_id FROM sites WHERE id = ?").get(siteId) as {
      id: string;
      mine_right: string;
      facility_id: string | null;
    };
    expect(kept.mine_right).toBe("water_ice");
    expect(kept.facility_id).toBeNull();

    const otherPlant = await ctx.app.inject({
      method: "POST",
      url: "/api/construction",
      headers: auth(buyer.token),
      payload: { bodyId: "deimos", recipe: "refinery_metals", siteId },
    });
    expect(otherPlant.statusCode, otherPlant.body).toBe(200);
    const duringOther = (await ctx.app.inject({ method: "GET", url: "/api/markets/deimos" })).json().facilitySites.mineCounts.water_ice as number;
    expect(duringOther).toBe(1);
    const keepRight = await ctx.app.inject({
      method: "DELETE",
      url: `/api/construction/${otherPlant.json().id}`,
      headers: auth(buyer.token),
    });
    expect(keepRight.statusCode, keepRight.body).toBe(200);
    expect((ctx.sim.db.prepare("SELECT mine_right FROM sites WHERE id = ?").get(siteId) as { mine_right: string }).mine_right).toBe("water_ice");

    const metal = await ctx.app.inject({
      method: "POST",
      url: "/api/construction",
      headers: auth(buyer.token),
      payload: { bodyId: "deimos", recipe: "mine_metal", siteId },
    });
    expect(metal.statusCode, metal.body).toBe(200);
    const counts = (await ctx.app.inject({ method: "GET", url: "/api/markets/deimos" })).json().facilitySites.mineCounts as {
      water_ice: number;
      metal_ore: number;
    };
    expect(counts.water_ice).toBe(1);
    expect(counts.metal_ore).toBe(1);
    ctx.sim.advance(4 * 86400);
    const replaced = ctx.sim.db.prepare("SELECT mine_right, facility_id FROM sites WHERE id = ?").get(siteId) as {
      mine_right: string;
      facility_id: string;
    };
    expect(replaced.mine_right).toBe("metal_ore");
    expect(replaced.facility_id).toBeTruthy();
    const afterReplace = (await ctx.app.inject({ method: "GET", url: "/api/markets/deimos" })).json().facilitySites.mineCounts as {
      water_ice: number;
      metal_ore: number;
    };
    expect(afterReplace.water_ice).toBe(0);
    expect(afterReplace.metal_ore).toBe(1);

    const blocker = `job_block_${siteId}`;
    ctx.sim.db
      .prepare(
        "INSERT INTO constructions (id, corp_id, body_id, recipe, completes_at, status, created_sim_time, credits_paid, payee_corp_id, name, site_id) VALUES (?, ?, 'deimos', 'refinery_propellant', ?, 'building', ?, 0, NULL, NULL, ?)",
      )
      .run(blocker, buyer.id, ctx.sim.simTime + 86400, ctx.sim.simTime, siteId);
    const busyScrap = await ctx.app.inject({
      method: "POST",
      url: `/api/facilities/${replaced.facility_id}/scrap`,
      headers: auth(buyer.token),
      payload: {},
    });
    expect(busyScrap.statusCode).toBe(400);
    expect(busyScrap.json().error).toBe("site_busy");
    ctx.sim.db.prepare("DELETE FROM constructions WHERE id = ?").run(blocker);
    const freed = await ctx.app.inject({
      method: "POST",
      url: `/api/facilities/${replaced.facility_id}/scrap`,
      headers: auth(buyer.token),
      payload: {},
    });
    expect(freed.statusCode, freed.body).toBe(200);

    const ask = await ctx.app.inject({
      method: "POST",
      url: "/api/assets/list",
      headers: auth(buyer.token),
      payload: { assetType: "site", assetId: siteId, price: 500 },
    });
    expect(ask.statusCode, ask.body).toBe(200);
    const ledger = worldMoney(ctx);
    const siteBuy = await ctx.app.inject({
      method: "POST",
      url: "/api/assets/buy",
      headers: auth(builder.token),
      payload: { assetType: "site", assetId: siteId },
    });
    expect(siteBuy.statusCode, siteBuy.body).toBe(200);
    expect(siteBuy.json().fee).toBeCloseTo(5, 4);
    expect(siteBuy.json().sellerReceived).toBe(500);
    const moved = worldMoney(ctx);
    expect(ledger.sum - moved.sum).toBeCloseTo(5, 3);
    expect(moved.collector).toBeCloseTo(ledger.collector, 3);
    expect((ctx.sim.db.prepare("SELECT owner_corp_id, mine_right FROM sites WHERE id = ?").get(siteId) as { owner_corp_id: string; mine_right: string }).owner_corp_id).toBe(builder.id);

    ctx.sim.db.prepare("UPDATE corporations SET credits = -2, reserved_credits = 0, unpaid_fees = 2 WHERE id = ?").run(builder.id);
    const bid = await ctx.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: auth(builder.token),
      payload: { bodyId: "deimos", commodity: "water_ice", side: "buy", quantity: 1, price: 1 },
    });
    expect(bid.statusCode).toBe(400);
    expect(bid.json().error).toBe("credits_negative");
    expect(bid.json().message).toBe(creditsNegativeMessage(-2));
    expect(bid.json().details).toEqual({ credits: -2, reservedCredits: 0, neededToUnblock: 2 });
    const build = await ctx.app.inject({
      method: "POST",
      url: "/api/construction",
      headers: auth(builder.token),
      payload: { bodyId: "deimos", recipe: "mine_water", siteId },
    });
    expect(build.statusCode).toBe(400);
    expect(build.json().error).toBe("credits_negative");
    expect(build.json().message).toBe(creditsNegativeMessage(-2));
    const offer = await ctx.app.inject({
      method: "POST",
      url: "/api/offers",
      headers: auth(builder.token),
      payload: { toCorpId: buyer.id, bodyId: "deimos", creditsOffered: 1 },
    });
    expect(offer.statusCode).toBe(400);
    expect(offer.json().error).toBe("credits_negative");
    const sellOrder = await ctx.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: auth(builder.token),
      payload: { bodyId: "deimos", commodity: "refined_metals", side: "sell", quantity: 1, price: 10 },
    });
    expect(sellOrder.statusCode, sellOrder.body).toBe(200);
  });

  it("logs site_fee only when unpaid fees start or clear", async () => {
    const ctx = await boot();
    quietBooks(ctx);
    const solvent = await register(ctx, "Fee Quiet");
    const broke = await register(ctx, "Fee Arrears");
    const payer = await register(ctx, "Fee Payer");
    const stamp = ctx.sim.simTime;
    for (const [corpId, bodyId] of [
      [solvent.id, "ceres"],
      [broke.id, "vesta"],
    ] as const) {
      ctx.sim.db
        .prepare(
          "INSERT INTO sites (id, body_id, owner_corp_id, facility_id, mine_right, ask_price, claim_job_id, created_sim_time) VALUES (?, ?, ?, NULL, NULL, NULL, NULL, ?)",
        )
        .run(`site_${bodyId}_${corpId}`, bodyId, corpId, stamp);
    }
    ctx.sim.db.prepare("UPDATE corporations SET credits = 100000, reserved_credits = 0, unpaid_fees = 0 WHERE id = ?").run(solvent.id);
    ctx.sim.db.prepare("UPDATE corporations SET credits = 10, reserved_credits = 0, unpaid_fees = 0 WHERE id = ?").run(broke.id);
    const step = 6 * 3600;
    const tickFee = dailySiteFee(null) * (step / 86400);
    expect(tickFee).toBeCloseTo(6.25, 6);

    ctx.sim.advance(step);
    expect(siteFeeRows(ctx)).toEqual([]);
    expect(corpRow(ctx, solvent.id).credits).toBeCloseTo(100000 - tickFee, 4);
    expect(corpRow(ctx, solvent.id).unpaid_fees).toBeCloseTo(0, 4);
    expect(corpRow(ctx, broke.id).credits).toBeCloseTo(10 - tickFee, 4);
    expect(corpRow(ctx, broke.id).unpaid_fees).toBeCloseTo(0, 4);
    expect(purseOf(ctx, "ceres").credits).toBeCloseTo(tickFee, 4);
    expect(purseOf(ctx, "vesta").credits).toBeCloseTo(tickFee, 4);

    ctx.sim.advance(step);
    const entered = siteFeeRows(ctx);
    expect(entered).toHaveLength(1);
    expect(entered[0]?.corp_id).toBe(broke.id);
    expect(entered[0]?.public).toBe(0);
    expect(entered[0]?.message).toMatch(/unpaid site fees/i);
    expect(entered[0]?.message).toMatch(/spending is blocked/i);
    expect(entered[0]?.payload.unpaidFees).toBeCloseTo(2.5, 4);
    expect(entered[0]?.payload.credits).toBeCloseTo(-2.5, 4);
    expect(entered[0]?.payload.charged).toBeCloseTo(tickFee, 4);
    expect(entered[0]?.payload.paid).toBeCloseTo(3.75, 4);
    expect(entered[0]?.payload.short).toBeCloseTo(2.5, 4);
    expect(corpRow(ctx, broke.id).unpaid_fees).toBeCloseTo(2.5, 4);
    expect(corpRow(ctx, broke.id).credits).toBeCloseTo(-2.5, 4);

    ctx.sim.advance(step);
    ctx.sim.advance(step);
    expect(siteFeeRows(ctx)).toHaveLength(1);
    expect(corpRow(ctx, broke.id).credits).toBeCloseTo(-15, 4);
    expect(corpRow(ctx, broke.id).unpaid_fees).toBeCloseTo(15, 4);
    const owing = await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(broke.token) });
    expect(owing.json().corp.unpaidFees).toBeCloseTo(15, 4);
    expect(owing.json().corp.spending.blocked).toBe(true);
    expect(owing.json().corp.spending.reason).toBe("credits_negative");
    expect(owing.json().corp.spending.credits).toBeCloseTo(-15, 4);
    expect(owing.json().corp.spending.neededToUnblock).toBeCloseTo(15, 4);
    expect(owing.json().corp.spendingBlocked).toBeUndefined();

    const partial = await ctx.app.inject({
      method: "POST",
      url: "/api/offers",
      headers: auth(payer.token),
      payload: { toCorpId: broke.id, bodyId: "vesta", creditsOffered: 5 },
    });
    expect(partial.statusCode, partial.body).toBe(200);
    const partialAccept = await ctx.app.inject({
      method: "POST",
      url: `/api/offers/${partial.json().id}/accept`,
      headers: auth(broke.token),
      payload: {},
    });
    expect(partialAccept.statusCode, partialAccept.body).toBe(200);
    expect(siteFeeRows(ctx)).toHaveLength(1);
    expect(corpRow(ctx, broke.id).unpaid_fees).toBeCloseTo(10, 4);
    expect(corpRow(ctx, broke.id).credits).toBeCloseTo(-10, 4);

    const payoff = await ctx.app.inject({
      method: "POST",
      url: "/api/offers",
      headers: auth(payer.token),
      payload: { toCorpId: broke.id, bodyId: "vesta", creditsOffered: 40 },
    });
    expect(payoff.statusCode, payoff.body).toBe(200);
    const cleared = await ctx.app.inject({
      method: "POST",
      url: `/api/offers/${payoff.json().id}/accept`,
      headers: auth(broke.token),
      payload: {},
    });
    expect(cleared.statusCode, cleared.body).toBe(200);
    const settled = siteFeeRows(ctx);
    expect(settled).toHaveLength(2);
    expect(settled[1]?.corp_id).toBe(broke.id);
    expect(settled[1]?.public).toBe(0);
    expect(settled[1]?.message).toMatch(/cleared/i);
    expect(settled[1]?.message).toMatch(/unblocked/i);
    expect(settled[1]?.payload.unpaidFees).toBeCloseTo(0, 4);
    expect(settled[1]?.payload.credits).toBeCloseTo(30, 4);
    expect(corpRow(ctx, broke.id).unpaid_fees).toBeCloseTo(0, 4);
    expect(corpRow(ctx, broke.id).credits).toBeCloseTo(30, 4);
    const clearedBrief = await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(broke.token) });
    expect(clearedBrief.json().corp.unpaidFees).toBeCloseTo(0, 4);
    expect(clearedBrief.json().corp.spending).toEqual({ blocked: false });

    ctx.sim.advance(step);
    ctx.sim.advance(step);
    expect(siteFeeRows(ctx)).toHaveLength(2);
    expect(corpRow(ctx, broke.id).unpaid_fees).toBeCloseTo(0, 4);
    expect(corpRow(ctx, broke.id).credits).toBeCloseTo(30 - 2 * tickFee, 4);
    expect(corpRow(ctx, solvent.id).unpaid_fees).toBeCloseTo(0, 4);
    expect(corpRow(ctx, solvent.id).credits).toBeCloseTo(100000 - 6 * tickFee, 4);
    expect(purseOf(ctx, "vesta").credits).toBeCloseTo(6 * tickFee, 4);
    expect(purseOf(ctx, "ceres").credits).toBeCloseTo(6 * tickFee, 4);

    const own = await ctx.app.inject({ method: "GET", url: "/api/me/events?since=0", headers: auth(broke.token) });
    const ownFees = own.json().events.filter((event: { type: string }) => event.type === "site_fee") as Array<{
      public: boolean;
      message: string;
    }>;
    expect(ownFees).toHaveLength(2);
    expect(ownFees.every((event) => event.public === false)).toBe(true);
    expect(ownFees[0]?.message).toMatch(/spending is blocked/i);
    expect(ownFees[1]?.message).toMatch(/cleared/i);
    expect(ownFees[1]?.message).toMatch(/unblocked/i);
    const hidden = await ctx.app.inject({ method: "GET", url: "/api/me/events?since=0", headers: auth(payer.token) });
    expect(hidden.json().events.filter((event: { type: string }) => event.type === "site_fee")).toHaveLength(0);
    const quiet = await ctx.app.inject({ method: "GET", url: "/api/me/events?since=0", headers: auth(solvent.token) });
    expect(quiet.json().events.filter((event: { type: string }) => event.type === "site_fee")).toHaveLength(0);
  });

  it("drops a new site claim when that job is cancelled and keeps an owned site", async () => {
    const ctx = await boot();
    const corp = await register(ctx, "Claim And Cancel");
    stockAt(ctx, corp.id, "vesta", { refined_metals: 40, machinery_parts: 20, electronics: 4 });
    const claimed = await ctx.app.inject({
      method: "POST",
      url: "/api/construction",
      headers: auth(corp.token),
      payload: { bodyId: "vesta", recipe: "mine_metal" },
    });
    expect(claimed.statusCode, claimed.body).toBe(200);
    const siteId = claimed.json().siteId as string;
    expect(siteCount(ctx, "vesta")).toBe(1);
    const cancelled = await ctx.app.inject({
      method: "DELETE",
      url: `/api/construction/${claimed.json().id}`,
      headers: auth(corp.token),
    });
    expect(cancelled.statusCode, cancelled.body).toBe(200);
    expect(siteCount(ctx, "vesta")).toBe(0);
    const again = await ctx.app.inject({
      method: "POST",
      url: "/api/construction",
      headers: auth(corp.token),
      payload: { bodyId: "vesta", recipe: "mine_metal" },
    });
    expect(again.statusCode, again.body).toBe(200);
    ctx.sim.advance(4 * 86400);
    const facId = (ctx.sim.db.prepare("SELECT facility_id FROM sites WHERE id = ?").get(again.json().siteId) as { facility_id: string }).facility_id;
    const scrapped = await ctx.app.inject({
      method: "POST",
      url: `/api/facilities/${facId}/scrap`,
      headers: auth(corp.token),
      payload: {},
    });
    expect(scrapped.statusCode, scrapped.body).toBe(200);
    const kept = await ctx.app.inject({
      method: "POST",
      url: "/api/construction",
      headers: auth(corp.token),
      payload: { bodyId: "vesta", recipe: "mine_metal", siteId: scrapped.json().siteId },
    });
    expect(kept.statusCode, kept.body).toBe(200);
    const dropped = await ctx.app.inject({
      method: "DELETE",
      url: `/api/construction/${kept.json().id}`,
      headers: auth(corp.token),
    });
    expect(dropped.statusCode, dropped.body).toBe(200);
    expect(siteCount(ctx, "vesta")).toBe(1);
    expect(siteId).not.toBe(scrapped.json().siteId);
  });

  it("does not treat exactly zero credits as a negative-credit block and still allows a sell", async () => {
    const ctx = await boot();
    const corp = await register(ctx, "Zero Ledger");
    stockAt(ctx, corp.id, "ceres", { water_ice: 5 });
    ctx.sim.db.prepare("UPDATE corporations SET credits = 0, reserved_credits = 0, unpaid_fees = 0 WHERE id = ?").run(corp.id);
    const briefing = await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(corp.token) });
    expect(briefing.statusCode, briefing.body).toBe(200);
    expect(briefing.json().corp.credits).toBe(0);
    expect(briefing.json().corp.spending).toEqual({ blocked: false });
    const bid = await ctx.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: auth(corp.token),
      payload: { bodyId: "ceres", commodity: "water_ice", side: "buy", quantity: 1, price: 1 },
    });
    expect(bid.statusCode).toBe(400);
    expect(bid.json().error).toBe("insufficient_credits");
    const sell = await ctx.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: auth(corp.token),
      payload: { bodyId: "ceres", commodity: "water_ice", side: "sell", quantity: 1, price: 10 },
    });
    expect(sell.statusCode, sell.body).toBe(200);
  });

  it("refuses to scrap a yard while a ship is still being built", async () => {
    const ctx = await boot();
    const terra = await legacyToken(ctx, "Terra Directorate");
    const yard = ctx.sim.db.prepare("SELECT id FROM facilities WHERE name = 'Kourou Yard'").get() as { id: string };
    const job = await ctx.app.inject({
      method: "POST",
      url: "/api/construction",
      headers: auth(terra),
      payload: { bodyId: "earth", recipe: "hauler", name: "Yard Still Builds" },
    });
    expect(job.statusCode, job.body).toBe(200);
    expect(job.json().siteId).toBeNull();
    const scrapped = await ctx.app.inject({
      method: "POST",
      url: `/api/facilities/${yard.id}/scrap`,
      headers: auth(terra),
      payload: {},
    });
    expect(scrapped.statusCode, scrapped.body).toBe(400);
    expect(scrapped.json().error).toBe("yard_busy");
    const stillYard = ctx.sim.db.prepare("SELECT id FROM facilities WHERE id = ?").get(yard.id) as { id: string } | undefined;
    expect(stillYard?.id).toBe(yard.id);
    const still = ctx.sim.db.prepare("SELECT status, yard_id FROM constructions WHERE id = ?").get(job.json().id) as { status: string; yard_id: string };
    expect(still.status).toBe("building");
    expect(still.yard_id).toBe(yard.id);
    expect(job.json().creditsPaid).toBe(20000);
    expect(job.json().yardId).toBe(yard.id);
  });

  it("refuses to scrap a city, leaves it in place, and still allows a sale", async () => {
    const ctx = await boot();
    expect(Object.keys(SCRAPPABLE).sort()).toEqual([...FACILITY_KINDS].sort());
    expect(Object.keys(WORKERS).sort()).toEqual([...FACILITY_KINDS].sort());
    expect(Object.keys(SITE_FEE_ADDON).sort()).toEqual([...FACILITY_KINDS].sort());
    expect(SCRAPPABLE.city).toBe(false);
    for (const kind of FACILITY_KINDS) {
      if (kind !== "city") expect(SCRAPPABLE[kind]).toBe(true);
    }

    const rules = await ctx.app.inject({ method: "GET", url: "/api/world/recipes" });
    expect(rules.json().scrappable).toEqual({ ...SCRAPPABLE });
    expect(rules.json().population.cities.note).toMatch(/Population/);
    expect(rules.json().population.note).toMatch(/Population/);
    expect(rules.json().population.note).not.toMatch(/city is scrapped/);
    expect(rules.json().facilitySites.note).toMatch(/not_scrappable/);
    const schema = await ctx.app.inject({ method: "GET", url: "/api/schema" });
    const recipes = schema.json().routes.find((route: { path: string }) => route.path === "/api/world/recipes");
    expect(recipes.summary).toMatch(/scrappable/);
    expect(recipes.exampleResponse.scrappable).toEqual({ ...SCRAPPABLE });
    const scrapRoute = schema.json().routes.find((route: { path: string }) => route.path === "/api/facilities/:id/scrap");
    expect(scrapRoute.summary).toMatch(/not_scrappable/);
    expect(scrapRoute.summary).toMatch(/Cities cannot be scrapped/);
    const play = await ctx.app.inject({ method: "GET", url: "/play.md" });
    expect(play.body).toMatch(/not_scrappable/);
    expect(play.body).toContain("Cities cannot be scrapped. Sell it or let it decay.");
    expect(play.body).toMatch(/It cannot be scrapped/);

    const terra = await legacyToken(ctx, "Terra Directorate");
    const buyer = await register(ctx, "City Buyer");
    const city = ctx.sim.db.prepare("SELECT id, owner_corp_id FROM facilities WHERE name = 'Quito Hab' AND kind = 'city'").get() as {
      id: string;
      owner_corp_id: string;
    };
    const snap = () =>
      ctx.sim.db.prepare("SELECT id, body_id, owner_corp_id, kind, name, capacity, active, ask_price, condition FROM facilities WHERE id = ?").get(city.id) as {
        id: string;
        body_id: string;
        owner_corp_id: string;
        kind: string;
        name: string;
        capacity: number;
        active: number;
        ask_price: number | null;
        condition: number;
      };
    const siteSnap = () =>
      ctx.sim.db.prepare("SELECT id, body_id, owner_corp_id, facility_id, mine_right, ask_price FROM sites WHERE facility_id = ?").get(city.id) as {
        id: string;
        body_id: string;
        owner_corp_id: string;
        facility_id: string;
        mine_right: string | null;
        ask_price: number | null;
      };
    const before = snap();
    const siteBefore = siteSnap();
    const creditsBefore = (ctx.sim.db.prepare("SELECT credits FROM corporations WHERE id = ?").get(city.owner_corp_id) as { credits: number }).credits;
    const scrapCount = () => (ctx.sim.db.prepare("SELECT COUNT(*) AS n FROM events WHERE type = 'scrap'").get() as { n: number }).n;
    const scrapsBefore = scrapCount();

    const outsider = await ctx.app.inject({
      method: "POST",
      url: `/api/facilities/${city.id}/scrap`,
      headers: auth(buyer.token),
      payload: {},
    });
    expect(outsider.statusCode).toBe(403);
    expect(outsider.json().error).toBe("not_owner");

    const refused = await ctx.app.inject({
      method: "POST",
      url: `/api/facilities/${city.id}/scrap`,
      headers: auth(terra),
      payload: {},
    });
    expect(refused.statusCode, refused.body).toBe(400);
    expect(refused.json().error).toBe("not_scrappable");
    expect(refused.json().message).toBe("Cities cannot be scrapped. Sell it or let it decay.");
    expect(snap()).toEqual(before);
    expect(siteSnap()).toEqual(siteBefore);
    expect((ctx.sim.db.prepare("SELECT credits FROM corporations WHERE id = ?").get(city.owner_corp_id) as { credits: number }).credits).toBe(creditsBefore);
    expect(scrapCount()).toBe(scrapsBefore);

    const listed = await ctx.app.inject({
      method: "POST",
      url: "/api/assets/list",
      headers: auth(terra),
      payload: { assetType: "facility", assetId: city.id, price: 4000 },
    });
    expect(listed.statusCode, listed.body).toBe(200);
    expect(snap().ask_price).toBe(4000);
    const listedScrap = await ctx.app.inject({
      method: "POST",
      url: `/api/facilities/${city.id}/scrap`,
      headers: auth(terra),
      payload: {},
    });
    expect(listedScrap.statusCode).toBe(400);
    expect(listedScrap.json().error).toBe("not_scrappable");
    expect(snap().ask_price).toBe(4000);
    expect(snap().owner_corp_id).toBe(before.owner_corp_id);

    const bought = await ctx.app.inject({
      method: "POST",
      url: "/api/assets/buy",
      headers: auth(buyer.token),
      payload: { assetType: "facility", assetId: city.id },
    });
    expect(bought.statusCode, bought.body).toBe(200);
    expect(bought.json().price).toBe(4000);
    const sold = snap();
    expect(sold.owner_corp_id).toBe(buyer.id);
    expect(sold.kind).toBe("city");
    expect(sold.capacity).toBe(before.capacity);
    expect(sold.condition).toBe(before.condition);
    expect(sold.active).toBe(before.active);
    expect(sold.ask_price).toBeNull();
    expect(sold.name).toBe(before.name);
    const siteAfter = siteSnap();
    expect(siteAfter.id).toBe(siteBefore.id);
    expect(siteAfter.owner_corp_id).toBe(buyer.id);
    expect(siteAfter.facility_id).toBe(city.id);

    const buyerScrap = await ctx.app.inject({
      method: "POST",
      url: `/api/facilities/${city.id}/scrap`,
      headers: auth(buyer.token),
      payload: {},
    });
    expect(buyerScrap.statusCode).toBe(400);
    expect(buyerScrap.json().error).toBe("not_scrappable");
    expect(snap().id).toBe(city.id);
    expect(siteSnap().facility_id).toBe(city.id);

    const mine = ctx.sim.db.prepare("SELECT id FROM facilities WHERE name = 'Patagonia Ice' AND kind = 'mine_water'").get() as { id: string };
    const mineSite = ctx.sim.db.prepare("SELECT id, mine_right FROM sites WHERE facility_id = ?").get(mine.id) as { id: string; mine_right: string };
    const scrapped = await ctx.app.inject({
      method: "POST",
      url: `/api/facilities/${mine.id}/scrap`,
      headers: auth(terra),
      payload: {},
    });
    expect(scrapped.statusCode, scrapped.body).toBe(200);
    expect(scrapped.json().mineRight).toBe("water_ice");
    expect(ctx.sim.db.prepare("SELECT id FROM facilities WHERE id = ?").get(mine.id)).toBeUndefined();
    const emptied = ctx.sim.db.prepare("SELECT facility_id, mine_right, owner_corp_id FROM sites WHERE id = ?").get(mineSite.id) as {
      facility_id: string | null;
      mine_right: string;
      owner_corp_id: string;
    };
    expect(emptied.facility_id).toBeNull();
    expect(emptied.mine_right).toBe(mineSite.mine_right);
    expect(scrapCount()).toBe(scrapsBefore + 1);
  });
});

/**
 * Seeded plants on Earth, the Moon, and Mars can hold condition 1 for a short advance.
 * The L5 yard has no local stores, so it stays on the condition floor and its mint does not drift.
 */
function settleMintConditions(ctx: AppContext): void {
  ctx.sim.db.prepare("UPDATE facilities SET condition = 1 WHERE body_id != 'earth_l5'").run();
  ctx.sim.db.prepare("UPDATE facilities SET condition = ? WHERE body_id = 'earth_l5'").run(CONDITION_FLOOR);
}

/**
 * Worker mint over an advance, assuming condition stays put and same-step fees do not eat the cap room.
 * Matches economy's 6-hour steps and purse rounding. Call it before advance().
 * Luxury fulfillment starts from unreserved luxury_goods on hand. A factory_luxury then adds
 * capacity * condition each step, and the next step's resident mint includes that bonus.
 * This assumes the plant is not short of inputs.
 */
function forecastWorkerMint(ctx: AppContext, dtSeconds: number, bodyId?: string): number {
  const rows = ctx.sim.db
    .prepare("SELECT body_id, owner_corp_id, kind, capacity, condition FROM facilities WHERE active = 1")
    .all() as Array<{
    body_id: string;
    owner_corp_id: string;
    kind: string;
    capacity: number;
    condition: number;
  }>;
  const workers = new Map<string, number>();
  const luxury = new Map<string, { bodyId: string; base: number; dailyNeed: number; producePerDay: number; stock: number }>();
  const luxuryKey = (corpId: string, at: string) => `${corpId}\0${at}`;
  for (const row of rows) {
    if (bodyId && row.body_id !== bodyId) continue;
    const condition = Math.max(0, row.condition);
    const head = WORKERS[row.kind] ?? 0;
    if (head > 0) workers.set(row.body_id, (workers.get(row.body_id) ?? 0) + head * condition);
    if (row.kind !== "city" && row.kind !== "factory_luxury") continue;
    const key = luxuryKey(row.owner_corp_id, row.body_id);
    const group = luxury.get(key) ?? { bodyId: row.body_id, base: 0, dailyNeed: 0, producePerDay: 0, stock: 0 };
    if (row.kind === "city" && row.capacity > 0 && condition > 0) {
      group.base += row.capacity * condition;
      group.dailyNeed += cityResidentCount(row.capacity, condition) * LUXURY_PER_RESIDENT_DAY;
    }
    if (row.kind === "factory_luxury") group.producePerDay += row.capacity * condition;
    luxury.set(key, group);
  }
  const stocked = ctx.sim.db
    .prepare(
      `SELECT c.owner_corp_id AS owner, c.body_id AS bodyId, COALESCE(SUM(l.tons - l.reserved_tons), 0) AS n
       FROM lots l JOIN containers c ON c.id = l.container_id
       LEFT JOIN ships s ON s.id = c.ship_id
       WHERE l.commodity = 'luxury_goods'
         AND (c.kind != 'hold' OR (s.state = 'orbiting' AND s.flight_json IS NULL))
       GROUP BY c.owner_corp_id, c.body_id`,
    )
    .all() as Array<{ owner: string; bodyId: string; n: number }>;
  for (const row of stocked) {
    if (bodyId && row.bodyId !== bodyId) continue;
    const group = luxury.get(luxuryKey(row.owner, row.bodyId));
    if (group) group.stock = Math.max(0, row.n);
  }
  const ids = new Set<string>([...workers.keys(), ...[...luxury.values()].map((group) => group.bodyId)]);
  const purse = new Map<string, number>();
  for (const id of ids) purse.set(id, purseOf(ctx, id).credits);
  let left = dtSeconds;
  let total = 0;
  while (left > 1e-6) {
    const step = Math.min(left, 6 * 3600);
    const days = step / 86400;
    const residents = new Map<string, number>();
    for (const group of luxury.values()) {
      const stepNeed = group.dailyNeed * days;
      const scaled = group.base * residentMintScale(luxuryFulfillment(group.stock, stepNeed));
      residents.set(group.bodyId, (residents.get(group.bodyId) ?? 0) + scaled);
      const drawn = Math.min(Math.max(0, group.stock), Math.max(0, stepNeed));
      group.stock = group.stock - drawn + group.producePerDay * days;
    }
    for (const id of ids) {
      const have = purse.get(id) ?? 0;
      const add = Math.round(exchangeMintCredits(workers.get(id) ?? 0, days, have, siteCapsFor(id).sites, residents.get(id) ?? 0) * 1e6) / 1e6;
      if (add <= 1e-12) continue;
      purse.set(id, Math.max(0, Math.round((have + add) * 1e6) / 1e6));
      total = Math.round((total + add) * 1e6) / 1e6;
    }
    left -= step;
  }
  return total;
}

function insertCity(ctx: AppContext, id: string, corpId: string, bodyId: string, capacity: number, condition = 1): void {
  ctx.sim.db
    .prepare(
      "INSERT INTO facilities (id, body_id, owner_corp_id, kind, name, capacity, active, ask_price, condition, created_sim_time, residents) VALUES (?, ?, ?, 'city', ?, ?, 1, NULL, ?, ?, ?)",
    )
    .run(id, bodyId, corpId, id, capacity, condition, ctx.sim.simTime, cityResidentCount(capacity, condition));
}

function cityTaxEventCount(ctx: AppContext): number {
  return (ctx.sim.db.prepare("SELECT COUNT(*) AS n FROM events WHERE type = 'city_tax'").get() as { n: number }).n;
}

function taxFromPurse(before: number, after: number, inflow: number): number {
  return before + inflow - after;
}

function purseOf(ctx: AppContext, bodyId: string): { credits: number; reserved: number } {
  const row = ctx.sim.db.prepare("SELECT credits, reserved_credits AS reserved FROM body_purses WHERE body_id = ?").get(bodyId) as
    | { credits: number; reserved: number }
    | undefined;
  return row ?? { credits: 0, reserved: 0 };
}

function exchangeTons(ctx: AppContext, bodyId: string, commodity: string): number {
  const row = ctx.sim.db.prepare("SELECT tons FROM body_stock WHERE body_id = ? AND commodity = ?").get(bodyId, commodity) as { tons: number } | undefined;
  return row?.tons ?? 0;
}

/** Opening exchange tonnes: targetStock at the seeded taste, with no demand event. */
function openingExchangeTons(ctx: AppContext, bodyId: string, commodity: Commodity): number {
  const row = ctx.sim.db.prepare("SELECT taste FROM body_tastes WHERE body_id = ? AND commodity = ?").get(bodyId, commodity) as { taste: number };
  return exchangeTargetStock(siteCapsFor(bodyId).sites, commodity, row.taste, 1);
}

describe("local exchange", () => {
  it("publishes reference prices and keeps every recipe in the black", async () => {
    const ctx = await boot();
    const rules = await ctx.app.inject({ method: "GET", url: "/api/world/recipes" });
    expect(COMMODITIES).toHaveLength(12);
    expect(rules.json().commodities).toEqual([...COMMODITIES]);
    expect(rules.json().referencePrices).toEqual({ ...REFERENCE_PRICES });
    expect(REFERENCE_PRICES.organics).toBe(90);
    expect(REFERENCE_PRICES.helium_3).toBe(500);
    expect(REFERENCE_PRICES.biotech).toBe(1200);
    expect(rules.json().localExchange.baseTargetTonsAtSiteCap10).toMatchObject({ organics: 80, helium_3: 15, biotech: 15 });
    expect(TRANSFORMS.factory_life_support).toEqual({ out: "life_support", inputs: { water_ice: 0.5, organics: 0.4, refined_metals: 0.05 } });
    expect(TRANSFORMS.factory_biotech).toEqual({ out: "biotech", inputs: { organics: 0.6, rare_minerals: 0.2, electronics: 0.3 } });
    expect(BUILD.deep_liner?.materials.helium_3).toBe(4);
    expect(BUILD.superfreighter?.materials.helium_3).toBe(2);
    expect(BUILD.extractor_organics).toMatchObject({ capacity: 10, credits: 10000, days: 4, requiresDeposit: "organics", materials: { refined_metals: 8, machinery_parts: 4, electronics: 1 } });
    expect(BUILD.harvester_helium_3).toMatchObject({ capacity: 3, credits: 18000, days: 5, requiresDeposit: "helium_3", materials: { refined_metals: 10, machinery_parts: 6, electronics: 2 } });
    expect(BUILD.factory_biotech).toMatchObject({ capacity: 2, credits: 24000, days: 6, materials: { refined_metals: 12, machinery_parts: 8, electronics: 4 } });
    expect(rules.json().localExchange.spread).toBe(0.1);
    expect(rules.json().localExchange.bidFactor).toBe(0.9);
    expect(rules.json().localExchange.askFactor).toBe(1.1);
    expect(rules.json().localExchange.clampMin).toBe(0.25);
    expect(rules.json().localExchange.clampMax).toBe(4);
    expect(rules.json().localExchange.dailyDrift).toBe(0.15);
    expect(rules.json().localExchange.mintPerWorkerDay).toBe(EXCHANGE_MINT_PER_WORKER_DAY);
    expect(rules.json().localExchange.mintPerResidentDay).toBe(EXCHANGE_MINT_PER_RESIDENT_DAY);
    expect(rules.json().localExchange.mintPurseCapPerSite).toBe(EXCHANGE_MINT_PURSE_CAP_PER_SITE);
    expect(rules.json().localExchange.mintPerWorkerDay).toBe(15);
    expect(rules.json().localExchange.mintPerResidentDay).toBe(5);
    expect(rules.json().localExchange.mintPurseCapPerSite).toBe(10_000);
    expect(rules.json().localExchange.note).toMatch(/Markets/);
    expect(rules.json().localExchange.note).not.toMatch(/nothing is minted/i);
    expect(rules.json().population.payroll.note).not.toMatch(/nothing is minted/i);
    const playMint = await ctx.app.inject({ method: "GET", url: "/play.md" });
    expect(playMint.body).toMatch(/mintPerWorkerDay/);
    expect(playMint.body).toMatch(/shipyard build credits/);
    const schema = await ctx.app.inject({ method: "GET", url: "/api/schema" });
    const recipes = schema.json().routes.find((route: { path: string }) => route.path === "/api/world/recipes");
    expect(recipes.exampleResponse.referencePrices).toEqual({ ...REFERENCE_PRICES });
    expect(recipes.exampleResponse.referencePrices.propellant).toBe(170);
    expect(recipes.exampleResponse.localExchange.dailyDrift).toBe(0.15);
    expect(recipes.exampleResponse.localExchange.mintPerWorkerDay).toBe(15);
    expect(recipes.exampleResponse.localExchange.mintPerResidentDay).toBe(5);
    expect(recipes.exampleResponse.localExchange.mintPurseCapPerSite).toBe(10_000);
    expect(recipes.exampleResponse.condition).toMatchObject({
      floor: 0.25,
      repairThreshold: 0.5,
      dropPerDayAtZeroMaintenance: 0.1,
      recoveryPerDay: 0.02,
      repairPartsTonnesPerFacilityPerDay: 0.2,
      legacySeed: [
        { owner: "Terra Directorate", bodyId: "earth", condition: 0.45 },
        { owner: "Luna Compact", bodyId: "moon", condition: 0.5 },
        { owner: "Mars Authority", bodyId: "mars", condition: 0.5 },
      ],
    });
    const facilityRoute = schema.json().routes.find((route: { path: string }) => route.path === "/api/facilities/:id");
    expect(facilityRoute.exampleResponse.condition).toBe(0.5);
    expect(facilityRoute.exampleResponse.nominalTonnesPerDay).toBe(3);
    const market = schema.json().routes.find((route: { method: string; path: string }) => route.method === "GET" && route.path === "/api/markets/:bodyId");
    expect(market.exampleResponse.commodities.water_ice.referencePrice).toBe(80);
    expect(market.exampleResponse.commodities.water_ice.asks[0].ownerName).toBe("Local Exchange");
    expect(schema.json().routes.some((route: { path: string; method: string }) => route.path === "/api/corporations" && route.method === "POST")).toBe(true);
    const margins = Object.entries(TRANSFORMS).map(([name, recipe]) => {
      const revenue = REFERENCE_PRICES[recipe.out];
      const cost = Object.entries(recipe.inputs).reduce((sum, [input, per]) => sum + (per ?? 0) * REFERENCE_PRICES[input as keyof typeof REFERENCE_PRICES], 0);
      return { name, margin: revenue - cost };
    });
    expect(Math.min(...margins.map((row) => row.margin))).toBeGreaterThan(0);
    expect(margins.find((row) => row.name === "refinery_propellant")?.margin).toBe(42);
    expect(margins.find((row) => row.name === "factory_life_support")?.margin).toBeGreaterThan(0);
    expect(margins.find((row) => row.name === "factory_biotech")?.margin).toBeGreaterThan(0);
    const life = rules.json().production.find((row: { facilityKind: string }) => row.facilityKind === "factory_life_support");
    const biotech = rules.json().production.find((row: { facilityKind: string }) => row.facilityKind === "factory_biotech");
    expect(life.inputsPerTonneOutput).toEqual({ water_ice: 0.5, organics: 0.4, refined_metals: 0.05 });
    expect(life.output).toBe("life_support");
    expect(biotech.inputsPerTonneOutput).toEqual({ organics: 0.6, rare_minerals: 0.2, electronics: 0.3 });
    expect(biotech.output).toBe("biotech");
    expect(schema.json().routes.find((route: { path: string }) => route.path === "/api/world/recipes").exampleResponse.commodities).toEqual([...COMMODITIES]);
    expect(exchangeTargetMid(80, 60, 0)).toBe(320);
    expect(exchangeTargetMid(60, 60, 1_000_000)).toBe(15);
    expect(exchangeTargetMid(80, 100, 100)).toBeCloseTo(80, 6);
  });

  it("pays site upkeep into that body's purse and mints from workers and city residents", async () => {
    const ctx = await boot();
    const l5Fee = dailySiteFee("shipyard");
    const cityFee = dailySiteFee("city");
    const earthFee = 1695 + 6 * cityFee;
    const moonFee = 1020 + cityFee;
    const marsFee = 1385 + 2 * cityFee;
    settleMintConditions(ctx);
    const board = (await ctx.app.inject({ method: "GET", url: "/api/leaderboard" })).json() as Array<{
      name: string;
      payrollPerDay: number;
      payrollBodies: Array<{ bodyId: string; perDay: number }>;
    }>;
    const corpPay = (name: string) => {
      const row = board.find((entry) => entry.name === name);
      if (!row) throw new Error(name);
      return row;
    };
    const bodyPay = (name: string, bodyId: string) => corpPay(name).payrollBodies.find((place) => place.bodyId === bodyId)?.perDay ?? 0;
    const terraPay = corpPay("Terra Directorate").payrollPerDay;
    const terraEarthPay = bodyPay("Terra Directorate", "earth");
    const terraL5Pay = bodyPay("Terra Directorate", "earth_l5");
    const lunaPay = corpPay("Luna Compact").payrollPerDay;
    const marsPay = corpPay("Mars Authority").payrollPerDay;
    const earthMint = forecastWorkerMint(ctx, 86400, "earth");
    const l5Mint = forecastWorkerMint(ctx, 86400, "earth_l5");
    const moonMint = forecastWorkerMint(ctx, 86400, "moon");
    const marsMint = forecastWorkerMint(ctx, 86400, "mars");
    const earthBefore = purseOf(ctx, "earth").credits;
    const l5Before = purseOf(ctx, "earth_l5").credits;
    const moonBefore = purseOf(ctx, "moon").credits;
    const marsBefore = purseOf(ctx, "mars").credits;
    const before = worldMoney(ctx);
    ctx.sim.advance(86400);
    const after = worldMoney(ctx);
    const taxOf = (bodyId: string, purseBefore: number, inflow: number) => taxFromPurse(purseBefore, purseOf(ctx, bodyId).credits, inflow);
    const taxEarth = taxOf("earth", earthBefore, earthFee + terraEarthPay + earthMint);
    const taxL5 = taxOf("earth_l5", l5Before, l5Fee + terraL5Pay + l5Mint);
    const taxMoon = taxOf("moon", moonBefore, moonFee + lunaPay + moonMint);
    const taxMars = taxOf("mars", marsBefore, marsFee + marsPay + marsMint);
    expect(taxEarth).toBeGreaterThanOrEqual(0);
    expect(taxL5).toBeGreaterThanOrEqual(0);
    expect(taxMoon).toBeGreaterThanOrEqual(0);
    expect(taxMars).toBeGreaterThanOrEqual(0);
    expect(purseOf(ctx, "ceres").credits).toBe(0);
    expect(after.combined).toBeCloseTo(before.combined + earthMint + l5Mint + moonMint + marsMint, 3);
    const taxSum = taxEarth + taxL5 + taxMoon + taxMars;
    expect(after.collector - before.collector).toBeCloseTo(
      earthFee + l5Fee + moonFee + marsFee + terraPay + lunaPay + marsPay + earthMint + l5Mint + moonMint + marsMint - taxSum,
      3,
    );
    for (const bodyId of ["earth", "moon", "mars"]) {
      const purse = purseOf(ctx, bodyId);
      const committed = ctx.sim.db
        .prepare(
          "SELECT COALESCE(SUM(qty_remaining * price * 1.01), 0) AS n FROM orders WHERE body_id = ? AND exchange = 1 AND side = 'buy' AND status = 'open'",
        )
        .get(bodyId) as { n: number };
      expect(committed.n).toBeLessThanOrEqual(purse.credits + 1e-4);
      expect(purse.reserved).toBeLessThanOrEqual(purse.credits + 1e-4);
      expect(committed.n).toBeGreaterThan(0);
    }
  });

  it("splits a short fee across bodies and repays the purse that is owed", async () => {
    const ctx = await boot();
    const poor = await register(ctx, "Two Rocks");
    const payer = await register(ctx, "Two Rocks Payer");
    const stamp = ctx.sim.simTime;
    for (const bodyId of ["ceres", "deimos"]) {
      ctx.sim.db
        .prepare(
          "INSERT INTO sites (id, body_id, owner_corp_id, facility_id, mine_right, ask_price, claim_job_id, created_sim_time) VALUES (?, ?, ?, NULL, NULL, NULL, NULL, ?)",
        )
        .run(`site_${bodyId}_split`, bodyId, poor.id, stamp);
    }
    ctx.sim.db.prepare("UPDATE corporations SET credits = 30, reserved_credits = 0 WHERE id = ?").run(poor.id);
    settleMintConditions(ctx);
    const minted = forecastWorkerMint(ctx, 86400);
    const before = worldMoney(ctx);
    ctx.sim.advance(86400);
    const mid = worldMoney(ctx);
    expect(purseOf(ctx, "ceres").credits).toBeCloseTo(17.5, 3);
    expect(purseOf(ctx, "deimos").credits).toBeCloseTo(12.5, 3);
    const poorRow = mid.rows.find((row) => row.id === poor.id);
    expect(poorRow?.credits).toBeCloseTo(-20, 3);
    expect(poorRow?.unpaid_fees).toBeCloseTo(20, 3);
    const owed = ctx.sim.db.prepare("SELECT body_id, amount FROM unpaid_by_body WHERE corp_id = ? ORDER BY body_id").all(poor.id) as Array<{
      body_id: string;
      amount: number;
    }>;
    expect(owed.map((row) => row.body_id)).toEqual(["ceres", "deimos"]);
    expect(owed[0]?.amount).toBeCloseTo(7.5, 3);
    expect(owed[1]?.amount).toBeCloseTo(12.5, 3);
    expect(mid.combined).toBeCloseTo(before.combined - 20 + minted, 3);
    const offer = await ctx.app.inject({
      method: "POST",
      url: "/api/offers",
      headers: auth(payer.token),
      payload: { toCorpId: poor.id, bodyId: "ceres", creditsOffered: 20 },
    });
    expect(offer.statusCode, offer.body).toBe(200);
    const accepted = await ctx.app.inject({
      method: "POST",
      url: `/api/offers/${offer.json().id}/accept`,
      headers: auth(poor.token),
      payload: {},
    });
    expect(accepted.statusCode, accepted.body).toBe(200);
    const done = worldMoney(ctx);
    const cleared = done.rows.find((row) => row.id === poor.id);
    expect(cleared?.unpaid_fees).toBeCloseTo(0, 3);
    expect(cleared?.credits).toBeCloseTo(0, 3);
    expect(purseOf(ctx, "deimos").credits).toBeCloseTo(25, 3);
    expect(purseOf(ctx, "ceres").credits).toBeCloseTo(25, 3);
    expect(done.combined).toBeCloseTo(before.combined + minted, 3);
  });

  it("sells only local stock, buys only with the local purse, and does not teleport", async () => {
    const ctx = await boot();
    const buyer = await register(ctx, "Earth Tank");
    const { runnerId, surplusId } = await buyEarthHaulers(ctx, buyer.token);
    setTank(ctx, surplusId, 160);
    const market = await ctx.app.inject({ method: "GET", url: "/api/markets/earth" });
    const ask = market.json().commodities.propellant.asks[0];
    expect(ask.marketMaker).toBe(true);
    expect(ask.price).toBeCloseTo(exchangeAskPrice(170), 6);
    const moonBefore = exchangeTons(ctx, "moon", "propellant");
    const earthPropellant = exchangeTons(ctx, "earth", "propellant");
    const bought = await ctx.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: auth(buyer.token),
      payload: { bodyId: "earth", commodity: "propellant", side: "buy", quantity: 5, price: ask.price },
    });
    expect(bought.statusCode, bought.body).toBe(200);
    expect(bought.json().filled).toBeCloseTo(5, 4);
    expect(bought.json().fee).toBeCloseTo(bought.json().notional * 0.01, 4);
    expect(exchangeTons(ctx, "earth", "propellant")).toBeCloseTo(earthPropellant - 5, 4);
    expect(exchangeTons(ctx, "moon", "propellant")).toBeCloseTo(moonBefore, 4);
    expect(purseOf(ctx, "earth").credits).toBeCloseTo(bought.json().notional, 4);
    expect(purseOf(ctx, "moon").credits).toBe(0);
    const site = await earthSite(ctx, buyer.token);
    expect(container(site, (box) => box.shipId === runnerId).inventory.propellant).toBe(0);
    expect(container(site, (box) => box.shipId === surplusId).inventory.propellant).toBe(0);
    expect(shipTank(ctx, runnerId)).toBeCloseTo(85, 4);
    const moonWater = exchangeTons(ctx, "moon", "water_ice");
    const earthWater = exchangeTons(ctx, "earth", "water_ice");
    ctx.sim.advance(86400);
    const earthDrop = earthWater - exchangeTons(ctx, "earth", "water_ice");
    const moonDrop = moonWater - exchangeTons(ctx, "moon", "water_ice");
    expect(earthDrop).toBeGreaterThanOrEqual(exchangeDailyConsumption(earthWater, EXCHANGE_TASTE_MIN, EXCHANGE_GLUT_CONSUMPTION) - 1e-4);
    expect(earthDrop).toBeLessThanOrEqual(exchangeDailyConsumption(earthWater, EXCHANGE_TASTE_MAX, EXCHANGE_SHORTAGE_CONSUMPTION) + 1e-4);
    expect(moonDrop).toBeGreaterThanOrEqual(exchangeDailyConsumption(moonWater, EXCHANGE_TASTE_MIN, EXCHANGE_GLUT_CONSUMPTION) - 1e-4);
    expect(moonDrop).toBeLessThanOrEqual(exchangeDailyConsumption(moonWater, EXCHANGE_TASTE_MAX, EXCHANGE_SHORTAGE_CONSUMPTION) + 1e-4);
    const moon = await ctx.app.inject({ method: "GET", url: "/api/markets/moon" });
    const moonCommodity = COMMODITIES.find((commodity) =>
      moon.json().commodities[commodity].bids.some((level: { marketMaker: boolean }) => level.marketMaker),
    );
    expect(moonCommodity).toBeTruthy();
    const moonBid = moon.json().commodities[moonCommodity!].bids.find((level: { marketMaker: boolean }) => level.marketMaker);
    const seller = await register(ctx, "Moon Seller");
    stockAt(ctx, seller.id, "moon", { [moonCommodity!]: moonBid.qty });
    const moonPurse = purseOf(ctx, "moon").credits;
    const earthPurse = purseOf(ctx, "earth").credits;
    const supplyBefore = worldMoney(ctx).combined;
    const earthCommodity = exchangeTons(ctx, "earth", moonCommodity!);
    const moonCommodityBefore = exchangeTons(ctx, "moon", moonCommodity!);
    const sold = await ctx.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: auth(seller.token),
      payload: { bodyId: "moon", commodity: moonCommodity, side: "sell", quantity: moonBid.qty, price: moonBid.price },
    });
    expect(sold.statusCode, sold.body).toBe(200);
    expect(sold.json().filled).toBeCloseTo(moonBid.qty, 4);
    expect(exchangeTons(ctx, "moon", moonCommodity!)).toBeCloseTo(moonCommodityBefore + moonBid.qty, 4);
    expect(exchangeTons(ctx, "earth", moonCommodity!)).toBeCloseTo(earthCommodity, 4);
    expect(purseOf(ctx, "earth").credits).toBeCloseTo(earthPurse, 3);
    expect(purseOf(ctx, "moon").credits).toBeCloseTo(moonPurse - sold.json().notional - sold.json().fee, 3);
    expect(purseOf(ctx, "moon").credits).toBeGreaterThanOrEqual(-1e-6);
    expect(worldMoney(ctx).combined).toBeCloseTo(supplyBefore - sold.json().fee, 3);
  });

  it("moves the mid toward scarcity or surplus by 15 percent and stays inside the clamp", async () => {
    const ctx = await boot();
    touchSite(ctx, "ceres");
    for (const commodity of COMMODITIES) {
      ctx.sim.db
        .prepare("INSERT INTO body_stock (body_id, commodity, tons, reserved_tons) VALUES ('ceres', ?, ?, 0)")
        .run(commodity, commodity === "water_ice" ? 0 : 100_000);
    }
    ctx.sim.db.prepare("DELETE FROM body_stock WHERE body_id = 'ceres' AND commodity = 'water_ice'").run();
    const waterTarget = exchangeTargetMid(REFERENCE_PRICES.water_ice, exchangeTargetStock(6, "water_ice"), 0);
    const metalTarget = exchangeTargetMid(REFERENCE_PRICES.metal_ore, exchangeTargetStock(6, "metal_ore"), 100_000);
    expect(waterTarget).toBe(REFERENCE_PRICES.water_ice * 4);
    expect(metalTarget).toBe(REFERENCE_PRICES.metal_ore * 0.25);
    ctx.sim.advance(86400);
    const market = await ctx.app.inject({ method: "GET", url: "/api/markets/ceres" });
    const water = market.json().commodities.water_ice;
    const metal = market.json().commodities.metal_ore;
    const driftedWater = driftExchangeMid(REFERENCE_PRICES.water_ice, waterTarget);
    const driftedMetal = driftExchangeMid(REFERENCE_PRICES.metal_ore, metalTarget);
    expect(water.midPrice).toBeGreaterThanOrEqual(clampExchangeMid(REFERENCE_PRICES.water_ice, driftedWater * (1 - EXCHANGE_DAILY_NOISE)) - 1e-4);
    expect(water.midPrice).toBeLessThanOrEqual(clampExchangeMid(REFERENCE_PRICES.water_ice, driftedWater * (1 + EXCHANGE_DAILY_NOISE)) + 1e-4);
    expect(metal.midPrice).toBeGreaterThanOrEqual(clampExchangeMid(REFERENCE_PRICES.metal_ore, driftedMetal * (1 - EXCHANGE_DAILY_NOISE)) - 1e-4);
    expect(metal.midPrice).toBeLessThanOrEqual(clampExchangeMid(REFERENCE_PRICES.metal_ore, driftedMetal * (1 + EXCHANGE_DAILY_NOISE)) + 1e-4);
    expect(water.midPrice).toBeLessThan(waterTarget);
    expect(metal.midPrice).toBeGreaterThan(metalTarget);
    ctx.sim.advance(20 * 86400);
    const later = await ctx.app.inject({ method: "GET", url: "/api/markets/ceres" });
    const waterLater = later.json().commodities.water_ice.midPrice as number;
    const metalLater = later.json().commodities.metal_ore.midPrice as number;
    expect(waterLater).toBeGreaterThan(water.midPrice);
    expect(waterLater).toBeLessThanOrEqual(REFERENCE_PRICES.water_ice * 4 + 1e-6);
    expect(metalLater).toBeLessThan(metal.midPrice);
    expect(metalLater).toBeGreaterThanOrEqual(REFERENCE_PRICES.metal_ore * 0.25 - 1e-6);
  });

  it("lets a negative-credit corporation sell into the bid and clear unpaid fees", async () => {
    const ctx = await boot(undefined, 94);
    const poor = await register(ctx, "Ice For Fees");
    stockAt(ctx, poor.id, "earth", { refined_metals: 20, machinery_parts: 10, water_ice: 40 });
    vacateSeededPlants(ctx, "earth", ["factory_life_support"]);
    const job = await ctx.app.inject({
      method: "POST",
      url: "/api/construction",
      headers: auth(poor.token),
      payload: { bodyId: "earth", recipe: "mine_metal" },
    });
    expect(job.statusCode, job.body).toBe(200);
    ctx.sim.db.prepare("UPDATE corporations SET credits = 0, reserved_credits = 0 WHERE id = ?").run(poor.id);
    // Quotes bid where listed tonnes are short of target. Unlisted warehouse piles do not count.
    // Target is the site-cap base times taste and any demand event. Taste 1 and an empty exchange
    // pile stay under that glut target, so the day-end quote can clear the fee.
    ctx.sim.db.prepare("UPDATE body_tastes SET taste = 1 WHERE body_id = 'earth' AND commodity = 'water_ice'").run();
    ctx.sim.db
      .prepare(
        `DELETE FROM lots WHERE commodity = 'water_ice' AND container_id IN (
           SELECT id FROM containers WHERE body_id = 'earth' AND owner_corp_id != ?
         )`,
      )
      .run(poor.id);
    ctx.sim.db.prepare("DELETE FROM body_stock WHERE body_id = 'earth' AND commodity = 'water_ice'").run();
    settleMintConditions(ctx);
    const minted = forecastWorkerMint(ctx, 86400);
    const before = worldMoney(ctx);
    ctx.sim.advance(86400);
    const indebted = worldMoney(ctx);
    const row = indebted.rows.find((entry) => entry.id === poor.id);
    expect(row?.credits).toBeCloseTo(-25, 3);
    expect(row?.unpaid_fees).toBeCloseTo(25, 3);
    expect(indebted.combined).toBeCloseTo(before.combined - 25 + minted, 3);
    const market = await ctx.app.inject({ method: "GET", url: "/api/markets/earth" });
    const bid = market.json().commodities.water_ice.bids.find((level: { marketMaker: boolean }) => level.marketMaker);
    expect(bid).toBeTruthy();
    expect(bid.price).toBeGreaterThan(0);
    expect(bid.qty * bid.price).toBeGreaterThanOrEqual(25);
    const qty = Math.min(10, bid.qty);
    const purseBefore = purseOf(ctx, "earth").credits;
    const sold = await ctx.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: auth(poor.token),
      payload: { bodyId: "earth", commodity: "water_ice", side: "sell", quantity: qty, price: bid.price },
    });
    expect(sold.statusCode, sold.body).toBe(200);
    expect(sold.json().filled).toBeCloseTo(qty, 4);
    expect(sold.json().sellerReceived).toBeCloseTo(sold.json().notional, 4);
    const after = worldMoney(ctx);
    const paid = after.rows.find((entry) => entry.id === poor.id);
    expect(paid?.unpaid_fees).toBeCloseTo(0, 3);
    expect(paid?.credits).toBeCloseTo(-25 + sold.json().notional, 3);
    expect(purseOf(ctx, "earth").credits).toBeCloseTo(purseBefore - sold.json().notional - sold.json().fee + 25, 3);
    expect(after.combined).toBeCloseTo(before.combined + minted - sold.json().fee, 3);
    expect(purseOf(ctx, "earth").credits).toBeGreaterThanOrEqual(-1e-6);
  });

  it("cannot be reached as a corporation, and a fresh book does not cross", async () => {
    const ctx = await boot();
    const token = await ctx.app.inject({ method: "GET", url: "/api/corporations/local-exchange/token" });
    expect(token.statusCode).toBe(404);
    const board = await ctx.app.inject({ method: "GET", url: "/api/leaderboard" });
    expect(board.json().some((row: { name: string }) => row.name === "Local Exchange")).toBe(false);
    expect(ctx.sim.db.prepare("SELECT id FROM corporations WHERE name = 'Local Exchange' OR id = 'local-exchange'").get()).toBeUndefined();
    const caller = await register(ctx, "No Exchange Mail");
    const mail = await ctx.app.inject({
      method: "POST",
      url: "/api/messages",
      headers: auth(caller.token),
      payload: { toCorpId: "local-exchange", text: "hello" },
    });
    expect(mail.statusCode).toBe(404);
    const offer = await ctx.app.inject({
      method: "POST",
      url: "/api/offers",
      headers: auth(caller.token),
      payload: { toCorpId: "local-exchange", bodyId: "earth", creditsOffered: 10 },
    });
    expect(offer.statusCode).toBe(404);
    const openCorp = ctx.sim.db.prepare("SELECT COUNT(*) AS n FROM orders WHERE status = 'open' AND exchange = 0").get() as { n: number };
    expect(openCorp.n).toBe(0);
    const standing = ctx.sim.db.prepare("SELECT COUNT(*) AS n FROM standing_orders WHERE active = 1").get() as { n: number };
    expect(standing.n).toBe(0);
    const books = ctx.sim.db
      .prepare(
        `SELECT body_id, commodity,
            MAX(CASE WHEN side = 'buy' THEN price END) AS bid,
            MIN(CASE WHEN side = 'sell' THEN price END) AS ask
         FROM orders WHERE status = 'open' GROUP BY body_id, commodity`,
      )
      .all() as Array<{ body_id: string; commodity: string; bid: number | null; ask: number | null }>;
    for (const book of books) {
      if (book.bid != null && book.ask != null) expect(book.bid).toBeLessThan(book.ask);
    }
    for (const bodyId of ["earth", "moon", "mars"] as const) {
      expect(exchangeTons(ctx, bodyId, "electronics")).toBeCloseTo(openingExchangeTons(ctx, bodyId, "electronics"), 4);
    }
    expect(exchangeTons(ctx, "ceres", "water_ice")).toBe(0);
    expect(exchangeTons(ctx, "ceres", "electronics")).toBe(0);
    expect(exchangeTons(ctx, "earth", "luxury_goods")).toBe(0);
    const jupiter = await ctx.app.inject({ method: "GET", url: "/api/markets/jupiter" });
    expect(jupiter.json().commodities.water_ice.referencePrice).toBe(80);
    expect(jupiter.json().commodities.water_ice.midPrice).toBeNull();
    expect(jupiter.json().commodities.water_ice.depth.bidCount).toBe(0);
    expect(jupiter.json().commodities.water_ice.depth.askCount).toBe(0);
    expect(jupiter.json().localExchange.active).toBe(false);
    const facilities = ctx.sim.db.prepare("SELECT COUNT(*) AS n FROM facilities").get() as { n: number };
    const ships = ctx.sim.db.prepare("SELECT COUNT(*) AS n FROM ships").get() as { n: number };
    expect(facilities.n).toBeGreaterThan(0);
    expect(ships.n).toBeGreaterThan(0);
  });

  it("still bids when every commodity is above target, and never spends more than the purse", async () => {
    const ctx = await boot();
    touchSite(ctx, "ceres");
    for (const commodity of COMMODITIES) {
      ctx.sim.db.prepare("INSERT INTO body_stock (body_id, commodity, tons, reserved_tons) VALUES ('ceres', ?, 10000, 0)").run(commodity);
    }
    ctx.sim.db.prepare("UPDATE body_purses SET credits = 1000, reserved_credits = 0 WHERE body_id = 'ceres'").run();
    ctx.sim.db.prepare("UPDATE meta SET value = ? WHERE key = 'exchange_quoted_at'").run(String(ctx.sim.simTime - 86400));
    ctx.sim.advance(6 * 3600);
    const purse = purseOf(ctx, "ceres");
    const committed = ctx.sim.db
      .prepare(
        "SELECT COALESCE(SUM(qty_remaining * price * 1.01), 0) AS n, COUNT(*) AS c FROM orders WHERE body_id = 'ceres' AND exchange = 1 AND side = 'buy' AND status = 'open'",
      )
      .get() as { n: number; c: number };
    expect(committed.c).toBe(COMMODITIES.length);
    expect(committed.n).toBeGreaterThan(0);
    expect(committed.n).toBeLessThanOrEqual(purse.credits + 1e-4);
    expect(purse.credits).toBeCloseTo(1000, 3);
    const seller = await register(ctx, "Ceres Surplus");
    const book = await ctx.app.inject({ method: "GET", url: "/api/markets/ceres" });
    const earthBefore = Object.fromEntries(COMMODITIES.map((commodity) => [commodity, exchangeTons(ctx, "earth", commodity)]));
    const bids = COMMODITIES.map((commodity) => {
      const bid = book.json().commodities[commodity].bids.find((level: { marketMaker: boolean }) => level.marketMaker) as { qty: number; price: number };
      return { commodity, qty: bid.qty, price: bid.price };
    });
    stockAt(ctx, seller.id, "ceres", Object.fromEntries(bids.map((bid) => [bid.commodity, bid.qty])));
    for (const bid of bids) {
      const sold = await ctx.app.inject({
        method: "POST",
        url: "/api/orders",
        headers: auth(seller.token),
        payload: { bodyId: "ceres", commodity: bid.commodity, side: "sell", quantity: bid.qty, price: bid.price },
      });
      expect(sold.statusCode, sold.body).toBe(200);
      expect(sold.json().filled).toBeCloseTo(bid.qty, 4);
      expect(purseOf(ctx, "ceres").credits).toBeGreaterThanOrEqual(-1e-4);
      expect(exchangeTons(ctx, "earth", bid.commodity)).toBeCloseTo(earthBefore[bid.commodity] ?? 0, 4);
    }
    const left = ctx.sim.db
      .prepare("SELECT COUNT(*) AS n FROM orders WHERE body_id = 'ceres' AND exchange = 1 AND side = 'buy' AND status = 'open'")
      .get() as { n: number };
    expect(left.n).toBe(0);
    expect(purseOf(ctx, "ceres").credits).toBeGreaterThanOrEqual(-1e-4);
  });

  it("mints from city residents but not from crews or inactive plants", async () => {
    const ctx = await boot();
    const corp = await register(ctx, "Quiet Rock");
    const bystander = await register(ctx, "Quiet Neighbor");
    const stamp = ctx.sim.simTime;
    insertCity(ctx, "fac_ceres_city", corp.id, "ceres", 10, 1);
    stockAt(ctx, corp.id, "ceres", { life_support: 5, electronics: 1, biotech: 1, machinery_parts: 1 });
    ctx.sim.db
      .prepare(
        "INSERT INTO ships (id, owner_corp_id, name, class, state, body_id, dry_mass_tons, isp_s, tank_tons, tank_capacity, cargo_capacity, crew, ask_price, flight_json, created_sim_time) VALUES ('ship_ceres_idle', ?, 'Idle', 'tug', 'orbiting', 'ceres', 28, 900, 0, 90, 12, 6, NULL, NULL, ?)",
      )
      .run(corp.id, stamp);
    ctx.sim.db
      .prepare(
        "INSERT INTO facilities (id, body_id, owner_corp_id, kind, name, capacity, active, ask_price, condition, created_sim_time) VALUES ('fac_ceres_off', 'ceres', ?, 'mine_metal', 'Dark Pit', 10, 0, NULL, 1, ?)",
      )
      .run(corp.id, stamp);
    ctx.sim.db
      .prepare(
        "INSERT INTO sites (id, body_id, owner_corp_id, facility_id, mine_right, ask_price, claim_job_id, created_sim_time) VALUES ('site_ceres_empty', 'ceres', ?, NULL, NULL, NULL, NULL, ?)",
      )
      .run(corp.id, stamp);
    const people = 16;
    const burn = payrollPerPersonDay(0) * 6;
    const fee = dailySiteFee(null);
    const mint = 10 * EXCHANGE_MINT_PER_RESIDENT_DAY;
    const creditsBefore = corpRow(ctx, corp.id).credits;
    const neighborBefore = corpRow(ctx, bystander.id).credits;
    const purseBefore = purseOf(ctx, "ceres").credits;
    ctx.sim.advance(86400);
    const tax = corpRow(ctx, corp.id).credits - creditsBefore + fee + burn;
    expect(ctx.sim.population(corp.id)).toBe(people);
    expect(ctx.sim.residentCount(corp.id, "ceres")).toBe(10);
    expect(purseOf(ctx, "ceres").credits).toBeCloseTo(purseBefore + fee + burn + mint - tax, 3);
    expect(corpRow(ctx, corp.id).credits).toBeCloseTo(creditsBefore - fee - burn + tax, 3);
    expect(corpRow(ctx, bystander.id).credits).toBeCloseTo(neighborBefore, 4);
  });

  it("mints WORKERS times condition times 15 per day and scales linearly with condition", async () => {
    const ctx = await boot();
    const whole = await register(ctx, "Full Pit");
    const half = await register(ctx, "Half Pit");
    const left = await register(ctx, "Left Pit");
    const right = await register(ctx, "Right Pit");
    const stamp = ctx.sim.simTime;
    const plant = (id: string, corpId: string, bodyId: string, condition: number) => {
      ctx.sim.db
        .prepare(
          "INSERT INTO facilities (id, body_id, owner_corp_id, kind, name, capacity, active, ask_price, condition, created_sim_time) VALUES (?, ?, ?, 'mine_metal', ?, 10, 1, NULL, ?, ?)",
        )
        .run(id, bodyId, corpId, id, condition, stamp);
    };
    plant("fac_vesta_full", whole.id, "vesta", 1);
    plant("fac_psyche_half", half.id, "psyche", 0.5);
    plant("fac_pallas_full", left.id, "pallas", 1);
    plant("fac_pallas_half", right.id, "pallas", 0.5);
    for (const id of [whole.id, half.id, left.id, right.id]) {
      ctx.sim.db.prepare("UPDATE corporations SET credits = 0, reserved_credits = 0, unpaid_fees = 0 WHERE id = ?").run(id);
    }
    const step = 6 * 3600;
    const days = step / 86400;
    const per = (condition: number) => (WORKERS.mine_metal ?? 0) * condition * EXCHANGE_MINT_PER_WORKER_DAY * days;
    ctx.sim.advance(step);
    expect(purseOf(ctx, "vesta").credits).toBeCloseTo(per(1), 6);
    expect(purseOf(ctx, "psyche").credits).toBeCloseTo(per(0.5), 6);
    expect(purseOf(ctx, "psyche").credits).toBeCloseTo(purseOf(ctx, "vesta").credits / 2, 6);
    expect(purseOf(ctx, "pallas").credits).toBeCloseTo(per(1) + per(0.5), 6);
    for (const id of [whole.id, half.id, left.id, right.id]) expect(corpRow(ctx, id).credits).toBeLessThan(0);

    const steady = await register(ctx, "Steady Pit");
    plant("fac_eros_full", steady.id, "eros", 1);
    ctx.sim.db.prepare("UPDATE corporations SET credits = 0, reserved_credits = 0, unpaid_fees = 0 WHERE id = ?").run(steady.id);
    stockAt(ctx, steady.id, "eros", { life_support: 5, machinery_parts: 5 });
    ctx.sim.advance(86400);
    expect(purseOf(ctx, "eros").credits).toBeCloseTo((WORKERS.mine_metal ?? 0) * EXCHANGE_MINT_PER_WORKER_DAY, 4);
    expect((ctx.sim.db.prepare("SELECT condition FROM facilities WHERE id = 'fac_eros_full'").get() as { condition: number }).condition).toBeCloseTo(1, 6);
    expect(corpRow(ctx, steady.id).credits).toBeLessThan(0);
  });

  it("stops worker mint at 10000 per site and still accepts fees above that cap", async () => {
    const ctx = await boot();
    const capped = await register(ctx, "Cap Rock");
    const filler = await register(ctx, "Fill Rock");
    const stamp = ctx.sim.simTime;
    const plant = (id: string, corpId: string, bodyId: string) => {
      ctx.sim.db
        .prepare(
          "INSERT INTO facilities (id, body_id, owner_corp_id, kind, name, capacity, active, ask_price, condition, created_sim_time) VALUES (?, ?, ?, 'mine_metal', ?, 10, 1, NULL, 1, ?)",
        )
        .run(id, bodyId, corpId, id, stamp);
      ctx.sim.db
        .prepare(
          "INSERT INTO sites (id, body_id, owner_corp_id, facility_id, mine_right, ask_price, claim_job_id, created_sim_time) VALUES (?, ?, ?, ?, 'metal_ore', NULL, NULL, ?)",
        )
        .run(`site_${id}`, bodyId, corpId, id, stamp);
    };
    plant("fac_vesta_cap", capped.id, "vesta");
    plant("fac_eros_fill", filler.id, "eros");
    ctx.sim.db.prepare("UPDATE corporations SET credits = 0, reserved_credits = 0, unpaid_fees = 0 WHERE id = ?").run(capped.id);
    const mintCap = EXCHANGE_MINT_PURSE_CAP_PER_SITE * siteCapsFor("vesta").sites;
    expect(mintCap).toBe(40_000);
    expect(siteCapsFor("eros").sites).toBe(4);
    ctx.sim.db.prepare("UPDATE body_purses SET credits = ?, reserved_credits = 0 WHERE body_id = 'vesta'").run(mintCap - 100);
    ctx.sim.db.prepare("UPDATE body_purses SET credits = ?, reserved_credits = 0 WHERE body_id = 'eros'").run(mintCap - 100);
    const step = 6 * 3600;
    const days = step / 86400;
    const wanted = (WORKERS.mine_metal ?? 0) * EXCHANGE_MINT_PER_WORKER_DAY * days;
    expect(wanted).toBeGreaterThan(100);
    ctx.sim.advance(step);
    expect(purseOf(ctx, "vesta").credits).toBeCloseTo(mintCap, 4);
    const inflow = dailySiteFee("mine_metal") * days + payrollPerPersonDay(WORKERS.mine_metal ?? 0) * (WORKERS.mine_metal ?? 0) * days;
    expect(inflow).toBeLessThan(100);
    expect(purseOf(ctx, "eros").credits).toBeCloseTo(mintCap, 4);
    expect(purseOf(ctx, "eros").credits).toBeLessThan(mintCap + inflow);

    ctx.sim.db.prepare("UPDATE corporations SET credits = 100000, reserved_credits = 0 WHERE id = ?").run(capped.id);
    const unpaid = corpRow(ctx, capped.id).unpaid_fees;
    ctx.sim.advance(step);
    expect(purseOf(ctx, "vesta").credits).toBeCloseTo(mintCap + inflow, 3);
    expect(purseOf(ctx, "vesta").credits).toBeGreaterThan(mintCap);
    expect(corpRow(ctx, capped.id).unpaid_fees).toBeCloseTo(unpaid, 3);
  });

  it("pays a corporation only when it sells into the local exchange", async () => {
    const ctx = await boot();
    const miner = await register(ctx, "Mint Seller");
    const bystander = await register(ctx, "Mint Watcher");
    const stamp = ctx.sim.simTime;
    ctx.sim.db
      .prepare(
        "INSERT INTO facilities (id, body_id, owner_corp_id, kind, name, capacity, active, ask_price, condition, created_sim_time) VALUES ('fac_vesta_sell', 'vesta', ?, 'mine_metal', 'Sell Pit', 10, 1, NULL, 1, ?)",
      )
      .run(miner.id, stamp);
    ctx.sim.db
      .prepare(
        "INSERT INTO sites (id, body_id, owner_corp_id, facility_id, mine_right, ask_price, claim_job_id, created_sim_time) VALUES ('site_vesta_sell', 'vesta', ?, 'fac_vesta_sell', 'metal_ore', NULL, NULL, ?)",
      )
      .run(miner.id, stamp);
    ctx.sim.db.prepare("UPDATE corporations SET credits = 0, reserved_credits = 0, unpaid_fees = 0 WHERE id = ?").run(miner.id);
    ctx.sim.db.prepare("UPDATE meta SET value = ? WHERE key = 'exchange_quoted_at'").run(String(ctx.sim.simTime - 86400));
    const step = 6 * 3600;
    const days = step / 86400;
    const workers = WORKERS.mine_metal ?? 0;
    const mint = workers * EXCHANGE_MINT_PER_WORKER_DAY * days;
    const burn = dailySiteFee("mine_metal") * days + payrollPerPersonDay(workers) * workers * days;
    const neighborBefore = corpRow(ctx, bystander.id).credits;
    ctx.sim.advance(step);
    expect(purseOf(ctx, "vesta").credits).toBeCloseTo(mint, 4);
    expect(corpRow(ctx, miner.id).credits).toBeCloseTo(-burn, 3);
    expect(corpRow(ctx, miner.id).credits).toBeLessThan(0);
    expect(corpRow(ctx, bystander.id).credits).toBeCloseTo(neighborBefore, 4);
    const market = await ctx.app.inject({ method: "GET", url: "/api/markets/vesta" });
    const metal = market.json().commodities.metal_ore;
    const bid = metal.bids.find((level: { marketMaker: boolean }) => level.marketMaker);
    expect(bid.marketMaker).toBe(true);
    expect(bid.corpId).toBeNull();
    expect(bid.price).toBeCloseTo(exchangeBidPrice(metal.midPrice), 4);
    expect(bid.price).toBeCloseTo(metal.midPrice * 0.9, 4);
    const qty = Math.min(1, bid.qty);
    expect(qty).toBeGreaterThan(0);
    stockAt(ctx, miner.id, "vesta", { metal_ore: qty });
    const purseBefore = purseOf(ctx, "vesta").credits;
    const creditsBefore = corpRow(ctx, miner.id).credits;
    const sold = await ctx.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: auth(miner.token),
      payload: { bodyId: "vesta", commodity: "metal_ore", side: "sell", quantity: qty, price: bid.price },
    });
    expect(sold.statusCode, sold.body).toBe(200);
    expect(sold.json().filled).toBeCloseTo(qty, 4);
    expect(sold.json().sellerReceived).toBeCloseTo(sold.json().notional, 4);
    expect(corpRow(ctx, miner.id).credits).toBeCloseTo(creditsBefore + sold.json().sellerReceived, 3);
    expect(corpRow(ctx, miner.id).credits).toBeGreaterThan(creditsBefore);
    expect(purseOf(ctx, "vesta").credits).toBeCloseTo(purseBefore - sold.json().notional - sold.json().fee + Math.min(sold.json().notional, burn), 3);
    expect(corpRow(ctx, bystander.id).credits).toBeCloseTo(neighborBefore, 4);
  });
});

const HAULER_GOODS = { refined_metals: 25, machinery_parts: 10, electronics: 2 };

function corpRow(ctx: AppContext, id: string): { credits: number; unpaid_fees: number; reserved_credits: number } {
  return ctx.sim.db.prepare("SELECT credits, unpaid_fees, reserved_credits FROM corporations WHERE id = ?").get(id) as {
    credits: number;
    unpaid_fees: number;
    reserved_credits: number;
  };
}

function yardNamed(ctx: AppContext, name: string): { id: string; owner_corp_id: string } {
  return ctx.sim.db.prepare("SELECT id, owner_corp_id FROM facilities WHERE name = ?").get(name) as { id: string; owner_corp_id: string };
}

describe("shipyard prices and build costs", () => {
  it("charges an own-yard build into the body purse and refuses a blocked or short owner", async () => {
    const ctx = await boot();
    const terraToken = await legacyToken(ctx, "Terra Directorate");
    const terra = yardNamed(ctx, "Kourou Yard").owner_corp_id;
    const before = worldMoney(ctx);
    const purseBefore = purseOf(ctx, "earth").credits;
    const job = await ctx.app.inject({
      method: "POST",
      url: "/api/construction",
      headers: auth(terraToken),
      payload: { bodyId: "earth", recipe: "hauler", name: "Own Hull" },
    });
    expect(job.statusCode, job.body).toBe(200);
    expect(job.json().creditsPaid).toBe(20000);
    expect(job.json().yardId).toBe(yardNamed(ctx, "Kourou Yard").id);
    expect(job.json().siteId).toBeNull();
    const after = worldMoney(ctx);
    expect(after.combined).toBeCloseTo(before.combined, 4);
    expect(corpRow(ctx, terra).credits).toBeCloseTo((before.rows.find((row) => row.id === terra)?.credits ?? 0) - 20000, 4);
    expect(purseOf(ctx, "earth").credits).toBeCloseTo(purseBefore + 20000, 4);
    const briefing = await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(terraToken) });
    expect(briefing.json().constructions[0]).toMatchObject({ yardId: job.json().yardId, creditsPaid: 20000, recipe: "hauler" });
    const cancelled = await ctx.app.inject({ method: "DELETE", url: `/api/construction/${job.json().id}`, headers: auth(terraToken) });
    expect(cancelled.json().refundedCredits).toBe(0);
    expect(worldMoney(ctx).combined).toBeCloseTo(after.combined, 4);

    ctx.sim.db.prepare("UPDATE corporations SET credits = 0, reserved_credits = 0, unpaid_fees = 0 WHERE id = ?").run(terra);
    const blockedMoney = worldMoney(ctx).combined;
    const blocked = await ctx.app.inject({
      method: "POST",
      url: "/api/construction",
      headers: auth(terraToken),
      payload: { bodyId: "earth", recipe: "tug" },
    });
    expect(blocked.statusCode, blocked.body).toBe(400);
    expect(blocked.json().error).toBe("insufficient_credits");
    expect(worldMoney(ctx).combined).toBeCloseTo(blockedMoney, 4);

    ctx.sim.db.prepare("UPDATE corporations SET credits = 30000, reserved_credits = 20000, unpaid_fees = 0 WHERE id = ?").run(terra);
    const shortMoney = worldMoney(ctx).combined;
    const short = await ctx.app.inject({
      method: "POST",
      url: "/api/construction",
      headers: auth(terraToken),
      payload: { bodyId: "earth", recipe: "tug" },
    });
    expect(short.statusCode, short.body).toBe(400);
    expect(short.json().error).toBe("insufficient_credits");
    expect(worldMoney(ctx).combined).toBeCloseTo(shortMoney, 4);
    expect(ctx.sim.db.prepare("SELECT COUNT(*) AS n FROM constructions WHERE status = 'building' AND recipe = 'tug'").get()).toEqual({ n: 0 });
  });

  it("sends a customer payment to the purse and the margin to the owner, clearing unpaid fees", async () => {
    const ctx = await boot();
    const buyer = await register(ctx, "Margin Buyer");
    stockAt(ctx, buyer.id, "earth", { refined_metals: 80, machinery_parts: 40, electronics: 8 });
    const terra = yardNamed(ctx, "Kourou Yard").owner_corp_id;
    const solventBefore = worldMoney(ctx);
    const purseBefore = purseOf(ctx, "earth").credits;
    const terraBefore = corpRow(ctx, terra).credits;
    const buyerBefore = corpRow(ctx, buyer.id).credits;
    const priced = await ctx.app.inject({
      method: "POST",
      url: "/api/construction",
      headers: auth(buyer.token),
      payload: { bodyId: "earth", recipe: "hauler" },
    });
    expect(priced.statusCode, priced.body).toBe(200);
    expect(priced.json().creditsPaid).toBe(25000);
    expect(corpRow(ctx, buyer.id).credits).toBeCloseTo(buyerBefore - 25000, 4);
    expect(corpRow(ctx, terra).credits).toBeCloseTo(terraBefore + 5000, 4);
    expect(purseOf(ctx, "earth").credits).toBeCloseTo(purseBefore + 20000, 4);
    expect(worldMoney(ctx).combined).toBeCloseTo(solventBefore.combined, 4);

    await ctx.app.inject({ method: "DELETE", url: `/api/construction/${priced.json().id}`, headers: auth(buyer.token) });
    ctx.sim.db.prepare("UPDATE corporations SET credits = -400, unpaid_fees = 400 WHERE id = ?").run(terra);
    ctx.sim.db.prepare("INSERT INTO unpaid_by_body (corp_id, body_id, amount) VALUES (?, 'earth', 400)").run(terra);
    const indebted = worldMoney(ctx);
    const purseMid = purseOf(ctx, "earth").credits;
    const owed = await ctx.app.inject({
      method: "POST",
      url: "/api/construction",
      headers: auth(buyer.token),
      payload: { bodyId: "earth", recipe: "hauler" },
    });
    expect(owed.statusCode, owed.body).toBe(200);
    expect(owed.json().creditsPaid).toBe(25000);
    const terraAfter = corpRow(ctx, terra);
    expect(terraAfter.unpaid_fees).toBeCloseTo(0, 4);
    expect(terraAfter.credits).toBeCloseTo(4600, 4);
    expect(purseOf(ctx, "earth").credits).toBeCloseTo(purseMid + 20000 + 400, 4);
    expect(worldMoney(ctx).combined).toBeCloseTo(indebted.combined + 400, 4);
    const debt = ctx.sim.db.prepare("SELECT amount FROM unpaid_by_body WHERE corp_id = ? AND body_id = 'earth'").get(terra) as { amount: number } | undefined;
    expect(debt).toBeUndefined();
  });

  it("draws a loss-leader shortfall from the yard owner and refuses the order when the owner cannot cover it", async () => {
    const ctx = await boot();
    const buyer = await register(ctx, "Loss Leader");
    stockAt(ctx, buyer.id, "earth", { refined_metals: 80, machinery_parts: 40, electronics: 8 });
    const terraToken = await legacyToken(ctx, "Terra Directorate");
    const terra = yardNamed(ctx, "Kourou Yard").owner_corp_id;
    const yard = yardNamed(ctx, "Kourou Yard").id;
    const posted = await ctx.app.inject({
      method: "PATCH",
      url: `/api/facilities/${yard}/shipyard-prices`,
      headers: auth(terraToken),
      payload: { hauler: 10000 },
    });
    expect(posted.statusCode, posted.body).toBe(200);
    expect(posted.json().prices).toMatchObject({ hauler: 10000, tanker: 35000, tug: 17500 });
    const before = worldMoney(ctx);
    const purseBefore = purseOf(ctx, "earth").credits;
    const terraBefore = corpRow(ctx, terra).credits;
    const buyerBefore = corpRow(ctx, buyer.id).credits;
    const job = await ctx.app.inject({
      method: "POST",
      url: "/api/construction",
      headers: auth(buyer.token),
      payload: { bodyId: "earth", recipe: "hauler", yardId: yard },
    });
    expect(job.statusCode, job.body).toBe(200);
    expect(job.json().creditsPaid).toBe(10000);
    expect(corpRow(ctx, buyer.id).credits).toBeCloseTo(buyerBefore - 10000, 4);
    expect(corpRow(ctx, terra).credits).toBeCloseTo(terraBefore - 10000, 4);
    expect(purseOf(ctx, "earth").credits).toBeCloseTo(purseBefore + 20000, 4);
    expect(worldMoney(ctx).combined).toBeCloseTo(before.combined, 4);
    const released = await ctx.app.inject({ method: "DELETE", url: `/api/construction/${job.json().id}`, headers: auth(buyer.token) });
    expect(released.statusCode, released.body).toBe(200);
    expect(released.json().refundedCredits).toBe(0);

    ctx.sim.db.prepare("UPDATE corporations SET credits = 1000, reserved_credits = 0, unpaid_fees = 0 WHERE id = ?").run(terra);
    const stuck = worldMoney(ctx);
    const refused = await ctx.app.inject({
      method: "POST",
      url: "/api/construction",
      headers: auth(buyer.token),
      payload: { bodyId: "earth", recipe: "hauler", yardId: yard },
    });
    expect(refused.statusCode, refused.body).toBe(400);
    expect(refused.json().error).toBe("yard_shortfall");
    expect(refused.json().message).toMatch(/10000/);
    expect(worldMoney(ctx).combined).toBeCloseTo(stuck.combined, 4);
    expect(corpRow(ctx, terra).credits).toBeCloseTo(1000, 4);
    expect(corpRow(ctx, buyer.id).credits).toBeCloseTo(buyerBefore - 10000, 4);
  });

  it("keeps an unpriced class closed until the owner posts a price, and lets the owner clear it", async () => {
    const ctx = await boot();
    const buyer = await register(ctx, "Closed Slip");
    const stranger = await register(ctx, "Not The Yard");
    stockAt(ctx, buyer.id, "earth", HAULER_GOODS);
    const terraToken = await legacyToken(ctx, "Terra Directorate");
    const yard = yardNamed(ctx, "Kourou Yard").id;
    const mine = ctx.sim.db.prepare("SELECT id FROM facilities WHERE name = 'Atacama Open Pit'").get() as { id: string };
    const closed = await ctx.app.inject({
      method: "PATCH",
      url: `/api/facilities/${yard}/shipyard-prices`,
      headers: auth(terraToken),
      payload: { hauler: null },
    });
    expect(closed.statusCode, closed.body).toBe(200);
    expect(closed.json().prices.hauler).toBeNull();
    const denied = await ctx.app.inject({
      method: "POST",
      url: "/api/construction",
      headers: auth(buyer.token),
      payload: { bodyId: "earth", recipe: "hauler", yardId: yard },
    });
    expect(denied.statusCode, denied.body).toBe(400);
    expect(denied.json().error).toBe("yard_closed");
    const outsider = await ctx.app.inject({
      method: "PATCH",
      url: `/api/facilities/${yard}/shipyard-prices`,
      headers: auth(stranger.token),
      payload: { hauler: 1 },
    });
    expect(outsider.statusCode).toBe(403);
    expect(outsider.json().error).toBe("not_owner");
    const plant = await ctx.app.inject({
      method: "PATCH",
      url: `/api/facilities/${mine.id}/shipyard-prices`,
      headers: auth(terraToken),
      payload: { hauler: 1 },
    });
    expect(plant.statusCode).toBe(400);
    expect(plant.json().error).toBe("not_shipyard");
    const opened = await ctx.app.inject({
      method: "PATCH",
      url: `/api/facilities/${yard}/shipyard-prices`,
      headers: auth(terraToken),
      payload: { hauler: 25000 },
    });
    expect(opened.statusCode, opened.body).toBe(200);
    const again = await ctx.app.inject({
      method: "POST",
      url: "/api/construction",
      headers: auth(buyer.token),
      payload: { bodyId: "earth", recipe: "hauler", yardId: yard },
    });
    expect(again.statusCode, again.body).toBe(200);
    expect(again.json().creditsPaid).toBe(25000);
  });

  it("selects an explicit yard, rejects a second ship, and accepts the next after finish or cancel", async () => {
    const ctx = await boot();
    quietBooks(ctx);
    const buyer = await register(ctx, "Slip Picker");
    stockAt(ctx, buyer.id, "earth", { refined_metals: 200, machinery_parts: 80, electronics: 16 });
    const kourou = yardNamed(ctx, "Kourou Yard").id;
    const mariner = yardNamed(ctx, "Mariner Yard").id;
    const first = await ctx.app.inject({
      method: "POST",
      url: "/api/construction",
      headers: auth(buyer.token),
      payload: { bodyId: "earth", recipe: "hauler", yardId: kourou, name: "First Slip" },
    });
    expect(first.statusCode, first.body).toBe(200);
    expect(first.json().yardId).toBe(kourou);
    const second = await ctx.app.inject({
      method: "POST",
      url: "/api/construction",
      headers: auth(buyer.token),
      payload: { bodyId: "earth", recipe: "tug", yardId: kourou },
    });
    expect(second.statusCode, second.body).toBe(400);
    expect(second.json().error).toBe("yard_busy");
    const elsewhere = await ctx.app.inject({
      method: "POST",
      url: "/api/construction",
      headers: auth(buyer.token),
      payload: { bodyId: "earth", recipe: "hauler", yardId: mariner },
    });
    expect(elsewhere.statusCode).toBe(400);
    expect(elsewhere.json().error).toBe("wrong_body");
    const shed = await ctx.app.inject({
      method: "POST",
      url: "/api/construction",
      headers: auth(buyer.token),
      payload: { bodyId: "earth", recipe: "warehouse_small", yardId: kourou },
    });
    expect(shed.statusCode).toBe(400);
    expect(shed.json().error).toBe("yard_not_used");

    ctx.sim.db.prepare("UPDATE constructions SET completes_at = ? WHERE id = ?").run(ctx.sim.simTime, first.json().id);
    const finishMint = forecastWorkerMint(ctx, 1);
    const beforeFinish = worldMoney(ctx).combined;
    ctx.sim.advance(1);
    const finished = ctx.sim.db.prepare("SELECT status FROM constructions WHERE id = ?").get(first.json().id) as { status: string };
    expect(finished.status).toBe("complete");
    const hull = ctx.sim.db.prepare("SELECT class, owner_corp_id FROM ships WHERE name = 'First Slip'").get() as { class: string; owner_corp_id: string };
    expect(hull).toEqual({ class: "hauler", owner_corp_id: buyer.id });
    expect(worldMoney(ctx).combined).toBeCloseTo(beforeFinish + finishMint, 3);
    const afterFinish = await ctx.app.inject({
      method: "POST",
      url: "/api/construction",
      headers: auth(buyer.token),
      payload: { bodyId: "earth", recipe: "tug", yardId: kourou, name: "After Finish" },
    });
    expect(afterFinish.statusCode, afterFinish.body).toBe(200);
    const dropped = await ctx.app.inject({
      method: "DELETE",
      url: `/api/construction/${afterFinish.json().id}`,
      headers: auth(buyer.token),
    });
    expect(dropped.statusCode, dropped.body).toBe(200);
    expect(dropped.json().refundedCredits).toBe(0);
    const afterCancel = await ctx.app.inject({
      method: "POST",
      url: "/api/construction",
      headers: auth(buyer.token),
      payload: { bodyId: "earth", recipe: "tug", yardId: kourou },
    });
    expect(afterCancel.statusCode, afterCancel.body).toBe(200);

    ctx.sim.db
      .prepare(
        "INSERT INTO facilities (id, body_id, owner_corp_id, kind, name, capacity, active, ask_price, condition, created_sim_time, price_hauler, price_tanker, price_tug) VALUES ('fac_second', 'earth', ?, 'shipyard', 'Second Yard', 1, 1, NULL, 1, ?, 30000, 40000, 20000)",
      )
      .run(buyer.id, ctx.sim.simTime);
    await ctx.app.inject({ method: "DELETE", url: `/api/construction/${afterCancel.json().id}`, headers: auth(buyer.token) });
    const preferred = await ctx.app.inject({
      method: "POST",
      url: "/api/construction",
      headers: auth(buyer.token),
      payload: { bodyId: "earth", recipe: "hauler" },
    });
    expect(preferred.statusCode, preferred.body).toBe(200);
    expect(preferred.json().yardId).toBe("fac_second");
    expect(preferred.json().creditsPaid).toBe(20000);
    await ctx.app.inject({ method: "DELETE", url: `/api/construction/${preferred.json().id}`, headers: auth(buyer.token) });
    ctx.sim.db.prepare("UPDATE facilities SET owner_corp_id = ? WHERE id = 'fac_second'").run(yardNamed(ctx, "Kourou Yard").owner_corp_id);
    const ambiguous = await ctx.app.inject({
      method: "POST",
      url: "/api/construction",
      headers: auth(buyer.token),
      payload: { bodyId: "earth", recipe: "hauler" },
    });
    expect(ambiguous.statusCode, ambiguous.body).toBe(400);
    expect(ambiguous.json().error).toBe("yard_ambiguous");
    expect(ambiguous.json().message).toMatch(/Kourou Yard/);
    expect(ambiguous.json().message).toMatch(/Second Yard/);
  });

  it("refuses to scrap, list, or buy a shipyard that is building a ship", async () => {
    const ctx = await boot();
    const terraToken = await legacyToken(ctx, "Terra Directorate");
    const buyer = await register(ctx, "Yard Buyer");
    const yard = yardNamed(ctx, "Kourou Yard").id;
    const listed = await ctx.app.inject({
      method: "POST",
      url: "/api/assets/list",
      headers: auth(terraToken),
      payload: { assetType: "facility", assetId: yard, price: 50000 },
    });
    expect(listed.statusCode, listed.body).toBe(200);
    const job = await ctx.app.inject({
      method: "POST",
      url: "/api/construction",
      headers: auth(terraToken),
      payload: { bodyId: "earth", recipe: "hauler" },
    });
    expect(job.statusCode, job.body).toBe(200);
    const relist = await ctx.app.inject({
      method: "POST",
      url: "/api/assets/list",
      headers: auth(terraToken),
      payload: { assetType: "facility", assetId: yard, price: 60000 },
    });
    expect(relist.statusCode, relist.body).toBe(400);
    expect(relist.json().error).toBe("yard_busy");
    const bought = await ctx.app.inject({
      method: "POST",
      url: "/api/assets/buy",
      headers: auth(buyer.token),
      payload: { assetType: "facility", assetId: yard },
    });
    expect(bought.statusCode, bought.body).toBe(400);
    expect(bought.json().error).toBe("yard_busy");
    expect(corpRow(ctx, buyer.id).credits).toBeCloseTo(buyer.credits, 4);
    const scrapped = await ctx.app.inject({
      method: "POST",
      url: `/api/facilities/${yard}/scrap`,
      headers: auth(terraToken),
      payload: {},
    });
    expect(scrapped.statusCode).toBe(400);
    expect(scrapped.json().error).toBe("yard_busy");
    const cancelled = await ctx.app.inject({
      method: "DELETE",
      url: `/api/construction/${job.json().id}`,
      headers: auth(terraToken),
    });
    expect(cancelled.statusCode, cancelled.body).toBe(200);
    const sale = await ctx.app.inject({
      method: "POST",
      url: "/api/assets/buy",
      headers: auth(buyer.token),
      payload: { assetType: "facility", assetId: yard },
    });
    expect(sale.statusCode, sale.body).toBe(200);
    const moved = ctx.sim.db.prepare("SELECT owner_corp_id, price_hauler, price_tanker, price_tug, prices_json FROM facilities WHERE id = ?").get(yard) as {
      owner_corp_id: string;
      price_hauler: number | null;
      price_tanker: number | null;
      price_tug: number | null;
      prices_json: string | null;
    };
    expect(moved.owner_corp_id).toBe(buyer.id);
    expect(moved.price_hauler).toBeNull();
    expect(moved.price_tanker).toBeNull();
    expect(moved.price_tug).toBeNull();
    expect(moved.prices_json).toBeNull();
  });

  it("returns ship materials on cancel and does not refund or mint credits", async () => {
    const ctx = await boot();
    quietBooks(ctx);
    const buyer = await register(ctx, "No Refund");
    stockAt(ctx, buyer.id, "earth", HAULER_GOODS);
    const terra = yardNamed(ctx, "Kourou Yard").owner_corp_id;
    const before = worldMoney(ctx);
    const purseBefore = purseOf(ctx, "earth").credits;
    const terraBefore = corpRow(ctx, terra).credits;
    const started = await ctx.app.inject({
      method: "POST",
      url: "/api/construction",
      headers: auth(buyer.token),
      payload: { bodyId: "earth", recipe: "hauler", name: "Purse Hauler" },
    });
    expect(started.statusCode, started.body).toBe(200);
    expect(worldMoney(ctx).combined).toBeCloseTo(before.combined, 4);
    const cancelled = await ctx.app.inject({
      method: "DELETE",
      url: `/api/construction/${started.json().id}`,
      headers: auth(buyer.token),
    });
    expect(cancelled.statusCode, cancelled.body).toBe(200);
    expect(cancelled.json().refundedCredits).toBe(0);
    expect(cancelled.json().materials).toEqual(HAULER_GOODS);
    const note = (await ctx.app.inject({ method: "GET", url: "/api/me/events?since=0", headers: auth(buyer.token) })).json().events.find(
      (event: { type: string; payload: { id?: string } }) => event.type === "construction_cancelled" && event.payload.id === started.json().id,
    );
    expect(note.message).toMatch(/not refunded/);
    expect(corpRow(ctx, terra).credits).toBeCloseTo(terraBefore + 5000, 4);
    expect(purseOf(ctx, "earth").credits).toBeCloseTo(purseBefore + 20000, 4);
    expect(worldMoney(ctx).combined).toBeCloseTo(before.combined, 4);
    expect(ctx.sim.db.prepare("SELECT COUNT(*) AS n FROM ships WHERE name = 'Purse Hauler'").get()).toEqual({ n: 0 });

    const again = await ctx.app.inject({
      method: "POST",
      url: "/api/construction",
      headers: auth(buyer.token),
      payload: { bodyId: "earth", recipe: "hauler", name: "Purse Hauler" },
    });
    expect(again.statusCode, again.body).toBe(200);
    const finishMint = forecastWorkerMint(ctx, 1);
    const mid = worldMoney(ctx).combined;
    ctx.sim.db.prepare("UPDATE constructions SET completes_at = ? WHERE id = ?").run(ctx.sim.simTime, again.json().id);
    ctx.sim.advance(1);
    expect((ctx.sim.db.prepare("SELECT status FROM constructions WHERE id = ?").get(again.json().id) as { status: string }).status).toBe("complete");
    expect(ctx.sim.db.prepare("SELECT class FROM ships WHERE name = 'Purse Hauler'").get()).toEqual({ class: "hauler" });
    expect(worldMoney(ctx).combined).toBeCloseTo(mid + finishMint, 3);
  });

  it("seeds Kourou and Mariner prices and no longer claims a Luna yard", async () => {
    const ctx = await boot();
    const earth = await ctx.app.inject({ method: "GET", url: "/api/markets/earth" });
    const mars = await ctx.app.inject({ method: "GET", url: "/api/markets/mars" });
    const moon = await ctx.app.inject({ method: "GET", url: "/api/markets/moon" });
    const kourou = earth.json().shipyards.find((yard: { name: string }) => yard.name === "Kourou Yard");
    const mariner = mars.json().shipyards.find((yard: { name: string }) => yard.name === "Mariner Yard");
    expect(kourou).toMatchObject({
      ownerName: "Terra Directorate",
      busy: false,
      active: true,
      prices: { hauler: 25000, tanker: 35000, tug: 17500 },
    });
    expect(mariner).toMatchObject({
      ownerName: "Mars Authority",
      busy: false,
      prices: { hauler: 25000, tanker: 35000, tug: 17500 },
    });
    expect(moon.json().shipyards).toEqual([]);
    const snap = await ctx.app.inject({ method: "GET", url: "/api/world/snapshot" });
    const seeded = snap.json().shipyards.map((yard: { name: string }) => yard.name).sort();
    expect(seeded).toEqual(["Kourou Yard", "Lagrange Slipway 1", "Mariner Yard"]);
    const buyer = await register(ctx, "Moon Hull");
    stockAt(ctx, buyer.id, "moon", HAULER_GOODS);
    const missing = await ctx.app.inject({
      method: "POST",
      url: "/api/construction",
      headers: auth(buyer.token),
      payload: { bodyId: "moon", recipe: "hauler" },
    });
    expect(missing.statusCode, missing.body).toBe(400);
    expect(missing.json().error).toBe("no_shipyard");
    expect(missing.json().message).not.toMatch(/Luna/);
    expect(missing.json().message).not.toMatch(/legacy/);
    expect(missing.json().message).toMatch(/Earth/);
    expect(missing.json().message).toMatch(/Mars/);
    expect(missing.json().message).toMatch(/Moon/);
    const rules = await ctx.app.inject({ method: "GET", url: "/api/world/recipes" });
    expect(rules.json().shipyards.classes).toEqual(shipClassIds());
    expect(rules.json().shipyards.fixedBuildCredits).toEqual(fixedBuildCredits());
    expect(rules.json().shipyards.fixedBuildCredits).toMatchObject({ hauler: 20000, tanker: 28000, tug: 14000 });
    expect(rules.json().shipyards.seeded).toEqual([
      { name: "Kourou Yard", bodyId: "earth", owner: "Terra Directorate", prices: { ...SEEDED_YARD_PRICES } },
      { name: "Mariner Yard", bodyId: "mars", owner: "Mars Authority", prices: { ...SEEDED_YARD_PRICES } },
    ]);
    expect(ctx.sim.speed).toBe(DEFAULT_SPEED);
    const play = await ctx.app.inject({ method: "GET", url: "/play.md" });
    expect(play.body).toMatch(/no_shipyard/);
    expect(play.body).not.toMatch(/Luna Yard/);
    expect(play.body).not.toMatch(/Luna shipyard/i);
    expect(play.body).toMatch(/not refunded/);
    expect(play.body).toContain("Do not call POST /api/sim/clock");
  });
});

function heldTons(ctx: AppContext, corpName: string, bodyId: string, commodity: string): number {
  const row = ctx.sim.db
    .prepare(
      `SELECT COALESCE(SUM(l.tons), 0) AS n
       FROM lots l
       JOIN containers c ON c.id = l.container_id
       JOIN corporations corp ON corp.id = c.owner_corp_id
       WHERE corp.name = ? AND c.body_id = ? AND l.commodity = ?`,
    )
    .get(corpName, bodyId, commodity) as { n: number };
  return row.n;
}

function mineCounts(payload: { facilitySites: { mineCounts: Record<string, number> } }, deposit: string): number {
  return payload.facilitySites.mineCounts[deposit] ?? 0;
}

describe("organics, helium-3, and biotech", () => {
  it("seeds the new deposits, Earth extractor, and opening stock without over-cap sites", async () => {
    const ctx = await boot();
    const organicsRich: Record<string, number> = { earth: 0.9, titan: 0.85, venus: 0.7, mars: 0.2, enceladus: 0.2, ceres: 0.15, bennu: 0.75, hektor: 0.45, chariklo: 0.35 };
    const organicsCaps: Record<string, number> = { earth: 3, titan: 3, venus: 3, mars: 1, enceladus: 1, ceres: 1, bennu: 1, hektor: 2, chariklo: 1 };
    const heliumRich: Record<string, number> = { moon: 0.15, titan: 0.4, rhea: 0.5, iapetus: 0.45, titania: 0.65, oberon: 0.65, triton: 0.85, pluto: 0.55, eris: 0.9 };
    const heliumCaps: Record<string, number> = { moon: 1, titan: 2, rhea: 2, iapetus: 2, titania: 2, oberon: 2, triton: 2, pluto: 2, eris: 2 };
    for (const [bodyId, richness] of Object.entries(organicsRich)) {
      expect(depositOf(bodyId, "organics")).toBe(richness);
      expect(mineCapFor(bodyId, "organics")).toBe(organicsCaps[bodyId]);
    }
    for (const [bodyId, richness] of Object.entries(heliumRich)) {
      expect(depositOf(bodyId, "helium_3")).toBe(richness);
      expect(mineCapFor(bodyId, "helium_3")).toBe(heliumCaps[bodyId]);
    }
    expect(DEPOSITS.earth?.metal_ore).toBe(0.2);
    expect(DEPOSITS.earth?.water_ice).toBe(1);
    expect(DEPOSITS.mars?.water_ice).toBe(0.75);
    expect(DEPOSITS.moon?.water_ice).toBe(0.2);
    expect(mineCapFor("earth", "metal_ore")).toBe(4);
    expect(DEPOSITS.moon?.rare_minerals).toBe(0.3);
    expect(mineCapFor("moon", "rare_minerals")).toBe(2);
    expect(DEPOSITS.europa?.water_ice).toBe(0.9);
    expect(DEPOSITS.psyche?.metal_ore).toBe(1);
    for (const bodyId of Object.keys(SITE_CAPS)) {
      for (const deposit of MINE_DEPOSITS) {
        const richness = depositOf(bodyId, deposit);
        const cap = mineCapFor(bodyId, deposit);
        if (richness > 0) expect(cap).toBeGreaterThan(0);
        else expect(cap).toBeNull();
      }
      if (!(bodyId in organicsRich)) expect(depositOf(bodyId, "organics")).toBe(0);
      if (!(bodyId in heliumRich)) expect(depositOf(bodyId, "helium_3")).toBe(0);
    }

    const bodies = (await ctx.app.inject({ method: "GET", url: "/api/world/bodies" })).json() as Array<{
      id: string;
      deposits: Record<string, number>;
      facilitySites: { cap: number; occupied: number; mineCaps: Record<string, number | null>; mineCounts: Record<string, number> };
    }>;
    const earth = bodies.find((body) => body.id === "earth");
    const mars = bodies.find((body) => body.id === "mars");
    const moon = bodies.find((body) => body.id === "moon");
    expect(earth?.deposits.metal_ore).toBe(0.2);
    expect(earth?.deposits.organics).toBe(0.9);
    expect(earth?.deposits.water_ice).toBe(1);
    expect(mars?.deposits.water_ice).toBe(0.75);
    expect(moon?.deposits.water_ice).toBe(0.2);
    expect(earth?.facilitySites.occupied).toBe(18);
    expect(earth?.facilitySites.occupied).toBeLessThanOrEqual(earth?.facilitySites.cap ?? 0);
    expect(moon?.deposits.rare_minerals).toBe(0.3);
    expect(moon?.facilitySites.mineCaps.rare_minerals).toBe(2);
    expect(moon?.facilitySites.mineCounts.rare_minerals).toBe(2);
    for (const body of bodies) {
      expect(body.facilitySites.occupied).toBeLessThanOrEqual(body.facilitySites.cap);
      for (const deposit of MINE_DEPOSITS) {
        const cap = body.facilitySites.mineCaps[deposit];
        const count = body.facilitySites.mineCounts[deposit] ?? 0;
        if (cap == null) expect(count).toBe(0);
        else expect(count).toBeLessThanOrEqual(cap);
      }
    }
    const earthFacilities = ctx.sim.db.prepare("SELECT COUNT(*) AS n FROM facilities WHERE body_id = 'earth'").get() as { n: number };
    expect(earthFacilities.n).toBe(18);
    const extractor = ctx.sim.db.prepare("SELECT id FROM facilities WHERE body_id = 'earth' AND kind = 'extractor_organics'").get() as { id: string };
    const detail = await ctx.app.inject({ method: "GET", url: `/api/facilities/${extractor.id}` });
    expect(detail.json()).toMatchObject({ kind: "extractor_organics", output: "organics", capacity: 10 });
    expect(detail.json().condition).toBeCloseTo(0.45, 6);
    expect(detail.json().nominalTonnesPerDay).toBeCloseTo(10 * 0.9 * 0.45, 4);
    const right = ctx.sim.db.prepare("SELECT mine_right FROM sites WHERE facility_id = ?").get(extractor.id) as { mine_right: string };
    expect(right.mine_right).toBe("organics");
    const moonRare = ctx.sim.db.prepare("SELECT COUNT(*) AS n FROM facilities WHERE body_id = 'moon' AND kind = 'mine_rare'").get() as { n: number };
    expect(moonRare.n).toBe(2);

    expect(heldTons(ctx, "Terra Directorate", "earth", "organics")).toBe(180);
    expect(heldTons(ctx, "Luna Compact", "moon", "organics")).toBe(60);
    expect(heldTons(ctx, "Mars Authority", "mars", "organics")).toBe(80);
    const scarce = ctx.sim.db.prepare("SELECT COALESCE(SUM(tons), 0) AS n FROM lots WHERE commodity IN ('helium_3', 'biotech')").get() as { n: number };
    expect(scarce.n).toBe(1.75);
    expect(exchangeTons(ctx, "earth", "organics")).toBeCloseTo(openingExchangeTons(ctx, "earth", "organics"), 4);
    expect(exchangeTons(ctx, "moon", "organics")).toBeCloseTo(openingExchangeTons(ctx, "moon", "organics"), 4);
    expect(exchangeTons(ctx, "mars", "organics")).toBeCloseTo(openingExchangeTons(ctx, "mars", "organics"), 4);
    for (const bodyId of exchangeBodyIds()) {
      for (const commodity of ["helium_3", "biotech"] as const) {
        const expected = (EXCHANGE_OPENING_BODIES as readonly string[]).includes(bodyId) ? openingExchangeTons(ctx, bodyId, commodity) : 0;
        expect(exchangeTons(ctx, bodyId, commodity)).toBeCloseTo(expected, 4);
      }
    }
    const market = await ctx.app.inject({ method: "GET", url: "/api/markets/earth" });
    for (const commodity of COMMODITIES) {
      expect(market.json().commodities[commodity].referencePrice).toBe(REFERENCE_PRICES[commodity]);
    }
    expect(market.json().facilitySites.mineCaps).toMatchObject({ organics: 3, helium_3: null, metal_ore: 4 });
    expect(market.json().facilitySites.mineCounts.organics).toBe(1);
  });

  it("enforces organics and helium-3 deposits, richness, mine slots, and mine rights", async () => {
    const ctx = await boot();
    const corp = await register(ctx, "New Mines");
    stockAt(ctx, corp.id, "mars", { refined_metals: 80, machinery_parts: 40, electronics: 10, life_support: 20 });
    stockAt(ctx, corp.id, "moon", { refined_metals: 80, machinery_parts: 40, electronics: 10, life_support: 20 });
    stockAt(ctx, corp.id, "earth", { refined_metals: 40, machinery_parts: 20, electronics: 4 });
    stockAt(ctx, corp.id, "psyche", { refined_metals: 40, machinery_parts: 20, electronics: 4 });

    const build = (bodyId: string, recipe: string, siteId?: string) =>
      ctx.app.inject({
        method: "POST",
        url: "/api/construction",
        headers: auth(corp.token),
        payload: { bodyId, recipe, ...(siteId ? { siteId } : {}) },
      });

    const noOrganics = await build("moon", "extractor_organics");
    expect(noOrganics.statusCode).toBe(400);
    expect(noOrganics.json().error).toBe("no_deposit");
    const noHelium = await build("earth", "harvester_helium_3");
    expect(noHelium.statusCode).toBe(400);
    expect(noHelium.json().error).toBe("no_deposit");
    const bareRock = await build("psyche", "extractor_organics");
    expect(bareRock.statusCode).toBe(400);
    expect(bareRock.json().error).toBe("no_deposit");

    vacateSeededPlants(ctx, "mars", ["extractor_organics"]);
    const marsMine = await build("mars", "extractor_organics");
    expect(marsMine.statusCode, marsMine.body).toBe(200);
    const marsSite = marsMine.json().siteId as string;
    const marsAgain = await build("mars", "extractor_organics");
    expect(marsAgain.statusCode).toBe(400);
    expect(marsAgain.json().error).toBe("mine_cap");
    expect(marsAgain.json().message).toMatch(/organics mine cap is 1/);
    ctx.sim.advance(4 * 86400);
    const marsFac = (ctx.sim.db.prepare("SELECT facility_id FROM sites WHERE id = ?").get(marsSite) as { facility_id: string }).facility_id;
    const marsDetail = await ctx.app.inject({ method: "GET", url: `/api/facilities/${marsFac}` });
    expect(marsDetail.json().nominalTonnesPerDay).toBeCloseTo(2, 4);
    expect(marsDetail.json().output).toBe("organics");
    const scrapped = await ctx.app.inject({
      method: "POST",
      url: `/api/facilities/${marsFac}/scrap`,
      headers: auth(corp.token),
      payload: {},
    });
    expect(scrapped.statusCode, scrapped.body).toBe(200);
    expect(scrapped.json().mineRight).toBe("organics");
    const marsBody = (await ctx.app.inject({ method: "GET", url: "/api/markets/mars" })).json();
    expect(mineCounts(marsBody, "organics")).toBe(1);
    const rebuild = await build("mars", "extractor_organics", marsSite);
    expect(rebuild.statusCode, rebuild.body).toBe(200);
    const during = (await ctx.app.inject({ method: "GET", url: "/api/markets/mars" })).json();
    expect(mineCounts(during, "organics")).toBe(1);
    const third = await build("mars", "extractor_organics");
    expect(third.statusCode).toBe(400);
    expect(third.json().error).toBe("mine_cap");

    vacateSeededPlants(ctx, "moon", ["factory_life_support", "factory_electronics"]);
    const helium = await build("moon", "harvester_helium_3");
    expect(helium.statusCode, helium.body).toBe(200);
    const moonSite = helium.json().siteId as string;
    const heliumAgain = await build("moon", "harvester_helium_3");
    expect(heliumAgain.statusCode).toBe(400);
    expect(heliumAgain.json().error).toBe("mine_cap");
    expect(heliumAgain.json().message).toMatch(/helium_3 mine cap is 1/);
    ctx.sim.advance(5 * 86400);
    const moonFac = (ctx.sim.db.prepare("SELECT facility_id, mine_right FROM sites WHERE id = ?").get(moonSite) as { facility_id: string; mine_right: string });
    expect(moonFac.mine_right).toBe("helium_3");
    const moonDetail = await ctx.app.inject({ method: "GET", url: `/api/facilities/${moonFac.facility_id}` });
    expect(moonDetail.json().nominalTonnesPerDay).toBeCloseTo(0.45, 4);
    expect(moonDetail.json().output).toBe("helium_3");
    const moonScrap = await ctx.app.inject({
      method: "POST",
      url: `/api/facilities/${moonFac.facility_id}/scrap`,
      headers: auth(corp.token),
      payload: {},
    });
    expect(moonScrap.json().mineRight).toBe("helium_3");
    const kept = ctx.sim.db.prepare("SELECT facility_id, mine_right FROM sites WHERE id = ?").get(moonSite) as { facility_id: string | null; mine_right: string };
    expect(kept.facility_id).toBeNull();
    expect(kept.mine_right).toBe("helium_3");
    const moonRebuild = await build("moon", "harvester_helium_3", moonSite);
    expect(moonRebuild.statusCode, moonRebuild.body).toBe(200);
    const moonDuring = (await ctx.app.inject({ method: "GET", url: "/api/markets/moon" })).json();
    expect(mineCounts(moonDuring, "helium_3")).toBe(1);
    const replaced = await build("moon", "mine_metal", moonSite);
    expect(replaced.statusCode).toBe(400);
    expect(replaced.json().error).toBe("site_busy");
  });

  it("draws life-support and biotech inputs, including organics", async () => {
    const ctx = await boot();
    const grower = await register(ctx, "Closed Loop");
    const lab = await register(ctx, "Gene Works");
    const dry = await register(ctx, "No Biomass");
    stockAt(ctx, grower.id, "ceres", { water_ice: 10, organics: 10, refined_metals: 10, life_support: 10, machinery_parts: 10, electronics: 10 });
    stockAt(ctx, lab.id, "ceres", { organics: 10, rare_minerals: 10, electronics: 10, life_support: 10, machinery_parts: 10, refined_metals: 10 });
    stockAt(ctx, dry.id, "vesta", { water_ice: 10, refined_metals: 10, life_support: 5, machinery_parts: 5 });
    const stamp = ctx.sim.simTime;
    ctx.sim.db
      .prepare("INSERT INTO facilities (id, body_id, owner_corp_id, kind, name, capacity, active, ask_price, condition, created_sim_time) VALUES (?, 'ceres', ?, 'factory_life_support', 'Loop', 2, 1, NULL, 1, ?)")
      .run("fac_loop", grower.id, stamp);
    ctx.sim.db
      .prepare("INSERT INTO facilities (id, body_id, owner_corp_id, kind, name, capacity, active, ask_price, condition, created_sim_time) VALUES (?, 'ceres', ?, 'factory_biotech', 'Lab', 1, 1, NULL, 1, ?)")
      .run("fac_lab", lab.id, stamp);
    ctx.sim.db
      .prepare("INSERT INTO facilities (id, body_id, owner_corp_id, kind, name, capacity, active, ask_price, condition, created_sim_time) VALUES (?, 'vesta', ?, 'factory_life_support', 'Dry', 2, 1, NULL, 1, ?)")
      .run("fac_dry", dry.id, stamp);
    ctx.sim.advance(86400);
    expect(heldTons(ctx, "Closed Loop", "ceres", "organics")).toBeCloseTo(9.24, 4);
    expect(heldTons(ctx, "Closed Loop", "ceres", "water_ice")).toBeCloseTo(9.05, 4);
    expect(heldTons(ctx, "Closed Loop", "ceres", "refined_metals")).toBeCloseTo(9.905, 4);
    expect(heldTons(ctx, "Closed Loop", "ceres", "life_support")).toBeCloseTo(11.82, 4);
    expect(heldTons(ctx, "Gene Works", "ceres", "organics")).toBeCloseTo(9.4075, 4);
    expect(heldTons(ctx, "Gene Works", "ceres", "rare_minerals")).toBeCloseTo(9.8025, 4);
    expect(heldTons(ctx, "Gene Works", "ceres", "biotech")).toBeCloseTo(0.98612, 4);
    expect(heldTons(ctx, "No Biomass", "vesta", "water_ice")).toBeCloseTo(10, 4);
    expect(heldTons(ctx, "No Biomass", "vesta", "refined_metals")).toBeCloseTo(10, 4);
    expect(heldTons(ctx, "No Biomass", "vesta", "organics")).toBe(0);
    expect(heldTons(ctx, "No Biomass", "vesta", "life_support")).toBeCloseTo(4.92, 4);
    for (const id of shipClassIds()) {
      if (id === "deep_liner") expect(BUILD[id]?.materials.helium_3).toBe(4);
      else if (id === "superfreighter") expect(BUILD[id]?.materials.helium_3).toBe(2);
      else expect(BUILD[id]?.materials.helium_3).toBeUndefined();
    }
  });
});

describe("residents, biotech upkeep, and payroll", () => {
  it("seeds legacy residents, starts players at zero, and publishes the rules", async () => {
    const ctx = await boot();
    const rules = await ctx.app.inject({ method: "GET", url: "/api/world/recipes" });
    const population = rules.json().population;
    expect(population.biotechTonnesPerPersonPerDay).toBe(BIOTECH_PER_PERSON_DAY);
    expect(population.biotechTonnesPerPersonPerDay).toBe(0.00004);
    expect(population.efficiency.electronicsPenaltyAtZeroFulfillment).toBe(0.1);
    expect(population.efficiency.biotechPenaltyAtZeroFulfillment).toBe(0.05);
    expect(population.efficiency.min).toBe(0.85);
    expect(population.efficiency.max).toBe(1);
    expect(population.payroll.baseCreditsPerPersonPerDay).toBe(2);
    expect(population.payroll.scalePopulation).toBe(5000);
    expect(population.payroll.formula).toContain("workerCount / scalePopulation");
    expect(population.cities.residentCapacity).toBe(CITY_RESIDENT_CAPACITY);
    expect(population.cities.effectiveResidents).toBe("min(residents, round(capacity * condition))");
    expect(population.electronicsTonnesPerResidentPerDay).toBe(ELECTRONICS_PER_RESIDENT_DAY);
    expect(population.cities.laborPoolPayrollRelief).toBe(LABOR_POOL_PAYROLL_RELIEF);
    expect(population.cities.seeded).toEqual(
      SEEDED_CITIES.map((row) => ({
        ...row,
        condition: row.corp === "Terra Directorate" ? 0.45 : 0.5,
        residents: cityResidentCount(CITY_RESIDENT_CAPACITY, row.corp === "Terra Directorate" ? 0.45 : 0.5),
      })),
    );
    expect(outputEfficiency(0, 0)).toBe(0.85);
    expect(outputEfficiency(0, 1)).toBeCloseTo(0.9, 6);
    expect(outputEfficiency(1, 0)).toBeCloseTo(0.95, 6);
    expect(outputEfficiency(1, 1)).toBe(1);
    expect(payrollPerPersonDay(100)).toBeCloseTo(2.04, 6);
    expect(payrollPerPersonDay(5000)).toBeCloseTo(4, 6);
    expect(payrollPerPersonDay(5000) * 5000).toBeGreaterThan(payrollPerPersonDay(100) * 100 * 50);

    const schema = await ctx.app.inject({ method: "GET", url: "/api/schema" });
    const recipes = schema.json().routes.find((route: { path: string }) => route.path === "/api/world/recipes");
    expect(recipes.exampleResponse.population.biotechTonnesPerPersonPerDay).toBe(0.00004);
    expect(recipes.exampleResponse.population.payroll.baseCreditsPerPersonPerDay).toBe(2);
    expect(recipes.exampleResponse.population.payroll.scalePopulation).toBe(5000);
    expect(recipes.exampleResponse.population.cities.residentCapacity).toBe(CITY_RESIDENT_CAPACITY);
    expect(recipes.exampleResponse.population.cities.seeded).toEqual([
      { corp: "Terra Directorate", bodyId: "earth", name: "Quito Hab", residents: 450 },
      { corp: "Mars Authority", bodyId: "mars", name: "Hellas Domes", residents: 500 },
      { corp: "Luna Compact", bodyId: "moon", name: "Shackleton Hab", residents: 500 },
    ]);

    const board = await ctx.app.inject({ method: "GET", url: "/api/leaderboard" });
    const byName = (name: string) => board.json().find((row: { name: string }) => row.name === name);
    const expectSeed = async (name: string, bodyId: string, count: number, cityCount: number) => {
      const row = byName(name);
      const profile = await ctx.app.inject({ method: "GET", url: `/api/corporations/${row.id}` });
      expect(profile.json().residents).toHaveLength(1);
      expect(profile.json().residents[0].bodyId).toBe(bodyId);
      expect(profile.json().residents[0].count).toBe(count);
      expect(profile.json().residents[0].cities).toHaveLength(cityCount);
      expect(profile.json().residents[0].cities.reduce((sum: number, city: { residents: number }) => sum + city.residents, 0)).toBe(count);
      expect(profile.json().residentCount).toBe(count);
      expect(ctx.sim.residentCount(row.id, bodyId)).toBe(count);
      const workers = (
        ctx.sim.db.prepare("SELECT kind FROM facilities WHERE owner_corp_id = ? AND active = 1").all(row.id) as Array<{ kind: string }>
      ).reduce((sum, fac) => sum + (WORKERS[fac.kind] ?? 20), 0);
      const crews = (ctx.sim.db.prepare("SELECT COALESCE(SUM(crew), 0) AS n FROM ships WHERE owner_corp_id = ?").get(row.id) as { n: number }).n;
      const workersHere = (
        ctx.sim.db.prepare("SELECT kind FROM facilities WHERE owner_corp_id = ? AND body_id = ? AND active = 1").all(row.id, bodyId) as Array<{ kind: string }>
      ).reduce((sum, fac) => sum + (WORKERS[fac.kind] ?? 20), 0);
      const crewsHere = (
        ctx.sim.db.prepare("SELECT COALESCE(SUM(crew), 0) AS n FROM ships WHERE owner_corp_id = ? AND body_id = ? AND state = 'orbiting'").get(row.id, bodyId) as { n: number }
      ).n;
      expect(ctx.sim.people(row.id, bodyId)).toBe(workersHere + crewsHere + count);
      expect(ctx.sim.population(row.id)).toBe(workers + crews + count);
      expect(profile.json().population).toBe(ctx.sim.population(row.id));
      const rate = payrollPerPersonDay(workers);
      const covered = Math.min(workersHere, count);
      expect(profile.json().payrollPerPersonDay).toBeCloseTo(rate, 4);
      expect(profile.json().payrollPerDay).toBeCloseTo(rate * (workers + crews - covered * LABOR_POOL_PAYROLL_RELIEF), 4);
      expect(profile.json().payrollPerDay).toBeLessThan(rate * (workers + crews + count));
      expect(profile.json().payrollBodies.find((place: { bodyId: string }) => place.bodyId === bodyId).residents).toBe(count);
      const location = profile.json().locations.find((place: { bodyId: string | null }) => place.bodyId === bodyId);
      expect(location.residents).toBe(count);
      expect(location.people).toBe(ctx.sim.people(row.id, bodyId));
    };
    await expectSeed("Terra Directorate", "earth", 2700, 6);
    await expectSeed("Mars Authority", "mars", 1000, 2);
    await expectSeed("Luna Compact", "moon", 500, 1);

    const player = await register(ctx, "Blank Census");
    expect(ctx.sim.population(player.id)).toBe(0);
    expect(ctx.sim.people(player.id, "earth")).toBe(0);
    expect(ctx.sim.residentCount(player.id, "earth")).toBe(0);
    const fresh = await ctx.app.inject({ method: "GET", url: `/api/corporations/${player.id}` });
    expect(fresh.json().residents).toEqual([]);
    expect(fresh.json().residentCount).toBe(0);
    expect(fresh.json().payrollPerDay).toBe(0);
    const briefing = await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(player.token) });
    expect(briefing.json().corp.residents).toEqual([]);
    expect(briefing.json().corp.payrollPerDay).toBe(0);
  });

  it("counts residents with workers and orbiting crews, and keeps transit crews in the total", async () => {
    const ctx = await boot();
    const corp = await register(ctx, "Census Yard");
    const stamp = ctx.sim.simTime;
    ctx.sim.db
      .prepare(
        "INSERT INTO facilities (id, body_id, owner_corp_id, kind, name, capacity, active, ask_price, condition, created_sim_time) VALUES ('fac_census', 'vesta', ?, 'mine_metal', 'Pit', 10, 1, NULL, 1, ?)",
      )
      .run(corp.id, stamp);
    ctx.sim.db
      .prepare(
        "INSERT INTO ships (id, owner_corp_id, name, class, state, body_id, dry_mass_tons, isp_s, tank_tons, tank_capacity, cargo_capacity, crew, ask_price, flight_json, created_sim_time) VALUES ('ship_orbit', ?, 'Orbiter', 'hauler', 'orbiting', 'vesta', 40, 900, 0, 160, 50, 6, NULL, NULL, ?)",
      )
      .run(corp.id, stamp);
    ctx.sim.db
      .prepare(
        "INSERT INTO containers (id, kind, body_id, owner_corp_id, capacity_tons, warehouse_id, lease_id, ship_id) VALUES ('box_orbit', 'hold', 'vesta', ?, 50, NULL, NULL, 'ship_orbit')",
      )
      .run(corp.id);
    ctx.sim.db
      .prepare(
        "INSERT INTO ships (id, owner_corp_id, name, class, state, body_id, dry_mass_tons, isp_s, tank_tons, tank_capacity, cargo_capacity, crew, ask_price, flight_json, created_sim_time) VALUES ('ship_fly', ?, 'Flyer', 'tug', 'in_transit', 'moon', 28, 900, 0, 90, 12, 4, NULL, NULL, ?)",
      )
      .run(corp.id, stamp);
    ctx.sim.db
      .prepare(
        "INSERT INTO containers (id, kind, body_id, owner_corp_id, capacity_tons, warehouse_id, lease_id, ship_id) VALUES ('box_fly', 'hold', 'moon', ?, 12, NULL, NULL, 'ship_fly')",
      )
      .run(corp.id);
    insertCity(ctx, "fac_census_vesta", corp.id, "vesta", 10, 1);
    insertCity(ctx, "fac_census_ceres", corp.id, "ceres", 3, 1);
    expect(ctx.sim.people(corp.id, "vesta")).toBe((WORKERS.mine_metal ?? 0) + 6 + 10);
    expect(ctx.sim.people(corp.id, "ceres")).toBe(3);
    expect(ctx.sim.people(corp.id, "moon")).toBe(0);
    expect(ctx.sim.population(corp.id)).toBe(ctx.sim.people(corp.id, "vesta") + ctx.sim.people(corp.id, "ceres") + 4);
    const profile = await ctx.app.inject({ method: "GET", url: `/api/corporations/${corp.id}` });
    expect(profile.json().population).toBe(ctx.sim.population(corp.id));
    expect(profile.json().residents.map((row: { bodyId: string; count: number }) => ({ bodyId: row.bodyId, count: row.count }))).toEqual([
      { bodyId: "ceres", count: 3 },
      { bodyId: "vesta", count: 10 },
    ]);
  });

  it("draws biotech per person and cuts output without dropping condition", async () => {
    const ctx = await boot();
    const both = await register(ctx, "Short Both");
    const bio = await register(ctx, "Short Biotech");
    const elec = await register(ctx, "Short Electronics");
    const full = await register(ctx, "Stocked Colony");
    const dry = await register(ctx, "No Air");
    const stamp = ctx.sim.simTime;
    const plant = (id: string, corpId: string, bodyId: string) => {
      ctx.sim.db
        .prepare(
          "INSERT INTO facilities (id, body_id, owner_corp_id, kind, name, capacity, active, ask_price, condition, created_sim_time) VALUES (?, ?, ?, 'mine_metal', 'Pit', 10, 1, NULL, 1, ?)",
        )
        .run(id, bodyId, corpId, stamp);
    };
    plant("fac_both", both.id, "vesta");
    plant("fac_bio", bio.id, "ceres");
    plant("fac_elec", elec.id, "psyche");
    plant("fac_full", full.id, "pallas");
    plant("fac_dry", dry.id, "deimos");
    stockAt(ctx, both.id, "vesta", { life_support: 5, machinery_parts: 1 });
    stockAt(ctx, bio.id, "ceres", { life_support: 5, electronics: 1, machinery_parts: 1 });
    stockAt(ctx, elec.id, "psyche", { life_support: 5, biotech: 1, machinery_parts: 1 });
    stockAt(ctx, full.id, "pallas", { life_support: 5, electronics: 1, biotech: 1, machinery_parts: 1 });
    stockAt(ctx, dry.id, "deimos", { electronics: 1, biotech: 1 });
    ctx.sim.advance(86400);
    const condition = (id: string) => (ctx.sim.db.prepare("SELECT condition FROM facilities WHERE id = ?").get(id) as { condition: number }).condition;
    const people = WORKERS.mine_metal ?? 0;
    expect(heldTons(ctx, "Short Both", "vesta", "life_support")).toBeCloseTo(5 - people * LIFE_PER_PERSON_DAY, 4);
    expect(heldTons(ctx, "Short Biotech", "ceres", "electronics")).toBeCloseTo(1 - people * ELEC_PER_PERSON_DAY, 4);
    expect(heldTons(ctx, "Short Electronics", "psyche", "biotech")).toBeCloseTo(1 - people * BIOTECH_PER_PERSON_DAY, 4);
    expect(heldTons(ctx, "Stocked Colony", "pallas", "biotech")).toBeCloseTo(1 - people * BIOTECH_PER_PERSON_DAY, 4);
    expect(heldTons(ctx, "Short Both", "vesta", "metal_ore")).toBeCloseTo(10 * depositOf("vesta", "metal_ore") * outputEfficiency(0, 0), 4);
    expect(heldTons(ctx, "Short Biotech", "ceres", "metal_ore")).toBeCloseTo(10 * depositOf("ceres", "metal_ore") * outputEfficiency(1, 0), 4);
    expect(heldTons(ctx, "Short Electronics", "psyche", "metal_ore")).toBeCloseTo(10 * depositOf("psyche", "metal_ore") * outputEfficiency(0, 1), 4);
    expect(heldTons(ctx, "Stocked Colony", "pallas", "metal_ore")).toBeCloseTo(10 * depositOf("pallas", "metal_ore") * outputEfficiency(1, 1), 4);
    for (const id of ["fac_both", "fac_bio", "fac_elec", "fac_full"]) expect(condition(id)).toBeCloseTo(1, 6);
    expect(condition("fac_dry")).toBeCloseTo(1 - CONDITION_DROP_PER_DAY, 4);
    expect(heldTons(ctx, "No Air", "deimos", "electronics")).toBeCloseTo(1 - people * ELEC_PER_PERSON_DAY, 4);
    expect(heldTons(ctx, "No Air", "deimos", "biotech")).toBeCloseTo(1 - people * BIOTECH_PER_PERSON_DAY, 4);
  });

  it("bills in-transit crews to home, last body, or Earth and does not draw biotech from the hold", async () => {
    const ctx = await boot();
    const based = await register(ctx, "Home Port");
    const rover = await register(ctx, "No Port");
    const stamp = ctx.sim.simTime;
    const flight = (fromBodyId: string) =>
      JSON.stringify({
        toBodyId: "mars",
        fromBodyId,
        departAt: stamp - 100,
        arriveAt: stamp + 1e9,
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
    insertCity(ctx, "fac_home_city", based.id, "ceres", 100, 1);
    stockAt(ctx, based.id, "ceres", { life_support: 5, electronics: 1, biotech: 1, machinery_parts: 1 });
    ctx.sim.db
      .prepare(
        "INSERT INTO ships (id, owner_corp_id, name, class, state, body_id, dry_mass_tons, isp_s, tank_tons, tank_capacity, cargo_capacity, crew, ask_price, flight_json, created_sim_time) VALUES ('ship_home', ?, 'Comet', 'tug', 'in_transit', 'moon', 28, 900, 0, 90, 12, 5, NULL, ?, ?)",
      )
      .run(based.id, flight("moon"), stamp);
    ctx.sim.db
      .prepare(
        "INSERT INTO containers (id, kind, body_id, owner_corp_id, capacity_tons, warehouse_id, lease_id, ship_id) VALUES ('box_home', 'hold', 'moon', ?, 12, NULL, NULL, 'ship_home')",
      )
      .run(based.id);
    for (const [commodity, qty] of Object.entries({ life_support: 1, electronics: 1, machinery_parts: 1, biotech: 1 })) {
      ctx.sim.db.prepare("INSERT INTO lots (id, container_id, commodity, tons, reserved_tons) VALUES (?, 'box_home', ?, ?, 0)").run(`lot_home_${commodity}`, commodity, qty);
    }
    ctx.sim.db
      .prepare(
        "INSERT INTO ships (id, owner_corp_id, name, class, state, body_id, dry_mass_tons, isp_s, tank_tons, tank_capacity, cargo_capacity, crew, ask_price, flight_json, created_sim_time) VALUES ('ship_last', ?, 'Last', 'tug', 'in_transit', 'ceres', 28, 900, 0, 90, 12, 5, NULL, ?, ?)",
      )
      .run(rover.id, flight("ceres"), stamp);
    ctx.sim.db
      .prepare(
        "INSERT INTO ships (id, owner_corp_id, name, class, state, body_id, dry_mass_tons, isp_s, tank_tons, tank_capacity, cargo_capacity, crew, ask_price, flight_json, created_sim_time) VALUES ('ship_lost', ?, 'Lost', 'tug', 'in_transit', 'not-a-body', 28, 900, 0, 90, 12, 4, NULL, NULL, ?)",
      )
      .run(rover.id, stamp);
    const lunaId = (ctx.sim.db.prepare("SELECT id FROM corporations WHERE name = 'Luna Compact'").get() as { id: string }).id;
    const terraId = (ctx.sim.db.prepare("SELECT id FROM corporations WHERE name = 'Terra Directorate'").get() as { id: string }).id;
    settleMintConditions(ctx);
    const lunaBoard = (await ctx.app.inject({ method: "GET", url: "/api/leaderboard" })).json() as Array<{
      id: string;
      payrollPerDay: number;
      payrollBodies: Array<{ bodyId: string; perDay: number }>;
    }>;
    const lunaPay = lunaBoard.find((row) => row.id === lunaId)?.payrollPerDay ?? 0;
    const terraEarthPay = lunaBoard.find((row) => row.id === terraId)?.payrollBodies.find((place) => place.bodyId === "earth")?.perDay ?? 0;
    const moonMint = forecastWorkerMint(ctx, 86400, "moon");
    const earthMint = forecastWorkerMint(ctx, 86400, "earth");
    const ceresMint = forecastWorkerMint(ctx, 86400, "ceres");
    const moonBefore = purseOf(ctx, "moon").credits;
    const ceresBefore = purseOf(ctx, "ceres").credits;
    const earthBefore = purseOf(ctx, "earth").credits;
    ctx.sim.advance(86400);
    const homePop = 105;
    const crewRate = payrollPerPersonDay(0);
    const taxCeres = taxFromPurse(ceresBefore, purseOf(ctx, "ceres").credits, crewRate * 5 + crewRate * 5 + ceresMint);
    const taxMoon = taxFromPurse(moonBefore, purseOf(ctx, "moon").credits, 1020 + dailySiteFee("city") + lunaPay + moonMint);
    const taxEarth = taxFromPurse(earthBefore, purseOf(ctx, "earth").credits, 1695 + 6 * dailySiteFee("city") + terraEarthPay + crewRate * 4 + earthMint);
    expect(ctx.sim.population(based.id)).toBe(homePop);
    expect(ctx.sim.people(based.id, "ceres")).toBe(100);
    expect(taxCeres).toBeGreaterThanOrEqual(0);
    expect(taxMoon).toBeGreaterThanOrEqual(0);
    expect(taxEarth).toBeGreaterThanOrEqual(0);
    const hold = (commodity: string) =>
      (
        ctx.sim.db.prepare("SELECT COALESCE(SUM(tons), 0) AS n FROM lots WHERE container_id = 'box_home' AND commodity = ?").get(commodity) as {
          n: number;
        }
      ).n;
    expect(hold("biotech")).toBeCloseTo(1, 6);
    expect(hold("life_support")).toBeCloseTo(1 - 5 * LIFE_PER_PERSON_DAY, 6);
    expect(hold("electronics")).toBeCloseTo(1 - 5 * ELEC_PER_PERSON_DAY, 6);
  });

  it("pays scaled payroll into the local purse and repays unpaid payroll like site fees", async () => {
    const ctx = await boot();
    const payer = await register(ctx, "Payroll Payer");
    const startup = await register(ctx, "Hundred Hands");
    insertCity(ctx, "fac_hundred", startup.id, "vesta", 100, 1);
    stockAt(ctx, startup.id, "vesta", { life_support: 5, electronics: 1, biotech: 1, machinery_parts: 1 });
    const creditsBefore = (ctx.sim.db.prepare("SELECT credits FROM corporations WHERE id = ?").get(startup.id) as { credits: number }).credits;
    const purseBefore = purseOf(ctx, "vesta").credits;
    settleMintConditions(ctx);
    const minted = forecastWorkerMint(ctx, 86400);
    const vestaMint = forecastWorkerMint(ctx, 86400, "vesta");
    const supplyBefore = worldMoney(ctx).combined;
    ctx.sim.advance(86400);
    const startupRow = worldMoney(ctx).rows.find((row) => row.id === startup.id);
    const tax = (startupRow?.credits ?? 0) - creditsBefore;
    const startupProfile = await ctx.app.inject({ method: "GET", url: `/api/corporations/${startup.id}` });
    expect(startupProfile.json().payrollPerDay).toBe(0);
    expect(startupProfile.json().residentCount).toBe(100);
    expect(startupRow?.credits).toBeCloseTo(creditsBefore + tax, 3);
    expect(startupRow?.unpaid_fees).toBeCloseTo(0, 4);
    expect(purseOf(ctx, "vesta").credits - purseBefore).toBeCloseTo(vestaMint - tax, 3);
    expect(worldMoney(ctx).combined).toBeCloseTo(supplyBefore + minted, 3);

    const poor = await register(ctx, "Two Debts");
    const stamp = ctx.sim.simTime;
    ctx.sim.db
      .prepare(
        "INSERT INTO sites (id, body_id, owner_corp_id, facility_id, mine_right, ask_price, claim_job_id, created_sim_time) VALUES ('site_ceres_pay', 'ceres', ?, NULL, NULL, NULL, NULL, ?)",
      )
      .run(poor.id, stamp);
    ctx.sim.db
      .prepare(
        "INSERT INTO facilities (id, body_id, owner_corp_id, kind, name, capacity, active, ask_price, condition, created_sim_time) VALUES ('fac_poor_pit', 'deimos', ?, 'mine_metal', 'Pit', 10, 1, NULL, 1, ?)",
      )
      .run(poor.id, stamp);
    stockAt(ctx, poor.id, "deimos", { life_support: 5, electronics: 1, biotech: 1, machinery_parts: 1 });
    ctx.sim.db.prepare("UPDATE corporations SET credits = 0, reserved_credits = 0, unpaid_fees = 0 WHERE id = ?").run(poor.id);
    const ceresPurse = purseOf(ctx, "ceres").credits;
    const deimosPurse = purseOf(ctx, "deimos").credits;
    const mintedAgain = forecastWorkerMint(ctx, 86400);
    const owedBefore = worldMoney(ctx).combined;
    const aligned = Math.ceil(ctx.sim.simTime / 86400) * 86400;
    ctx.sim.simTime = aligned;
    ctx.sim.db.prepare("UPDATE clock SET sim_time = ? WHERE id = 1").run(aligned);
    const culture = (ctx.sim.db.prepare("SELECT culture FROM corporations WHERE id = ?").get(poor.id) as { culture: number }).culture;
    ctx.sim.advance(86400);
    const workers = WORKERS.mine_metal ?? 0;
    const payroll = payrollPerPersonDay(workers) * workers * (culture >= 50 ? 1 - ((culture - 50) / 50) * 0.2 : 1 + ((50 - culture) / 50) * 0.4);
    const poorMid = worldMoney(ctx).rows.find((row) => row.id === poor.id);
    expect(poorMid?.credits).toBeCloseTo(-(25 + payroll), 3);
    expect(poorMid?.unpaid_fees).toBeCloseTo(25 + payroll, 3);
    const deimosMint = workers * EXCHANGE_MINT_PER_WORKER_DAY;
    expect(purseOf(ctx, "ceres").credits).toBeCloseTo(ceresPurse, 4);
    expect(purseOf(ctx, "deimos").credits).toBeCloseTo(deimosPurse + deimosMint, 4);
    const owed = ctx.sim.db.prepare("SELECT body_id, amount FROM unpaid_by_body WHERE corp_id = ? ORDER BY body_id").all(poor.id) as Array<{
      body_id: string;
      amount: number;
    }>;
    expect(owed.map((row) => row.body_id)).toEqual(["ceres", "deimos"]);
    expect(owed[0]?.amount).toBeCloseTo(25, 4);
    expect(owed[1]?.amount).toBeCloseTo(payroll, 4);
    expect(worldMoney(ctx).combined).toBeCloseTo(owedBefore - 25 - payroll + mintedAgain, 3);

    const offer = await ctx.app.inject({
      method: "POST",
      url: "/api/offers",
      headers: auth(payer.token),
      payload: { toCorpId: poor.id, bodyId: "ceres", creditsOffered: 25 },
    });
    expect(offer.statusCode, offer.body).toBe(200);
    const accepted = await ctx.app.inject({
      method: "POST",
      url: `/api/offers/${offer.json().id}/accept`,
      headers: auth(poor.token),
      payload: {},
    });
    expect(accepted.statusCode, accepted.body).toBe(200);
    const cleared = worldMoney(ctx).rows.find((row) => row.id === poor.id);
    expect(cleared?.unpaid_fees).toBeCloseTo(payroll, 3);
    expect(cleared?.credits).toBeCloseTo(-payroll, 3);
    expect(purseOf(ctx, "ceres").credits).toBeCloseTo(ceresPurse + 25, 3);
    expect(purseOf(ctx, "deimos").credits).toBeCloseTo(deimosPurse + deimosMint, 4);
    const left = ctx.sim.db.prepare("SELECT body_id, amount FROM unpaid_by_body WHERE corp_id = ?").all(poor.id) as Array<{
      body_id: string;
      amount: number;
    }>;
    expect(left).toEqual([{ body_id: "deimos", amount: expect.any(Number) }]);
    expect(left[0]?.amount).toBeCloseTo(payroll, 4);

    const events = ctx.sim.db
      .prepare("SELECT type, message FROM events WHERE corp_id = ? AND type = 'payroll' ORDER BY id ASC")
      .all(poor.id) as Array<{ type: string; message: string }>;
    expect(events.length).toBeGreaterThan(0);
    expect(events[0]?.message).toMatch(/unpaid payroll/i);
    expect(events.every((row) => row.type === "payroll")).toBe(true);
  });

  it("draws city upkeep from stock and does not post standing buys", async () => {
    const ctx = await boot();
    const hungry = await register(ctx, "Hungry City");
    insertCity(ctx, "fac_hungry", hungry.id, "vesta", CITY_RESIDENT_CAPACITY, 1);
    stockAt(ctx, hungry.id, "vesta", { life_support: 5, electronics: 1, biotech: 1, machinery_parts: 5 });
    const reservedBefore = (ctx.sim.db.prepare("SELECT reserved_credits FROM corporations WHERE id = ?").get(hungry.id) as { reserved_credits: number }).reserved_credits;
    ctx.sim.advance(86400);
    const standing = ctx.sim.db.prepare("SELECT COUNT(*) AS n FROM standing_orders WHERE corp_id = ?").get(hungry.id) as { n: number };
    const orders = ctx.sim.db.prepare("SELECT COUNT(*) AS n FROM orders WHERE corp_id = ?").get(hungry.id) as { n: number };
    const reserved = (ctx.sim.db.prepare("SELECT reserved_credits FROM corporations WHERE id = ?").get(hungry.id) as { reserved_credits: number }).reserved_credits;
    expect(standing.n).toBe(0);
    expect(orders.n).toBe(0);
    expect(reserved).toBeCloseTo(reservedBefore, 6);
    expect(heldTons(ctx, "Hungry City", "vesta", "life_support")).toBeLessThan(5);
    expect(heldTons(ctx, "Hungry City", "vesta", "biotech")).toBeLessThan(1);
    expect(heldTons(ctx, "Hungry City", "vesta", "electronics")).toBeLessThan(1);

    const worn = await register(ctx, "Worn City");
    insertCity(ctx, "fac_worn", worn.id, "psyche", CITY_RESIDENT_CAPACITY, 1);
    ctx.sim.db
      .prepare(
        "INSERT INTO facilities (id, body_id, owner_corp_id, kind, name, capacity, active, ask_price, condition, created_sim_time) VALUES ('fac_worn_mine', 'psyche', ?, 'mine_metal', 'Pit', 10, 1, NULL, 1, ?)",
      )
      .run(worn.id, ctx.sim.simTime);
    stockAt(ctx, worn.id, "psyche", { life_support: 20, electronics: 2, machinery_parts: 5 });
    ctx.sim.advance(86400);
    const condition = (id: string) => (ctx.sim.db.prepare("SELECT condition FROM facilities WHERE id = ?").get(id) as { condition: number }).condition;
    expect(condition("fac_worn")).toBeCloseTo(1, 6);
    expect(condition("fac_worn_mine")).toBeCloseTo(1, 6);
    expect(heldTons(ctx, "Worn City", "psyche", "electronics")).toBeLessThan(2);
    expect(heldTons(ctx, "Worn City", "psyche", "biotech")).toBe(0);

    const healing = await register(ctx, "Healing City");
    insertCity(ctx, "fac_heal", healing.id, "pallas", CITY_RESIDENT_CAPACITY, 0.4);
    stockAt(ctx, healing.id, "pallas", { life_support: 20, electronics: 2, biotech: 2, machinery_parts: 5 });
    ctx.sim.advance(6 * 3600);
    expect(condition("fac_heal")).toBeCloseTo(0.4 + CONDITION_RECOVER_PER_DAY * 0.25, 5);
    expect(ctx.sim.residentCount(healing.id, "pallas")).toBe(cityResidentCount(CITY_RESIDENT_CAPACITY, 0.4));
  });
});

describe("output floor", () => {
  function conditionOf(ctx: AppContext, id: string): number {
    return (ctx.sim.db.prepare("SELECT condition FROM facilities WHERE id = ?").get(id) as { condition: number }).condition;
  }

  function plant(
    ctx: AppContext,
    id: string,
    corpId: string,
    bodyId: string,
    kind: string,
    capacity: number,
    condition: number,
  ): void {
    ctx.sim.db
      .prepare(
        "INSERT INTO facilities (id, body_id, owner_corp_id, kind, name, capacity, active, ask_price, condition, created_sim_time) VALUES (?, ?, ?, ?, ?, ?, 1, NULL, ?, ?)",
      )
      .run(id, bodyId, corpId, kind, id, capacity, condition, ctx.sim.simTime);
  }

  it("floors a worn plant at 25% of capacity and leaves a healthy plant unchanged", async () => {
    expect(OUTPUT_FLOOR).toBe(0.25);
    expect(outputFactor(0.25, outputEfficiency(0, 0))).toBe(0.25);
    expect(outputFactor(0.25, 0.85)).toBe(0.25);
    expect(outputFactor(1, 1)).toBe(1);
    expect(outputFactor(1, 1.25)).toBe(1.25);
    expect(outputFactor(0.5, 0.85)).toBeCloseTo(0.425, 8);
    expect(outputFactor(0.1, 1)).toBe(0.25);

    const ctx = await boot();
    const days = 0.25;
    const wornMine = await register(ctx, "Worn Pit");
    const wornRefinery = await register(ctx, "Worn Mill");
    const healthyMine = await register(ctx, "Healthy Pit");
    const healthyRefinery = await register(ctx, "Healthy Mill");
    const shortInput = await register(ctx, "Short Ore");
    const mid = await register(ctx, "Mid Pit");
    const hab = await register(ctx, "Floor Hab");

    plant(ctx, "fac_floor_mine", wornMine.id, "ceres", "mine_metal", 10, OUTPUT_FLOOR);
    plant(ctx, "fac_floor_refinery", wornRefinery.id, "psyche", "refinery_metals", 8, OUTPUT_FLOOR);
    plant(ctx, "fac_healthy_mine", healthyMine.id, "vesta", "mine_metal", 10, 1);
    plant(ctx, "fac_healthy_refinery", healthyRefinery.id, "pallas", "refinery_metals", 8, 1);
    plant(ctx, "fac_short_ore", shortInput.id, "eros", "refinery_metals", 8, OUTPUT_FLOOR);
    plant(ctx, "fac_mid_mine", mid.id, "deimos", "mine_metal", 10, 0.5);
    insertCity(ctx, "fac_floor_hab", hab.id, "ganymede", CITY_RESIDENT_CAPACITY, OUTPUT_FLOOR);

    stockAt(ctx, wornMine.id, "ceres", {});
    stockAt(ctx, wornRefinery.id, "psyche", { metal_ore: 20 });
    stockAt(ctx, healthyMine.id, "vesta", { life_support: 5, machinery_parts: 1, electronics: 1, biotech: 1 });
    stockAt(ctx, healthyRefinery.id, "pallas", { metal_ore: 20, life_support: 5, machinery_parts: 1, electronics: 1, biotech: 1 });
    stockAt(ctx, shortInput.id, "eros", { metal_ore: 0.4 });
    stockAt(ctx, mid.id, "deimos", { life_support: 1, machinery_parts: PARTS_PER_FACILITY_DAY * days });
    stockAt(ctx, hab.id, "ganymede", {});

    ctx.sim.advance(6 * 3600);

    const wornFactor = outputFactor(OUTPUT_FLOOR, outputEfficiency(0, 0));
    expect(wornFactor).toBe(OUTPUT_FLOOR);
    expect(conditionOf(ctx, "fac_floor_mine")).toBeCloseTo(OUTPUT_FLOOR, 6);
    expect(conditionOf(ctx, "fac_floor_refinery")).toBeCloseTo(OUTPUT_FLOOR, 6);
    expect(conditionOf(ctx, "fac_healthy_mine")).toBeCloseTo(1, 6);
    expect(conditionOf(ctx, "fac_healthy_refinery")).toBeCloseTo(1, 6);
    expect(conditionOf(ctx, "fac_mid_mine")).toBeCloseTo(0.5, 6);
    expect(conditionOf(ctx, "fac_floor_hab")).toBeCloseTo(OUTPUT_FLOOR, 6);
    expect(ctx.sim.residentCount(hab.id, "ganymede")).toBe(cityResidentCount(CITY_RESIDENT_CAPACITY, OUTPUT_FLOOR));

    const ceresRich = depositOf("ceres", "metal_ore");
    const vestaRich = depositOf("vesta", "metal_ore");
    const deimosRich = depositOf("deimos", "metal_ore");
    expect(heldTons(ctx, "Worn Pit", "ceres", "metal_ore")).toBeCloseTo(10 * ceresRich * OUTPUT_FLOOR * days, 4);
    expect(heldTons(ctx, "Worn Pit", "ceres", "metal_ore")).not.toBeCloseTo(10 * ceresRich * OUTPUT_FLOOR * outputEfficiency(0, 0) * days, 4);
    expect(heldTons(ctx, "Worn Mill", "psyche", "refined_metals")).toBeCloseTo(8 * OUTPUT_FLOOR * days, 4);
    expect(heldTons(ctx, "Worn Mill", "psyche", "metal_ore")).toBeCloseTo(20 - 8 * OUTPUT_FLOOR * days * 2, 4);
    expect(heldTons(ctx, "Healthy Pit", "vesta", "metal_ore")).toBeCloseTo(10 * vestaRich * outputFactor(1, 1) * days, 4);
    expect(heldTons(ctx, "Healthy Mill", "pallas", "refined_metals")).toBeCloseTo(8 * days, 4);
    expect(heldTons(ctx, "Healthy Mill", "pallas", "metal_ore")).toBeCloseTo(20 - 8 * days * 2, 4);
    expect(heldTons(ctx, "Short Ore", "eros", "refined_metals")).toBeCloseTo(0.2, 4);
    expect(heldTons(ctx, "Short Ore", "eros", "metal_ore")).toBeCloseTo(0, 4);
    expect(heldTons(ctx, "Mid Pit", "deimos", "metal_ore")).toBeCloseTo(10 * deimosRich * outputFactor(0.5, outputEfficiency(0, 0)) * days, 4);

    const mineDetail = await ctx.app.inject({ method: "GET", url: "/api/facilities/fac_floor_mine" });
    expect(mineDetail.json().nominalTonnesPerDay).toBeCloseTo(10 * ceresRich * OUTPUT_FLOOR, 4);
    expect(mineDetail.json().productionNote).toMatch(/max\(0\.25, condition × efficiency\)/);
    expect(mineDetail.json().productionNote).toMatch(/richness/);
    const refineryDetail = await ctx.app.inject({ method: "GET", url: "/api/facilities/fac_healthy_refinery" });
    expect(refineryDetail.json().productionNote).toMatch(/max\(0\.25, condition × efficiency\)/);
    expect(refineryDetail.json().productionNote).toMatch(/inputs and free storage/i);
    const cityDetail = await ctx.app.inject({ method: "GET", url: "/api/facilities/fac_floor_hab" });
    expect(cityDetail.json().productionNote).toMatch(/does not produce a commodity/i);
    expect(cityDetail.json().productionNote).not.toMatch(/max\(0\.25/);
    expect(cityDetail.json().nominalTonnesPerDay).toBeNull();

    const rules = await ctx.app.inject({ method: "GET", url: "/api/world/recipes" });
    const efficiency = rules.json().population.efficiency;
    expect(efficiency.outputFloor).toBe(0.25);
    expect(efficiency.outputFormula).toBe("max(outputFloor, condition * efficiency)");
    expect(efficiency.formula).toContain("electronicsFulfillment");
    expect(efficiency.note).toMatch(/outputFloor/);
    expect(efficiency.note).toMatch(/does not use outputFloor/);
    expect(rules.json().condition.note).toMatch(/Condition and upkeep/);
    expect(rules.json().depositsNote).toMatch(/outputFloor/);
    const bodies = await ctx.app.inject({ method: "GET", url: "/api/world/bodies" });
    const ceres = bodies.json().find((body: { id: string }) => body.id === "ceres");
    expect(ceres.depositNote).toMatch(/max\(0\.25, condition × efficiency\)/);
    const schema = await ctx.app.inject({ method: "GET", url: "/api/schema" });
    const recipes = schema.json().routes.find((route: { path: string }) => route.path === "/api/world/recipes");
    expect(recipes.exampleResponse.population.efficiency.outputFloor).toBe(OUTPUT_FLOOR);
    const play = await ctx.app.inject({ method: "GET", url: "/play.md" });
    expect(play.body).toMatch(/population\.efficiency\.outputFloor/);
    expect(play.body).toMatch(/max\(0\.25, condition × efficiency\)/);
  });
});

describe("city amenity", () => {
  function conditionOf(ctx: AppContext, id: string): number {
    return (ctx.sim.db.prepare("SELECT condition FROM facilities WHERE id = ?").get(id) as { condition: number }).condition;
  }

  function purseDelta(before: number, days: number, residentBase: number, sites: number): number {
    return exchangeMintCredits(0, days, before, sites, residentBase);
  }

  it("holds or recovers on life support and parts alone, and mints at 25%", async () => {
    const ctx = await boot();
    expect(CITY_AMENITY_MIN).toBe(0.25);
    expect(cityAmenityScale(0)).toBe(0.25);
    expect(cityAmenityScale(1)).toBe(1);
    expect(cityAmenityScale(0.5)).toBeCloseTo(0.625, 8);
    const rules = await ctx.app.inject({ method: "GET", url: "/api/world/recipes" });
    expect(rules.json().population.cities.amenityMin).toBe(0.25);
    expect(rules.json().population.cities.note).toMatch(/Population/);
    expect(rules.json().condition.note).toMatch(/Condition and upkeep/);
    const playAmenity = await ctx.app.inject({ method: "GET", url: "/play.md" });
    expect(playAmenity.body).toMatch(/amenityMin/);
    expect(playAmenity.body).toMatch(/Cities use that gate/);
    const schema = await ctx.app.inject({ method: "GET", url: "/api/schema" });
    const recipes = schema.json().routes.find((route: { path: string }) => route.path === "/api/world/recipes");
    expect(recipes.exampleResponse.population.cities.amenityMin).toBe(CITY_AMENITY_MIN);

    const days = 0.25;
    const bare = await register(ctx, "Bare Hab");
    const recovering = await register(ctx, "Mending Hab");
    const supplied = await register(ctx, "Supplied Hab");
    const jeweled = await register(ctx, "Jeweled Hab");
    insertCity(ctx, "fac_bare_a", bare.id, "ganymede", CITY_RESIDENT_CAPACITY, 1);
    insertCity(ctx, "fac_bare_b", bare.id, "ganymede", CITY_RESIDENT_CAPACITY, 1);
    insertCity(ctx, "fac_mend", recovering.id, "ceres", CITY_RESIDENT_CAPACITY, 0.8);
    insertCity(ctx, "fac_supplied", supplied.id, "pallas", CITY_RESIDENT_CAPACITY, 0.4);
    insertCity(ctx, "fac_jeweled", jeweled.id, "vesta", CITY_RESIDENT_CAPACITY, 0.4);
    const pile = { life_support: 20, machinery_parts: 5 };
    stockAt(ctx, bare.id, "ganymede", pile);
    stockAt(ctx, recovering.id, "ceres", pile);
    stockAt(ctx, supplied.id, "pallas", { ...pile, electronics: 2, biotech: 2 });
    const jewelResidents = cityResidentCount(CITY_RESIDENT_CAPACITY, 0.4);
    stockAt(ctx, jeweled.id, "vesta", { ...pile, electronics: 2, biotech: 2, luxury_goods: jewelResidents * LUXURY_PER_RESIDENT_DAY * days });

    const short = await register(ctx, "Short Pit");
    const fed = await register(ctx, "Fed Pit");
    ctx.sim.db
      .prepare(
        "INSERT INTO facilities (id, body_id, owner_corp_id, kind, name, capacity, active, ask_price, condition, created_sim_time) VALUES ('fac_short_pit', 'psyche', ?, 'mine_metal', 'Short Pit', 10, 1, NULL, 1, ?)",
      )
      .run(short.id, ctx.sim.simTime);
    ctx.sim.db
      .prepare(
        "INSERT INTO facilities (id, body_id, owner_corp_id, kind, name, capacity, active, ask_price, condition, created_sim_time) VALUES ('fac_fed_pit', 'eros', ?, 'mine_metal', 'Fed Pit', 10, 1, NULL, 1, ?)",
      )
      .run(fed.id, ctx.sim.simTime);
    stockAt(ctx, short.id, "psyche", { life_support: 5, machinery_parts: 2 });
    stockAt(ctx, fed.id, "eros", { life_support: 5, machinery_parts: 2, electronics: 1, biotech: 1 });

    const bareBefore = purseOf(ctx, "ganymede").credits;
    const mendBefore = purseOf(ctx, "ceres").credits;
    const suppliedBefore = purseOf(ctx, "pallas").credits;
    const jewelBefore = purseOf(ctx, "vesta").credits;
    const ordersBefore = (ctx.sim.db.prepare("SELECT COUNT(*) AS n FROM orders WHERE corp_id = ?").get(bare.id) as { n: number }).n;
    ctx.sim.advance(6 * 3600);

    expect(conditionOf(ctx, "fac_bare_a")).toBeCloseTo(1, 6);
    expect(conditionOf(ctx, "fac_bare_b")).toBeCloseTo(1, 6);
    expect(conditionOf(ctx, "fac_mend")).toBeCloseTo(0.8 + CONDITION_RECOVER_PER_DAY * days, 5);
    expect(conditionOf(ctx, "fac_mend")).toBeGreaterThan(0.8);
    expect(conditionOf(ctx, "fac_supplied")).toBeCloseTo(0.4 + CONDITION_RECOVER_PER_DAY * days, 5);
    expect(conditionOf(ctx, "fac_jeweled")).toBeCloseTo(0.4 + cityRecoveryPerDay(1) * days, 5);
    expect(heldTons(ctx, "Bare Hab", "ganymede", "biotech")).toBe(0);
    expect(heldTons(ctx, "Bare Hab", "ganymede", "electronics")).toBe(0);
    expect(heldTons(ctx, "Bare Hab", "ganymede", "life_support")).toBeLessThan(20);
    expect(heldTons(ctx, "Mending Hab", "ceres", "biotech")).toBe(0);
    expect(heldTons(ctx, "Supplied Hab", "pallas", "biotech")).toBeLessThan(2);
    expect(heldTons(ctx, "Supplied Hab", "pallas", "electronics")).toBeLessThan(2);
    expect(heldTons(ctx, "Jeweled Hab", "vesta", "luxury_goods")).toBeCloseTo(0, 5);

    const bareBase = 2000 * CITY_AMENITY_MIN;
    const mendBase = 800 * CITY_AMENITY_MIN;
    const suppliedBase = 400 * residentMintScale(0);
    const jewelBase = 400 * residentMintScale(1);
    expect(purseOf(ctx, "ganymede").credits - bareBefore).toBeCloseTo(
      purseDelta(bareBefore, days, bareBase, siteCapsFor("ganymede").sites),
      4,
    );
    expect(purseOf(ctx, "ceres").credits - mendBefore).toBeCloseTo(
      purseDelta(mendBefore, days, mendBase, siteCapsFor("ceres").sites),
      4,
    );
    expect(purseOf(ctx, "pallas").credits - suppliedBefore).toBeCloseTo(
      purseDelta(suppliedBefore, days, suppliedBase, siteCapsFor("pallas").sites),
      4,
    );
    expect(purseOf(ctx, "vesta").credits - jewelBefore).toBeCloseTo(
      purseDelta(jewelBefore, days, jewelBase, siteCapsFor("vesta").sites),
      4,
    );
    expect(bareBase).toBeCloseTo(2000 * 0.25, 8);
    expect(jewelBase).toBeCloseTo(400 * 1.25, 8);

    const standing = ctx.sim.db.prepare("SELECT COUNT(*) AS n FROM standing_orders WHERE corp_id = ?").get(bare.id) as { n: number };
    const orders = ctx.sim.db.prepare("SELECT COUNT(*) AS n FROM orders WHERE corp_id = ?").get(bare.id) as { n: number };
    expect(standing.n).toBe(0);
    expect(orders.n).toBe(ordersBefore);
    const events = (await ctx.app.inject({ method: "GET", url: "/api/me/events?since=0", headers: auth(bare.token) })).json().events as Array<{
      type: string;
      message: string;
    }>;
    const amenityNotes = events.filter((event) => event.type === "shortage" && event.message.includes("City amenities"));
    expect(amenityNotes.map((event) => event.message).sort()).toEqual([
      "Bare Hab is short on biotech at Ganymede. City amenities are unmet, so the resident mint is reduced. Stock biotech in local storage.",
      "Bare Hab is short on electronics at Ganymede. City amenities are unmet, so the resident mint is reduced. Stock electronics in local storage.",
    ]);
    expect(amenityNotes.every((event) => !event.message.includes("condition is falling"))).toBe(true);

    expect(conditionOf(ctx, "fac_short_pit")).toBeCloseTo(1, 6);
    expect(conditionOf(ctx, "fac_fed_pit")).toBeCloseTo(1, 6);
    expect(heldTons(ctx, "Short Pit", "psyche", "metal_ore")).toBeCloseTo(10 * depositOf("psyche", "metal_ore") * outputEfficiency(0, 0) * days, 4);
    expect(heldTons(ctx, "Fed Pit", "eros", "metal_ore")).toBeCloseTo(10 * depositOf("eros", "metal_ore") * outputEfficiency(1, 1) * days, 4);
  });
});

describe("city tax", () => {
  function mintCap(bodyId: string): number {
    return EXCHANGE_MINT_PURSE_CAP_PER_SITE * siteCapsFor(bodyId).sites;
  }

  function setPurse(ctx: AppContext, bodyId: string, credits: number): void {
    ctx.sim.db.prepare("UPDATE body_purses SET credits = ?, reserved_credits = 0 WHERE body_id = ?").run(credits, bodyId);
  }

  it("does not bill residents and does not let them change the per-person rate", async () => {
    const ctx = await boot();
    const corp = await register(ctx, "Payroll Census");
    const stamp = ctx.sim.simTime;
    ctx.sim.db
      .prepare(
        "INSERT INTO facilities (id, body_id, owner_corp_id, kind, name, capacity, active, ask_price, condition, created_sim_time) VALUES ('fac_tax_pit', 'vesta', ?, 'mine_metal', 'Pit', 10, 1, NULL, 1, ?)",
      )
      .run(corp.id, stamp);
    const workers = WORKERS.mine_metal ?? 0;
    const rate = payrollPerPersonDay(workers);
    const before = await ctx.app.inject({ method: "GET", url: `/api/corporations/${corp.id}` });
    expect(before.statusCode, before.body).toBe(200);
    expect(before.json().payrollPerPersonDay).toBeCloseTo(rate, 6);
    expect(before.json().payrollPerDay).toBeCloseTo(rate * workers, 4);
    expect(before.json().population).toBe(workers);

    insertCity(ctx, "fac_tax_hab", corp.id, "vesta", CITY_RESIDENT_CAPACITY, 1);
    stockAt(ctx, corp.id, "vesta", { life_support: 20, machinery_parts: 5, electronics: 2, biotech: 2 });
    const after = await ctx.app.inject({ method: "GET", url: `/api/corporations/${corp.id}` });
    expect(after.json().population).toBe(workers + 1000);
    expect(after.json().residentCount).toBe(1000);
    expect(after.json().payrollPerPersonDay).toBeCloseTo(rate, 6);
    expect(after.json().payrollPerPersonDay).toBe(before.json().payrollPerPersonDay);
    const covered = Math.min(workers, 1000);
    const billed = workers - covered * LABOR_POOL_PAYROLL_RELIEF;
    expect(after.json().payrollPerDay).toBeCloseTo(rate * billed, 4);
    expect(after.json().payrollPerDay).toBeLessThan(before.json().payrollPerDay as number);
    const place = after.json().payrollBodies.find((row: { bodyId: string }) => row.bodyId === "vesta");
    expect(place.people).toBe(workers);
    expect(place.residents).toBe(1000);
    expect(place.laborPoolCovered).toBe(covered);
    expect(place.perDay).toBeCloseTo(rate * billed, 4);
    expect(place.perDay).toBeLessThan(rate * (workers + 1000));

    const briefing = await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(corp.token) });
    expect(briefing.json().corp.payrollPerPersonDay).toBeCloseTo(rate, 6);
    expect(briefing.json().corp.payrollPerDay).toBeCloseTo(rate * billed, 4);
  });

  it("pays 2000 cr/day for a supplied city of 1000 and 500 at amenity 0", async () => {
    expect(CITY_TAX_PER_RESIDENT_DAY).toBe(2);
    expect(CITY_TAX_PURSE_FLOOR).toBe(0.25);
    expect(cityTaxPerDay(1000, 1)).toBe(2000);
    expect(cityTaxPerDay(1000, 0)).toBe(500);
    expect(cityAmenityScale(0)).toBe(0.25);
    expect(cityAmenityScale(1)).toBe(1);

    const ctx = await boot();
    const rules = await ctx.app.inject({ method: "GET", url: "/api/world/recipes" });
    expect(rules.json().population.cities.taxPerResidentDay).toBe(2);
    expect(rules.json().population.cities.taxPurseFloor).toBe(0.25);
    expect(rules.json().population.cities.note).toMatch(/Population/);
    expect(rules.json().population.payroll.note).toMatch(/Population/);
    expect(rules.json().population.payroll.formula).toContain("workerCount");
    const schema = await ctx.app.inject({ method: "GET", url: "/api/schema" });
    const recipes = schema.json().routes.find((route: { path: string }) => route.path === "/api/world/recipes");
    expect(recipes.exampleResponse.population.cities.taxPerResidentDay).toBe(CITY_TAX_PER_RESIDENT_DAY);
    expect(recipes.exampleResponse.population.cities.taxPurseFloor).toBe(CITY_TAX_PURSE_FLOOR);
    const play = await ctx.app.inject({ method: "GET", url: "/play.md" });
    expect(play.body).toMatch(/taxPerResidentDay/);
    expect(play.body).toMatch(/2,000/);
    expect(play.body).toMatch(/Residents are not billed/);

    const supplied = await register(ctx, "Supplied Tax");
    const bare = await register(ctx, "Bare Tax");
    insertCity(ctx, "fac_supplied_tax", supplied.id, "vesta", CITY_RESIDENT_CAPACITY, 1);
    insertCity(ctx, "fac_bare_tax", bare.id, "ceres", CITY_RESIDENT_CAPACITY, 1);
    stockAt(ctx, supplied.id, "vesta", { life_support: 20, machinery_parts: 5, electronics: 2, biotech: 2 });
    stockAt(ctx, bare.id, "ceres", { life_support: 20, machinery_parts: 5 });
    setPurse(ctx, "vesta", mintCap("vesta") * 0.5);
    setPurse(ctx, "ceres", mintCap("ceres") * 0.5);
    expect(cityTaxPurseScale(mintCap("vesta") * 0.5, mintCap("vesta"))).toBe(1);

    const suppliedCard = await ctx.app.inject({ method: "GET", url: "/api/facilities/fac_supplied_tax" });
    expect(suppliedCard.json().residents).toBe(1000);
    expect(suppliedCard.json().amenity).toBeCloseTo(1, 6);
    expect(suppliedCard.json().taxPerDay).toBeCloseTo(2000, 4);
    expect(suppliedCard.json().productionNote).toMatch(/not on the payroll/);
    expect(suppliedCard.json().productionNote).toMatch(/taxPerDay/);
    const bareCard = await ctx.app.inject({ method: "GET", url: "/api/facilities/fac_bare_tax" });
    expect(bareCard.json().amenity).toBeCloseTo(0, 6);
    expect(bareCard.json().taxPerDay).toBeCloseTo(500, 4);

    const brief = await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(supplied.token) });
    expect(brief.json().corp.payrollPerDay).toBe(0);
    expect(brief.json().corp.cityTaxPerDay).toBeCloseTo(2000, 4);
    expect(brief.json().corp.residents[0].cities[0].taxPerDay).toBeCloseTo(2000, 4);
    const profile = await ctx.app.inject({ method: "GET", url: `/api/corporations/${supplied.id}` });
    expect(profile.json().cityTaxPerDay).toBeCloseTo(2000, 4);
    expect(profile.json().residents[0].cities[0].taxPerDay).toBeCloseTo(2000, 4);
    const snap = await ctx.app.inject({ method: "GET", url: "/api/world/snapshot" });
    expect(snap.json().facilities.find((row: { id: string }) => row.id === "fac_supplied_tax").taxPerDay).toBeCloseTo(2000, 4);

    const suppliedCredits = corpRow(ctx, supplied.id).credits;
    const bareCredits = corpRow(ctx, bare.id).credits;
    const aligned = Math.ceil(ctx.sim.simTime / 86400) * 86400;
    ctx.sim.simTime = aligned;
    ctx.sim.db.prepare("UPDATE clock SET sim_time = ? WHERE id = 1").run(aligned);
    ctx.sim.advance(86400);
    expect(corpRow(ctx, supplied.id).credits).toBeCloseTo(suppliedCredits + 2000, 2);
    expect(corpRow(ctx, bare.id).credits).toBeCloseTo(bareCredits + 500, 2);
    expect(cityTaxEventCount(ctx)).toBe(0);
    const briefAfter = await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(supplied.token) });
    expect(briefAfter.json().corp.cityTaxPerDay).toBeCloseTo(2000, 4);
  });

  it("scales the tax to 40% at 10% of the cap and pays nothing from an empty purse", async () => {
    const sampleCap = 40_000;
    expect(cityTaxPurseScale(sampleCap * 0.1, sampleCap)).toBeCloseTo(0.4, 8);
    expect(cityTaxPurseScale(0, sampleCap)).toBe(0);
    expect(cityTaxPurseScale(sampleCap * 0.25, sampleCap)).toBe(1);
    expect(cityTaxPurseScale(sampleCap, sampleCap)).toBe(1);

    const ctx = await boot();
    const scaled = await register(ctx, "Scaled Tax");
    const empty = await register(ctx, "Empty Tax");
    insertCity(ctx, "fac_scaled_tax", scaled.id, "vesta", CITY_RESIDENT_CAPACITY, 1);
    insertCity(ctx, "fac_empty_tax", empty.id, "psyche", CITY_RESIDENT_CAPACITY, 1);
    const pile = { life_support: 20, machinery_parts: 5, electronics: 2, biotech: 2 };
    stockAt(ctx, scaled.id, "vesta", pile);
    stockAt(ctx, empty.id, "psyche", pile);
    setPurse(ctx, "vesta", mintCap("vesta") * 0.1);
    setPurse(ctx, "psyche", 0);

    const scaledCard = await ctx.app.inject({ method: "GET", url: "/api/facilities/fac_scaled_tax" });
    expect(scaledCard.json().taxPerDay).toBeCloseTo(800, 4);
    const emptyCard = await ctx.app.inject({ method: "GET", url: "/api/facilities/fac_empty_tax" });
    expect(emptyCard.json().taxPerDay).toBe(0);

    const scaledCredits = corpRow(ctx, scaled.id).credits;
    const emptyCredits = corpRow(ctx, empty.id).credits;
    ctx.sim.advance(6 * 3600);
    expect(corpRow(ctx, scaled.id).credits).toBeCloseTo(scaledCredits + 200, 2);
    expect(corpRow(ctx, empty.id).credits).toBeCloseTo(emptyCredits, 2);
    expect(purseOf(ctx, "vesta").credits).toBeGreaterThanOrEqual(0);
    expect(purseOf(ctx, "psyche").credits).toBeGreaterThanOrEqual(0);
    expect(cityTaxEventCount(ctx)).toBe(0);

    const clamped = await register(ctx, "Clamped Tax");
    for (let i = 0; i < 6; i++) insertCity(ctx, `fac_clamp_${i}`, clamped.id, "bennu", CITY_RESIDENT_CAPACITY, 1);
    stockAt(ctx, clamped.id, "bennu", pile);
    setPurse(ctx, "bennu", 100);
    const clampedCredits = corpRow(ctx, clamped.id).credits;
    ctx.sim.advance(6 * 3600);
    expect(corpRow(ctx, clamped.id).credits).toBeCloseTo(clampedCredits + 100, 2);
    expect(purseOf(ctx, "bennu").credits).toBeGreaterThanOrEqual(0);
    expect(cityTaxEventCount(ctx)).toBe(0);
  });
});

describe("facility maintenance and legacy condition", () => {
  function plant(ctx: AppContext, id: string, corpId: string, bodyId: string, condition = 1): void {
    ctx.sim.db
      .prepare(
        "INSERT INTO facilities (id, body_id, owner_corp_id, kind, name, capacity, active, ask_price, condition, created_sim_time) VALUES (?, ?, ?, 'mine_metal', ?, 10, 1, NULL, ?, ?)",
      )
      .run(id, bodyId, corpId, id, condition, ctx.sim.simTime);
  }

  function conditionOf(ctx: AppContext, id: string): number {
    return (ctx.sim.db.prepare("SELECT condition FROM facilities WHERE id = ?").get(id) as { condition: number }).condition;
  }

  it("drops condition to the floor when machinery_parts run out, even with full life support", async () => {
    const ctx = await boot();
    const corp = await register(ctx, "Bare Gears");
    plant(ctx, "fac_dry_a", corp.id, "vesta");
    plant(ctx, "fac_dry_b", corp.id, "vesta");
    stockAt(ctx, corp.id, "vesta", { life_support: 20, electronics: 2, biotech: 2 });
    ctx.sim.advance(10 * 86400);
    expect(conditionOf(ctx, "fac_dry_a")).toBeCloseTo(CONDITION_FLOOR, 6);
    expect(conditionOf(ctx, "fac_dry_b")).toBeCloseTo(CONDITION_FLOOR, 6);
    expect(heldTons(ctx, "Bare Gears", "vesta", "life_support")).toBeLessThan(20);
    expect(heldTons(ctx, "Bare Gears", "vesta", "life_support")).toBeGreaterThan(1);
    const events = (await ctx.app.inject({ method: "GET", url: "/api/me/events?since=0", headers: auth(corp.token) })).json().events as Array<{
      type: string;
      message: string;
    }>;
    expect(events.some((event) => event.type === "shortage" && event.message.includes("machinery_parts") && event.message.includes("Vesta"))).toBe(true);
    expect(events.some((event) => event.type === "shortage" && event.message.includes("life_support"))).toBe(false);
  });

  it("holds condition when routine upkeep is met and no spare machinery_parts remain", async () => {
    const ctx = await boot();
    const corp = await register(ctx, "Exact Upkeep");
    plant(ctx, "fac_hold", corp.id, "ceres", 0.45);
    const stepParts = PARTS_PER_FACILITY_DAY * 0.25;
    stockAt(ctx, corp.id, "ceres", { life_support: 5, electronics: 1, biotech: 1, machinery_parts: stepParts });
    const boxId = `box_${corp.id}_ceres`;
    const lotId = `lot_${boxId}_machinery_parts`;
    const refill = () => {
      const existing = ctx.sim.db.prepare("SELECT id FROM lots WHERE id = ?").get(lotId);
      if (existing) ctx.sim.db.prepare("UPDATE lots SET tons = ?, reserved_tons = 0 WHERE id = ?").run(stepParts, lotId);
      else ctx.sim.db.prepare("INSERT INTO lots (id, container_id, commodity, tons, reserved_tons) VALUES (?, ?, 'machinery_parts', ?, 0)").run(lotId, boxId, stepParts);
    };
    for (let step = 0; step < 4; step++) {
      if (step > 0) refill();
      ctx.sim.advance(6 * 3600);
      expect(conditionOf(ctx, "fac_hold")).toBeCloseTo(0.45, 6);
      expect(heldTons(ctx, "Exact Upkeep", "ceres", "machinery_parts")).toBeCloseTo(0, 6);
    }
    ctx.sim.advance(86400);
    expect(conditionOf(ctx, "fac_hold")).toBeCloseTo(0.45 - CONDITION_DROP_PER_DAY, 4);
  });

  it("spends spare machinery_parts to recover, in proportion, and stops at full condition", async () => {
    const ctx = await boot();
    const partial = await register(ctx, "Half Repair");
    plant(ctx, "fac_half", partial.id, "pallas", 0.4);
    const halfRepair = FACILITY_REPAIR_PARTS_PER_DAY * 0.25 * 0.5;
    stockAt(ctx, partial.id, "pallas", {
      life_support: 5,
      electronics: 1,
      biotech: 1,
      machinery_parts: PARTS_PER_FACILITY_DAY * 0.25 + halfRepair,
    });
    ctx.sim.advance(6 * 3600);
    expect(conditionOf(ctx, "fac_half")).toBeCloseTo(0.4 + CONDITION_RECOVER_PER_DAY * 0.25 * 0.5, 6);
    expect(heldTons(ctx, "Half Repair", "pallas", "machinery_parts")).toBeCloseTo(0, 6);

    const full = await register(ctx, "Full Repair");
    plant(ctx, "fac_full_repair", full.id, "psyche", 0.4);
    stockAt(ctx, full.id, "psyche", {
      life_support: 5,
      electronics: 1,
      biotech: 1,
      machinery_parts: PARTS_PER_FACILITY_DAY + FACILITY_REPAIR_PARTS_PER_DAY,
    });
    ctx.sim.advance(86400);
    expect(conditionOf(ctx, "fac_full_repair")).toBeCloseTo(0.4 + CONDITION_RECOVER_PER_DAY, 6);
    expect(heldTons(ctx, "Full Repair", "psyche", "machinery_parts")).toBeCloseTo(0, 6);

    const topped = await register(ctx, "Topped Yard");
    plant(ctx, "fac_top", topped.id, "deimos", 0.98);
    stockAt(ctx, topped.id, "deimos", { life_support: 10, electronics: 1, biotech: 1, machinery_parts: 2 });
    ctx.sim.advance(2 * 86400);
    expect(conditionOf(ctx, "fac_top")).toBeCloseTo(1, 6);
    const stepDays = 0.25;
    const steps = 2 / stepDays;
    const repairingSteps = Math.ceil((1 - 0.98) / (CONDITION_RECOVER_PER_DAY * stepDays) - 1e-9);
    const repairDraw =
      repairingSteps * (FACILITY_REPAIR_PARTS_PER_DAY + PARTS_PER_FACILITY_DAY) * stepDays +
      (steps - repairingSteps) * PARTS_PER_FACILITY_DAY * stepDays;
    expect(heldTons(ctx, "Topped Yard", "deimos", "machinery_parts")).toBeCloseTo(2 - repairDraw, 4);
    const before = heldTons(ctx, "Topped Yard", "deimos", "machinery_parts");
    ctx.sim.advance(86400);
    expect(conditionOf(ctx, "fac_top")).toBeCloseTo(1, 6);
    expect(heldTons(ctx, "Topped Yard", "deimos", "machinery_parts")).toBeCloseTo(before - PARTS_PER_FACILITY_DAY, 4);
  });

  it("seeds Terra at 0.45 and Luna and Mars at 0.50, and builds new plants at 1", async () => {
    const ctx = await boot();
    const rows = ctx.sim.db.prepare("SELECT body_id, condition FROM facilities").all() as Array<{ body_id: string; condition: number }>;
    const earth = rows.filter((row) => row.body_id === "earth");
    const moon = rows.filter((row) => row.body_id === "moon");
    const mars = rows.filter((row) => row.body_id === "mars");
    expect(earth.length).toBeGreaterThan(0);
    expect(moon.length).toBeGreaterThan(0);
    expect(mars.length).toBeGreaterThan(0);
    for (const row of earth) expect(row.condition).toBeCloseTo(LEGACY_FACILITY_CONDITION["Terra Directorate"] ?? 0, 6);
    for (const row of moon) expect(row.condition).toBeCloseTo(LEGACY_FACILITY_CONDITION["Luna Compact"] ?? 0, 6);
    for (const row of mars) expect(row.condition).toBeCloseTo(LEGACY_FACILITY_CONDITION["Mars Authority"] ?? 0, 6);

    const builder = await register(ctx, "Fresh Plant");
    stockAt(ctx, builder.id, "vesta", {
      refined_metals: 40,
      machinery_parts: 20,
      life_support: 10,
      electronics: 1,
      biotech: 1,
    });
    const job = await ctx.app.inject({
      method: "POST",
      url: "/api/construction",
      headers: auth(builder.token),
      payload: { bodyId: "vesta", recipe: "refinery_propellant", name: "New Still" },
    });
    expect(job.statusCode, job.body).toBe(200);
    ctx.sim.advance(4 * 86400);
    const built = ctx.sim.db.prepare("SELECT id, condition FROM facilities WHERE name = 'New Still'").get() as { id: string; condition: number };
    expect(built.condition).toBeCloseTo(1, 6);
    const detail = await ctx.app.inject({ method: "GET", url: `/api/facilities/${built.id}` });
    expect(detail.json().condition).toBeCloseTo(1, 6);
    expect(detail.json().nominalTonnesPerDay).toBeCloseTo(8, 4);
  });
});

describe("seeded cislunar hoppers", () => {
  function round6(n: number): number {
    return Math.round(n * 1e6) / 1e6;
  }

  it("places full hoppers at Earth and the Moon and quotes a 20 t load", async () => {
    const ctx = await boot();
    const list = await ctx.app.inject({ method: "GET", url: "/api/ships" });
    expect(list.statusCode).toBe(200);
    const ships = list.json().ships as Array<{
      id: string;
      name: string;
      class: string;
      ownerName: string;
      status: string;
      bodyId: string;
      condition: number;
      tankTons: number;
      tankCapacity: number;
      cargoCapacity: number;
      askPrice: number | null;
      forSale: { askPrice: number } | null;
    }>;
    const hoppers = ships.filter((ship) => ship.class === "hopper");
    expect(hoppers.map((ship) => ship.name).sort()).toEqual([...SEEDED_HOPPERS.map((row) => row.name)].sort());
    for (const row of SEEDED_HOPPERS) {
      const ship = hoppers.find((candidate) => candidate.name === row.name);
      expect(ship, row.name).toBeTruthy();
      expect(ship!.ownerName).toBe(row.corp);
      expect(ship!.bodyId).toBe(row.bodyId);
      expect(ship!.status).toBe("orbiting");
      expect(ship!.askPrice).toBeNull();
      expect(ship!.forSale).toBeNull();
      expect(ship!.condition).toBeCloseTo(LEGACY_SHIP_CONDITION[row.corp] ?? 0, 6);
      expect(ship!.tankCapacity).toBe(SHIP_CLASSES.hopper!.tank);
      expect(ship!.tankTons).toBeCloseTo(SHIP_CLASSES.hopper!.tank, 6);
      expect(ship!.cargoCapacity).toBe(SHIP_CLASSES.hopper!.cargo);
      const stored = ctx.sim.db
        .prepare("SELECT class, state, body_id, ask_price, condition, tank_tons, tank_capacity FROM ships WHERE name = ?")
        .get(row.name) as {
        class: string;
        state: string;
        body_id: string;
        ask_price: number | null;
        condition: number;
        tank_tons: number;
        tank_capacity: number;
      };
      expect(stored.class).toBe("hopper");
      expect(stored.state).toBe("orbiting");
      expect(stored.body_id).toBe(row.bodyId);
      expect(stored.ask_price).toBeNull();
      expect(stored.condition).toBeCloseTo(LEGACY_SHIP_CONDITION[row.corp] ?? 0, 6);
      expect(stored.tank_tons).toBeCloseTo(stored.tank_capacity, 6);
    }
    expect(ships.some((ship) => ship.ownerName === "Mars Authority" && ship.class === "hopper")).toBe(false);
    expect(ships.filter((ship) => ship.ownerName === "Mars Authority").map((ship) => ship.class).sort()).toEqual(["hauler", "tug"]);

    const terra = await legacyToken(ctx, "Terra Directorate");
    const luna = await legacyToken(ctx, "Luna Compact");
    const kourou = hoppers.find((ship) => ship.name === "Kourou Hopper")!;
    const shackleton = hoppers.find((ship) => ship.name === "Shackleton Hopper")!;

    const loadCargo = async (token: string, shipId: string) => {
      const loaded = await ctx.app.inject({
        method: "POST",
        url: `/api/ships/${shipId}/load`,
        headers: auth(token),
        payload: { commodity: "refined_metals", tons: 20 },
      });
      expect(loaded.statusCode, loaded.body).toBe(200);
    };
    const quoteLeg = async (token: string, shipId: string, to: string) => {
      const res = await ctx.app.inject({
        method: "GET",
        url: `/api/ships/${shipId}/quote?to=${encodeURIComponent(to)}&preference=min_delta_v`,
        headers: auth(token),
      });
      expect(res.statusCode, res.body).toBe(200);
      return res.json() as {
        fromBodyId: string;
        toBodyId: string;
        condition: number;
        cargoTons: number;
        tankTons: number;
        tankCapacity: number;
        feasible: boolean;
        selected: {
          kind: string;
          propellantBurn: number;
          tankAfter: number;
          shortfall: number;
          feasible: boolean;
          tofSeconds: number;
          departIso: string;
          arriveIso: string;
          deltaV: number;
          arrivalConditionWithParts: number;
          arrivalConditionWithoutParts: number;
        };
        options: Array<{ kind: string; propellantBurn: number; tofSeconds: number; feasible: boolean; tankAfter: number; deltaV: number }>;
      };
    };
    type Quote = Awaited<ReturnType<typeof quoteLeg>>;
    const expectCargoQuote = (body: Quote, condition: number) => {
      expect(body.cargoTons).toBeCloseTo(20, 6);
      expect(body.condition).toBeCloseTo(condition, 6);
      expect(body.tankTons).toBeCloseTo(SHIP_CLASSES.hopper!.tank, 6);
      expect(body.tankCapacity).toBe(SHIP_CLASSES.hopper!.tank);
      expect(body.selected.kind).toBe("min_delta_v");
      expect(body.selected.propellantBurn).toBeGreaterThan(0);
      expect(body.selected.tofSeconds).toBeGreaterThan(0);
    };
    const expectFits = (body: Quote, condition: number) => {
      expectCargoQuote(body, condition);
      expect(body.selected.feasible).toBe(true);
      expect(body.feasible).toBe(true);
      expect(body.selected.shortfall).toBe(0);
      expect(body.selected.propellantBurn).toBeLessThanOrEqual(body.tankTons);
      expect(body.selected.tankAfter).toBeGreaterThan(0);
      const isp = effectiveIsp(SHIP_CLASSES.hopper!.isp, condition);
      const wet = propellantForLoadedTank(SHIP_CLASSES.hopper!.dry + body.cargoTons, body.tankTons, body.selected.deltaV, isp);
      expect(wet.feasible).toBe(true);
      expect(body.selected.propellantBurn).toBeCloseTo(wet.propellantTons, 4);
      expect(body.selected.tankAfter).toBeCloseTo(wet.tankAfter, 4);
      expect(body.selected.tofSeconds).toBeLessThan(30 * 86400);
    };

    await loadCargo(terra, kourou.id);
    const earthMoon = await quoteLeg(terra, kourou.id, "moon");
    const earthL5 = await quoteLeg(terra, kourou.id, "earth_l5");
    expectFits(earthMoon, LEGACY_SHIP_CONDITION["Terra Directorate"] ?? 0);
    expectFits(earthL5, LEGACY_SHIP_CONDITION["Terra Directorate"] ?? 0);

    await loadCargo(luna, shackleton.id);
    const moonEarth = await quoteLeg(luna, shackleton.id, "earth");
    expectFits(moonEarth, LEGACY_SHIP_CONDITION["Luna Compact"] ?? 0);
    const moonL5 = await quoteLeg(luna, shackleton.id, "earth_l5");
    expectCargoQuote(moonL5, LEGACY_SHIP_CONDITION["Luna Compact"] ?? 0);
    expect(moonL5.selected.feasible).toBe(true);
    expect(moonL5.selected.shortfall).toBe(0);
    expect(moonL5.selected.propellantBurn).toBeLessThanOrEqual(moonL5.tankTons);
    expect(moonL5.selected.tankAfter).toBeGreaterThan(0);

    const coastDays = moonL5.selected.tofSeconds / 86400;
    const coast = projectTransitArrival({
      condition: moonL5.condition,
      days: coastDays,
      crew: SHIP_CLASSES.hopper!.crew,
      lifeSupportTons: 10,
      machineryPartsTons: PARTS_PER_SHIP_DAY * coastDays + SHIP_TRANSIT_WEAR_PER_DAY * coastDays * SHIP_REPAIR_PARTS_PER_CONDITION + 1,
    });
    expect(coast.withParts).toBeCloseTo(moonL5.condition, 6);
    expect(coast.withoutParts).toBeCloseTo(moonL5.condition - SHIP_TRANSIT_WEAR_PER_DAY * coastDays, 6);

    const park = (condition: number) => {
      ctx.sim.db
        .prepare("UPDATE ships SET body_id = 'earth_l5', tank_tons = ?, condition = ?, state = 'orbiting', flight_json = NULL WHERE id = ?")
        .run(moonL5.selected.tankAfter, condition, shackleton.id);
      ctx.sim.db.prepare("UPDATE containers SET body_id = 'earth_l5' WHERE ship_id = ? AND kind = 'hold'").run(shackleton.id);
    };
    park(coast.withoutParts);
    const wornReturn = await quoteLeg(luna, shackleton.id, "moon");
    expect(wornReturn.cargoTons).toBeCloseTo(20, 6);
    expect(wornReturn.condition).toBeCloseTo(coast.withoutParts, 6);
    expect(wornReturn.tankTons).toBeCloseTo(moonL5.selected.tankAfter, 4);
    expect(wornReturn.selected.feasible).toBe(true);
    expect(wornReturn.selected.propellantBurn).toBeLessThanOrEqual(moonL5.selected.tankAfter);
    park(coast.withParts);
    const heldReturn = await quoteLeg(luna, shackleton.id, "moon");
    expect(heldReturn.condition).toBeCloseTo(moonL5.condition, 6);
    expect(heldReturn.selected.feasible).toBe(true);
    expect(heldReturn.selected.propellantBurn).toBeLessThanOrEqual(moonL5.selected.tankAfter);
    expect(heldReturn.selected.propellantBurn).toBeLessThan(wornReturn.selected.propellantBurn);

    const feesOf = (name: string) =>
      (
        ctx.sim.db.prepare("SELECT f.kind AS kind FROM facilities f JOIN corporations c ON c.id = f.owner_corp_id WHERE c.name = ?").all(name) as Array<{
          kind: string;
        }>
      ).reduce((sum, row) => sum + dailySiteFee(row.kind), 0);
    const board = (await ctx.app.inject({ method: "GET", url: "/api/leaderboard" })).json() as Array<{
      name: string;
      credits: number;
      population: number;
      payrollPerDay: number;
      payrollBodies: Array<{ bodyId: string; people: number; laborPoolCovered: number; perDay: number }>;
    }>;
    const runwayChange = (name: string, crew: number) => {
      const corp = board.find((row) => row.name === name);
      if (!corp) throw new Error(name);
      const fees = feesOf(name);
      const nowDays = corp.credits / (corp.payrollPerDay + fees);
      const workers = (
        ctx.sim.db
          .prepare("SELECT f.kind AS kind FROM facilities f JOIN corporations c ON c.id = f.owner_corp_id WHERE c.name = ? AND f.active = 1")
          .all(name) as Array<{ kind: string }>
      ).reduce((sum, row) => sum + (WORKERS[row.kind] ?? 20), 0);
      const rate = payrollPerPersonDay(workers);
      const oldPay = round6(corp.payrollPerDay - crew * rate);
      const oldDays = corp.credits / (oldPay + fees);
      expect(nowDays).toBeGreaterThan(90);
      return nowDays - oldDays;
    };
    expect(runwayChange("Terra Directorate", SHIP_CLASSES.hopper!.crew)).toBeLessThan(0);
    expect(runwayChange("Luna Compact", SHIP_CLASSES.hopper!.crew)).toBeLessThan(0);
    expect(runwayChange("Mars Authority", 0)).toBe(0);
  });
});

describe("ship condition, transit wear, and port repair", () => {
  function shipCondition(ctx: AppContext, id: string): number {
    return (ctx.sim.db.prepare("SELECT condition FROM ships WHERE id = ?").get(id) as { condition: number }).condition;
  }

  function parkHull(ctx: AppContext, corpId: string, id: string, bodyId: string, condition: number, tank = 160): void {
    const spec = SHIP_CLASSES.hauler!;
    ctx.sim.db
      .prepare(
        "INSERT INTO ships (id, owner_corp_id, name, class, state, body_id, dry_mass_tons, isp_s, tank_tons, tank_capacity, cargo_capacity, crew, ask_price, flight_json, condition, created_sim_time) VALUES (?, ?, ?, 'hauler', 'orbiting', ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?)",
      )
      .run(id, corpId, id, bodyId, spec.dry, spec.isp, tank, spec.tank, spec.cargo, spec.crew, condition, ctx.sim.simTime);
    ctx.sim.db
      .prepare("INSERT INTO containers (id, kind, body_id, owner_corp_id, capacity_tons, warehouse_id, lease_id, ship_id) VALUES (?, 'hold', ?, ?, ?, NULL, NULL, ?)")
      .run(`box_${id}`, bodyId, corpId, spec.cargo, id);
  }

  function flyHull(ctx: AppContext, corpId: string, id: string, condition: number, goods: Record<string, number>): void {
    const spec = SHIP_CLASSES.tug!;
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
        "INSERT INTO ships (id, owner_corp_id, name, class, state, body_id, dry_mass_tons, isp_s, tank_tons, tank_capacity, cargo_capacity, crew, ask_price, flight_json, condition, created_sim_time) VALUES (?, ?, ?, 'tug', 'in_transit', 'vesta', ?, ?, 0, ?, ?, ?, NULL, ?, ?, ?)",
      )
      .run(id, corpId, id, spec.dry, spec.isp, spec.tank, spec.cargo, spec.crew, flight, condition, ctx.sim.simTime);
    ctx.sim.db
      .prepare("INSERT INTO containers (id, kind, body_id, owner_corp_id, capacity_tons, warehouse_id, lease_id, ship_id) VALUES (?, 'hold', 'vesta', ?, ?, NULL, NULL, ?)")
      .run(`box_${id}`, corpId, spec.cargo, id);
    for (const [commodity, qty] of Object.entries(goods)) {
      if (qty <= 0) continue;
      ctx.sim.db
        .prepare("INSERT INTO lots (id, container_id, commodity, tons, reserved_tons) VALUES (?, ?, ?, ?, 0)")
        .run(`lot_${id}_${commodity}`, `box_${id}`, commodity, qty);
    }
  }

  it("starts built ships at 1 and seeds Terra at 0.50 and Luna and Mars at 0.55", async () => {
    const ctx = await boot();
    const rows = ctx.sim.db
      .prepare(
        "SELECT corporations.name AS owner, ships.condition AS condition FROM ships JOIN corporations ON corporations.id = ships.owner_corp_id",
      )
      .all() as Array<{ owner: string; condition: number }>;
    const terra = rows.filter((row) => row.owner === "Terra Directorate");
    const luna = rows.filter((row) => row.owner === "Luna Compact");
    const mars = rows.filter((row) => row.owner === "Mars Authority");
    expect(terra.length).toBeGreaterThan(0);
    expect(luna.length).toBeGreaterThan(0);
    expect(mars.length).toBeGreaterThan(0);
    for (const row of terra) expect(row.condition).toBeCloseTo(LEGACY_SHIP_CONDITION["Terra Directorate"] ?? 0, 6);
    for (const row of luna) expect(row.condition).toBeCloseTo(0.55, 6);
    for (const row of mars) expect(row.condition).toBeCloseTo(0.55, 6);

    const list = await ctx.app.inject({ method: "GET", url: "/api/ships" });
    const runner = list.json().ships.find((row: { name: string }) => row.name === "Directorate Runner");
    const tanker = list.json().ships.find((row: { name: string }) => row.name === "Compact Tanker");
    const tug = list.json().ships.find((row: { name: string }) => row.name === "Tharsis Tug");
    expect(runner.condition).toBeCloseTo(0.5, 6);
    expect(tanker.condition).toBeCloseTo(0.55, 6);
    expect(tug.condition).toBeCloseTo(0.55, 6);
    const snap = await ctx.app.inject({ method: "GET", url: "/api/world/snapshot" });
    expect(snap.json().ships.find((row: { id: string }) => row.id === runner.id).condition).toBeCloseTo(0.5, 6);
    const terraId = (ctx.sim.db.prepare("SELECT id FROM corporations WHERE name = 'Terra Directorate'").get() as { id: string }).id;
    const profile = await ctx.app.inject({ method: "GET", url: `/api/corporations/${terraId}` });
    expect(profile.json().ships.find((row: { name: string }) => row.name === "Directorate Runner").condition).toBeCloseTo(0.5, 6);
    const earth = profile.json().locations.find((row: { bodyId: string | null }) => row.bodyId === "earth");
    expect(earth.ships.find((row: { name: string }) => row.name === "Directorate Runner").condition).toBeCloseTo(0.5, 6);

    const rules = await ctx.app.inject({ method: "GET", url: "/api/world/recipes" });
    expect(rules.json().shipCondition).toMatchObject({
      floor: SHIP_CONDITION_FLOOR,
      dropPerDayAtZeroUpkeep: SHIP_CONDITION_DROP_PER_DAY,
      transitWearPerDay: SHIP_TRANSIT_WEAR_PER_DAY,
      recoveryPerDay: SHIP_RECOVER_PER_DAY,
      shipyardRecoveryPerDay: SHIP_RECOVER_PER_DAY * SHIPYARD_REPAIR_FACTOR,
      repairPartsTonnesPerDay: SHIP_REPAIR_PARTS_PER_DAY,
      shipyardRepairPartsTonnesPerDay: SHIP_REPAIR_PARTS_PER_DAY * SHIPYARD_REPAIR_FACTOR,
      repairPartsTonnesPerCondition: SHIP_REPAIR_PARTS_PER_CONDITION,
      legacySeed: [
        { owner: "Terra Directorate", condition: 0.5 },
        { owner: "Luna Compact", condition: 0.55 },
        { owner: "Mars Authority", condition: 0.55 },
      ],
    });
    expect(rules.json().shipCondition.note).toMatch(/Condition and upkeep/);
    expect(rules.json().shipCondition.note).toMatch(/Fly/);
    expect(rules.json().condition.repairThreshold).toBe(0.5);
    expect(rules.json().shipCondition.ispConditionBase).toBe(SHIP_ISP_CONDITION_BASE);
    expect(rules.json().shipCondition.accelConditionBase).toBe(SHIP_ACCEL_CONDITION_BASE);
    expect(rules.json().shipCondition.ispFactor).toBe("0.85 + 0.15 * condition");
    expect(rules.json().shipCondition.accelFactor).toBe("0.8 + 0.2 * condition");
    expect(rules.json().shipCondition.effectiveIsp).toBe("shipClass.isp * (0.85 + 0.15 * condition)");
    expect(rules.json().shipCondition.effectiveAccel).toBe("shipClass.accel * (0.8 + 0.2 * condition)");
    expect(rules.json().shipClasses.hauler.accel).toBe(SHIP_CLASSES.hauler?.accel);
    const schema = await ctx.app.inject({ method: "GET", url: "/api/schema" });
    const recipes = schema.json().routes.find((route: { path: string }) => route.path === "/api/world/recipes");
    expect(recipes.exampleResponse.shipCondition.floor).toBe(0.25);
    expect(recipes.exampleResponse.shipCondition.transitWearPerDay).toBe(0.001);
    expect(recipes.exampleResponse.shipCondition.repairPartsTonnesPerCondition).toBe(1.5);
    expect(recipes.exampleResponse.shipCondition.ispConditionBase).toBe(SHIP_ISP_CONDITION_BASE);
    expect(recipes.exampleResponse.shipCondition.accelConditionBase).toBe(SHIP_ACCEL_CONDITION_BASE);
    expect(recipes.exampleResponse.shipCondition.effectiveIsp).toBe("shipClass.isp * (0.85 + 0.15 * condition)");
    expect(recipes.exampleResponse.shipCondition.effectiveAccel).toBe("shipClass.accel * (0.8 + 0.2 * condition)");
    expect(recipes.exampleResponse.shipCondition.transitTime).toBe("lambertTimeOfFlight / (0.8 + 0.2 * condition)");
    expect(SHIP_REPAIR_PARTS_PER_DAY).toBeCloseTo(0.075, 6);
    expect(SHIP_REPAIR_PARTS_PER_DAY / SHIP_RECOVER_PER_DAY).toBeCloseTo(SHIP_REPAIR_PARTS_PER_CONDITION, 6);

    const builder = await register(ctx, "Fresh Hull");
    const kourou = ctx.sim.db.prepare("SELECT id FROM facilities WHERE name = 'Kourou Yard'").get() as { id: string };
    stockAt(ctx, builder.id, "earth", { refined_metals: 20, machinery_parts: 10, life_support: 5, electronics: 1, biotech: 1 });
    const job = await ctx.app.inject({
      method: "POST",
      url: "/api/construction",
      headers: auth(builder.token),
      payload: { bodyId: "earth", recipe: "skiff", yardId: kourou.id, name: "Fresh Skiff" },
    });
    expect(job.statusCode, job.body).toBe(200);
    ctx.sim.advance(BUILD.skiff!.days * 86400);
    const built = ctx.sim.db.prepare("SELECT id, condition FROM ships WHERE name = 'Fresh Skiff'").get() as { id: string; condition: number };
    expect(built.condition).toBeCloseTo(1, 6);
    const detail = await ctx.app.inject({ method: "GET", url: `/api/ships/${built.id}` });
    expect(detail.json().condition).toBeCloseTo(1, 6);
  });

  it("wears in transit every day, faster when the hold is short, and stops at the floor", async () => {
    const ctx = await boot();
    const corp = await register(ctx, "Coast Wear");
    const days = 10;
    flyHull(ctx, corp.id, "ship_full", 1, { life_support: 1, electronics: 1, machinery_parts: 1 });
    flyHull(ctx, corp.id, "ship_parts", 1, { life_support: 1, electronics: 1 });
    flyHull(ctx, corp.id, "ship_life", 1, { electronics: 1, machinery_parts: 1 });
    flyHull(ctx, corp.id, "ship_elec", 1, { life_support: 1, machinery_parts: 1 });
    flyHull(ctx, corp.id, "ship_floor", 0.3, {});
    ctx.sim.advance(days * 86400);
    const natural = SHIP_TRANSIT_WEAR_PER_DAY * days;
    const neglected = natural + SHIP_CONDITION_DROP_PER_DAY * days;
    expect(shipCondition(ctx, "ship_full")).toBeCloseTo(1 - natural, 4);
    expect(shipCondition(ctx, "ship_elec")).toBeCloseTo(1 - natural, 4);
    expect(shipCondition(ctx, "ship_parts")).toBeCloseTo(1 - neglected, 4);
    expect(shipCondition(ctx, "ship_life")).toBeCloseTo(1 - neglected, 4);
    expect(shipCondition(ctx, "ship_floor")).toBeCloseTo(SHIP_CONDITION_FLOOR, 6);
    const partsLeft = (
      ctx.sim.db.prepare("SELECT COALESCE(SUM(tons), 0) AS n FROM lots WHERE container_id = 'box_ship_full' AND commodity = 'machinery_parts'").get() as {
        n: number;
      }
    ).n;
    expect(partsLeft).toBeCloseTo(1 - PARTS_PER_SHIP_DAY * days, 4);
  });

  it("repairs orbiting hulls from spare machinery_parts and holds steady without them", async () => {
    const ctx = await boot();
    const plain = await register(ctx, "Port Repair");
    parkHull(ctx, plain.id, "ship_fix", "vesta", 0.5);
    parkHull(ctx, plain.id, "ship_hold", "pallas", 0.5);
    parkHull(ctx, plain.id, "ship_full", "psyche", 1);
    const life = { life_support: 5, electronics: 1, biotech: 1 };
    stockAt(ctx, plain.id, "vesta", { ...life, machinery_parts: PARTS_PER_SHIP_DAY + SHIP_REPAIR_PARTS_PER_DAY });
    stockAt(ctx, plain.id, "pallas", { ...life, machinery_parts: PARTS_PER_SHIP_DAY * 0.25 });
    stockAt(ctx, plain.id, "psyche", { ...life, machinery_parts: 1 });
    ctx.sim.advance(6 * 3600);
    expect(shipCondition(ctx, "ship_hold")).toBeCloseTo(0.5, 6);
    expect(heldTons(ctx, "Port Repair", "pallas", "machinery_parts")).toBeCloseTo(0, 5);
    ctx.sim.advance(86400 - 6 * 3600);
    expect(shipCondition(ctx, "ship_fix")).toBeCloseTo(0.5 + SHIP_RECOVER_PER_DAY, 4);
    expect(heldTons(ctx, "Port Repair", "vesta", "machinery_parts")).toBeCloseTo(0, 4);
    expect(shipCondition(ctx, "ship_full")).toBeCloseTo(1, 6);
    expect(heldTons(ctx, "Port Repair", "psyche", "machinery_parts")).toBeCloseTo(1 - PARTS_PER_SHIP_DAY, 4);

    const dry = await register(ctx, "No Spares");
    parkHull(ctx, dry.id, "ship_dry", "deimos", 0.6);
    stockAt(ctx, dry.id, "deimos", { life_support: 5, electronics: 1, biotech: 1 });
    ctx.sim.advance(86400);
    expect(shipCondition(ctx, "ship_dry")).toBeCloseTo(0.6 - SHIP_CONDITION_DROP_PER_DAY, 4);

    const guest = await register(ctx, "Yard Guest");
    parkHull(ctx, guest.id, "ship_yard", "earth", 0.4);
    stockAt(ctx, guest.id, "earth", {
      life_support: 5,
      electronics: 1,
      biotech: 1,
      machinery_parts: PARTS_PER_SHIP_DAY + SHIP_REPAIR_PARTS_PER_DAY * SHIPYARD_REPAIR_FACTOR,
    });
    ctx.sim.advance(86400);
    expect(shipCondition(ctx, "ship_yard")).toBeCloseTo(0.4 + SHIP_RECOVER_PER_DAY * SHIPYARD_REPAIR_FACTOR, 4);
    expect(heldTons(ctx, "Yard Guest", "earth", "machinery_parts")).toBeCloseTo(0, 4);
  });

  it("quotes and launches a worn hull with more propellant and a longer coast than a fresh hull", async () => {
    const ctx = await boot();
    const corp = await register(ctx, "Two Hulls");
    parkHull(ctx, corp.id, "ship_fresh", "earth", 1, SHIP_CLASSES.hauler!.tank);
    parkHull(ctx, corp.id, "ship_worn", "earth", 0.5, SHIP_CLASSES.hauler!.tank);
    const quote = async (id: string) => {
      const res = await ctx.app.inject({
        method: "GET",
        url: `/api/ships/${id}/quote?to=moon&preference=min_delta_v`,
        headers: auth(corp.token),
      });
      expect(res.statusCode, res.body).toBe(200);
      return res.json();
    };
    const fresh = await quote("ship_fresh");
    const worn = await quote("ship_worn");
    expect(fresh.condition).toBeCloseTo(1, 6);
    expect(worn.condition).toBeCloseTo(0.5, 6);
    const halfIsp = SHIP_ISP_CONDITION_BASE + (1 - SHIP_ISP_CONDITION_BASE) * 0.5;
    const halfAccel = SHIP_ACCEL_CONDITION_BASE + (1 - SHIP_ACCEL_CONDITION_BASE) * 0.5;
    expect(fresh.effectiveIspS).toBeCloseTo(fresh.ispS, 6);
    expect(fresh.effectiveAccel).toBeCloseTo(SHIP_CLASSES.hauler!.accel, 6);
    expect(worn.effectiveIspS).toBeCloseTo(worn.ispS * halfIsp, 6);
    expect(worn.effectiveAccel).toBeCloseTo(SHIP_CLASSES.hauler!.accel * halfAccel, 6);
    expect(fresh.selected.deltaV).toBeCloseTo(worn.selected.deltaV, 6);
    expect(worn.selected.propellantBurn).toBeGreaterThan(fresh.selected.propellantBurn);
    expect(worn.selected.tofSeconds).toBeCloseTo(fresh.selected.tofSeconds / halfAccel, 3);
    expect(worn.selected.arriveAt).toBeGreaterThan(fresh.selected.arriveAt);
    expect(worn.selected.coastRate).toBeCloseTo(halfAccel, 6);
    expect(fresh.selected.coastRate).toBeCloseTo(1, 6);
    for (const id of ["ship_fresh", "ship_worn"]) {
      const quoted = id === "ship_fresh" ? fresh : worn;
      const launch = await ctx.app.inject({
        method: "POST",
        url: `/api/ships/${id}/launch`,
        headers: auth(corp.token),
        payload: { toBodyId: "moon", preference: "min_delta_v" },
      });
      expect(launch.statusCode, launch.body).toBe(200);
      expect(launch.json().propellantBurn).toBeCloseTo(quoted.selected.propellantBurn, 4);
      expect(launch.json().tankAfter).toBeCloseTo(quoted.selected.tankAfter, 4);
      expect(launch.json().arriveAt).toBeCloseTo(quoted.selected.arriveAt, 4);
      expect(launch.json().tofSeconds).toBeCloseTo(quoted.selected.tofSeconds, 4);
      expect(launch.json().effectiveIspS).toBeCloseTo(quoted.effectiveIspS, 6);
      expect(launch.json().arrivalConditionWithParts).toBeCloseTo(quoted.selected.arrivalConditionWithParts, 6);
      expect(launch.json().arrivalConditionWithoutParts).toBeCloseTo(quoted.selected.arrivalConditionWithoutParts, 6);
      expect(launch.json().effectiveAccel).toBeCloseTo(quoted.effectiveAccel, 6);
      const projected = projectTransitArrival({
        condition: quoted.condition,
        days: quoted.selected.tofSeconds / 86400,
        crew: SHIP_CLASSES.hauler!.crew,
        lifeSupportTons: 0,
        machineryPartsTons: 0,
      });
      expect(quoted.selected.arrivalConditionWithParts).toBeCloseTo(projected.withParts, 6);
      expect(quoted.selected.arrivalConditionWithoutParts).toBeCloseTo(projected.withoutParts, 6);
    }
  });

  it("quotes class Isp and acceleration at condition 1 and 0.8875× / 0.85× at the floor", async () => {
    const ctx = await boot();
    const corp = await register(ctx, "Condition Curves");
    const classes = ["hopper", "hauler", "tanker"] as const;
    for (const classId of classes) {
      const spec = SHIP_CLASSES[classId]!;
      for (const condition of [1, 0.25] as const) {
        const id = `ship_${classId}_${condition}`;
        ctx.sim.db
          .prepare(
            "INSERT INTO ships (id, owner_corp_id, name, class, state, body_id, dry_mass_tons, isp_s, tank_tons, tank_capacity, cargo_capacity, crew, ask_price, flight_json, condition, created_sim_time) VALUES (?, ?, ?, ?, 'orbiting', 'earth', ?, ?, 0, ?, ?, ?, NULL, NULL, ?, ?)",
          )
          .run(id, corp.id, id, classId, spec.dry, spec.isp, spec.tank, spec.cargo, spec.crew, condition, ctx.sim.simTime);
        ctx.sim.db
          .prepare(
            "INSERT INTO containers (id, kind, body_id, owner_corp_id, capacity_tons, warehouse_id, lease_id, ship_id) VALUES (?, 'hold', 'earth', ?, ?, NULL, NULL, ?)",
          )
          .run(`box_${id}`, corp.id, spec.cargo, id);
        const res = await ctx.app.inject({
          method: "GET",
          url: `/api/ships/${id}/quote?to=moon&preference=min_delta_v`,
          headers: auth(corp.token),
        });
        expect(res.statusCode, res.body).toBe(200);
        const body = res.json();
        const ispFactor = condition === 1 ? 1 : 0.8875;
        const accelFactor = condition === 1 ? 1 : 0.85;
        expect(body.cargoTons).toBeCloseTo(0, 6);
        expect(body.condition).toBeCloseTo(condition, 6);
        expect(ispConditionFactor(condition)).toBeCloseTo(ispFactor, 8);
        expect(accelConditionFactor(condition)).toBeCloseTo(accelFactor, 8);
        expect(body.effectiveIspS).toBeCloseTo(spec.isp * ispFactor, 6);
        expect(body.effectiveAccel).toBeCloseTo(spec.accel * accelFactor, 6);
        expect(body.effectiveIspS).toBeCloseTo(effectiveIsp(spec.isp, condition), 6);
        expect(body.effectiveAccel).toBeCloseTo(effectiveAccel(spec.accel, condition), 6);
        expect(body.selected.effectiveIspS).toBeCloseTo(body.effectiveIspS, 6);
        expect(body.selected.effectiveAccel).toBeCloseTo(body.effectiveAccel, 6);
        expect(body.selected.coastRate).toBeCloseTo(accelFactor, 6);
        const exact = propellantForDeltaV(spec.dry, body.selected.deltaV, body.effectiveIspS);
        expect(body.selected.propellantBurn).toBeCloseTo(exact.propellantTons, 4);
        expect(body.selected.shortfall).toBeCloseTo(exact.propellantTons, 4);
        expect(body.selected.feasible).toBe(false);
      }
    }
  });

  it("quotes a higher arrival condition when the hold has spare machinery_parts", async () => {
    const ctx = await boot();
    const corp = await register(ctx, "Spare Quote");
    parkHull(ctx, corp.id, "ship_bare", "earth", 1, SHIP_CLASSES.hauler!.tank);
    parkHull(ctx, corp.id, "ship_spare", "earth", 0.8, SHIP_CLASSES.hauler!.tank);
    const crew = SHIP_CLASSES.hauler!.crew;
    const life = crew * LIFE_PER_PERSON_DAY * 40;
    const stock = (id: string, parts: number) => {
      for (const [commodity, qty] of [
        ["life_support", life],
        ["electronics", crew * ELEC_PER_PERSON_DAY * 40],
        ["machinery_parts", parts],
      ] as const) {
        ctx.sim.db
          .prepare("INSERT INTO lots (id, container_id, commodity, tons, reserved_tons) VALUES (?, ?, ?, ?, 0)")
          .run(`lot_${id}_${commodity}`, `box_${id}`, commodity, qty);
      }
    };
    stock("ship_bare", 0);
    stock("ship_spare", 2);
    const quote = async (id: string) => {
      const res = await ctx.app.inject({
        method: "GET",
        url: `/api/ships/${id}/quote?to=moon&preference=min_delta_v`,
        headers: auth(corp.token),
      });
      expect(res.statusCode, res.body).toBe(200);
      return res.json();
    };
    const bare = await quote("ship_bare");
    const spare = await quote("ship_spare");
    const project = (row: { condition: number; selected: { tofSeconds: number } }, parts: number) =>
      projectTransitArrival({
        condition: row.condition,
        days: row.selected.tofSeconds / 86400,
        crew,
        lifeSupportTons: life,
        machineryPartsTons: parts,
      });
    const bareProjected = project(bare, 0);
    const spareProjected = project(spare, 2);
    expect(bare.selected.arrivalConditionWithParts).toBeCloseTo(bareProjected.withParts, 6);
    expect(bare.selected.arrivalConditionWithoutParts).toBeCloseTo(bareProjected.withoutParts, 6);
    expect(bare.selected.arrivalConditionWithParts).toBeCloseTo(bare.selected.arrivalConditionWithoutParts, 6);
    expect(spare.selected.arrivalConditionWithParts).toBeCloseTo(0.8, 6);
    expect(spare.selected.arrivalConditionWithoutParts).toBeLessThan(0.8);
    expect(spare.selected.arrivalConditionWithParts).toBeCloseTo(spareProjected.withParts, 6);
    expect(spare.selected.arrivalConditionWithoutParts).toBeCloseTo(spareProjected.withoutParts, 6);
    const launch = await ctx.app.inject({
      method: "POST",
      url: "/api/ships/ship_spare/launch",
      headers: auth(corp.token),
      payload: { toBodyId: "moon", preference: "min_delta_v" },
    });
    expect(launch.statusCode, launch.body).toBe(200);
    expect(launch.json().arrivalConditionWithParts).toBeCloseTo(spare.selected.arrivalConditionWithParts, 6);
    expect(launch.json().arrivalConditionWithoutParts).toBeCloseTo(spare.selected.arrivalConditionWithoutParts, 6);
    const filed = JSON.parse(
      (ctx.sim.db.prepare("SELECT flight_json AS j FROM ships WHERE id = 'ship_spare'").get() as { j: string }).j,
    ) as { conditionAtDeparture: number };
    expect(filed.conditionAtDeparture).toBeCloseTo(0.8, 6);
  });

  it("restores 1.0 condition at a port for 1.5 t of machinery_parts", async () => {
    const ctx = await boot();
    const corp = await register(ctx, "Parts Ratio");
    parkHull(ctx, corp.id, "ship_ratio", "vesta", 0.5);
    const days = 10;
    const repair = SHIP_REPAIR_PARTS_PER_CONDITION * SHIP_RECOVER_PER_DAY * days;
    stockAt(ctx, corp.id, "vesta", {
      life_support: 5,
      electronics: 1,
      biotech: 1,
      machinery_parts: PARTS_PER_SHIP_DAY * days + repair + 1,
    });
    ctx.sim.advance(days * 86400);
    expect(shipCondition(ctx, "ship_ratio")).toBeCloseTo(1, 4);
    const left = heldTons(ctx, "Parts Ratio", "vesta", "machinery_parts");
    const spent = PARTS_PER_SHIP_DAY * days + repair + 1 - left;
    expect(spent - PARTS_PER_SHIP_DAY * days).toBeCloseTo(repair, 4);
    expect((spent - PARTS_PER_SHIP_DAY * days) / 0.5).toBeCloseTo(SHIP_REPAIR_PARTS_PER_CONDITION, 4);
  });

  function containerTons(ctx: AppContext, containerId: string, commodity: string): number {
    return (
      ctx.sim.db.prepare("SELECT COALESCE(SUM(tons), 0) AS n FROM lots WHERE container_id = ? AND commodity = ?").get(containerId, commodity) as {
        n: number;
      }
    ).n;
  }

  function stockHold(ctx: AppContext, shipId: string, goods: Record<string, number>): void {
    for (const [commodity, qty] of Object.entries(goods)) {
      if (!(qty > 0)) continue;
      ctx.sim.db
        .prepare("INSERT INTO lots (id, container_id, commodity, tons, reserved_tons) VALUES (?, ?, ?, ?, 0)")
        .run(`lot_hold_${shipId}_${commodity}`, `box_${shipId}`, commodity, qty);
    }
  }

  it("draws orbiting upkeep from the hold, then storage, then records the shortfall", async () => {
    const ctx = await boot();
    const corp = await register(ctx, "Hold First");
    const crew = SHIP_CLASSES.hauler!.crew;
    const step = 6 * 3600;
    const days = step / 86400;
    const lifeNeed = crew * LIFE_PER_PERSON_DAY * days;
    const partsNeed = SHIP_DOCKED_PARTS_PER_DAY * days;
    parkHull(ctx, corp.id, "ship_order", "vesta", 0.9);
    // Life is covered: a little in the hold, the rest in storage, with spare left in storage.
    // Parts cover 40%, hold first, so the hull is below the repair threshold.
    const holdLife = lifeNeed * 0.25;
    const storageLife = 1;
    const holdParts = partsNeed * 0.2;
    const storageParts = partsNeed * 0.2;
    stockHold(ctx, "ship_order", { life_support: holdLife, machinery_parts: holdParts });
    stockAt(ctx, corp.id, "vesta", { life_support: storageLife, machinery_parts: storageParts, electronics: 1, biotech: 1 });
    ctx.sim.advance(step);

    expect(containerTons(ctx, "box_ship_order", "life_support")).toBeCloseTo(0, 6);
    expect(containerTons(ctx, "box_ship_order", "machinery_parts")).toBeCloseTo(0, 6);
    expect(containerTons(ctx, `box_${corp.id}_vesta`, "life_support")).toBeCloseTo(storageLife - (lifeNeed - holdLife), 5);
    expect(containerTons(ctx, `box_${corp.id}_vesta`, "machinery_parts")).toBeCloseTo(0, 6);
    const partsFulfill = (holdParts + storageParts) / partsNeed;
    expect(partsFulfill).toBeCloseTo(0.4, 6);
    expect(shipCondition(ctx, "ship_order")).toBeCloseTo(0.9 - SHIP_CONDITION_DROP_PER_DAY * (1 - partsFulfill) * days, 5);

    const detail = await ctx.app.inject({ method: "GET", url: "/api/ships/ship_order" });
    expect(detail.statusCode).toBe(200);
    const upkeep = detail.json().upkeep;
    expect(upkeep.lifeSupportTonnesPerDay).toBeCloseTo(crew * LIFE_PER_PERSON_DAY, 6);
    expect(upkeep.machineryPartsTonnesPerDay).toBeCloseTo(SHIP_DOCKED_PARTS_PER_DAY, 6);
    expect(upkeep.lifeSupportFulfillment).toBeCloseTo(1, 5);
    expect(upkeep.machineryPartsFulfillment).toBeCloseTo(0, 5);
    expect(upkeep.fulfillment).toBeCloseTo(0, 5);
    expect(upkeep.shortfall.lifeSupportTonnesPerDay).toBeCloseTo(0, 6);
    expect(upkeep.shortfall.machineryPartsTonnesPerDay).toBeCloseTo(SHIP_DOCKED_PARTS_PER_DAY, 6);
    expect(upkeep.daysToFloor).toBeCloseTo((shipCondition(ctx, "ship_order") - SHIP_CONDITION_FLOOR) / SHIP_CONDITION_DROP_PER_DAY, 3);

    const brief = await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(corp.token) });
    const listed = brief.json().fleet.find((row: { id: string }) => row.id === "ship_order");
    const onSite = brief.json().sites.find((row: { bodyId: string }) => row.bodyId === "vesta").ships.find((row: { id: string }) => row.id === "ship_order");
    expect(listed.upkeep.fulfillment).toBeCloseTo(0, 5);
    expect(onSite.upkeep.shortfall.machineryPartsTonnesPerDay).toBeCloseTo(SHIP_DOCKED_PARTS_PER_DAY, 6);
    expect(onSite.upkeep.daysToFloor).toBeCloseTo(upkeep.daysToFloor, 4);
  });

  it("draws ship upkeep before a facility on the same tick", async () => {
    const ctx = await boot();
    const corp = await register(ctx, "Ship Before Plant");
    const step = 6 * 3600;
    const days = step / 86400;
    parkHull(ctx, corp.id, "ship_before", "pallas", 1);
    ctx.sim.db
      .prepare(
        "INSERT INTO facilities (id, body_id, owner_corp_id, kind, name, capacity, active, ask_price, condition, created_sim_time) VALUES ('fac_before', 'pallas', ?, 'mine_metal', 'Pit', 8, 1, NULL, 1, ?)",
      )
      .run(corp.id, ctx.sim.simTime);
    const parts = SHIP_DOCKED_PARTS_PER_DAY * days;
    stockAt(ctx, corp.id, "pallas", { life_support: 5, electronics: 1, biotech: 1, machinery_parts: parts });
    ctx.sim.advance(step);
    expect(shipCondition(ctx, "ship_before")).toBeCloseTo(1, 6);
    expect(containerTons(ctx, `box_${corp.id}_pallas`, "machinery_parts")).toBeCloseTo(0, 6);
    const plant = (ctx.sim.db.prepare("SELECT condition AS n FROM facilities WHERE id = 'fac_before'").get() as { n: number }).n;
    expect(plant).toBeCloseTo(1 - CONDITION_DROP_PER_DAY * days, 5);
  });

  it("keeps a ship supplied from 1 t while its city is at about 0% life support", async () => {
    const ctx = await boot();
    const corp = await register(ctx, "Ship Not City");
    const step = 6 * 3600;
    const days = step / 86400;
    const crew = SHIP_CLASSES.hauler!.crew;
    parkHull(ctx, corp.id, "ship_city", "ceres", 1);
    insertCity(ctx, "fac_hungry", corp.id, "ceres", 1_000_000, 1);
    stockAt(ctx, corp.id, "ceres", { life_support: 1, machinery_parts: 1, electronics: 1, biotech: 1 });
    ctx.sim.advance(step);

    expect(shipCondition(ctx, "ship_city")).toBeCloseTo(1, 6);
    const lifeLeft = containerTons(ctx, `box_${corp.id}_ceres`, "life_support");
    const partsLeft = containerTons(ctx, `box_${corp.id}_ceres`, "machinery_parts");
    const residents = 1_000_000;
    const cityLifeNeed = residents * LIFE_PER_PERSON_DAY * days;
    const shipLife = crew * LIFE_PER_PERSON_DAY * days;
    expect(cityLifeNeed).toBeGreaterThan(100);
    expect(lifeLeft).toBeCloseTo(0, 4);
    expect(partsLeft).toBeCloseTo(1 - SHIP_DOCKED_PARTS_PER_DAY * days - PARTS_PER_FACILITY_DAY * days, 4);
    expect(shipLife).toBeLessThan(0.01);
    const city = (ctx.sim.db.prepare("SELECT condition AS n FROM facilities WHERE id = 'fac_hungry'").get() as { n: number }).n;
    const cityLifeFulfill = (1 - shipLife) / cityLifeNeed;
    expect(cityLifeFulfill).toBeLessThan(0.01);
    expect(city).toBeCloseTo(1 - CONDITION_DROP_PER_DAY * (1 - cityLifeFulfill) * days, 4);

    const detail = await ctx.app.inject({ method: "GET", url: "/api/ships/ship_city" });
    expect(detail.json().upkeep.fulfillment).toBeCloseTo(0, 4);
    expect(detail.json().upkeep.daysToFloor).toBeCloseTo((1 - SHIP_CONDITION_FLOOR) / SHIP_CONDITION_DROP_PER_DAY, 2);
  });

  it("loses 0.005 per unsupplied day and reaches the floor after 150 days", async () => {
    expect(SHIP_CONDITION_DROP_PER_DAY).toBe(0.005);
    expect(SHIP_DOCKED_PARTS_PER_DAY).toBe(0.02);
    expect((1 - SHIP_CONDITION_FLOOR) / SHIP_CONDITION_DROP_PER_DAY).toBe(150);
    const ctx = await boot();
    const corp = await register(ctx, "Bare Hull");
    for (const table of ["orders", "reservations", "standing_orders", "constructions", "sites", "facilities", "leases", "offers", "space_bids", "lots", "ships", "containers", "warehouses"]) {
      ctx.sim.db.exec(`DELETE FROM ${table}`);
    }
    parkHull(ctx, corp.id, "ship_bare_decay", "vesta", 1);
    parkHull(ctx, corp.id, "ship_one_day", "pallas", 1);
    ctx.sim.advance(86400);
    expect(shipCondition(ctx, "ship_one_day")).toBeCloseTo(1 - SHIP_CONDITION_DROP_PER_DAY, 5);
    ctx.sim.advance(148 * 86400);
    expect(shipCondition(ctx, "ship_bare_decay")).toBeCloseTo(1 - 149 * SHIP_CONDITION_DROP_PER_DAY, 4);
    expect(shipCondition(ctx, "ship_bare_decay")).toBeGreaterThan(SHIP_CONDITION_FLOOR);
    ctx.sim.advance(86400);
    expect(shipCondition(ctx, "ship_bare_decay")).toBeCloseTo(SHIP_CONDITION_FLOOR, 4);
    expect(shipCondition(ctx, "ship_one_day")).toBeCloseTo(SHIP_CONDITION_FLOOR, 4);

    const fed = await register(ctx, "Partial Pace");
    const step = 6 * 3600;
    const days = step / 86400;
    const lifeNeed = SHIP_CLASSES.hauler!.crew * LIFE_PER_PERSON_DAY * days;
    const partsNeed = SHIP_DOCKED_PARTS_PER_DAY * days;
    parkHull(ctx, fed.id, "ship_low", "bennu", 0.8);
    parkHull(ctx, fed.id, "ship_high", "eros", 0.4);
    parkHull(ctx, fed.id, "ship_hold_line", "psyche", 0.6);
    stockAt(ctx, fed.id, "bennu", { life_support: lifeNeed * 0.4, machinery_parts: partsNeed, electronics: 1, biotech: 1 });
    const pace = (0.8 - 0.5) / 0.5;
    const repair = SHIP_REPAIR_PARTS_PER_DAY * pace * days;
    stockAt(ctx, fed.id, "eros", { life_support: lifeNeed * 0.8, machinery_parts: partsNeed + repair, electronics: 1, biotech: 1 });
    stockAt(ctx, fed.id, "psyche", { life_support: lifeNeed * 0.5, machinery_parts: partsNeed, electronics: 1, biotech: 1 });
    ctx.sim.advance(step);
    expect(shipCondition(ctx, "ship_low")).toBeCloseTo(0.8 - SHIP_CONDITION_DROP_PER_DAY * 0.6 * days, 5);
    expect(shipCondition(ctx, "ship_high")).toBeCloseTo(0.4 + SHIP_RECOVER_PER_DAY * pace * days, 5);
    expect(shipCondition(ctx, "ship_hold_line")).toBeCloseTo(0.6, 5);
    const rules = await ctx.app.inject({ method: "GET", url: "/api/world/recipes" });
    expect(rules.json().shipCondition.dropPerDayAtZeroUpkeep).toBe(0.005);
    expect(rules.json().upkeep.dockedMachineryPartsTonnesPerShipPerDay).toBe(0.02);
    expect(rules.json().shipCondition.note).toMatch(/Condition and upkeep/);
    const play = await ctx.app.inject({ method: "GET", url: "/play.md" });
    expect(play.body).toMatch(/0\.005/);
    expect(play.body).toMatch(/hold first/);
  }, 120_000);
});

describe("near-Earth asteroids", () => {
  it("lists Bennu and Eros with heliocentric positions, routes, and empty frontier books", async () => {
    const ctx = await boot();
    for (const id of ["bennu", "eros"] as const) {
      const body = getBody(id);
      expect(body.kind).toBe("asteroid");
      expect(body.parentId).toBe("sun");
      expect(body.systemView).toBe(true);
      expect(body.orbit?.model).toBe("fixed");
      const live = sunDistanceAu(id, ctx.sim.simTime);
      const mean = semiMajorAxisAu(id, ctx.sim.simTime);
      expect(Number.isFinite(live)).toBe(true);
      expect(Number.isFinite(mean)).toBe(true);
      expect(live).toBeGreaterThan(0.5);
      expect(mean).toBeGreaterThan(1);
      expect(mean).toBeLessThan(1.6);
    }
    expect(getBody("bennu").name).toBe("Bennu");
    expect(getBody("eros").name).toBe("Eros");
    expect(semiMajorAxisAu("bennu", 0)).toBeCloseTo(1.128923, 5);
    expect(semiMajorAxisAu("eros", 0)).toBeCloseTo(1.458339, 5);
    expect(getBody("bennu").radiusKm).toBeCloseTo(0.24222, 5);
    expect(getBody("eros").radiusKm).toBeCloseTo(8.42, 2);
    expect(BODIES.map((body) => body.id)).toEqual(expect.arrayContaining(["bennu", "eros"]));

    const listed = (await ctx.app.inject({ method: "GET", url: "/api/world/bodies" })).json() as Array<{
      id: string;
      name: string;
      kind: string;
      parentId: string | null;
      sunDistanceAu: number;
      semiMajorAxisAu: number;
      deposits: Record<string, number>;
      facilitySites: { cap: number; occupied: number; mineCaps: Record<string, number | null> };
    }>;
    expect(listed).toHaveLength(BODIES.length);
    const bennu = listed.find((body) => body.id === "bennu");
    const eros = listed.find((body) => body.id === "eros");
    expect(bennu).toMatchObject({
      name: "Bennu",
      kind: "asteroid",
      parentId: "sun",
      deposits: { organics: 0.75, water_ice: 0.55 },
    });
    expect(eros).toMatchObject({
      name: "Eros",
      kind: "asteroid",
      parentId: "sun",
      deposits: { metal_ore: 0.75, rare_minerals: 0.3 },
    });
    expect(bennu?.sunDistanceAu).toBeCloseTo(sunDistanceAu("bennu", ctx.sim.simTime), 6);
    expect(eros?.sunDistanceAu).toBeCloseTo(sunDistanceAu("eros", ctx.sim.simTime), 6);
    expect(bennu?.semiMajorAxisAu).toBeCloseTo(1.128923, 4);
    expect(eros?.semiMajorAxisAu).toBeCloseTo(1.458339, 4);
    expect(bennu?.facilitySites).toMatchObject({ cap: 1, occupied: 0, mineCaps: { organics: 1, water_ice: 1, metal_ore: null, rare_minerals: null, helium_3: null } });
    expect(eros?.facilitySites).toMatchObject({ cap: 4, occupied: 0, mineCaps: { metal_ore: 2, rare_minerals: 1, water_ice: null, organics: null, helium_3: null } });

    const rules = worldRules();
    const caps = (rules.facilitySites as { caps: Array<Record<string, unknown>> }).caps;
    expect(caps.find((row) => row.bodyId === "bennu")).toEqual({
      bodyId: "bennu",
      sites: 1,
      waterMines: 1,
      metalMines: null,
      rareMines: null,
      organicsMines: 1,
      helium3Mines: null,
    });
    expect(caps.find((row) => row.bodyId === "eros")).toEqual({
      bodyId: "eros",
      sites: 4,
      waterMines: null,
      metalMines: 2,
      rareMines: 1,
      organicsMines: null,
      helium3Mines: null,
    });
    const served = await ctx.app.inject({ method: "GET", url: "/api/world/recipes" });
    expect(served.json().facilitySites.caps.find((row: { bodyId: string }) => row.bodyId === "bennu").organicsMines).toBe(1);
    expect(served.json().facilitySites.caps.find((row: { bodyId: string }) => row.bodyId === "eros").metalMines).toBe(2);

    for (const from of ["earth", "moon", "mars"]) {
      for (const to of ["bennu", "eros"]) {
        const plan = await ctx.app.inject({ method: "GET", url: `/api/routes/plan?from=${from}&to=${to}` });
        expect(plan.statusCode, plan.body).toBe(200);
        const options = plan.json().options as Array<{ deltaV: number; departAt: number; arriveAt: number }>;
        expect(options.length).toBeGreaterThan(0);
        for (const option of options) {
          expect(Number.isFinite(option.deltaV)).toBe(true);
          expect(option.deltaV).toBeGreaterThan(0);
          expect(option.arriveAt).toBeGreaterThan(option.departAt);
        }
      }
    }

    for (const bodyId of ["bennu", "eros"]) {
      expect((ctx.sim.db.prepare("SELECT COUNT(*) AS n FROM facilities WHERE body_id = ?").get(bodyId) as { n: number }).n).toBe(0);
      expect((ctx.sim.db.prepare("SELECT COUNT(*) AS n FROM warehouses WHERE body_id = ?").get(bodyId) as { n: number }).n).toBe(0);
      expect((ctx.sim.db.prepare("SELECT COALESCE(SUM(tons), 0) AS n FROM body_stock WHERE body_id = ?").get(bodyId) as { n: number }).n).toBe(0);
      expect((ctx.sim.db.prepare("SELECT credits FROM body_purses WHERE body_id = ?").get(bodyId) as { credits: number }).credits).toBe(0);
    }
  });

  it("enforces Bennu and Eros deposit, mine, and site caps", async () => {
    const ctx = await boot();
    const corp = await register(ctx, "Frontier Claims");
    const goods = { refined_metals: 80, machinery_parts: 40, electronics: 8 };
    stockAt(ctx, corp.id, "bennu", goods);
    stockAt(ctx, corp.id, "eros", goods);
    const build = (bodyId: string, recipe: string, siteId?: string) =>
      ctx.app.inject({
        method: "POST",
        url: "/api/construction",
        headers: auth(corp.token),
        payload: { bodyId, recipe, ...(siteId ? { siteId } : {}) },
      });

    expect((await build("bennu", "mine_metal")).json().error).toBe("no_deposit");
    expect((await build("eros", "extractor_organics")).json().error).toBe("no_deposit");
    expect((await build("eros", "mine_water")).json().error).toBe("no_deposit");

    const organics = await build("bennu", "extractor_organics");
    expect(organics.statusCode, organics.body).toBe(200);
    const bennuSite = organics.json().siteId as string;
    for (const recipe of ["extractor_organics", "mine_water", "refinery_propellant"]) {
      const denied = await build("bennu", recipe);
      expect(denied.statusCode).toBe(400);
      expect(denied.json().error).toBe("site_cap");
      expect(denied.json().message).toMatch(/site cap is 1/);
    }
    expect(siteCount(ctx, "bennu")).toBe(1);
    ctx.sim.advance(4 * 86400);
    const bennuFac = (ctx.sim.db.prepare("SELECT facility_id FROM sites WHERE id = ?").get(bennuSite) as { facility_id: string }).facility_id;
    const scrapped = await ctx.app.inject({
      method: "POST",
      url: `/api/facilities/${bennuFac}/scrap`,
      headers: auth(corp.token),
      payload: {},
    });
    expect(scrapped.statusCode, scrapped.body).toBe(200);
    expect(scrapped.json().mineRight).toBe("organics");
    expect(siteCount(ctx, "bennu")).toBe(1);
    const switched = await build("bennu", "mine_water", bennuSite);
    expect(switched.statusCode, switched.body).toBe(200);
    const stillFull = await build("bennu", "extractor_organics");
    expect(stillFull.statusCode).toBe(400);
    expect(stillFull.json().error).toBe("site_cap");

    expect((await build("eros", "mine_metal")).statusCode).toBe(200);
    expect((await build("eros", "mine_metal")).statusCode).toBe(200);
    const metalCap = await build("eros", "mine_metal");
    expect(metalCap.statusCode).toBe(400);
    expect(metalCap.json().error).toBe("mine_cap");
    expect(metalCap.json().message).toMatch(/metal_ore mine cap is 2/);
    expect((await build("eros", "mine_rare")).statusCode).toBe(200);
    const rareCap = await build("eros", "mine_rare");
    expect(rareCap.statusCode).toBe(400);
    expect(rareCap.json().error).toBe("mine_cap");
    expect((await build("eros", "refinery_propellant")).statusCode).toBe(200);
    const erosSites = await build("eros", "refinery_metals");
    expect(erosSites.statusCode).toBe(400);
    expect(erosSites.json().error).toBe("site_cap");
    expect(siteCount(ctx, "eros")).toBe(4);
  });
});

describe("Didymos and Dimorphos", () => {
  it("lists the binary pair with deposits, routes, and empty frontier books", async () => {
    const ctx = await boot();
    const didymos = getBody("didymos");
    const dimorphos = getBody("dimorphos");
    expect(didymos.kind).toBe("asteroid");
    expect(didymos.parentId).toBe("sun");
    expect(didymos.systemView).toBe(true);
    expect(didymos.orbit?.model).toBe("fixed");
    expect(didymos.radiusKm).toBeCloseTo(0.39, 5);
    expect(semiMajorAxisAu("didymos", 0)).toBeCloseTo(1.642078, 5);
    expect(dimorphos.kind).toBe("moon");
    expect(dimorphos.parentId).toBe("didymos");
    expect(dimorphos.systemView).toBe(false);
    expect(dimorphos.radiusKm).toBeCloseTo(0.078, 5);
    expect(semiMajorAxisAu("dimorphos", 0)).toBeCloseTo(semiMajorAxisAu("didymos", 0), 8);
    expect(BODIES.map((body) => body.id)).toEqual(expect.arrayContaining(["didymos", "dimorphos"]));

    const listed = (await ctx.app.inject({ method: "GET", url: "/api/world/bodies" })).json() as Array<{
      id: string;
      name: string;
      kind: string;
      parentId: string | null;
      sunDistanceAu: number;
      semiMajorAxisAu: number;
      deposits: Record<string, number>;
      facilitySites: { cap: number; occupied: number; mineCaps: Record<string, number | null> };
    }>;
    expect(listed).toHaveLength(BODIES.length);
    const didymosRow = listed.find((body) => body.id === "didymos");
    const dimorphosRow = listed.find((body) => body.id === "dimorphos");
    expect(didymosRow).toMatchObject({
      name: "Didymos",
      kind: "asteroid",
      parentId: "sun",
      deposits: { metal_ore: 0.7, rare_minerals: 0.22 },
    });
    expect(dimorphosRow).toMatchObject({
      name: "Dimorphos",
      kind: "moon",
      parentId: "didymos",
      deposits: { metal_ore: 0.45 },
    });
    expect(didymosRow?.sunDistanceAu).toBeCloseTo(sunDistanceAu("didymos", ctx.sim.simTime), 6);
    expect(dimorphosRow?.sunDistanceAu).toBeCloseTo(sunDistanceAu("dimorphos", ctx.sim.simTime), 6);
    expect(didymosRow?.semiMajorAxisAu).toBeCloseTo(1.642078, 4);
    expect(didymosRow?.facilitySites).toMatchObject({
      cap: 2,
      occupied: 0,
      mineCaps: { metal_ore: 1, rare_minerals: 1, water_ice: null, organics: null, helium_3: null },
    });
    expect(dimorphosRow?.facilitySites).toMatchObject({
      cap: 1,
      occupied: 0,
      mineCaps: { metal_ore: 1, rare_minerals: null, water_ice: null, organics: null, helium_3: null },
    });

    const rules = worldRules();
    const caps = (rules.facilitySites as { caps: Array<Record<string, unknown>> }).caps;
    expect(caps.find((row) => row.bodyId === "didymos")).toEqual({
      bodyId: "didymos",
      sites: 2,
      waterMines: null,
      metalMines: 1,
      rareMines: 1,
      organicsMines: null,
      helium3Mines: null,
    });
    expect(caps.find((row) => row.bodyId === "dimorphos")).toEqual({
      bodyId: "dimorphos",
      sites: 1,
      waterMines: null,
      metalMines: 1,
      rareMines: null,
      organicsMines: null,
      helium3Mines: null,
    });

    for (const [from, to] of [
      ["earth", "didymos"],
      ["didymos", "earth"],
      ["earth", "dimorphos"],
      ["dimorphos", "earth"],
      ["didymos", "dimorphos"],
      ["dimorphos", "didymos"],
    ] as const) {
      const plan = await ctx.app.inject({ method: "GET", url: `/api/routes/plan?from=${from}&to=${to}` });
      expect(plan.statusCode, plan.body).toBe(200);
      const options = plan.json().options as Array<{ deltaV: number; departAt: number; arriveAt: number }>;
      expect(options.length).toBeGreaterThan(0);
      for (const option of options) {
        expect(Number.isFinite(option.deltaV)).toBe(true);
        expect(option.deltaV).toBeGreaterThan(0);
        expect(option.arriveAt).toBeGreaterThan(option.departAt);
      }
    }

    for (const bodyId of ["didymos", "dimorphos"]) {
      expect((ctx.sim.db.prepare("SELECT COUNT(*) AS n FROM facilities WHERE body_id = ?").get(bodyId) as { n: number }).n).toBe(0);
      expect((ctx.sim.db.prepare("SELECT COUNT(*) AS n FROM warehouses WHERE body_id = ?").get(bodyId) as { n: number }).n).toBe(0);
      expect((ctx.sim.db.prepare("SELECT COALESCE(SUM(tons), 0) AS n FROM body_stock WHERE body_id = ?").get(bodyId) as { n: number }).n).toBe(0);
      expect((ctx.sim.db.prepare("SELECT credits FROM body_purses WHERE body_id = ?").get(bodyId) as { credits: number }).credits).toBe(0);
    }
  });
});

describe("Jupiter Trojan Hektor", () => {
  it("lists Hektor with a heliocentric Trojan orbit, routes, and an empty frontier book", async () => {
    const ctx = await boot();
    const body = getBody("hektor");
    expect(body.name).toBe("Hektor");
    expect(body.kind).toBe("asteroid");
    expect(body.parentId).toBe("sun");
    expect(body.systemView).toBe(true);
    expect(body.orbit?.model).toBe("fixed");
    expect(body.radiusKm).toBeCloseTo(112.5, 5);
    expect(body.mu).toBeCloseTo(0.52822, 5);
    expect(BODIES.map((row) => row.id)).toContain("hektor");
    const live = sunDistanceAu("hektor", ctx.sim.simTime);
    const mean = semiMajorAxisAu("hektor", ctx.sim.simTime);
    expect(Number.isFinite(live)).toBe(true);
    expect(Number.isFinite(mean)).toBe(true);
    expect(semiMajorAxisAu("hektor", 0)).toBeCloseTo(5.209383, 5);
    expect(mean).toBeCloseTo(5.209383, 5);
    expect(live).toBeGreaterThan(5.08);
    expect(live).toBeLessThan(5.34);
    expect(sunDistanceAu("hektor", 0)).toBeGreaterThan(5.08);
    expect(sunDistanceAu("hektor", 0)).toBeLessThan(5.34);

    const listed = (await ctx.app.inject({ method: "GET", url: "/api/world/bodies" })).json() as Array<{
      id: string;
      name: string;
      kind: string;
      parentId: string | null;
      sunDistanceAu: number;
      semiMajorAxisAu: number;
      deposits: Record<string, number>;
      facilitySites: { cap: number; occupied: number; mineCaps: Record<string, number | null> };
    }>;
    expect(listed).toHaveLength(BODIES.length);
    const hektor = listed.find((row) => row.id === "hektor");
    expect(hektor).toMatchObject({
      name: "Hektor",
      kind: "asteroid",
      parentId: "sun",
      deposits: { water_ice: 0.65, organics: 0.45, metal_ore: 0.25 },
    });
    expect(hektor?.sunDistanceAu).toBeCloseTo(sunDistanceAu("hektor", ctx.sim.simTime), 6);
    expect(hektor?.semiMajorAxisAu).toBeCloseTo(5.209383, 5);
    expect(hektor?.facilitySites).toMatchObject({
      cap: 6,
      occupied: 0,
      mineCaps: { water_ice: 2, metal_ore: 1, rare_minerals: null, organics: 2, helium_3: null },
    });

    const rules = worldRules();
    const caps = (rules.facilitySites as { caps: Array<Record<string, unknown>> }).caps;
    expect(caps.find((row) => row.bodyId === "hektor")).toEqual({
      bodyId: "hektor",
      sites: 6,
      waterMines: 2,
      metalMines: 1,
      rareMines: null,
      organicsMines: 2,
      helium3Mines: null,
    });
    const served = await ctx.app.inject({ method: "GET", url: "/api/world/recipes" });
    expect(served.json().facilitySites.caps.find((row: { bodyId: string }) => row.bodyId === "hektor")).toMatchObject({
      sites: 6,
      waterMines: 2,
      metalMines: 1,
      rareMines: null,
      organicsMines: 2,
      helium3Mines: null,
    });

    for (const from of ["ceres", "vesta", "io", "europa", "ganymede", "callisto", "titan", "enceladus", "rhea", "iapetus"]) {
      const plan = await ctx.app.inject({ method: "GET", url: `/api/routes/plan?from=${from}&to=hektor` });
      expect(plan.statusCode, plan.body).toBe(200);
      const options = plan.json().options as Array<{ deltaV: number; departAt: number; arriveAt: number }>;
      expect(options.length).toBeGreaterThan(0);
      for (const option of options) {
        expect(Number.isFinite(option.deltaV)).toBe(true);
        expect(option.deltaV).toBeGreaterThan(0);
        expect(option.arriveAt).toBeGreaterThan(option.departAt);
      }
    }

    expect((ctx.sim.db.prepare("SELECT COUNT(*) AS n FROM facilities WHERE body_id = 'hektor'").get() as { n: number }).n).toBe(0);
    expect((ctx.sim.db.prepare("SELECT COUNT(*) AS n FROM warehouses WHERE body_id = 'hektor'").get() as { n: number }).n).toBe(0);
    expect((ctx.sim.db.prepare("SELECT COALESCE(SUM(tons), 0) AS n FROM body_stock WHERE body_id = 'hektor'").get() as { n: number }).n).toBe(0);
    expect((ctx.sim.db.prepare("SELECT credits FROM body_purses WHERE body_id = 'hektor'").get() as { credits: number }).credits).toBe(0);
  });

  it("enforces Hektor deposit, mine, and site caps", async () => {
    const ctx = await boot();
    const corp = await register(ctx, "Trojan Depot");
    stockAt(ctx, corp.id, "hektor", { refined_metals: 80, machinery_parts: 40, electronics: 8 });
    const build = (recipe: string) =>
      ctx.app.inject({
        method: "POST",
        url: "/api/construction",
        headers: auth(corp.token),
        payload: { bodyId: "hektor", recipe },
      });

    expect((await build("mine_rare")).json().error).toBe("no_deposit");
    expect((await build("harvester_helium_3")).json().error).toBe("no_deposit");

    expect((await build("mine_water")).statusCode).toBe(200);
    expect((await build("mine_water")).statusCode).toBe(200);
    const waterCap = await build("mine_water");
    expect(waterCap.statusCode).toBe(400);
    expect(waterCap.json().error).toBe("mine_cap");
    expect(waterCap.json().message).toMatch(/water_ice mine cap is 2/);

    expect((await build("extractor_organics")).statusCode).toBe(200);
    expect((await build("extractor_organics")).statusCode).toBe(200);
    const organicsCap = await build("extractor_organics");
    expect(organicsCap.statusCode).toBe(400);
    expect(organicsCap.json().error).toBe("mine_cap");
    expect(organicsCap.json().message).toMatch(/organics mine cap is 2/);

    expect((await build("mine_metal")).statusCode).toBe(200);
    const metalCap = await build("mine_metal");
    expect(metalCap.statusCode).toBe(400);
    expect(metalCap.json().error).toBe("mine_cap");
    expect(metalCap.json().message).toMatch(/metal_ore mine cap is 1/);

    expect((await build("refinery_propellant")).statusCode).toBe(200);
    const full = await build("refinery_metals");
    expect(full.statusCode).toBe(400);
    expect(full.json().error).toBe("site_cap");
    expect(full.json().message).toMatch(/site cap is 6/);
    expect(siteCount(ctx, "hektor")).toBe(6);
  });
});

describe("Centaur Chariklo", () => {
  it("lists Chariklo with a heliocentric centaur orbit, routes, and an empty frontier book", async () => {
    const ctx = await boot();
    const body = getBody("chariklo");
    expect(body.name).toBe("Chariklo");
    expect(body.kind).toBe("asteroid");
    expect(body.parentId).toBe("sun");
    expect(body.systemView).toBe(true);
    expect(body.orbit?.model).toBe("fixed");
    expect(body.radiusKm).toBe(151);
    expect(body.mu).toBeCloseTo(0.42048, 5);
    expect(BODIES.map((row) => row.id)).toContain("chariklo");
    const live = sunDistanceAu("chariklo", ctx.sim.simTime);
    const mean = semiMajorAxisAu("chariklo", ctx.sim.simTime);
    expect(Number.isFinite(live)).toBe(true);
    expect(Number.isFinite(mean)).toBe(true);
    expect(semiMajorAxisAu("chariklo", 0)).toBeCloseTo(15.75156, 5);
    expect(mean).toBeCloseTo(15.75156, 5);
    expect(sunDistanceAu("chariklo", 0)).toBeGreaterThan(13.05);
    expect(sunDistanceAu("chariklo", 0)).toBeLessThan(13.6);
    expect(live).toBeGreaterThan(13.05);
    expect(live).toBeLessThan(18.45);

    const listed = (await ctx.app.inject({ method: "GET", url: "/api/world/bodies" })).json() as Array<{
      id: string;
      name: string;
      kind: string;
      parentId: string | null;
      sunDistanceAu: number;
      semiMajorAxisAu: number;
      deposits: Record<string, number>;
      facilitySites: { cap: number; occupied: number; mineCaps: Record<string, number | null> };
    }>;
    expect(listed).toHaveLength(BODIES.length);
    const chariklo = listed.find((row) => row.id === "chariklo");
    expect(chariklo).toMatchObject({
      name: "Chariklo",
      kind: "asteroid",
      parentId: "sun",
      deposits: { water_ice: 0.8, organics: 0.35 },
    });
    expect(chariklo?.sunDistanceAu).toBeCloseTo(sunDistanceAu("chariklo", ctx.sim.simTime), 6);
    expect(chariklo?.semiMajorAxisAu).toBeCloseTo(15.75156, 5);
    expect(chariklo?.facilitySites).toMatchObject({
      cap: 4,
      occupied: 0,
      mineCaps: { water_ice: 2, metal_ore: null, rare_minerals: null, organics: 1, helium_3: null },
    });

    const rules = worldRules();
    const caps = (rules.facilitySites as { caps: Array<Record<string, unknown>> }).caps;
    expect(caps.find((row) => row.bodyId === "chariklo")).toEqual({
      bodyId: "chariklo",
      sites: 4,
      waterMines: 2,
      metalMines: null,
      rareMines: null,
      organicsMines: 1,
      helium3Mines: null,
    });
    const served = await ctx.app.inject({ method: "GET", url: "/api/world/recipes" });
    expect(served.json().facilitySites.caps.find((row: { bodyId: string }) => row.bodyId === "chariklo")).toMatchObject({
      sites: 4,
      waterMines: 2,
      metalMines: null,
      rareMines: null,
      organicsMines: 1,
      helium3Mines: null,
    });

    for (const from of ["titan", "enceladus", "rhea", "iapetus", "titania", "oberon"]) {
      const plan = await ctx.app.inject({ method: "GET", url: `/api/routes/plan?from=${from}&to=chariklo` });
      expect(plan.statusCode, plan.body).toBe(200);
      const options = plan.json().options as Array<{ deltaV: number; departAt: number; arriveAt: number }>;
      expect(options.length).toBeGreaterThan(0);
      for (const option of options) {
        expect(Number.isFinite(option.deltaV)).toBe(true);
        expect(option.deltaV).toBeGreaterThan(0);
        expect(option.arriveAt).toBeGreaterThan(option.departAt);
      }
    }

    expect((ctx.sim.db.prepare("SELECT COUNT(*) AS n FROM facilities WHERE body_id = 'chariklo'").get() as { n: number }).n).toBe(0);
    expect((ctx.sim.db.prepare("SELECT COUNT(*) AS n FROM warehouses WHERE body_id = 'chariklo'").get() as { n: number }).n).toBe(0);
    expect((ctx.sim.db.prepare("SELECT COALESCE(SUM(tons), 0) AS n FROM body_stock WHERE body_id = 'chariklo'").get() as { n: number }).n).toBe(0);
    expect((ctx.sim.db.prepare("SELECT credits FROM body_purses WHERE body_id = 'chariklo'").get() as { credits: number }).credits).toBe(0);
  });

  it("enforces Chariklo deposit, mine, and site caps", async () => {
    const ctx = await boot();
    const corp = await register(ctx, "Centaur Depot");
    stockAt(ctx, corp.id, "chariklo", { refined_metals: 80, machinery_parts: 40, electronics: 8 });
    const build = (recipe: string) =>
      ctx.app.inject({
        method: "POST",
        url: "/api/construction",
        headers: auth(corp.token),
        payload: { bodyId: "chariklo", recipe },
      });

    expect((await build("mine_metal")).json().error).toBe("no_deposit");
    expect((await build("mine_rare")).json().error).toBe("no_deposit");
    expect((await build("harvester_helium_3")).json().error).toBe("no_deposit");

    expect((await build("mine_water")).statusCode).toBe(200);
    expect((await build("mine_water")).statusCode).toBe(200);
    const waterCap = await build("mine_water");
    expect(waterCap.statusCode).toBe(400);
    expect(waterCap.json().error).toBe("mine_cap");
    expect(waterCap.json().message).toMatch(/water_ice mine cap is 2/);

    expect((await build("extractor_organics")).statusCode).toBe(200);
    const organicsCap = await build("extractor_organics");
    expect(organicsCap.statusCode).toBe(400);
    expect(organicsCap.json().error).toBe("mine_cap");
    expect(organicsCap.json().message).toMatch(/organics mine cap is 1/);

    expect((await build("refinery_propellant")).statusCode).toBe(200);
    const full = await build("refinery_metals");
    expect(full.statusCode).toBe(400);
    expect(full.json().error).toBe("site_cap");
    expect(full.json().message).toMatch(/site cap is 4/);
    expect(siteCount(ctx, "chariklo")).toBe(4);
  });
});

describe("dwarf planet Eris", () => {
  it("lists Eris with a heliocentric scattered-disc orbit, routes, and an empty frontier book", async () => {
    const ctx = await boot();
    const body = getBody("eris");
    expect(body.name).toBe("Eris");
    expect(body.kind).toBe("dwarf");
    expect(body.parentId).toBe("sun");
    expect(body.systemView).toBe(true);
    expect(body.orbit?.model).toBe("fixed");
    expect(body.radiusKm).toBe(1163);
    expect(body.mu).toBeCloseTo(1098.99, 2);
    if (body.orbit?.model === "fixed") {
      expect(body.orbit.e).toBeCloseTo(0.4325050983, 6);
      expect(body.orbit.iDeg).toBeGreaterThan(40);
    }
    expect(BODIES.map((row) => row.id)).toContain("eris");
    const live = sunDistanceAu("eris", ctx.sim.simTime);
    const mean = semiMajorAxisAu("eris", ctx.sim.simTime);
    expect(Number.isFinite(live)).toBe(true);
    expect(Number.isFinite(mean)).toBe(true);
    expect(semiMajorAxisAu("eris", 0)).toBeCloseTo(68.13986865, 5);
    expect(mean).toBeCloseTo(68.13986865, 5);
    expect(sunDistanceAu("eris", 0)).toBeGreaterThan(96.5);
    expect(sunDistanceAu("eris", 0)).toBeLessThan(97.8);
    expect(live).toBeGreaterThan(94);
    expect(live).toBeLessThan(98);
    const helio = sunDistanceAu("eris", ctx.sim.simTime);
    expect(helio).toBeGreaterThan(semiMajorAxisAu("pluto", ctx.sim.simTime));

    const listed = (await ctx.app.inject({ method: "GET", url: "/api/world/bodies" })).json() as Array<{
      id: string;
      name: string;
      kind: string;
      parentId: string | null;
      sunDistanceAu: number;
      semiMajorAxisAu: number;
      deposits: Record<string, number>;
      facilitySites: { cap: number; occupied: number; mineCaps: Record<string, number | null> };
    }>;
    expect(listed).toHaveLength(BODIES.length);
    const eris = listed.find((row) => row.id === "eris");
    expect(eris).toMatchObject({
      name: "Eris",
      kind: "dwarf",
      parentId: "sun",
      deposits: { helium_3: 0.9, rare_minerals: 0.65, water_ice: 0.85 },
    });
    expect(eris?.sunDistanceAu).toBeCloseTo(sunDistanceAu("eris", ctx.sim.simTime), 6);
    expect(eris?.semiMajorAxisAu).toBeCloseTo(68.13986865, 5);
    expect(eris?.facilitySites).toMatchObject({
      cap: 6,
      occupied: 0,
      mineCaps: { helium_3: 2, rare_minerals: 2, water_ice: 2, metal_ore: null, organics: null },
    });

    const rules = worldRules();
    const caps = (rules.facilitySites as { caps: Array<Record<string, unknown>> }).caps;
    expect(caps.find((row) => row.bodyId === "eris")).toEqual({
      bodyId: "eris",
      sites: 6,
      waterMines: 2,
      metalMines: null,
      rareMines: 2,
      organicsMines: null,
      helium3Mines: 2,
    });
    const served = await ctx.app.inject({ method: "GET", url: "/api/world/recipes" });
    expect(served.json().facilitySites.caps.find((row: { bodyId: string }) => row.bodyId === "eris")).toMatchObject({
      sites: 6,
      waterMines: 2,
      metalMines: null,
      rareMines: 2,
      organicsMines: null,
      helium3Mines: 2,
    });

    for (const from of ["pluto", "triton", "earth"]) {
      const plan = await ctx.app.inject({ method: "GET", url: `/api/routes/plan?from=${from}&to=eris` });
      expect(plan.statusCode, plan.body).toBe(200);
      const options = plan.json().options as Array<{ deltaV: number; departAt: number; arriveAt: number }>;
      expect(options.length).toBeGreaterThan(0);
      for (const option of options) {
        expect(Number.isFinite(option.deltaV)).toBe(true);
        expect(option.deltaV).toBeGreaterThan(0);
        expect(option.arriveAt).toBeGreaterThan(option.departAt);
      }
    }

    expect((ctx.sim.db.prepare("SELECT COUNT(*) AS n FROM facilities WHERE body_id = 'eris'").get() as { n: number }).n).toBe(0);
    expect((ctx.sim.db.prepare("SELECT COUNT(*) AS n FROM warehouses WHERE body_id = 'eris'").get() as { n: number }).n).toBe(0);
    expect((ctx.sim.db.prepare("SELECT COALESCE(SUM(tons), 0) AS n FROM body_stock WHERE body_id = 'eris'").get() as { n: number }).n).toBe(0);
    expect((ctx.sim.db.prepare("SELECT credits FROM body_purses WHERE body_id = 'eris'").get() as { credits: number }).credits).toBe(0);
  });

  it("enforces Eris deposit, mine, and site caps", async () => {
    const ctx = await boot();
    const corp = await register(ctx, "Scattered Disc");
    stockAt(ctx, corp.id, "eris", { refined_metals: 120, machinery_parts: 80, electronics: 16 });
    const build = (recipe: string) =>
      ctx.app.inject({
        method: "POST",
        url: "/api/construction",
        headers: auth(corp.token),
        payload: { bodyId: "eris", recipe },
      });

    expect((await build("mine_metal")).json().error).toBe("no_deposit");
    expect((await build("extractor_organics")).json().error).toBe("no_deposit");

    expect((await build("harvester_helium_3")).statusCode).toBe(200);
    expect((await build("harvester_helium_3")).statusCode).toBe(200);
    const heliumCap = await build("harvester_helium_3");
    expect(heliumCap.statusCode).toBe(400);
    expect(heliumCap.json().error).toBe("mine_cap");
    expect(heliumCap.json().message).toMatch(/helium_3 mine cap is 2/);

    expect((await build("mine_water")).statusCode).toBe(200);
    expect((await build("mine_water")).statusCode).toBe(200);
    const waterCap = await build("mine_water");
    expect(waterCap.statusCode).toBe(400);
    expect(waterCap.json().error).toBe("mine_cap");
    expect(waterCap.json().message).toMatch(/water_ice mine cap is 2/);

    expect((await build("mine_rare")).statusCode).toBe(200);
    expect((await build("mine_rare")).statusCode).toBe(200);
    const full = await build("mine_rare");
    expect(full.statusCode).toBe(400);
    expect(full.json().error).toBe("site_cap");
    expect(full.json().message).toMatch(/site cap is 6/);
    expect(siteCount(ctx, "eris")).toBe(6);
  });
});

describe("Earth-Moon L5 station", () => {
  function separationDeg(a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }): number {
    const c = dot(a, b) / (norm(a) * norm(b));
    return (Math.acos(Math.min(1, Math.max(-1, c))) * 180) / Math.PI;
  }

  it("publishes the station, a worn Terra slipway, and finite routes", async () => {
    const ctx = await boot();
    const body = getBody("earth_l5");
    expect(body.kind).toBe("station");
    expect(body.name).toBe("Earth-Moon L5");
    expect(body.parentId).toBe("earth");
    expect(body.mu).toBe(0);
    expect(body.description.length).toBeGreaterThanOrEqual(80);
    expect(body.grokipediaUrl).toBe("https://grokipedia.com/page/Lagrange_point");
    expect(DEPOSITS.earth_l5).toEqual({});
    expect(SITE_CAPS.earth_l5).toEqual({ sites: 6, water: null, metal: null, rare: null, organics: null, helium: null });
    expect(escapeDeltaV("earth_l5")).toBe(0);
    expect(escapeDeltaV("earth_l5")).toBeLessThan(escapeDeltaV("moon"));
    expect(escapeDeltaV("earth_l5")).toBeLessThan(escapeDeltaV("earth"));

    for (const t of [0, ctx.sim.simTime]) {
      const sep = separationDeg(relativeState("moon", t).r, relativeState("earth_l5", t).r);
      expect(sep).toBeGreaterThan(50);
      expect(sep).toBeLessThan(70);
    }

    const listed = (await ctx.app.inject({ method: "GET", url: "/api/world/bodies" })).json() as Array<{
      id: string;
      name: string;
      kind: string;
      description: string;
      grokipediaUrl: string;
      deposits: Record<string, number>;
      facilitySites: { cap: number; occupied: number; unclaimed: number; mineCaps: Record<string, number | null> };
    }>;
    expect(listed).toHaveLength(BODIES.length);
    const row = listed.find((entry) => entry.id === "earth_l5");
    expect(row).toMatchObject({
      name: "Earth-Moon L5",
      kind: "station",
      description: body.description,
      grokipediaUrl: body.grokipediaUrl,
      deposits: {},
    });
    expect(row?.facilitySites).toMatchObject({
      cap: 6,
      occupied: 1,
      unclaimed: 5,
      mineCaps: { water_ice: null, metal_ore: null, rare_minerals: null, organics: null, helium_3: null },
    });

    const rules = worldRules();
    const caps = (rules.facilitySites as { caps: Array<Record<string, unknown>> }).caps;
    expect(caps.find((entry) => entry.bodyId === "earth_l5")).toEqual({
      bodyId: "earth_l5",
      sites: 6,
      waterMines: null,
      metalMines: null,
      rareMines: null,
      organicsMines: null,
      helium3Mines: null,
    });
    const served = await ctx.app.inject({ method: "GET", url: "/api/world/recipes" });
    expect(served.json().facilitySites.caps.find((entry: { bodyId: string }) => entry.bodyId === "earth_l5").sites).toBe(6);

    const yard = ctx.sim.db.prepare(
      `SELECT f.name, f.kind, f.condition, f.ask_price, f.body_id, c.name AS owner
       FROM facilities f JOIN corporations c ON c.id = f.owner_corp_id
       WHERE f.name = 'Lagrange Slipway 1'`,
    ).get() as { name: string; kind: string; condition: number; ask_price: number; body_id: string; owner: string };
    expect(yard).toMatchObject({ name: "Lagrange Slipway 1", kind: "shipyard", body_id: "earth_l5", owner: "Terra Directorate", ask_price: 45000 });
    expect(yard.condition).toBeCloseTo(0.25, 6);
    expect(yard.condition).toBeCloseTo(CONDITION_FLOOR, 6);
    expect(siteCount(ctx, "earth_l5")).toBe(1);
    expect((ctx.sim.db.prepare("SELECT COUNT(*) AS n FROM warehouses WHERE body_id = 'earth_l5'").get() as { n: number }).n).toBe(0);
    const l5Stock = ctx.sim.db
      .prepare("SELECT commodity FROM body_stock WHERE body_id = 'earth_l5' AND tons > 0 ORDER BY commodity")
      .all() as Array<{ commodity: string }>;
    expect(l5Stock.map((row) => row.commodity)).toEqual(["life_support", "machinery_parts", "propellant"]);

    for (const other of ["earth", "moon", "mars", "bennu", "ceres"]) {
      for (const [from, to] of [
        ["earth_l5", other],
        [other, "earth_l5"],
      ] as const) {
        const plan = await ctx.app.inject({ method: "GET", url: `/api/routes/plan?from=${from}&to=${to}` });
        expect(plan.statusCode, `${from}->${to} ${plan.body}`).toBe(200);
        const options = plan.json().options as Array<{ deltaV: number; deltaVDepart: number; deltaVArrive: number }>;
        expect(options.length).toBeGreaterThan(0);
        for (const option of options) {
          expect(Number.isFinite(option.deltaV)).toBe(true);
          expect(Number.isFinite(option.deltaVDepart)).toBe(true);
          expect(Number.isFinite(option.deltaVArrive)).toBe(true);
          expect(option.deltaV).toBeGreaterThan(0);
        }
      }
    }
  });

  it("refuses mines at L5 and fills the six bays with plants, not warehouses", async () => {
    const ctx = await boot();
    const corp = await register(ctx, "Slipway Hands");
    ctx.sim.db.prepare("UPDATE corporations SET credits = 500000, reserved_credits = 0 WHERE id = ?").run(corp.id);
    stockAt(ctx, corp.id, "earth_l5", { refined_metals: 200, machinery_parts: 80, electronics: 20 });
    const build = (recipe: string) =>
      ctx.app.inject({
        method: "POST",
        url: "/api/construction",
        headers: auth(corp.token),
        payload: { bodyId: "earth_l5", recipe },
      });

    for (const recipe of ["mine_water", "mine_metal", "mine_rare", "extractor_organics", "harvester_helium_3"]) {
      const denied = await build(recipe);
      expect(denied.statusCode, denied.body).toBe(400);
      expect(denied.json().error).toBe("no_deposit");
    }
    expect(siteCount(ctx, "earth_l5")).toBe(1);

    const warehouse = await build("warehouse_small");
    expect(warehouse.statusCode, warehouse.body).toBe(200);
    expect(siteCount(ctx, "earth_l5")).toBe(1);

    for (const recipe of ["refinery_propellant", "refinery_metals", "factory_life_support", "factory_parts", "shipyard"]) {
      const planted = await build(recipe);
      expect(planted.statusCode, planted.body).toBe(200);
    }
    expect(siteCount(ctx, "earth_l5")).toBe(6);
    const full = await build("factory_electronics");
    expect(full.statusCode).toBe(400);
    expect(full.json().error).toBe("site_cap");
    expect(full.json().message).toMatch(/site cap is 6/);
    const anotherWarehouse = await build("warehouse_small");
    expect(anotherWarehouse.statusCode, anotherWarehouse.body).toBe(200);
    expect(siteCount(ctx, "earth_l5")).toBe(6);
  });

  it("seeds the legacy personas and stores an optional backstory on a new corporation", async () => {
    const approved = {
      "Terra Directorate":
        "Terra Directorate is the corporate receiver of Old Earth—the bloated, prestigious conglomerate that absorbed the last sovereign ministries after the nation-states went insolvent. It still sits on deep cash reserves, Kourou Yard, and Earth's biosphere (`organics`), but its metal pits are picked over, its plants are aging, and about 2,700 residents in six worn cities burn through payroll, `life_support`, and `biotech` every single day. It plays like an imperious but quietly desperate old-money titan: it protects its cash runway, sells off dead-weight assets (like mothballed orbital drydocks) before upkeep bleeds it dry, imports cheap off-world ore and water, and leverages its high-tech factories (`machinery_parts`, `electronics`, `biotech`) and Earth's market gravity to keep upstarts paying tribute.",
      "Luna Compact":
        "Luna Compact is a tight-lipped cis-lunar cartel of vault-keepers, fuel brokers, and regolith barons who privatized the Moon while Earth was arguing over treaties. Its home body is packed with worn plants: a greenhouse, a small electronics line, and a biotech lab that imports `organics`, plus the propellant works and the Moon's scarce `rare_minerals` and `helium_3`. It has no interest in grand ideology—only spreads and storage rents at Shackleton Vault. It plays like a ruthless Swiss bank in vacuum: it stays lean on cash, never overextends on speculative deep-space vanity runs, corners cis-lunar fuel and warehousing, buys `life_support` when the greenhouse falls short, and treats every newcomer as either a paying tenant or a distressed asset waiting to be bought at a discount.",
      "Mars Authority":
        "Mars Authority is the syndicalist-corporate frontier machine that turned the red planet's domes, ice mines, and Mariner Yard into the gateway to the Belt. Its infrastructure is dusty and worn and the 1,000 residents in its two cities keep its greenhouses running near capacity, but it has cheap `water_ice`, `propellant`, and a fierce chip on its shoulder about Earth's old-world decay. It plays like an ambitious industrial pioneer: it repairs and expands its Martian base fast, undercuts Terra on `life_support` and cis-Martian shipping, pushes early claims into the Near-Earth Asteroids and Main Belt (`Ceres`, `Vesta`, `Psyche`) before the inner-system bankers lock them up, and backs bold long-haul expansion whenever its fuel margins allow.",
    };
    expect(LEGACY_BACKSTORIES).toEqual(approved);
    for (const [name, text] of Object.entries(approved)) {
      expect(text.startsWith(`${name} is `)).toBe(true);
      expect(text).not.toMatch(/\b[Yy]ou\b/);
      expect(text).not.toMatch(/\byour\b/);
    }

    const ctx = await boot();
    const board = (await ctx.app.inject({ method: "GET", url: "/api/leaderboard" })).json() as Array<{ id: string; name: string; backstory: string }>;
    const snap = (await ctx.app.inject({ method: "GET", url: "/api/world/snapshot" })).json() as { leaderboard: Array<{ id: string; name: string; backstory: string }> };
    for (const [name, text] of Object.entries(approved)) {
      const row = board.find((entry) => entry.name === name);
      expect(row?.backstory).toBe(text);
      const listed = snap.leaderboard.find((entry) => entry.name === name);
      expect(listed?.backstory).toBe(text);
      const profile = await ctx.app.inject({ method: "GET", url: `/api/corporations/${row?.id}` });
      expect(profile.statusCode, profile.body).toBe(200);
      expect(profile.json().backstory).toBe(text);
      const token = (await ctx.app.inject({ method: "GET", url: `/api/corporations/${row?.id}/token` })).json().token as string;
      const briefing = await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(token) });
      expect(briefing.statusCode, briefing.body).toBe(200);
      expect(briefing.json().corp.backstory).toBe(text);
    }

    const plain = await ctx.app.inject({ method: "POST", url: "/api/corporations", payload: { name: "Quiet Claim" } });
    expect(plain.statusCode, plain.body).toBe(200);
    expect(plain.json().corporation.backstory).toBe("");
    const plainProfile = await ctx.app.inject({ method: "GET", url: `/api/corporations/${plain.json().corporation.id}` });
    expect(plainProfile.json().backstory).toBe("");

    const loud = await ctx.app.inject({
      method: "POST",
      url: "/api/corporations",
      payload: { name: "Loud Claim", backstory: "  A belt prospector with a long memory.  " },
    });
    expect(loud.statusCode, loud.body).toBe(200);
    expect(loud.json().corporation.backstory).toBe("A belt prospector with a long memory.");
    const loudId = loud.json().corporation.id as string;
    expect((await ctx.app.inject({ method: "GET", url: `/api/corporations/${loudId}` })).json().backstory).toBe("A belt prospector with a long memory.");
    const loudBrief = await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(loud.json().token as string) });
    expect(loudBrief.json().corp.backstory).toBe("A belt prospector with a long memory.");

    const blank = await ctx.app.inject({ method: "POST", url: "/api/corporations", payload: { name: "Blank Claim", backstory: "   " } });
    expect(blank.statusCode, blank.body).toBe(200);
    expect(blank.json().corporation.backstory).toBe("");

    const notText = await ctx.app.inject({ method: "POST", url: "/api/corporations", payload: { name: "Numbered Claim", backstory: 4 } });
    expect(notText.statusCode).toBe(400);
    expect(notText.json().error).toBe("bad_backstory");

    const tooLong = await ctx.app.inject({
      method: "POST",
      url: "/api/corporations",
      payload: { name: "Novel Claim", backstory: "x".repeat(BACKSTORY_MAX + 1) },
    });
    expect(tooLong.statusCode).toBe(400);
    expect(tooLong.json().error).toBe("bad_backstory");
    expect((await ctx.app.inject({ method: "GET", url: "/api/leaderboard" })).json().some((row: { name: string }) => row.name === "Novel Claim")).toBe(false);

    const revised = await ctx.app.inject({
      method: "PATCH",
      url: "/api/me",
      headers: auth(loud.json().token as string),
      payload: { backstory: "  Revised persona.  " },
    });
    expect(revised.statusCode, revised.body).toBe(200);
    expect(revised.json()).toEqual({ id: loudId, name: "Loud Claim", backstory: "Revised persona." });
    expect((await ctx.app.inject({ method: "GET", url: `/api/corporations/${loudId}` })).json().backstory).toBe("Revised persona.");

    const cleared = await ctx.app.inject({
      method: "PATCH",
      url: "/api/me",
      headers: auth(loud.json().token as string),
      payload: { backstory: "" },
    });
    expect(cleared.statusCode, cleared.body).toBe(200);
    expect(cleared.json().backstory).toBe("");

    const missingField = await ctx.app.inject({
      method: "PATCH",
      url: "/api/me",
      headers: auth(loud.json().token as string),
      payload: {},
    });
    expect(missingField.statusCode).toBe(400);
    expect(missingField.json().error).toBe("bad_backstory");

    const denied = await ctx.app.inject({ method: "PATCH", url: "/api/me", payload: { backstory: "no token" } });
    expect(denied.statusCode).toBe(401);

    const schema = await ctx.app.inject({ method: "GET", url: "/api/schema" });
    const routes = schema.json().routes as Array<{ method: string; path: string; summary: string; exampleResponse: { backstory?: string } }>;
    expect(routes.some((route) => route.method === "PATCH" && route.path === "/api/me")).toBe(true);
    expect(routes.find((route) => route.path === "/api/corporations/:id")?.summary).toMatch(/backstory/);
    expect(routes.find((route) => route.path === "/api/corporations/:id")?.exampleResponse.backstory).toBe("");
    expect(routes.find((route) => route.path === "/api/leaderboard")?.exampleResponse).toEqual(
      expect.arrayContaining([expect.objectContaining({ backstory: "" })]),
    );
  });

  it("fills blank legacy backstories once, then leaves a cleared persona cleared", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "acs-"));
    const dbPath = path.join(dir, "acs.db");
    const first = await createApp({ dbPath, tick: false });
    const terraId = (first.sim.db.prepare("SELECT id FROM corporations WHERE name = 'Terra Directorate'").get() as { id: string }).id;
    first.sim.db.prepare("UPDATE corporations SET backstory = '' WHERE name = 'Terra Directorate'").run();
    first.sim.db.prepare("DELETE FROM meta WHERE key = 'legacy_backstory'").run();
    await first.close();

    const second = await createApp({ dbPath, tick: false });
    open.push(second);
    const restored = await second.app.inject({ method: "GET", url: `/api/corporations/${terraId}` });
    expect(restored.json().backstory).toBe(LEGACY_BACKSTORIES["Terra Directorate"]);
    const token = (await second.app.inject({ method: "GET", url: `/api/corporations/${terraId}/token` })).json().token as string;
    const cleared = await second.app.inject({
      method: "PATCH",
      url: "/api/me",
      headers: auth(token),
      payload: { backstory: "" },
    });
    expect(cleared.statusCode, cleared.body).toBe(200);
    await second.close();
    open.pop();

    const third = await createApp({ dbPath, tick: false });
    open.push(third);
    const again = await third.app.inject({ method: "GET", url: `/api/corporations/${terraId}` });
    expect(again.json().backstory).toBe("");
    const luna = await third.app.inject({
      method: "GET",
      url: `/api/corporations/${(third.sim.db.prepare("SELECT id FROM corporations WHERE name = 'Luna Compact'").get() as { id: string }).id}`,
    });
    expect(luna.json().backstory).toBe(LEGACY_BACKSTORIES["Luna Compact"]);
  });

  it("replaces a retired second-person persona and leaves a rewritten one", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "acs-"));
    const dbPath = path.join(dir, "acs.db");
    const first = await createApp({ dbPath, tick: false });
    const terraId = (first.sim.db.prepare("SELECT id FROM corporations WHERE name = 'Terra Directorate'").get() as { id: string }).id;
    const marsId = (first.sim.db.prepare("SELECT id FROM corporations WHERE name = 'Mars Authority'").get() as { id: string }).id;
    first.sim.db.prepare("UPDATE corporations SET backstory = ? WHERE id = ?").run(RETIRED_LEGACY_BACKSTORIES["Terra Directorate"], terraId);
    first.sim.db.prepare("UPDATE corporations SET backstory = ? WHERE id = ?").run("Mars keeps its own words.", marsId);
    await first.close();

    const second = await createApp({ dbPath, tick: false });
    open.push(second);
    const terra = await second.app.inject({ method: "GET", url: `/api/corporations/${terraId}` });
    expect(terra.json().backstory).toBe(LEGACY_BACKSTORIES["Terra Directorate"]);
    const mars = await second.app.inject({ method: "GET", url: `/api/corporations/${marsId}` });
    expect(mars.json().backstory).toBe("Mars keeps its own words.");
  });
});

describe("luxury goods", () => {
  const upkeep = { life_support: 20, electronics: 2, biotech: 2, machinery_parts: 5 };

  function conditionOf(ctx: AppContext, id: string): number {
    return (ctx.sim.db.prepare("SELECT condition FROM facilities WHERE id = ?").get(id) as { condition: number }).condition;
  }

  it("publishes the commodity, the factory, and the city bonuses", async () => {
    const ctx = await boot();
    expect(COMMODITIES).toContain("luxury_goods");
    expect(REFERENCE_PRICES.luxury_goods).toBe(2500);
    expect(REFERENCE_PRICES.luxury_goods).toBeGreaterThan(REFERENCE_PRICES.biotech);
    expect(REFERENCE_PRICES.luxury_goods).toBeGreaterThan(REFERENCE_PRICES.electronics);
    expect(LUXURY_PER_RESIDENT_DAY).toBe(0.0002);
    expect(LUXURY_RECOVERY_BONUS).toBe(0.5);
    expect(LUXURY_MINT_BONUS).toBe(0.25);
    expect(cityRecoveryPerDay(0)).toBe(CONDITION_RECOVER_PER_DAY);
    expect(cityRecoveryPerDay(1)).toBeCloseTo(CONDITION_RECOVER_PER_DAY * 1.5, 8);
    expect(cityRecoveryPerDay(0.5)).toBeCloseTo(CONDITION_RECOVER_PER_DAY * 1.25, 8);
    expect(residentMintScale(0)).toBe(1);
    expect(residentMintScale(1)).toBe(1.25);
    expect(residentMintScale(0.5)).toBe(1.125);
    expect(luxuryFulfillment(0, 1)).toBe(0);
    expect(luxuryFulfillment(1, 0)).toBe(0);
    expect(luxuryFulfillment(0.5, 1)).toBe(0.5);
    expect(luxuryFulfillment(2, 1)).toBe(1);
    expect(WORKERS.factory_luxury).toBe(40);
    expect(TRANSFORMS.factory_luxury).toEqual({ out: "luxury_goods", inputs: { rare_minerals: 0.5, organics: 0.4, electronics: 0.1 } });
    expect(BUILD.factory_luxury).toMatchObject({
      facilityKind: "factory_luxury",
      days: 6,
      credits: 26000,
      capacity: 1.5,
      materials: { refined_metals: 10, machinery_parts: 6, electronics: 3 },
    });
    const revenue = REFERENCE_PRICES.luxury_goods;
    const cost = 0.5 * REFERENCE_PRICES.rare_minerals + 0.4 * REFERENCE_PRICES.organics + 0.1 * REFERENCE_PRICES.electronics;
    expect(revenue - cost).toBeGreaterThan(0);

    const rules = await ctx.app.inject({ method: "GET", url: "/api/world/recipes" });
    expect(rules.json().commodities).toContain("luxury_goods");
    expect(rules.json().referencePrices.luxury_goods).toBe(2500);
    expect(rules.json().localExchange.baseTargetTonsAtSiteCap10.luxury_goods).toBe(8);
    expect(rules.json().population.luxuryTonnesPerResidentPerDay).toBe(LUXURY_PER_RESIDENT_DAY);
    expect(rules.json().population.cities.luxuryRecoveryBonus).toBe(0.5);
    expect(rules.json().population.cities.luxuryMintBonus).toBe(0.25);
    expect(rules.json().condition.recoveryPerDay).toBe(CONDITION_RECOVER_PER_DAY);
    expect(rules.json().condition.cityLuxuryRecoveryBonus).toBe(0.5);
    expect(rules.json().localExchange.mintPerResidentDay).toBe(EXCHANGE_MINT_PER_RESIDENT_DAY);
    expect(rules.json().localExchange.mintPurseCapPerSite).toBe(EXCHANGE_MINT_PURSE_CAP_PER_SITE);
    const luxury = rules.json().production.find((row: { facilityKind: string }) => row.facilityKind === "factory_luxury");
    expect(luxury.output).toBe("luxury_goods");
    expect(luxury.workers).toBe(40);
    expect(luxury.inputsPerTonneOutput).toEqual({ rare_minerals: 0.5, organics: 0.4, electronics: 0.1 });

    const schema = await ctx.app.inject({ method: "GET", url: "/api/schema" });
    const recipes = schema.json().routes.find((route: { path: string }) => route.path === "/api/world/recipes");
    expect(recipes.exampleResponse.commodities).toContain("luxury_goods");
    expect(recipes.exampleResponse.referencePrices.luxury_goods).toBe(2500);
    expect(recipes.exampleResponse.population.luxuryTonnesPerResidentPerDay).toBe(LUXURY_PER_RESIDENT_DAY);
    expect(recipes.exampleResponse.population.cities.luxuryMintBonus).toBe(LUXURY_MINT_BONUS);
    expect(recipes.exampleResponse.population.cities.luxuryRecoveryBonus).toBe(LUXURY_RECOVERY_BONUS);
    expect(recipes.exampleResponse.condition.cityLuxuryRecoveryBonus).toBe(LUXURY_RECOVERY_BONUS);

    const plants = ctx.sim.db.prepare("SELECT name, body_id AS bodyId, condition FROM facilities WHERE kind = 'factory_luxury'").all() as Array<{
      name: string;
      bodyId: string;
      condition: number;
    }>;
    expect(plants).toHaveLength(1);
    expect(plants[0]?.name).toBe("Quito Atelier");
    expect(plants[0]?.bodyId).toBe("earth");
    expect(plants[0]?.condition).toBeCloseTo(0.45, 6);
    const stocked = ctx.sim.db.prepare("SELECT COUNT(*) AS n FROM lots WHERE commodity = 'luxury_goods'").get() as { n: number };
    expect(stocked.n).toBe(0);
    expect(exchangeTons(ctx, "earth", "luxury_goods")).toBe(0);
  });

  it("draws luxury from the owner's stock, reports fulfillment per city, and posts no orders", async () => {
    const ctx = await boot();
    const corp = await register(ctx, "Jewelers");
    insertCity(ctx, "fac_lux_a", corp.id, "vesta", 1000, 1);
    insertCity(ctx, "fac_lux_b", corp.id, "vesta", 1000, 1);
    stockAt(ctx, corp.id, "vesta", { ...upkeep, luxury_goods: 0.2 });
    stockAt(ctx, corp.id, "ceres", { luxury_goods: 1 });
    const beforeOrders = (ctx.sim.db.prepare("SELECT COUNT(*) AS n FROM orders WHERE corp_id = ?").get(corp.id) as { n: number }).n;
    const detail = await ctx.app.inject({ method: "GET", url: "/api/facilities/fac_lux_a" });
    expect(detail.json().luxuryNeedPerDay).toBeCloseTo(1000 * LUXURY_PER_RESIDENT_DAY, 6);
    expect(detail.json().luxuryFulfillment).toBeCloseTo(0.5, 6);
    const profile = await ctx.app.inject({ method: "GET", url: `/api/corporations/${corp.id}` });
    const cities = profile.json().residents[0].cities as Array<{ id: string; luxuryNeedPerDay: number; luxuryFulfillment: number }>;
    expect(cities.map((city) => city.id).sort()).toEqual(["fac_lux_a", "fac_lux_b"]);
    for (const city of cities) {
      expect(city.luxuryNeedPerDay).toBeCloseTo(0.2, 6);
      expect(city.luxuryFulfillment).toBeCloseTo(0.5, 6);
    }
    const snap = await ctx.app.inject({ method: "GET", url: "/api/world/snapshot" });
    const shown = snap.json().facilities.find((row: { id: string }) => row.id === "fac_lux_b");
    expect(shown.luxuryNeedPerDay).toBeCloseTo(0.2, 6);
    expect(shown.luxuryFulfillment).toBeCloseTo(0.5, 6);

    ctx.sim.advance(6 * 3600);
    const stepNeed = 2000 * LUXURY_PER_RESIDENT_DAY * 0.25;
    expect(heldTons(ctx, "Jewelers", "vesta", "luxury_goods")).toBeCloseTo(0.2 - stepNeed, 6);
    expect(heldTons(ctx, "Jewelers", "ceres", "luxury_goods")).toBeCloseTo(1, 6);
    const orders = ctx.sim.db.prepare("SELECT COUNT(*) AS n FROM orders WHERE corp_id = ?").get(corp.id) as { n: number };
    const standing = ctx.sim.db.prepare("SELECT COUNT(*) AS n FROM standing_orders WHERE corp_id = ?").get(corp.id) as { n: number };
    expect(orders.n).toBe(beforeOrders);
    expect(standing.n).toBe(0);

    const reserved = await register(ctx, "Locked Jewels");
    insertCity(ctx, "fac_lux_lock", reserved.id, "psyche", 1000, 1);
    stockAt(ctx, reserved.id, "psyche", { ...upkeep, luxury_goods: 1 });
    ctx.sim.db.prepare("UPDATE lots SET reserved_tons = tons WHERE container_id = ? AND commodity = 'luxury_goods'").run(`box_${reserved.id}_psyche`);
    const locked = await ctx.app.inject({ method: "GET", url: "/api/facilities/fac_lux_lock" });
    expect(locked.json().luxuryFulfillment).toBe(0);
    ctx.sim.advance(6 * 3600);
    expect(heldTons(ctx, "Locked Jewels", "psyche", "luxury_goods")).toBeCloseTo(1, 6);
  });

  it("scales recovery and the resident mint with fulfillment, and leaves a dry city unchanged", async () => {
    const ctx = await boot();
    const dry = await register(ctx, "No Jewels");
    const half = await register(ctx, "Half Jewels");
    const full = await register(ctx, "Full Jewels");
    const plain = await register(ctx, "Plain Pit");
    insertCity(ctx, "fac_dry_city", dry.id, "vesta", 1000, 0.4);
    insertCity(ctx, "fac_half_city", half.id, "ceres", 1000, 0.4);
    insertCity(ctx, "fac_full_city", full.id, "pallas", 1000, 0.4);
    ctx.sim.db
      .prepare(
        "INSERT INTO facilities (id, body_id, owner_corp_id, kind, name, capacity, active, ask_price, condition, created_sim_time) VALUES ('fac_plain_pit', 'pallas', ?, 'mine_metal', 'Pit', 10, 1, NULL, 0.4, ?)",
      )
      .run(plain.id, ctx.sim.simTime);
    const residents = cityResidentCount(1000, 0.4);
    const stepNeed = residents * LUXURY_PER_RESIDENT_DAY * 0.25;
    stockAt(ctx, dry.id, "vesta", upkeep);
    stockAt(ctx, half.id, "ceres", { ...upkeep, luxury_goods: stepNeed * 0.5 });
    stockAt(ctx, full.id, "pallas", { ...upkeep, luxury_goods: stepNeed });
    stockAt(ctx, plain.id, "pallas", { ...upkeep, luxury_goods: 5 });
    ctx.sim.advance(6 * 3600);
    const base = CONDITION_RECOVER_PER_DAY * 0.25;
    expect(conditionOf(ctx, "fac_dry_city")).toBeCloseTo(0.4 + base, 6);
    expect(conditionOf(ctx, "fac_half_city")).toBeCloseTo(0.4 + cityRecoveryPerDay(0.5) * 0.25, 6);
    expect(conditionOf(ctx, "fac_full_city")).toBeCloseTo(0.4 + cityRecoveryPerDay(1) * 0.25, 6);
    expect(conditionOf(ctx, "fac_plain_pit")).toBeCloseTo(0.4 + base, 6);
    expect(heldTons(ctx, "No Jewels", "vesta", "luxury_goods")).toBe(0);
    expect(heldTons(ctx, "Half Jewels", "ceres", "luxury_goods")).toBeCloseTo(0, 6);
    expect(heldTons(ctx, "Full Jewels", "pallas", "luxury_goods")).toBeCloseTo(0, 6);
    expect(heldTons(ctx, "Plain Pit", "pallas", "luxury_goods")).toBeCloseTo(5, 6);

    const mintDry = await register(ctx, "Mint Dry");
    const mintFull = await register(ctx, "Mint Full");
    insertCity(ctx, "fac_mint_dry", mintDry.id, "deimos", 1000, 1);
    insertCity(ctx, "fac_mint_full", mintFull.id, "bennu", 1000, 1);
    stockAt(ctx, mintDry.id, "deimos", upkeep);
    stockAt(ctx, mintFull.id, "bennu", { ...upkeep, luxury_goods: 1 });
    const days = 0.25;
    const dryBefore = purseOf(ctx, "deimos").credits;
    const fullBefore = purseOf(ctx, "bennu").credits;
    ctx.sim.advance(6 * 3600);
    const dryMint = exchangeMintCredits(0, days, dryBefore, siteCapsFor("deimos").sites, 1000);
    const fullMint = exchangeMintCredits(0, days, fullBefore, siteCapsFor("bennu").sites, 1000 * residentMintScale(1));
    expect(fullMint).toBeCloseTo(dryMint * 1.25, 6);
    expect(purseOf(ctx, "deimos").credits - dryBefore).toBeCloseTo(dryMint, 4);
    expect(purseOf(ctx, "bennu").credits - fullBefore).toBeCloseTo(fullMint, 4);
    expect(conditionOf(ctx, "fac_mint_dry")).toBeCloseTo(1, 6);
    expect(conditionOf(ctx, "fac_mint_full")).toBeCloseTo(1, 6);
  });

  it("keeps the purse cap and recovers a city that is short of biotech", async () => {
    const ctx = await boot();
    const capped = await register(ctx, "Capped Jewels");
    insertCity(ctx, "fac_cap_city", capped.id, "vesta", 1000, 1);
    stockAt(ctx, capped.id, "vesta", { ...upkeep, luxury_goods: 1 });
    const cap = EXCHANGE_MINT_PURSE_CAP_PER_SITE * siteCapsFor("vesta").sites;
    const room = 100;
    ctx.sim.db.prepare("UPDATE body_purses SET credits = ? WHERE body_id = 'vesta'").run(cap - room);
    const before = purseOf(ctx, "vesta").credits;
    const creditsBefore = corpRow(ctx, capped.id).credits;
    ctx.sim.advance(6 * 3600);
    const tax = corpRow(ctx, capped.id).credits - creditsBefore;
    expect(tax).toBeCloseTo(1000 * CITY_TAX_PER_RESIDENT_DAY * 0.25, 2);
    expect(purseOf(ctx, "vesta").credits).toBeCloseTo(cap, 3);
    const minted = cap - (before - tax);
    expect(minted).toBeCloseTo(room + tax, 2);
    expect(minted).toBeLessThan(1000 * EXCHANGE_MINT_PER_RESIDENT_DAY * 0.25 * residentMintScale(1));

    const rotting = await register(ctx, "Rotting Hab");
    const spared = await register(ctx, "Spared Hab");
    insertCity(ctx, "fac_rot", rotting.id, "ceres", 1000, 0.8);
    insertCity(ctx, "fac_spare", spared.id, "psyche", 1000, 0.8);
    stockAt(ctx, rotting.id, "ceres", { life_support: 20, electronics: 2, machinery_parts: 5, luxury_goods: 1 });
    stockAt(ctx, spared.id, "psyche", { life_support: 20, electronics: 2, machinery_parts: 5 });
    ctx.sim.advance(6 * 3600);
    const residents = cityResidentCount(1000, 0.8);
    expect(conditionOf(ctx, "fac_rot")).toBeCloseTo(0.8 + cityRecoveryPerDay(1) * 0.25, 5);
    expect(conditionOf(ctx, "fac_spare")).toBeCloseTo(0.8 + CONDITION_RECOVER_PER_DAY * 0.25, 5);
    expect(heldTons(ctx, "Rotting Hab", "ceres", "biotech")).toBe(0);
    expect(heldTons(ctx, "Rotting Hab", "ceres", "luxury_goods")).toBeCloseTo(1 - residents * LUXURY_PER_RESIDENT_DAY * 0.25, 5);
  });

  it("produces luxury_goods from rare minerals, organics, and electronics", async () => {
    const ctx = await boot();
    const corp = await register(ctx, "Atelier");
    ctx.sim.db
      .prepare(
        "INSERT INTO facilities (id, body_id, owner_corp_id, kind, name, capacity, active, ask_price, condition, created_sim_time) VALUES ('fac_atelier', 'eros', ?, 'factory_luxury', 'Atelier', 1.5, 1, NULL, 1, ?)",
      )
      .run(corp.id, ctx.sim.simTime);
    stockAt(ctx, corp.id, "eros", {
      rare_minerals: 10,
      organics: 10,
      electronics: 10,
      life_support: 10,
      biotech: 2,
      machinery_parts: 2,
    });
    ctx.sim.advance(86400);
    expect(heldTons(ctx, "Atelier", "eros", "luxury_goods")).toBeCloseTo(1.5, 4);
    expect(heldTons(ctx, "Atelier", "eros", "rare_minerals")).toBeCloseTo(10 - 1.5 * 0.5, 4);
    expect(heldTons(ctx, "Atelier", "eros", "organics")).toBeCloseTo(10 - 1.5 * 0.4, 4);
    const workers = WORKERS.factory_luxury ?? 0;
    expect(heldTons(ctx, "Atelier", "eros", "electronics")).toBeCloseTo(10 - 1.5 * 0.1 - workers * ELEC_PER_PERSON_DAY, 4);
  });
});

describe("exchange consumption, tastes, noise, and demand events", () => {
  const SEED = 85_042;

  function tastes(ctx: AppContext, bodyId: string): Record<string, number> {
    return ctx.sim.db.prepare("SELECT commodity, taste FROM body_tastes WHERE body_id = ?").all(bodyId) as Array<{
      commodity: string;
      taste: number;
    }>;
  }

  function tasteMap(ctx: AppContext, bodyId: string): Record<string, number> {
    const out: Record<string, number> = {};
    for (const row of tastes(ctx, bodyId)) out[row.commodity] = row.taste;
    return out;
  }

  function demandFeed(ctx: AppContext): Array<{ sim_time: number; message: string; payload: { bodyId?: string; commodity?: string; kind?: string; days?: number; phase?: string } }> {
    const rows = ctx.sim.db.prepare("SELECT sim_time, message, payload_json FROM events WHERE type = 'demand' AND public = 1 ORDER BY id").all() as Array<{
      sim_time: number;
      message: string;
      payload_json: string;
    }>;
    return rows.map((row) => ({ sim_time: row.sim_time, message: row.message, payload: JSON.parse(row.payload_json) as { bodyId?: string; commodity?: string; kind?: string; days?: number; phase?: string } }));
  }

  it("rolls the same tastes from a seed, and different bodies differ", async () => {
    const left = await boot(undefined, SEED);
    const right = await boot(undefined, SEED);
    const other = await boot(undefined, SEED + 1);
    expect(tasteMap(left, "earth")).toEqual(tasteMap(right, "earth"));
    expect(tasteMap(left, "titan")).toEqual(tasteMap(right, "titan"));
    expect(tasteMap(left, "earth")).not.toEqual(tasteMap(other, "earth"));
    expect(left.sim.db.prepare("SELECT value FROM meta WHERE key = 'world_seed'").get()).toEqual({ value: String(SEED) });
    for (const bodyId of exchangeBodyIds()) {
      const map = tasteMap(left, bodyId);
      expect(Object.keys(map).sort()).toEqual([...COMMODITIES].sort());
      for (const commodity of COMMODITIES) {
        expect(map[commodity]).toBeGreaterThanOrEqual(EXCHANGE_TASTE_MIN);
        expect(map[commodity]).toBeLessThan(EXCHANGE_TASTE_MAX);
      }
    }
    expect(tasteMap(left, "earth")).not.toEqual(tasteMap(left, "titan"));
    expect(tasteMap(left, "moon")).not.toEqual(tasteMap(left, "mars"));
    const market = await left.app.inject({ method: "GET", url: "/api/markets/earth" });
    expect(market.json().localExchange.tastes).toEqual(tasteMap(left, "earth"));
    expect(market.json().localExchange.tastes.luxury_goods).toBeGreaterThan(0);
    expect(market.json().localExchange.demandEvent).toBeNull();
    expect(market.json().localExchange.worldSeed).toBe(SEED);
    const overview = await left.app.inject({ method: "GET", url: "/api/markets" });
    expect(overview.json().worldSeed).toBe(SEED);
    const earth = overview.json().markets.find((row: { bodyId: string }) => row.bodyId === "earth");
    const titan = overview.json().markets.find((row: { bodyId: string }) => row.bodyId === "titan");
    expect(earth.commodities.find((row: { commodity: string }) => row.commodity === "water_ice").targetStock).not.toBe(
      titan.commodities.find((row: { commodity: string }) => row.commodity === "water_ice").targetStock,
    );
    const rules = await left.app.inject({ method: "GET", url: "/api/world/recipes" });
    expect(rules.json().localExchange).toMatchObject({
      consumeFraction: EXCHANGE_CONSUME_FRACTION,
      consumeFloorTons: EXCHANGE_CONSUME_FLOOR,
      importFraction: EXCHANGE_IMPORT_FRACTION,
      importLineFraction: EXCHANGE_IMPORT_LINE,
      openingStockBodies: [...EXCHANGE_OPENING_BODIES],
      openingStockExcluded: ["luxury_goods"],
      dailyNoise: EXCHANGE_DAILY_NOISE,
      tasteMin: EXCHANGE_TASTE_MIN,
      tasteMax: EXCHANGE_TASTE_MAX,
      demandEventDailyChance: EXCHANGE_EVENT_DAILY_CHANCE,
      demandEventMinDays: EXCHANGE_EVENT_MIN_DAYS,
      demandEventMaxDays: EXCHANGE_EVENT_MAX_DAYS,
      shortageConsumption: EXCHANGE_SHORTAGE_CONSUMPTION,
      shortageTarget: EXCHANGE_SHORTAGE_TARGET,
      glutConsumption: EXCHANGE_GLUT_CONSUMPTION,
      glutTarget: EXCHANGE_GLUT_TARGET,
    });
    const schema = await left.app.inject({ method: "GET", url: "/api/schema" });
    const recipes = schema.json().routes.find((route: { path: string }) => route.path === "/api/world/recipes");
    expect(recipes.exampleResponse.localExchange.consumeFraction).toBe(EXCHANGE_CONSUME_FRACTION);
    expect(recipes.exampleResponse.localExchange.importFraction).toBe(EXCHANGE_IMPORT_FRACTION);
    expect(recipes.exampleResponse.localExchange.importLineFraction).toBe(EXCHANGE_IMPORT_LINE);
    expect(recipes.exampleResponse.localExchange.openingStockBodies).toEqual([...EXCHANGE_OPENING_BODIES]);
    expect(recipes.exampleResponse.localExchange.openingStockExcluded).toEqual(["luxury_goods"]);
    expect(recipes.exampleResponse.localExchange.dailyNoise).toBe(EXCHANGE_DAILY_NOISE);
    const book = schema.json().routes.find((route: { method: string; path: string }) => route.method === "GET" && route.path === "/api/markets/:bodyId");
    expect(book.exampleResponse.localExchange.tastes.luxury_goods).toBe(0.8);
    expect(book.exampleResponse.commodities.water_ice.taste).toBe(1.1);
    const jupiter = await left.app.inject({ method: "GET", url: "/api/markets/jupiter" });
    expect(jupiter.json().localExchange.tastes).toEqual({});
    expect(jupiter.json().localExchange.demandEvent).toBeNull();
    expect(jupiter.json().commodities.luxury_goods.taste).toBeNull();
  });

  it("gives an existing world a seed and tastes on the next open", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "acs-taste-"));
    const dbPath = path.join(dir, "acs.db");
    const first = await createApp({ dbPath, tick: false, worldSeed: SEED });
    const original = (await first.app.inject({ method: "GET", url: "/api/markets/enceladus" })).json().localExchange.tastes;
    first.sim.db.prepare("DELETE FROM body_tastes").run();
    first.sim.db.prepare("DELETE FROM meta WHERE key IN ('world_seed', 'rng_state')").run();
    await first.close();
    const second = await createApp({ dbPath, tick: false, worldSeed: SEED });
    open.push(second);
    const restored = (await second.app.inject({ method: "GET", url: "/api/markets/enceladus" })).json().localExchange.tastes;
    expect(restored).toEqual(original);
    expect(restored.luxury_goods).toBeGreaterThanOrEqual(EXCHANGE_TASTE_MIN);
    expect(second.sim.db.prepare("SELECT value FROM meta WHERE key = 'world_seed'").get()).toEqual({ value: String(SEED) });
  });

  it("destroys a daily fraction of exchange stock and leaves credits untouched", async () => {
    const ctx = await boot(undefined, SEED);
    touchSite(ctx, "ceres");
    const before = await ctx.app.inject({ method: "GET", url: "/api/markets/ceres" });
    const map = before.json().localExchange.tastes as Record<string, number>;
    for (const commodity of COMMODITIES) {
      ctx.sim.db.prepare("INSERT INTO body_stock (body_id, commodity, tons, reserved_tons) VALUES ('ceres', ?, 80, 0)").run(commodity);
    }
    const purseBefore = purseOf(ctx, "ceres").credits;
    ctx.sim.advance(86400);
    const after = await ctx.app.inject({ method: "GET", url: "/api/markets/ceres" });
    const event = after.json().localExchange.demandEvent as { commodity: string; consumptionMultiplier: number } | null;
    expect(purseOf(ctx, "ceres").credits).toBeCloseTo(purseBefore, 6);
    for (const commodity of COMMODITIES) {
      const multiplier = event?.commodity === commodity ? event.consumptionMultiplier : 1;
      const take = exchangeDailyConsumption(80, map[commodity] ?? 1, multiplier);
      expect(exchangeTons(ctx, "ceres", commodity)).toBeCloseTo(80 - take, 4);
      expect(take).toBeGreaterThanOrEqual(EXCHANGE_CONSUME_FLOOR);
      expect(take).toBeLessThan(80);
    }
  });

  it("keeps one day of noise inside the band and the reference clamp", async () => {
    const ctx = await boot(undefined, SEED);
    touchSite(ctx, "ceres");
    const cap = siteCapsFor("ceres").sites;
    const before = await ctx.app.inject({ method: "GET", url: "/api/markets/ceres" });
    const map = before.json().localExchange.tastes as Record<string, number>;
    ctx.sim.db.prepare("INSERT INTO body_stock (body_id, commodity, tons, reserved_tons) VALUES ('ceres', 'water_ice', 40, 0)").run();
    ctx.sim.db.prepare("UPDATE body_mids SET mid_price = ? WHERE body_id = 'ceres' AND commodity = 'water_ice'").run(REFERENCE_PRICES.water_ice * EXCHANGE_CLAMP_MAX);
    ctx.sim.db.prepare("UPDATE body_mids SET mid_price = ? WHERE body_id = 'ceres' AND commodity = 'metal_ore'").run(REFERENCE_PRICES.metal_ore * 0.25);
    ctx.sim.db.prepare("INSERT INTO body_stock (body_id, commodity, tons, reserved_tons) VALUES ('ceres', 'metal_ore', 100000, 0)").run();
    ctx.sim.advance(86400);
    const after = await ctx.app.inject({ method: "GET", url: "/api/markets/ceres" });
    const event = after.json().localExchange.demandEvent as { commodity: string; consumptionMultiplier: number; targetMultiplier: number } | null;
    for (const commodity of ["water_ice", "metal_ore"] as const) {
      const reference = REFERENCE_PRICES[commodity];
      const stock = exchangeTons(ctx, "ceres", commodity);
      const consumption = event?.commodity === commodity ? event.consumptionMultiplier : 1;
      const targetScale = event?.commodity === commodity ? event.targetMultiplier : 1;
      const prior = commodity === "water_ice" ? 40 : 100_000;
      expect(stock).toBeCloseTo(prior - exchangeDailyConsumption(prior, map[commodity] ?? 1, consumption), 4);
      const drifted = driftExchangeMid(
        commodity === "water_ice" ? reference * 4 : reference * 0.25,
        exchangeTargetMid(reference, exchangeTargetStock(cap, commodity, map[commodity] ?? 1, targetScale), stock),
      );
      const mid = after.json().commodities[commodity].midPrice as number;
      expect(mid).toBeGreaterThanOrEqual(clampExchangeMid(reference, drifted * (1 - EXCHANGE_DAILY_NOISE)) - 1e-4);
      expect(mid).toBeLessThanOrEqual(clampExchangeMid(reference, drifted * (1 + EXCHANGE_DAILY_NOISE)) + 1e-4);
      expect(mid).toBeGreaterThanOrEqual(reference * 0.25 - 1e-6);
      expect(mid).toBeLessThanOrEqual(reference * 4 + 1e-6);
    }
    expect(after.json().commodities.water_ice.midPrice).toBeLessThanOrEqual(REFERENCE_PRICES.water_ice * 4 + 1e-6);
    expect(after.json().commodities.metal_ore.midPrice).toBeGreaterThanOrEqual(REFERENCE_PRICES.metal_ore * 0.25 - 1e-6);
    expect(exchangeNoiseFactor(0)).toBeCloseTo(1 - EXCHANGE_DAILY_NOISE, 6);
    expect(exchangeNoiseFactor(0.999999)).toBeLessThan(1 + EXCHANGE_DAILY_NOISE);
    expect(demandEventMultipliers("shortage")).toEqual({ consumption: EXCHANGE_SHORTAGE_CONSUMPTION, target: EXCHANGE_SHORTAGE_TARGET });
    expect(demandEventMultipliers("glut")).toEqual({ consumption: EXCHANGE_GLUT_CONSUMPTION, target: EXCHANGE_GLUT_TARGET });
  });

  it("lifts the price after a dump as the exchange consumes the surplus", async () => {
    const ctx = await boot(undefined, SEED);
    touchSite(ctx, "ceres");
    const cap = siteCapsFor("ceres").sites;
    const before = await ctx.app.inject({ method: "GET", url: "/api/markets/ceres" });
    const map = before.json().localExchange.tastes as Record<string, number>;
    const starts: Record<string, number> = {};
    for (const commodity of COMMODITIES) {
      const start = exchangeTargetStock(cap, commodity, map[commodity] ?? 1, 1) * 3;
      starts[commodity] = start;
      ctx.sim.db.prepare("INSERT INTO body_stock (body_id, commodity, tons, reserved_tons) VALUES ('ceres', ?, ?, 0)").run(commodity, start);
    }
    const purseBefore = purseOf(ctx, "ceres").credits;
    ctx.sim.advance(8 * 86400);
    const early = await ctx.app.inject({ method: "GET", url: "/api/markets/ceres" });
    ctx.sim.advance(52 * 86400);
    const later = await ctx.app.inject({ method: "GET", url: "/api/markets/ceres" });
    expect(purseOf(ctx, "ceres").credits).toBeCloseTo(purseBefore, 4);
    const glut = new Set(
      demandFeed(ctx)
        .filter((row) => row.payload.phase === "start" && row.payload.kind === "glut" && row.payload.bodyId === "ceres")
        .map((row) => row.payload.commodity),
    );
    const subject = [...COMMODITIES].filter((commodity) => !glut.has(commodity)).sort((a, b) => (map[b] ?? 0) - (map[a] ?? 0))[0];
    expect(subject).toBeTruthy();
    const earlyMid = early.json().commodities[subject!].midPrice as number;
    const laterMid = later.json().commodities[subject!].midPrice as number;
    const left = exchangeTons(ctx, "ceres", subject!);
    expect(left).toBeLessThan(starts[subject!] * 0.6);
    expect(laterMid).toBeGreaterThan(earlyMid);
    expect(laterMid).toBeLessThanOrEqual(REFERENCE_PRICES[subject!] * 4 + 1e-4);
    expect(laterMid).toBeGreaterThanOrEqual(REFERENCE_PRICES[subject!] * 0.25 - 1e-4);
  });

  it("fires month-long demand events, changes consumption, and posts the feed", async () => {
    const ctx = await boot(undefined, SEED);
    const days = 100;
    ctx.sim.advance(days * 86400);
    const feed = demandFeed(ctx);
    const starts = feed.filter((row) => row.payload.phase === "start");
    const ends = feed.filter((row) => row.payload.phase === "end");
    const used = new Set(["earth", "moon", "mars", "earth_l5"]);
    expect(starts.length).toBeGreaterThan(0);
    expect(starts.length).toBeLessThan(40);
    expect(starts.every((row) => used.has(row.payload.bodyId ?? ""))).toBe(true);
    expect(ends.length).toBeGreaterThan(0);
    expect(ends.length).toBeLessThanOrEqual(starts.length);
    for (const row of starts) {
      expect(row.payload.days).toBeGreaterThanOrEqual(EXCHANGE_EVENT_MIN_DAYS);
      expect(row.payload.days).toBeLessThanOrEqual(EXCHANGE_EVENT_MAX_DAYS);
      expect(row.message).toMatch(/shortage|glut/);
      expect(row.message).not.toMatch(/ended/);
      const name = row.payload.bodyId === "earth" ? "Earth" : row.payload.bodyId === "titan" ? "Titan" : null;
      if (name && row.payload.commodity) expect(row.message.startsWith(`${name} ${row.payload.commodity.replaceAll("_", " ")}`)).toBe(true);
    }
    for (const row of ends) expect(row.message).toMatch(/ended/);
    const openByBody = new Map<string, number>();
    for (const row of feed) {
      const bodyId = row.payload.bodyId ?? "";
      const until = openByBody.get(bodyId) ?? 0;
      if (row.payload.phase === "start") {
        expect(row.sim_time).toBeGreaterThanOrEqual(until - 1);
        openByBody.set(bodyId, row.sim_time + (row.payload.days ?? 0) * 86400);
      }
    }
    const active = ctx.sim.db.prepare("SELECT body_id, commodity, kind, days, ends_at FROM demand_events").all() as Array<{
      body_id: string;
      commodity: string;
      kind: string;
      days: number;
      ends_at: number;
    }>;
    expect(new Set(active.map((row) => row.body_id)).size).toBe(active.length);
    expect(active.every((row) => used.has(row.body_id))).toBe(true);
    let sample = active.find((row) => row.ends_at >= ctx.sim.simTime + 2 * 86400);
    if (!sample) {
      // Four inhabited exchanges can all be between events after 100 days. Plant one so the consumption check still has a live shortage.
      ctx.sim.db.prepare("DELETE FROM demand_events WHERE body_id = 'earth'").run();
      const endsAt = ctx.sim.simTime + 10 * 86400;
      ctx.sim.db
        .prepare("INSERT INTO demand_events (body_id, commodity, kind, started_at, ends_at, days) VALUES ('earth', 'water_ice', 'shortage', ?, ?, 10)")
        .run(ctx.sim.simTime, endsAt);
      sample = { body_id: "earth", commodity: "water_ice", kind: "shortage", days: 10, ends_at: endsAt };
    }
    const bodyId = sample!.body_id;
    const commodity = sample!.commodity as (typeof COMMODITIES)[number];
    const kind = sample!.kind === "glut" ? "glut" : "shortage";
    const taste = tasteMap(ctx, bodyId)[commodity] ?? 1;
    quietBooks(ctx);
    ctx.sim.db.prepare("DELETE FROM body_stock WHERE body_id = ? AND commodity = ?").run(bodyId, commodity);
    ctx.sim.db.prepare("INSERT INTO body_stock (body_id, commodity, tons, reserved_tons) VALUES (?, ?, 100, 0)").run(bodyId, commodity);
    const purseBefore = purseOf(ctx, bodyId).credits;
    const plants = ctx.sim.db.prepare("SELECT COUNT(*) AS n FROM facilities WHERE body_id = ?").get(bodyId) as { n: number };
    const sites = ctx.sim.db.prepare("SELECT COUNT(*) AS n FROM sites WHERE body_id = ?").get(bodyId) as { n: number };
    const listed = (
      ctx.sim.db
        .prepare(
          `SELECT COALESCE(SUM(qty_remaining), 0) AS n
           FROM orders
           WHERE body_id = ? AND commodity = ? AND side = 'sell' AND status = 'open' AND exchange = 0`,
        )
        .get(bodyId, commodity) as { n: number }
    ).n;
    // Cross one exchange day before this step's upkeep and production change exchange stock.
    ctx.sim.db.prepare("UPDATE meta SET value = ? WHERE key = 'exchange_quoted_at'").run(String(ctx.sim.simTime - 86400));
    ctx.sim.advance(1);
    const factors = demandEventMultipliers(kind);
    const still = ctx.sim.db.prepare("SELECT kind FROM demand_events WHERE body_id = ? AND commodity = ?").get(bodyId, commodity) as { kind: string } | undefined;
    expect(still?.kind).toBe(kind);
    const take = exchangeDailyConsumption(100, taste, factors.consumption);
    let expected = 100 - take;
    const target = exchangeTargetStock(siteCapsFor(bodyId).sites, commodity, taste, factors.target);
    if ((EXCHANGE_OPENING_BODIES as readonly string[]).includes(bodyId) && commodity !== "luxury_goods" && listed + expected < EXCHANGE_IMPORT_LINE * target) {
      expected += EXCHANGE_IMPORT_FRACTION * target;
    }
    expect(exchangeTons(ctx, bodyId, commodity)).toBeCloseTo(expected, 4);
    if (plants.n === 0 && sites.n === 0) expect(purseOf(ctx, bodyId).credits).toBeCloseTo(purseBefore, 4);
    const shown = await ctx.app.inject({ method: "GET", url: `/api/markets/${bodyId}` });
    expect(shown.json().localExchange.demandEvent).toMatchObject({
      commodity,
      kind,
      consumptionMultiplier: factors.consumption,
      targetMultiplier: factors.target,
    });
    expect(shown.json().commodities[commodity].targetStock).toBeCloseTo(exchangeTargetStock(siteCapsFor(bodyId).sites, commodity, taste, factors.target), 4);
    const replay = await boot(undefined, SEED);
    replay.sim.advance(20 * 86400);
    const again = await boot(undefined, SEED);
    again.sim.advance(20 * 86400);
    expect(demandFeed(replay).slice(0, 12)).toEqual(demandFeed(again).slice(0, 12));
  }, 60_000);
});
