import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { planRoutes, propellantForDeltaV } from "@acs/astro";
import { afterEach, describe, expect, it } from "vitest";
import { SHIP_CLASSES, effectiveIsp } from "../src/content.js";
import { createApp, type AppContext } from "../src/http.js";
import { formatTonnes } from "../src/sim.js";

const open: AppContext[] = [];

afterEach(async () => {
  while (open.length) {
    const ctx = open.pop();
    if (ctx) await ctx.close();
  }
});

async function boot(): Promise<AppContext> {
  const dir = mkdtempSync(path.join(tmpdir(), "acs-return-"));
  const ctx = await createApp({ dbPath: path.join(dir, "acs.db"), tick: false, worldSeed: 129 });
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

function parkHauler(
  ctx: AppContext,
  corpId: string,
  id: string,
  opts: { tankTons: number; tankCapacity?: number; condition?: number; life?: number; parts?: number },
): void {
  const spec = SHIP_CLASSES.hauler!;
  const capacity = opts.tankCapacity ?? spec.tank;
  ctx.sim.db
    .prepare(
      `INSERT INTO ships (
         id, owner_corp_id, name, class, state, body_id, dry_mass_tons, isp_s, tank_tons, tank_capacity,
         cargo_capacity, crew, ask_price, flight_json, condition, created_sim_time
       ) VALUES (?, ?, ?, 'hauler', 'orbiting', 'earth', ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?)`,
    )
    .run(id, corpId, id, spec.dry, spec.isp, opts.tankTons, capacity, spec.cargo, spec.crew, opts.condition ?? 1, ctx.sim.simTime);
  const hold = `hold_${id}`;
  ctx.sim.db
    .prepare(
      "INSERT INTO containers (id, kind, body_id, owner_corp_id, capacity_tons, warehouse_id, lease_id, ship_id) VALUES (?, 'hold', 'earth', ?, ?, NULL, NULL, ?)",
    )
    .run(hold, corpId, spec.cargo, id);
  if ((opts.life ?? 0) > 0) {
    ctx.sim.db.prepare("INSERT INTO lots (id, container_id, commodity, tons, reserved_tons) VALUES (?, ?, 'life_support', ?, 0)").run(`lot_${id}_life`, hold, opts.life);
  }
  if ((opts.parts ?? 0) > 0) {
    ctx.sim.db
      .prepare("INSERT INTO lots (id, container_id, commodity, tons, reserved_tons) VALUES (?, ?, 'machinery_parts', ?, 0)")
      .run(`lot_${id}_parts`, hold, opts.parts);
  }
}

function refineryCount(ctx: AppContext, bodyId: string): number {
  return (
    ctx.sim.db.prepare("SELECT COUNT(*) AS n FROM facilities WHERE body_id = ? AND kind = 'refinery_propellant'").get(bodyId) as { n: number }
  ).n;
}

function clearPropellantBook(ctx: AppContext, bodyId: string): void {
  ctx.sim.db.prepare("UPDATE body_stock SET tons = 0, reserved_tons = 0 WHERE body_id = ? AND commodity = 'propellant'").run(bodyId);
  ctx.sim.db.prepare("DELETE FROM orders WHERE body_id = ? AND commodity = 'propellant' AND side = 'sell'").run(bodyId);
}

function setExchangeStock(ctx: AppContext, bodyId: string, qty: number): void {
  const row = ctx.sim.db.prepare("SELECT tons FROM body_stock WHERE body_id = ? AND commodity = 'propellant'").get(bodyId);
  if (row) ctx.sim.db.prepare("UPDATE body_stock SET tons = ?, reserved_tons = 0 WHERE body_id = ? AND commodity = 'propellant'").run(qty, bodyId);
  else ctx.sim.db.prepare("INSERT INTO body_stock (body_id, commodity, tons, reserved_tons) VALUES (?, 'propellant', ?, 0)").run(bodyId, qty);
}

function listCorpAsk(ctx: AppContext, corpId: string, bodyId: string, qty: number): void {
  ctx.sim.db
    .prepare(
      `INSERT INTO orders (id, body_id, corp_id, commodity, side, qty_remaining, price, status, standing_id, created_sim_time, exchange)
       VALUES (?, ?, ?, 'propellant', 'sell', ?, 1000, 'open', NULL, ?, 0)`,
    )
    .run(`ask_${bodyId}_${qty}_${corpId}`, bodyId, corpId, qty, ctx.sim.simTime);
}

interface QuoteBody {
  dryMassTons: number;
  ispS: number;
  fromBodyId: string;
  toBodyId: string;
  tankAfterArrival: number;
  returnLeg: number;
  oneWay: boolean;
  inactiveDestination: boolean;
  destinationFuel: {
    exchangeActive: boolean;
    exchangeStock: number;
    exchangeAsk: number;
    corpAsks: number;
    refineries: number;
    depot: boolean;
  };
  selected: { tankAfter: number; arriveAt: number; arrivalConditionWithParts: number; feasible: boolean };
}

function expectReturnMatchesCurve(body: QuoteBody): void {
  const back = planRoutes(body.toBodyId, body.fromBodyId, body.selected.arriveAt).find((row) => row.kind === "min_delta_v");
  expect(back).toBeTruthy();
  const expected = propellantForDeltaV(body.dryMassTons, back!.deltaV, effectiveIsp(body.ispS, body.selected.arrivalConditionWithParts)).propellantTons;
  expect(body.returnLeg).toBeCloseTo(expected, 4);
  expect(body.tankAfterArrival).toBeCloseTo(body.selected.tankAfter, 6);
}

async function quote(ctx: AppContext, token: string, shipId: string, to: string): Promise<QuoteBody> {
  const res = await ctx.app.inject({
    method: "GET",
    url: `/api/ships/${shipId}/quote?to=${encodeURIComponent(to)}&preference=min_delta_v`,
    headers: auth(token),
  });
  expect(res.statusCode, res.body).toBe(200);
  expect(res.body.toLowerCase()).not.toContain("exact load");
  return res.json() as QuoteBody;
}

describe("return legs on flight quotes", () => {
  it("quotes Earth to the Moon at about 23 t and refuses a one-way launch until acceptOneWay", async () => {
    const ctx = await boot();
    const corp = await register(ctx, "Return Line");
    parkHauler(ctx, corp.id, "ship_thirty", { tankTons: 30, tankCapacity: 30, condition: 1, life: 1, parts: 1 });
    const stocked = await quote(ctx, corp.token, "ship_thirty", "moon");
    expectReturnMatchesCurve(stocked);
    expect(stocked.returnLeg).toBeGreaterThan(20);
    expect(stocked.returnLeg).toBeLessThan(26);
    expect(stocked.selected.arrivalConditionWithParts).toBeGreaterThan(0.99);
    expect(stocked.tankAfterArrival).toBeLessThan(stocked.returnLeg);
    expect(stocked.destinationFuel.depot).toBe(false);
    expect(stocked.destinationFuel.exchangeActive).toBe(true);
    expect(stocked.destinationFuel.refineries).toBe(refineryCount(ctx, "moon"));
    expect(stocked.destinationFuel.refineries).toBeGreaterThan(0);
    expect(stocked.destinationFuel.exchangeStock).toBeGreaterThan(0);
    expect(stocked.destinationFuel.exchangeAsk).toBeGreaterThan(0);
    expect(stocked.inactiveDestination).toBe(false);
    setExchangeStock(ctx, "moon", 500);
    const covered = await quote(ctx, corp.token, "ship_thirty", "moon");
    expect(covered.oneWay).toBe(false);
    expect(covered.destinationFuel.exchangeStock).toBeCloseTo(500, 4);

    clearPropellantBook(ctx, "moon");
    const dry = await quote(ctx, corp.token, "ship_thirty", "moon");
    expectReturnMatchesCurve(dry);
    expect(dry.oneWay).toBe(true);
    expect(dry.inactiveDestination).toBe(false);
    expect(dry.destinationFuel.exchangeActive).toBe(true);
    expect(dry.destinationFuel.exchangeStock).toBe(0);
    expect(dry.destinationFuel.exchangeAsk).toBe(0);
    expect(dry.destinationFuel.corpAsks).toBe(0);
    expect(dry.destinationFuel.refineries).toBeGreaterThan(0);
    expect(dry.destinationFuel.depot).toBe(false);

    const refused = await ctx.app.inject({
      method: "POST",
      url: "/api/ships/ship_thirty/launch",
      headers: auth(corp.token),
      payload: { toBodyId: "moon", preference: "min_delta_v" },
    });
    expect(refused.statusCode).toBe(400);
    expect(refused.json().error).toBe("one_way_flight");
    expect(refused.json().message).toMatch(/You'd arrive with/);
    expect(refused.json().message).toMatch(/to return/);
    expect(refused.json().message).toMatch(/for sale/);
    expect(refused.json().message).toContain('"acceptOneWay": true');
    expect(refused.json().message).toMatch(/load more propellant/);
    expect(refused.json().message).toMatch(/nearer body/);
    expect(refused.body.toLowerCase()).not.toContain("exact load");
    expect(refused.json().details.returnLeg).toBeCloseTo(dry.returnLeg, 4);
    expect(refused.json().details.tankAfterArrival).toBeCloseTo(dry.tankAfterArrival, 4);
    const parked = ctx.sim.db.prepare("SELECT state, flight_json, tank_tons FROM ships WHERE id = 'ship_thirty'").get() as {
      state: string;
      flight_json: string | null;
      tank_tons: number;
    };
    expect(parked.state).toBe("orbiting");
    expect(parked.flight_json).toBeNull();
    expect(parked.tank_tons).toBeCloseTo(30, 4);

    const logged = ctx.sim.db
      .prepare("SELECT message, payload_json FROM events WHERE type = 'action_rejected' AND corp_id = ?")
      .all(corp.id) as Array<{ message: string; payload_json: string }>;
    expect(logged.length).toBeGreaterThan(0);
    expect(logged.some((row) => row.message === refused.json().message)).toBe(true);
    expect(logged.some((row) => (JSON.parse(row.payload_json) as { code?: string }).code === "one_way_flight")).toBe(true);
    const feed = await ctx.app.inject({
      method: "GET",
      url: "/api/me/events?since=0&types=action_rejected",
      headers: auth(corp.token),
    });
    expect(feed.statusCode, feed.body).toBe(200);
    const events = feed.json().events as Array<{ type: string; payload: { code?: string; kind?: string } }>;
    expect(events.some((event) => event.type === "action_rejected" && event.payload.code === "one_way_flight")).toBe(true);

    const preview = await ctx.app.inject({
      method: "POST",
      url: "/api/ships/ship_thirty/launch",
      headers: auth(corp.token),
      payload: { toBodyId: "moon", dryRun: true },
    });
    expect(preview.statusCode, preview.body).toBe(200);
    expect(preview.json().oneWay).toBe(true);
    expect(preview.json().dryRun).toBe(true);

    const launched = await ctx.app.inject({
      method: "POST",
      url: "/api/ships/ship_thirty/launch",
      headers: auth(corp.token),
      payload: { toBodyId: "moon", preference: "min_delta_v", acceptOneWay: true },
    });
    expect(launched.statusCode, launched.body).toBe(200);
    expect(launched.json().dryRun).toBe(false);
    expect(launched.json().oneWay).toBe(true);
    expect(launched.json().returnLeg).toBeCloseTo(dry.returnLeg, 4);
    expect(launched.json().tankAfterArrival).toBeCloseTo(dry.tankAfterArrival, 4);
    expect(launched.json().askPrice).toBeNull();
    const filed = ctx.sim.db.prepare("SELECT flight_json, tank_tons FROM ships WHERE id = 'ship_thirty'").get() as {
      flight_json: string | null;
      tank_tons: number;
    };
    expect(filed.flight_json).toBeTruthy();
    expect(filed.tank_tons).toBeCloseTo(launched.json().tankAfter as number, 4);
    expect(filed.tank_tons).toBeLessThan(30);
  });

  it("detects a depot, an inactive exchange, a refinery, and fuel that covers the return", async () => {
    const ctx = await boot();
    const corp = await register(ctx, "Depot Watch");
    parkHauler(ctx, corp.id, "ship_full", { tankTons: 160, condition: 1, life: 1, parts: 1 });
    parkHauler(ctx, corp.id, "ship_short", { tankTons: 30, tankCapacity: 30, condition: 1, life: 1, parts: 1 });

    const vesta = await quote(ctx, corp.token, "ship_full", "vesta");
    const psyche = await quote(ctx, corp.token, "ship_full", "psyche");
    expect(vesta.inactiveDestination).toBe(true);
    expect(psyche.inactiveDestination).toBe(true);
    expect(vesta.destinationFuel.exchangeActive).toBe(false);
    expect(psyche.destinationFuel.exchangeActive).toBe(false);
    expect(vesta.destinationFuel.refineries).toBe(0);
    expect(psyche.destinationFuel.refineries).toBe(0);
    expect(vesta.destinationFuel.depot).toBe(false);
    expect(psyche.destinationFuel.depot).toBe(false);
    expectReturnMatchesCurve(vesta);
    setExchangeStock(ctx, "vesta", 500);
    const stranded = await quote(ctx, corp.token, "ship_short", "vesta");
    expect(stranded.inactiveDestination).toBe(true);
    expect(stranded.destinationFuel.exchangeStock).toBeCloseTo(500, 4);
    expect(stranded.destinationFuel.exchangeActive).toBe(false);
    expect(stranded.tankAfterArrival).toBeLessThan(stranded.returnLeg);
    expect(stranded.oneWay).toBe(true);

    const l5 = await quote(ctx, corp.token, "ship_full", "earth_l5");
    expect(l5.destinationFuel.depot).toBe(true);
    expect(l5.destinationFuel.refineries).toBe(0);
    expect(l5.destinationFuel.exchangeStock).toBeGreaterThan(0);
    expect(l5.destinationFuel.exchangeAsk).toBeGreaterThan(0);
    expect(l5.destinationFuel.exchangeActive).toBe(true);
    expect(l5.inactiveDestination).toBe(false);

    clearPropellantBook(ctx, "moon");
    const full = await quote(ctx, corp.token, "ship_full", "moon");
    expect(full.oneWay).toBe(false);
    expect(full.tankAfterArrival).toBeGreaterThanOrEqual(full.returnLeg);
    expect(full.destinationFuel.refineries).toBe(refineryCount(ctx, "moon"));
    expect(full.destinationFuel.depot).toBe(false);

    listCorpAsk(ctx, corp.id, "moon", 100);
    const bought = await quote(ctx, corp.token, "ship_short", "moon");
    expect(bought.destinationFuel.corpAsks).toBeCloseTo(100, 4);
    expect(bought.destinationFuel.exchangeStock).toBe(0);
    expect(bought.destinationFuel.exchangeAsk).toBe(0);
    expect(bought.oneWay).toBe(false);
    expect(bought.tankAfterArrival).toBeLessThan(bought.returnLeg);
    const launch = await ctx.app.inject({
      method: "POST",
      url: "/api/ships/ship_short/launch",
      headers: auth(corp.token),
      payload: { toBodyId: "moon" },
    });
    expect(launch.statusCode, launch.body).toBe(200);
    expect(launch.json().oneWay).toBe(false);

    const manual = await ctx.app.inject({ method: "GET", url: "/play.md" });
    expect(manual.statusCode).toBe(200);
    expect(manual.body).toContain("returnLeg");
    expect(manual.body).toContain("acceptOneWay");
    expect(manual.body.toLowerCase()).not.toContain("exact load");
  });

  it("uses the arrival condition, including spare hold parts, for the return burn", async () => {
    const ctx = await boot();
    const corp = await register(ctx, "Worn Return");
    parkHauler(ctx, corp.id, "ship_fresh", { tankTons: 160, condition: 1, life: 1, parts: 1 });
    parkHauler(ctx, corp.id, "ship_floor", { tankTons: 160, condition: 0.25, life: 1, parts: 1 });
    const fresh = await quote(ctx, corp.token, "ship_fresh", "moon");
    const floor = await quote(ctx, corp.token, "ship_floor", "moon");
    expectReturnMatchesCurve(fresh);
    expectReturnMatchesCurve(floor);
    expect(floor.selected.arrivalConditionWithParts).toBeLessThan(fresh.selected.arrivalConditionWithParts);
    expect(floor.returnLeg).toBeGreaterThan(fresh.returnLeg);

    parkHauler(ctx, corp.id, "ship_bare", { tankTons: 160, condition: 1 });
    parkHauler(ctx, corp.id, "ship_spare", { tankTons: 160, condition: 1, life: 8, parts: 12 });
    const bare = await quote(ctx, corp.token, "ship_bare", "mars");
    const spare = await quote(ctx, corp.token, "ship_spare", "mars");
    expectReturnMatchesCurve(bare);
    expectReturnMatchesCurve(spare);
    expect(spare.selected.arrivalConditionWithParts).toBeGreaterThan(bare.selected.arrivalConditionWithParts);
    expect(spare.returnLeg).toBeLessThan(bare.returnLeg);
    expect(bare.returnLeg).toBeGreaterThan(fresh.returnLeg);
  });

  it("tells an empty tank the return tonnes without calling it an exact load", async () => {
    const ctx = await boot();
    const corp = await register(ctx, "Empty Tank");
    parkHauler(ctx, corp.id, "ship_empty", { tankTons: 0, condition: 1 });
    const refused = await ctx.app.inject({
      method: "POST",
      url: "/api/ships/ship_empty/launch",
      headers: auth(corp.token),
      payload: { toBodyId: "moon" },
    });
    expect(refused.statusCode).toBe(400);
    expect(refused.json().error).toBe("insufficient_propellant");
    expect(refused.json().message).toMatch(/This leg burns/);
    expect(refused.json().message).toMatch(/returnLeg/);
    expect(refused.json().message).toMatch(/Fuel you carry beyond that is extra mass/);
    expect(refused.json().details.shortfall).toBeGreaterThan(0);
    expect(refused.json().message).toContain(`short ${formatTonnes(refused.json().details.shortfall)} t`);
    expect(refused.body.toLowerCase()).not.toContain("exact load");
    expect(refused.json().details.returnLeg).toBeGreaterThan(20);
  });
});
