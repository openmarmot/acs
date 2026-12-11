import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  CONDITION_DROP_PER_DAY,
  CONDITION_FLOOR,
  SHIP_CLASSES,
  depositOf,
  outputEfficiency,
  outputFactor,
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
  const dir = mkdtempSync(path.join(tmpdir(), "acs-lost-"));
  const ctx = await createApp({ dbPath: path.join(dir, "acs.db"), tick: false, worldSeed: 150 });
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

function parkShip(ctx: AppContext, corpId: string, bodyId: string, shipClass: "hauler" | "tanker"): string {
  const spec = SHIP_CLASSES[shipClass];
  const ship = `ship_${corpId}_${bodyId}`;
  const hold = `hold_${ship}`;
  const t = ctx.sim.simTime;
  ctx.sim.db
    .prepare(
      "INSERT INTO ships (id, owner_corp_id, name, class, state, body_id, dry_mass_tons, isp_s, tank_tons, tank_capacity, cargo_capacity, crew, ask_price, flight_json, condition, created_sim_time) VALUES (?, ?, ?, ?, 'orbiting', ?, ?, ?, 0, ?, ?, ?, NULL, NULL, 1, ?)",
    )
    .run(ship, corpId, `${shipClass} hull`, shipClass, bodyId, spec.dry, spec.isp, spec.tank, spec.cargo, spec.crew, t);
  ctx.sim.db
    .prepare(
      "INSERT INTO containers (id, kind, body_id, owner_corp_id, capacity_tons, warehouse_id, lease_id, ship_id) VALUES (?, 'hold', ?, ?, ?, NULL, NULL, ?)",
    )
    .run(hold, bodyId, corpId, spec.cargo, ship);
  return hold;
}

function putLot(ctx: AppContext, containerId: string, commodity: string, qty: number): void {
  ctx.sim.db
    .prepare("INSERT INTO lots (id, container_id, commodity, tons, reserved_tons) VALUES (?, ?, ?, ?, 0)")
    .run(`lot_${containerId}_${commodity}`, containerId, commodity, qty);
}

function addGround(ctx: AppContext, corpId: string, bodyId: string, kind: "warehouse_owner" | "bay", capacity: number): string {
  const id = `${kind}_${corpId}_${bodyId}_${capacity}`;
  ctx.sim.db
    .prepare(
      "INSERT INTO containers (id, kind, body_id, owner_corp_id, capacity_tons, warehouse_id, lease_id, ship_id) VALUES (?, ?, ?, ?, ?, NULL, NULL, NULL)",
    )
    .run(id, kind, bodyId, corpId, capacity);
  return id;
}

function plant(
  ctx: AppContext,
  corpId: string,
  id: string,
  kind: string,
  name: string,
  capacity: number,
  active: number,
  idleSince: number | null,
): void {
  ctx.sim.db
    .prepare(
      "INSERT INTO facilities (id, body_id, owner_corp_id, kind, name, capacity, active, idle_since, ask_price, condition, created_sim_time) VALUES (?, 'ceres', ?, ?, ?, ?, ?, ?, NULL, 1, ?)",
    )
    .run(id, corpId, kind, name, capacity, active, idleSince, ctx.sim.simTime);
}

interface LostEvent {
  id: number;
  open: number;
  count: number;
  severity: string;
  message: string;
  event_key: string;
  payload: {
    facilityId: string;
    facilityName: string;
    bodyId: string;
    commodity: string;
    tonsLost: number;
    reason: string;
  };
}

function lostEvents(ctx: AppContext, corpId: string, facilityId?: string): LostEvent[] {
  const rows = ctx.sim.db
    .prepare(
      "SELECT id, open, count, severity, message, event_key, payload_json AS payload FROM events WHERE type = 'output_lost' AND corp_id = ? ORDER BY id",
    )
    .all(corpId) as Array<Omit<LostEvent, "payload"> & { payload: string }>;
  return rows
    .map((row) => ({ ...row, payload: JSON.parse(row.payload) as LostEvent["payload"] }))
    .filter((row) => facilityId == null || row.payload.facilityId === facilityId);
}

function commodityTons(ctx: AppContext, corpId: string, commodity: string): number {
  const row = ctx.sim.db
    .prepare(
      `SELECT COALESCE(SUM(l.tons), 0) AS n
       FROM lots l JOIN containers c ON c.id = l.container_id
       WHERE c.owner_corp_id = ? AND l.commodity = ?`,
    )
    .get(corpId, commodity) as { n: number };
  return row.n;
}

/** Ore a condition-1 mine with no upkeep emits on one step, after that step's decay. */
function bareMineEmit(capacity: number, days: number, steps: number): number {
  const rich = depositOf("ceres", "water_ice");
  const efficiency = outputEfficiency(0, 0);
  let condition = 1;
  let total = 0;
  for (let i = 0; i < steps; i += 1) {
    condition = Math.max(CONDITION_FLOOR, condition - CONDITION_DROP_PER_DAY * days);
    total = tons(total + tons(capacity * rich * outputFactor(condition, efficiency) * days));
  }
  return total;
}

const HOUR = 3600;

describe("facility output with nowhere to put it", () => {
  it("warns on a facility build when the body has no warehouse or rented bay, and the build still starts", async () => {
    const ctx = await boot();
    const miner = await register(ctx, "Bare Pad");
    const hold = parkShip(ctx, miner.id, "ceres", "hauler");
    putLot(ctx, hold, "refined_metals", 40);
    putLot(ctx, hold, "machinery_parts", 20);

    const shed = await ctx.app.inject({
      method: "POST",
      url: "/api/construction",
      headers: auth(miner.token),
      payload: { bodyId: "ceres", recipe: "warehouse_small", name: "Future Shed" },
    });
    expect(shed.statusCode, shed.body).toBe(200);
    expect(shed.json().warnings).toEqual([]);
    expect(shed.json().id).toBeTruthy();

    const still = await ctx.app.inject({
      method: "POST",
      url: "/api/construction",
      headers: auth(miner.token),
      payload: { bodyId: "ceres", recipe: "refinery_propellant", name: "Ceres Still" },
    });
    expect(still.statusCode, still.body).toBe(200);
    expect(still.json().creditsPaid).toBe(12000);
    expect(still.json().warnings).toEqual([
      "Ceres has no warehouse or rented bay of yours. Ceres Still output will be lost until you build a warehouse or rent a bay there.",
    ]);
    const job = ctx.sim.db.prepare("SELECT status FROM constructions WHERE id = ?").get(still.json().id) as { status: string };
    expect(job.status).toBe("building");

    addGround(ctx, miner.id, "ceres", "bay", 40);
    const ice = await ctx.app.inject({
      method: "POST",
      url: "/api/construction",
      headers: auth(miner.token),
      payload: { bodyId: "ceres", recipe: "mine_water", name: "Ceres Ice" },
    });
    expect(ice.statusCode, ice.body).toBe(200);
    expect(ice.json().warnings).toEqual([]);

    const stocked = await register(ctx, "Has Shed");
    const box = addGround(ctx, stocked.id, "ceres", "warehouse_owner", 500);
    putLot(ctx, box, "refined_metals", 20);
    putLot(ctx, box, "machinery_parts", 10);
    const owned = await ctx.app.inject({
      method: "POST",
      url: "/api/construction",
      headers: auth(stocked.token),
      payload: { bodyId: "ceres", recipe: "mine_water", name: "Stocked Pit" },
    });
    expect(owned.statusCode, owned.body).toBe(200);
    expect(owned.json().warnings).toEqual([]);
  });

  it("raises one output_lost warning per mine per sim day, including a legacy corp", async () => {
    const ctx = await boot();
    const miner = await register(ctx, "No Bin");
    plant(ctx, miner.id, "fac_pit", "mine_water", "Ceres Pit", 12, 1, null);
    const terra = ctx.sim.db.prepare("SELECT id, legacy FROM corporations WHERE name = 'Terra Directorate'").get() as {
      id: string;
      legacy: number;
    };
    expect(terra.legacy).toBe(1);
    plant(ctx, terra.id, "fac_terra_pit", "mine_water", "Terra Pit", 12, 1, null);
    const start = ctx.sim.simTime;
    expect(Math.floor((start + HOUR) / 86400)).toBe(Math.floor((start + 2 * HOUR) / 86400));

    ctx.sim.advance(HOUR);
    ctx.sim.advance(HOUR);

    const expected = bareMineEmit(12, HOUR / 86400, 2);
    const rows = lostEvents(ctx, miner.id, "fac_pit");
    expect(rows).toHaveLength(1);
    const row = rows[0]!;
    expect(row.open).toBe(1);
    expect(row.count).toBe(2);
    expect(row.severity).toBe("warning");
    expect(row.event_key).toBe("output_lost:fac_pit");
    expect(row.payload).toMatchObject({
      facilityId: "fac_pit",
      facilityName: "Ceres Pit",
      bodyId: "ceres",
      commodity: "water_ice",
      reason: "no_storage",
    });
    expect(row.payload.tonsLost).toBeCloseTo(expected, 6);
    expect(row.message).toBe(
      `Ceres Pit at Ceres lost ${row.payload.tonsLost} t of water_ice today: no storage. Build a warehouse, rent a bay, or idle the facility.`,
    );
    expect(row.message).not.toContain("#133");
    expect(commodityTons(ctx, miner.id, "water_ice")).toBe(0);

    const legacy = lostEvents(ctx, terra.id, "fac_terra_pit");
    expect(legacy).toHaveLength(1);
    expect(legacy[0]?.payload.reason).toBe("no_storage");
    expect(legacy[0]?.payload.commodity).toBe("water_ice");
    expect(legacy[0]?.payload.tonsLost).toBeCloseTo(expected, 6);
    expect(legacy[0]?.open).toBe(1);

    const brief = await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(miner.token) });
    expect(brief.statusCode, brief.body).toBe(200);
    const alert = (brief.json().alerts as Array<{ type: string; severity: string; key: string; message: string; bodyId?: string; bodyName?: string }>).find(
      (item) => item.key === "output_lost:fac_pit",
    );
    expect(alert).toMatchObject({
      type: "output_lost",
      severity: "warning",
      key: "output_lost:fac_pit",
      bodyId: "ceres",
      bodyName: "Ceres",
    });
    expect(alert?.message).toContain("Ceres Pit");
    expect(alert?.message).toContain("water_ice");

    const feed = await ctx.app.inject({
      method: "GET",
      url: "/api/me/events?since=0&types=output_lost",
      headers: auth(miner.token),
    });
    const issues = feed.json().openIssues as Array<{ type: string; key: string; bodyName?: string }>;
    expect(issues.some((issue) => issue.key === "output_lost:fac_pit" && issue.bodyName === "Ceres")).toBe(true);
  });

  it("raises output_lost when a transform is capped for lack of room and does not draw the lost inputs", async () => {
    const ctx = await boot();
    const miner = await register(ctx, "Still Dry");
    const hold = parkShip(ctx, miner.id, "ceres", "tanker");
    putLot(ctx, hold, "water_ice", 40);
    putLot(ctx, hold, "life_support", 20);
    putLot(ctx, hold, "machinery_parts", 20);
    putLot(ctx, hold, "electronics", 5);
    putLot(ctx, hold, "biotech", 5);
    const box = addGround(ctx, miner.id, "ceres", "warehouse_owner", 20);
    putLot(ctx, box, "refined_metals", 20);
    plant(ctx, miner.id, "fac_still", "refinery_propellant", "Ceres Still", 8, 1, null);

    ctx.sim.advance(HOUR);

    const rows = lostEvents(ctx, miner.id, "fac_still");
    expect(rows).toHaveLength(1);
    expect(rows[0]?.open).toBe(1);
    expect(rows[0]?.severity).toBe("warning");
    expect(rows[0]?.event_key).toBe("output_lost:fac_still");
    expect(rows[0]?.payload).toMatchObject({
      facilityId: "fac_still",
      facilityName: "Ceres Still",
      bodyId: "ceres",
      commodity: "propellant",
      reason: "storage_full",
    });
    expect(rows[0]?.payload.tonsLost).toBeCloseTo(tons(8 * (HOUR / 86400)), 6);
    expect(rows[0]?.message).toContain("lost");
    expect(rows[0]?.message).toContain("propellant");
    expect(rows[0]?.message).toContain("storage is full");
    expect(rows[0]?.message).not.toContain("no storage");
    expect(rows[0]?.message).not.toContain("#133");
    expect(commodityTons(ctx, miner.id, "propellant")).toBe(0);
    expect(commodityTons(ctx, miner.id, "water_ice")).toBeCloseTo(40, 6);

    const brief = await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(miner.token) });
    const alert = (brief.json().alerts as Array<{ key: string; message: string; bodyName?: string }>).find((item) => item.key === "output_lost:fac_still");
    expect(alert?.bodyName).toBe("Ceres");
    expect(alert?.message).toContain("Ceres Still");
    expect(alert?.message).toContain(`${rows[0]?.payload.tonsLost} t of propellant`);
  });

  it("does not raise output_lost for an idle facility, and idling clears an open one", async () => {
    const ctx = await boot();
    const miner = await register(ctx, "Quiet Pad");
    plant(ctx, miner.id, "fac_open", "mine_water", "Open Pit", 12, 1, null);
    plant(ctx, miner.id, "fac_cold", "mine_water", "Cold Pit", 12, 0, ctx.sim.simTime);

    ctx.sim.advance(HOUR);
    expect(lostEvents(ctx, miner.id, "fac_open")).toHaveLength(1);
    expect(lostEvents(ctx, miner.id, "fac_cold")).toHaveLength(0);
    expect(
      (
        ctx.sim.db
          .prepare("SELECT COUNT(*) AS n FROM events WHERE event_key = ?")
          .get("output_lost:fac_cold") as { n: number }
      ).n,
    ).toBe(0);

    const idle = await ctx.app.inject({ method: "POST", url: "/api/facilities/fac_open/idle", headers: auth(miner.token), payload: {} });
    expect(idle.statusCode, idle.body).toBe(200);
    expect(lostEvents(ctx, miner.id, "fac_open")[0]?.open).toBe(0);
    const resolved = ctx.sim.db
      .prepare("SELECT message FROM events WHERE type = 'output_lost_resolved' AND corp_id = ?")
      .all(miner.id) as Array<{ message: string }>;
    expect(resolved.map((row) => row.message)).toContain("Open Pit is idle, so it is not losing output.");
    const brief = await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(miner.token) });
    expect((brief.json().alerts as Array<{ type: string }>).some((item) => item.type === "output_lost")).toBe(false);

    ctx.sim.advance(HOUR);
    expect(lostEvents(ctx, miner.id).filter((row) => row.open === 1)).toHaveLength(0);
    expect(lostEvents(ctx, miner.id, "fac_cold")).toHaveLength(0);
  });

  it("resolves output_lost once the mine can store its output", async () => {
    const ctx = await boot();
    const miner = await register(ctx, "Late Shed");
    plant(ctx, miner.id, "fac_late", "mine_water", "Late Pit", 12, 1, null);

    ctx.sim.advance(HOUR);
    expect(lostEvents(ctx, miner.id, "fac_late")[0]).toMatchObject({ open: 1 });
    expect(lostEvents(ctx, miner.id, "fac_late")[0]?.payload.reason).toBe("no_storage");
    expect(commodityTons(ctx, miner.id, "water_ice")).toBe(0);

    addGround(ctx, miner.id, "ceres", "warehouse_owner", 5000);
    ctx.sim.advance(HOUR);

    expect(commodityTons(ctx, miner.id, "water_ice")).toBeGreaterThan(0);
    expect(lostEvents(ctx, miner.id, "fac_late").filter((row) => row.open === 1)).toHaveLength(0);
    const resolved = ctx.sim.db
      .prepare("SELECT message, open FROM events WHERE type = 'output_lost_resolved' AND corp_id = ?")
      .all(miner.id) as Array<{ message: string; open: number }>;
    expect(resolved).toHaveLength(1);
    expect(resolved[0]?.open).toBe(0);
    expect(resolved[0]?.message).toBe("output lost cleared.");

    const brief = await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(miner.token) });
    expect((brief.json().alerts as Array<{ key: string }>).some((item) => item.key === "output_lost:fac_late")).toBe(false);
  });
});
