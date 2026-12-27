import { mkdtempSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SITE_FEE_ADDON, SITE_FEE_BASE, WORKERS } from "../src/content.js";
import { openDatabase } from "../src/db.js";
import { tons } from "../src/errors.js";
import { createApp, type AppContext } from "../src/http.js";

const open: AppContext[] = [];

afterEach(async () => {
  while (open.length) {
    const ctx = open.pop();
    if (ctx) await ctx.close();
  }
});

async function boot(seed = 133): Promise<AppContext> {
  const dir = mkdtempSync(path.join(tmpdir(), "acs-idle-"));
  const ctx = await createApp({ dbPath: path.join(dir, "acs.db"), tick: false, worldSeed: seed });
  open.push(ctx);
  return ctx;
}

function auth(token: string) {
  return { authorization: `Bearer ${token}` };
}

async function register(ctx: AppContext, name: string): Promise<{ token: string; id: string }> {
  const res = await ctx.app.inject({ method: "POST", url: "/api/corporations", payload: { name } });
  expect(res.statusCode, res.body).toBe(200);
  const body = res.json();
  return { token: body.token as string, id: body.corporation.id as string };
}

async function tokenFor(ctx: AppContext, name: string): Promise<{ token: string; id: string }> {
  const row = ctx.sim.db.prepare("SELECT id FROM corporations WHERE name = ?").get(name) as { id: string };
  const res = await ctx.app.inject({ method: "GET", url: `/api/corporations/${row.id}/token` });
  expect(res.statusCode, res.body).toBe(200);
  return { token: res.json().token as string, id: row.id };
}

function installRefinery(ctx: AppContext, corpId: string, condition: number): { fac: string; box: string; site: string } {
  const stamp = corpId.replace(/[^a-z0-9]/gi, "");
  const fac = `fac_idle_${stamp}`;
  const box = `box_idle_${stamp}`;
  const wh = `wh_idle_${stamp}`;
  const site = `site_idle_${stamp}`;
  const t = ctx.sim.simTime;
  ctx.sim.db
    .prepare(
      "INSERT INTO warehouses (id, body_id, owner_corp_id, name, capacity_tons, listed_tons, listed_rate, ask_price, created_sim_time) VALUES (?, 'ceres', ?, 'Ceres Shed', 800, 0, NULL, NULL, ?)",
    )
    .run(wh, corpId, t);
  ctx.sim.db
    .prepare(
      "INSERT INTO containers (id, kind, body_id, owner_corp_id, capacity_tons, warehouse_id, lease_id, ship_id) VALUES (?, 'warehouse_owner', 'ceres', ?, 800, ?, NULL, NULL)",
    )
    .run(box, corpId, wh);
  ctx.sim.db
    .prepare(
      "INSERT INTO facilities (id, body_id, owner_corp_id, kind, name, capacity, active, ask_price, condition, created_sim_time) VALUES (?, 'ceres', ?, 'refinery_propellant', 'Ceres Still', 8, 1, NULL, ?, ?)",
    )
    .run(fac, corpId, condition, t);
  ctx.sim.db
    .prepare(
      "INSERT INTO sites (id, body_id, owner_corp_id, facility_id, mine_right, ask_price, claim_job_id, created_sim_time) VALUES (?, 'ceres', ?, ?, NULL, NULL, NULL, ?)",
    )
    .run(site, corpId, fac, t);
  return { fac, box, site };
}

function stock(ctx: AppContext, box: string, commodity: string, qty: number): void {
  const id = `lot_${box}_${commodity}`;
  const existing = ctx.sim.db.prepare("SELECT id FROM lots WHERE id = ?").get(id) as { id: string } | undefined;
  if (existing) ctx.sim.db.prepare("UPDATE lots SET tons = ?, reserved_tons = 0 WHERE id = ?").run(qty, id);
  else ctx.sim.db.prepare("INSERT INTO lots (id, container_id, commodity, tons, reserved_tons) VALUES (?, ?, ?, ?, 0)").run(id, box, commodity, qty);
}

function held(ctx: AppContext, corpId: string, commodity: string): number {
  const row = ctx.sim.db
    .prepare(
      `SELECT COALESCE(SUM(l.tons), 0) AS n
       FROM lots l JOIN containers c ON c.id = l.container_id
       WHERE c.owner_corp_id = ? AND c.body_id = 'ceres' AND l.commodity = ?`,
    )
    .get(corpId, commodity) as { n: number };
  return row.n;
}

function plantRow(ctx: AppContext, id: string): { active: number; idle_since: number | null; condition: number } {
  return ctx.sim.db.prepare("SELECT active, idle_since, condition FROM facilities WHERE id = ?").get(id) as {
    active: number;
    idle_since: number | null;
    condition: number;
  };
}

function eventCount(ctx: AppContext, corpId: string, type: string): number {
  return (ctx.sim.db.prepare("SELECT COUNT(*) AS n FROM events WHERE corp_id = ? AND type = ?").get(corpId, type) as { n: number }).n;
}

function creditsOf(ctx: AppContext, corpId: string): number {
  return (ctx.sim.db.prepare("SELECT credits AS n FROM corporations WHERE id = ?").get(corpId) as { n: number }).n;
}

describe("facility idle and resume", () => {
  it("stops output, payroll, upkeep, and decay, drops the fee, and resumes", async () => {
    const ctx = await boot();
    const owner = await register(ctx, "Still Works");
    const { fac, box } = installRefinery(ctx, owner.id, 0.6);
    const runningFee = SITE_FEE_BASE + SITE_FEE_ADDON.refinery_propellant;
    expect(runningFee).toBe(75);

    const before = await ctx.app.inject({ method: "GET", url: `/api/facilities/${fac}` });
    expect(before.statusCode, before.body).toBe(200);
    expect(before.json().active).toBe(true);
    expect(before.json().idleSinceDay).toBeNull();
    expect(before.json().nominalTonnesPerDay).toBeCloseTo(4.8, 4);
    expect(before.json().dailyFee).toBe(runningFee);
    expect(before.json().idleDailyFee).toBe(SITE_FEE_BASE);
    expect(before.json().runningDailyFee).toBe(runningFee);

    const market = await ctx.app.inject({ method: "GET", url: "/api/markets/ceres" });
    expect(market.json().localExchange.active).toBe(true);

    const idle = await ctx.app.inject({ method: "POST", url: `/api/facilities/${fac}/idle`, headers: auth(owner.token), payload: {} });
    expect(idle.statusCode, idle.body).toBe(200);
    const idled = idle.json();
    expect(idled.active).toBe(false);
    expect(idled.idleSinceDay).toBe(Math.floor(ctx.sim.simTime / 86400));
    expect(idled.nominalTonnesPerDay).toBe(0);
    expect(idled.dailyFee).toBe(SITE_FEE_BASE);
    expect(idled.condition).toBeCloseTo(0.6, 6);
    const savedAt = plantRow(ctx, fac).idle_since;
    expect(savedAt).toBe(ctx.sim.simTime);

    const again = await ctx.app.inject({ method: "POST", url: `/api/facilities/${fac}/idle`, headers: auth(owner.token), payload: {} });
    expect(again.statusCode, again.body).toBe(200);
    expect(again.json().idleSinceDay).toBe(idled.idleSinceDay);
    expect(plantRow(ctx, fac).idle_since).toBe(savedAt);
    expect(eventCount(ctx, owner.id, "facility_idled")).toBe(1);

    const feed = await ctx.app.inject({ method: "GET", url: "/api/me/events?since=0&types=facility_idled", headers: auth(owner.token) });
    const events = feed.json().events as Array<{ type: string; message: string; payload: { dailySavings: number; siteFeeAddon: number; payrollAvoided: number; name: string; bodyId: string } }>;
    expect(events).toHaveLength(1);
    expect(events[0]?.message).toContain("Ceres Still");
    expect(events[0]?.message).toContain("Ceres");
    expect(events[0]?.message).toContain("Daily savings");
    expect(events[0]?.payload.siteFeeAddon).toBe(SITE_FEE_ADDON.refinery_propellant);
    expect(events[0]?.payload.payrollAvoided).toBeGreaterThan(0);
    expect(events[0]?.payload.dailySavings).toBeCloseTo(events[0]?.payload.siteFeeAddon + events[0]?.payload.payrollAvoided, 4);
    const head = WORKERS.refinery_propellant ?? 0;
    expect(head).toBe(24);

    const brief = await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(owner.token) });
    expect(brief.json().corp.payrollPerDay).toBe(0);
    expect(brief.json().corp.population).toBe(0);
    const plot = (brief.json().facilitySites as Array<{ bodyId: string; sites: Array<{ dailyFee: number; active: boolean; idleSinceDay: number; facilityKind: string; runningDailyFee: number }> }>).find(
      (row) => row.bodyId === "ceres",
    );
    expect(plot?.sites[0]).toMatchObject({
      dailyFee: SITE_FEE_BASE,
      active: false,
      idleSinceDay: idled.idleSinceDay,
      facilityKind: "refinery_propellant",
      runningDailyFee: runningFee,
    });
    const listed = (brief.json().sites as Array<{ bodyId: string; facilities: Array<{ active: boolean; idleSinceDay: number; nominalTonnesPerDay: number; dailyFee: number }> }>).find(
      (row) => row.bodyId === "ceres",
    );
    expect(listed?.facilities[0]).toMatchObject({ active: false, nominalTonnesPerDay: 0, dailyFee: SITE_FEE_BASE, idleSinceDay: idled.idleSinceDay });

    const profile = await ctx.app.inject({ method: "GET", url: `/api/corporations/${owner.id}` });
    const card = (profile.json().facilities as Array<{ id: string; active: boolean; idleSinceDay: number }>).find((row) => row.id === fac);
    expect(card).toMatchObject({ active: false, idleSinceDay: idled.idleSinceDay });

    const spentAtIdle = creditsOf(ctx, owner.id);
    ctx.sim.advance(3 * 86400);
    expect(plantRow(ctx, fac).condition).toBeCloseTo(0.6, 8);
    expect(held(ctx, owner.id, "propellant")).toBe(0);
    expect(held(ctx, owner.id, "water_ice")).toBe(0);
    expect(held(ctx, owner.id, "machinery_parts")).toBe(0);
    expect(creditsOf(ctx, owner.id)).toBeCloseTo(spentAtIdle - SITE_FEE_BASE * 3, 4);
    expect(eventCount(ctx, owner.id, "facility_idled")).toBe(1);

    stock(ctx, box, "water_ice", 100);
    stock(ctx, box, "machinery_parts", 40);
    stock(ctx, box, "life_support", 20);
    stock(ctx, box, "electronics", 5);
    stock(ctx, box, "biotech", 5);
    const stocked = {
      water: held(ctx, owner.id, "water_ice"),
      parts: held(ctx, owner.id, "machinery_parts"),
      life: held(ctx, owner.id, "life_support"),
      propellant: held(ctx, owner.id, "propellant"),
    };
    ctx.sim.advance(3 * 86400);
    expect(plantRow(ctx, fac).condition).toBeCloseTo(0.6, 8);
    expect(held(ctx, owner.id, "water_ice")).toBeCloseTo(stocked.water, 6);
    expect(held(ctx, owner.id, "machinery_parts")).toBeCloseTo(stocked.parts, 6);
    expect(held(ctx, owner.id, "life_support")).toBeCloseTo(stocked.life, 6);
    expect(held(ctx, owner.id, "propellant")).toBe(0);

    const still = await ctx.app.inject({ method: "GET", url: "/api/markets/ceres" });
    expect(still.json().localExchange.active).toBe(true);

    const resume = await ctx.app.inject({ method: "POST", url: `/api/facilities/${fac}/resume`, headers: auth(owner.token), payload: {} });
    expect(resume.statusCode, resume.body).toBe(200);
    expect(resume.json().active).toBe(true);
    expect(resume.json().idleSinceDay).toBeNull();
    expect(resume.json().dailyFee).toBe(runningFee);
    expect(resume.json().nominalTonnesPerDay).toBeCloseTo(4.8, 4);
    const repeat = await ctx.app.inject({ method: "POST", url: `/api/facilities/${fac}/resume`, headers: auth(owner.token), payload: {} });
    expect(repeat.statusCode, repeat.body).toBe(200);
    expect(eventCount(ctx, owner.id, "facility_resumed")).toBe(1);
    expect(plantRow(ctx, fac).idle_since).toBeNull();

    const aligned = Math.ceil(ctx.sim.simTime / 86400) * 86400;
    ctx.sim.simTime = aligned;
    ctx.sim.db.prepare("UPDATE clock SET sim_time = ? WHERE id = 1").run(aligned);
    const resumedBrief = await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(owner.token) });
    expect(resumedBrief.json().corp.population).toBe(head);
    const payroll = resumedBrief.json().corp.payrollPerDay as number;
    expect(payroll).toBeGreaterThan(0);
    expect(events[0]?.payload.payrollAvoided).toBeCloseTo(payroll, 4);

    const beforeRun = creditsOf(ctx, owner.id);
    ctx.sim.advance(86400);
    expect(plantRow(ctx, fac).condition).toBeGreaterThan(0.6);
    expect(held(ctx, owner.id, "propellant")).toBeGreaterThan(0);
    expect(held(ctx, owner.id, "water_ice")).toBeLessThan(stocked.water);
    expect(held(ctx, owner.id, "machinery_parts")).toBeLessThan(stocked.parts);
    expect(held(ctx, owner.id, "life_support")).toBeLessThan(stocked.life);
    expect(beforeRun - creditsOf(ctx, owner.id)).toBeCloseTo(runningFee + payroll, 3);

    const schema = await ctx.app.inject({ method: "GET", url: "/api/schema" });
    const routes = schema.json().routes as Array<{ method: string; path: string }>;
    expect(routes.some((route) => route.method === "POST" && route.path === "/api/facilities/:id/idle")).toBe(true);
    expect(routes.some((route) => route.method === "POST" && route.path === "/api/facilities/:id/resume")).toBe(true);
  });

  it("refuses a city, a busy yard, and a non-owner, and blocks builds at an idle yard", async () => {
    const ctx = await boot();
    const terra = await tokenFor(ctx, "Terra Directorate");
    const outsider = await register(ctx, "Not The Owner");
    const city = ctx.sim.db.prepare("SELECT id, condition FROM facilities WHERE name = 'Quito Hab'").get() as { id: string; condition: number };
    const yard = ctx.sim.db.prepare("SELECT id FROM facilities WHERE name = 'Kourou Yard'").get() as { id: string };

    const cityIdle = await ctx.app.inject({ method: "POST", url: `/api/facilities/${city.id}/idle`, headers: auth(terra.token), payload: {} });
    expect(cityIdle.statusCode, cityIdle.body).toBe(400);
    expect(cityIdle.json().error).toBe("cannot_idle_city");
    expect(plantRow(ctx, city.id).active).toBe(1);
    expect(plantRow(ctx, city.id).condition).toBeCloseTo(city.condition, 8);
    expect(eventCount(ctx, terra.id, "facility_idled")).toBe(0);

    const stolen = await ctx.app.inject({ method: "POST", url: `/api/facilities/${city.id}/idle`, headers: auth(outsider.token), payload: {} });
    expect(stolen.statusCode, stolen.body).toBe(403);
    expect(stolen.json().error).toBe("not_owner");
    const stolenResume = await ctx.app.inject({ method: "POST", url: `/api/facilities/${yard.id}/resume`, headers: auth(outsider.token), payload: {} });
    expect(stolenResume.statusCode, stolenResume.body).toBe(403);
    expect(stolenResume.json().error).toBe("not_owner");
    expect(plantRow(ctx, yard.id).active).toBe(1);

    const build = await ctx.app.inject({
      method: "POST",
      url: "/api/construction",
      headers: auth(terra.token),
      payload: { bodyId: "earth", recipe: "skiff", yardId: yard.id, name: "Slip Hull" },
    });
    expect(build.statusCode, build.body).toBe(200);
    const busy = await ctx.app.inject({ method: "POST", url: `/api/facilities/${yard.id}/idle`, headers: auth(terra.token), payload: {} });
    expect(busy.statusCode, busy.body).toBe(400);
    expect(busy.json().error).toBe("yard_busy");
    expect(busy.json().message).toContain("Cancel that ship before idling the yard");
    expect(plantRow(ctx, yard.id).active).toBe(1);

    const cancel = await ctx.app.inject({ method: "DELETE", url: `/api/construction/${build.json().id}`, headers: auth(terra.token) });
    expect(cancel.statusCode, cancel.body).toBe(200);
    const idled = await ctx.app.inject({ method: "POST", url: `/api/facilities/${yard.id}/idle`, headers: auth(terra.token), payload: {} });
    expect(idled.statusCode, idled.body).toBe(200);
    expect(idled.json().active).toBe(false);
    const blocked = await ctx.app.inject({
      method: "POST",
      url: "/api/construction",
      headers: auth(terra.token),
      payload: { bodyId: "earth", recipe: "skiff", yardId: yard.id },
    });
    expect(blocked.statusCode, blocked.body).toBe(400);
    expect(blocked.json().error).toBe("yard_inactive");
  });

  it("does not raise input shortfall alerts for an idle plant", async () => {
    const ctx = await boot();
    const owner = await register(ctx, "Reserved Ice");
    const { fac } = installRefinery(ctx, owner.id, 0.8);
    const box = ctx.sim.db.prepare("SELECT id FROM containers WHERE owner_corp_id = ? AND body_id = 'ceres'").get(owner.id) as { id: string };
    stock(ctx, box.id, "water_ice", 20);
    const sell = await ctx.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: auth(owner.token),
      payload: { bodyId: "ceres", commodity: "water_ice", side: "sell", quantity: 20, price: 80 },
    });
    expect(sell.statusCode, sell.body).toBe(200);
    ctx.sim.advance(86400);
    const openAlerts = ctx.sim.db
      .prepare("SELECT message FROM events WHERE type = 'reservation_starving_plant' AND open = 1 AND corp_id = ?")
      .all(owner.id) as Array<{ message: string }>;
    expect(openAlerts.some((row) => row.message.includes("Ceres Still") && (row.message.includes(" idle:") || row.message.includes(" short:")))).toBe(true);

    const idle = await ctx.app.inject({ method: "POST", url: `/api/facilities/${fac}/idle`, headers: auth(owner.token), payload: {} });
    expect(idle.statusCode, idle.body).toBe(200);
    const stillOpen = ctx.sim.db
      .prepare("SELECT COUNT(*) AS n FROM events WHERE type = 'reservation_starving_plant' AND open = 1 AND corp_id = ? AND event_key LIKE ?")
      .get(owner.id, `reserve:${fac}:%`) as { n: number };
    expect(stillOpen.n).toBe(0);
    const brief = await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(owner.token) });
    const alerts = brief.json().alerts as Array<{ type: string; message: string }>;
    expect(alerts.some((row) => row.type === "reservation_starving_plant" && row.message.includes("Ceres Still"))).toBe(false);

    ctx.sim.advance(3 * 86400);
    const later = ctx.sim.db
      .prepare("SELECT COUNT(*) AS n FROM events WHERE type = 'reservation_starving_plant' AND open = 1 AND corp_id = ? AND event_key LIKE ?")
      .get(owner.id, `reserve:${fac}:%`) as { n: number };
    expect(later.n).toBe(0);
    expect(eventCount(ctx, owner.id, "facility_idled")).toBe(1);
    const idleAgain = await ctx.app.inject({ method: "POST", url: `/api/facilities/${fac}/idle`, headers: auth(owner.token), payload: {} });
    expect(idleAgain.statusCode, idleAgain.body).toBe(200);
    expect(eventCount(ctx, owner.id, "facility_idled")).toBe(1);
  });

  it("adds idle_since to an existing facilities table without wiping the row", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "acs-idle-migrate-"));
    const file = path.join(dir, "old.db");
    const raw = new DatabaseSync(file);
    raw.exec(`CREATE TABLE facilities (
      id TEXT PRIMARY KEY,
      body_id TEXT NOT NULL,
      owner_corp_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      name TEXT NOT NULL,
      capacity REAL NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      ask_price REAL,
      condition REAL NOT NULL DEFAULT 1,
      created_sim_time REAL NOT NULL
    )`);
    raw.prepare("INSERT INTO facilities (id, body_id, owner_corp_id, kind, name, capacity, active, ask_price, condition, created_sim_time) VALUES ('fac_old', 'mars', 'corp_old', 'refinery_propellant', 'Old Still', 8, 1, NULL, 0.5, 0)").run();
    raw.close();
    const db = openDatabase(file);
    const row = db.prepare("SELECT id, active, condition, idle_since FROM facilities WHERE id = 'fac_old'").get() as {
      id: string;
      active: number;
      condition: number;
      idle_since: number | null;
    };
    expect(row).toEqual({ id: "fac_old", active: 1, condition: 0.5, idle_since: null });
    db.close();
  });
});
