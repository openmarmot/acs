import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { dailySiteFee } from "../src/content.js";
import { createApp, type AppContext } from "../src/http.js";
import { FEE_RUNWAY_DAYS, TRADE_EVENT_MIN_NOTIONAL, TRADE_EVENT_MIN_TONS } from "../src/sim.js";

const open: AppContext[] = [];

afterEach(async () => {
  while (open.length) {
    const ctx = open.pop();
    if (ctx) await ctx.close();
  }
});

async function boot(): Promise<AppContext> {
  const dir = mkdtempSync(path.join(tmpdir(), "acs-feed-"));
  const ctx = await createApp({ dbPath: path.join(dir, "acs.db"), tick: false, worldSeed: 7 });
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

async function tokenFor(ctx: AppContext, name: string): Promise<{ token: string; id: string }> {
  const row = ctx.sim.db.prepare("SELECT id FROM corporations WHERE name = ?").get(name) as { id: string };
  const res = await ctx.app.inject({ method: "GET", url: `/api/corporations/${row.id}/token` });
  expect(res.statusCode, res.body).toBe(200);
  return { token: res.json().token as string, id: row.id };
}

function stock(ctx: AppContext, corpId: string, bodyId: string, goods: Record<string, number>): void {
  const boxId = `box_${corpId}_${bodyId}`;
  const existing = ctx.sim.db.prepare("SELECT id FROM containers WHERE id = ?").get(boxId);
  if (!existing) {
    ctx.sim.db
      .prepare(
        "INSERT INTO containers (id, kind, body_id, owner_corp_id, capacity_tons, warehouse_id, lease_id, ship_id) VALUES (?, 'warehouse_owner', ?, ?, 500000, NULL, NULL, NULL)",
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

/** ~96 game-seconds per step, the live server's tick, summing to `seconds`. */
function advanceLive(sim: { advance(dt: number): void }, seconds: number): number {
  const base = 96;
  let left = seconds;
  let steps = 0;
  while (left > 1e-9) {
    const wobble = ((steps % 7) - 3) * 6;
    const step = Math.min(left, Math.max(48, base + wobble));
    sim.advance(step);
    left -= step;
    steps += 1;
  }
  return steps;
}

describe("event feed", () => {
  it("refuses a database whose events table has no feed columns", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "acs-old-events-"));
    const dbPath = path.join(dir, "acs.db");
    const db = new DatabaseSync(dbPath);
    db.exec(`
      CREATE TABLE events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        sim_time REAL NOT NULL,
        type TEXT NOT NULL,
        corp_id TEXT,
        public INTEGER NOT NULL,
        message TEXT NOT NULL,
        payload_json TEXT NOT NULL
      );
    `);
    db.close();
    await expect(createApp({ dbPath, tick: false })).rejects.toThrow(/event_key/);
  });

  it("names site fees, not payroll, when the site-fee charge breaks the runway", async () => {
    const ctx = await boot();
    const corp = await register(ctx, "Fee Squeeze");
    ctx.sim.db
      .prepare(
        "INSERT INTO sites (id, body_id, owner_corp_id, facility_id, mine_right, ask_price, claim_job_id, created_sim_time) VALUES ('site_fee_only', 'vesta', ?, NULL, NULL, NULL, NULL, ?)",
      )
      .run(corp.id, ctx.sim.simTime);
    stock(ctx, corp.id, "vesta", { water_ice: 5 });
    const buy = await ctx.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: auth(corp.token),
      payload: { bodyId: "vesta", commodity: "water_ice", side: "buy", quantity: 10, price: 1 },
    });
    expect(buy.statusCode, buy.body).toBe(200);
    expect(buy.json().resting).toBeGreaterThan(0);
    const reserved = (ctx.sim.db.prepare("SELECT reserved_credits AS n FROM corporations WHERE id = ?").get(corp.id) as { n: number }).n;
    const buffer = FEE_RUNWAY_DAYS * dailySiteFee(null);
    ctx.sim.db.prepare("UPDATE corporations SET credits = ?, unpaid_fees = 0 WHERE id = ?").run(reserved + buffer + 1, corp.id);
    ctx.sim.advance(86400);
    const rows = ctx.sim.db
      .prepare("SELECT message, payload_json AS payload FROM events WHERE type = 'credit_squeeze' AND corp_id = ?")
      .all(corp.id) as Array<{ message: string; payload: string }>;
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((row) => /Credit squeeze after site fees:/.test(row.message))).toBe(true);
    expect(rows.some((row) => /Credit squeeze after payroll/.test(row.message) || /after site fees and payroll:/.test(row.message))).toBe(false);
    const order = ctx.sim.db.prepare("SELECT status FROM orders WHERE id = ?").get(buy.json().id) as { status: string };
    expect(order.status).toBe("cancelled");
    const after = ctx.sim.db.prepare("SELECT credits, reserved_credits AS reserved FROM corporations WHERE id = ?").get(corp.id) as {
      credits: number;
      reserved: number;
    };
    if (after.credits + 1e-6 >= buffer) expect(after.credits - after.reserved).toBeGreaterThanOrEqual(buffer - 1e-4);
    else expect(after.reserved).toBeLessThanOrEqual(1e-4);
  });

  it("names payroll, not site fees, when payroll is the charge that breaks the runway", async () => {
    const ctx = await boot();
    const corp = await register(ctx, "Pay Squeeze");
    stock(ctx, corp.id, "earth", { water_ice: 5 });
    ctx.sim.db
      .prepare(
        `INSERT INTO ships (id, owner_corp_id, name, class, state, body_id, dry_mass_tons, isp_s, tank_tons, tank_capacity, cargo_capacity, crew, ask_price, flight_json, condition, created_sim_time)
         VALUES ('ship_pay', ?, 'Pay Hauler', 'hauler', 'orbiting', 'earth', 40, 900, 0, 80, 50, 10, NULL, NULL, 1, ?)`,
      )
      .run(corp.id, ctx.sim.simTime);
    ctx.sim.db
      .prepare(
        "INSERT INTO containers (id, kind, body_id, owner_corp_id, capacity_tons, warehouse_id, lease_id, ship_id) VALUES ('box_ship_pay', 'hold', 'earth', ?, 50, NULL, NULL, 'ship_pay')",
      )
      .run(corp.id);
    const buy = await ctx.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: auth(corp.token),
      payload: { bodyId: "earth", commodity: "water_ice", side: "buy", quantity: 10, price: 2 },
    });
    expect(buy.statusCode, buy.body).toBe(200);
    const brief = await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(corp.token) });
    const burn = brief.json().corp.payrollPerDay as number;
    expect(burn).toBeGreaterThan(1);
    const reserved = brief.json().corp.reservedCredits as number;
    const buffer = FEE_RUNWAY_DAYS * burn;
    ctx.sim.db.prepare("UPDATE corporations SET credits = ?, unpaid_fees = 0 WHERE id = ?").run(reserved + buffer + 0.5, corp.id);
    ctx.sim.advance(86400);
    const rows = ctx.sim.db
      .prepare("SELECT message FROM events WHERE type = 'credit_squeeze' AND corp_id = ?")
      .all(corp.id) as Array<{ message: string }>;
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((row) => row.message.startsWith("Credit squeeze after payroll:"))).toBe(true);
    const after = ctx.sim.db.prepare("SELECT credits, reserved_credits AS reserved FROM corporations WHERE id = ?").get(corp.id) as {
      credits: number;
      reserved: number;
    };
    const bufferNow = FEE_RUNWAY_DAYS * (await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(corp.token) })).json().corp
      .payrollPerDay as number;
    if (after.credits + 1e-6 >= bufferNow) expect(after.credits - after.reserved).toBeGreaterThanOrEqual(bufferNow - 1e-3);
    else expect(after.reserved).toBeLessThanOrEqual(1e-4);
  });

  it("rolls a dust fill into trade_digest and still lists it on /api/trades", async () => {
    const ctx = await boot();
    const seller = await register(ctx, "Dust Seller");
    const buyer = await register(ctx, "Dust Buyer");
    stock(ctx, seller.id, "earth", { water_ice: 1 });
    stock(ctx, buyer.id, "earth", { metal_ore: 1 });
    const qty = TRADE_EVENT_MIN_TONS / 2;
    const price = 10;
    expect(qty * price).toBeLessThan(TRADE_EVENT_MIN_NOTIONAL);
    const sell = await ctx.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: auth(seller.token),
      payload: { bodyId: "earth", commodity: "water_ice", side: "sell", quantity: qty, price },
    });
    expect(sell.statusCode, sell.body).toBe(200);
    const bought = await ctx.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: auth(buyer.token),
      payload: { bodyId: "earth", commodity: "water_ice", side: "buy", quantity: qty, price },
    });
    expect(bought.statusCode, bought.body).toBe(200);
    expect(bought.json().filled).toBeGreaterThan(0);
    const feed = await ctx.app.inject({ method: "GET", url: "/api/me/events?since=0", headers: auth(buyer.token) });
    const events = feed.json().events as Array<{ type: string; message: string; payload: { commodity?: string } }>;
    expect(events.some((event) => event.type === "trade" && event.payload.commodity === "water_ice")).toBe(false);
    const digest = events.filter((event) => event.type === "trade_digest");
    expect(digest.length).toBeGreaterThan(0);
    expect(digest.some((event) => event.message.includes("water_ice") && event.message.includes("dust"))).toBe(true);
    const trades = await ctx.app.inject({ method: "GET", url: `/api/trades?corpId=${encodeURIComponent(buyer.id)}&commodity=water_ice` });
    expect(trades.statusCode, trades.body).toBe(200);
    const rows = trades.json().trades as Array<{ commodity: string; tons: number; buyerId: string }>;
    expect(rows.some((row) => row.commodity === "water_ice" && row.buyerId === buyer.id && row.tons < TRADE_EVENT_MIN_TONS)).toBe(true);
  });

  /**
   * About 20 minutes of wall-clock time. Default `pnpm test` skips it.
   * Run it with ACS_LONG_TESTS=1. Do not put it back in the default suite
   * by raising this timeout: a default run stays under 10 minutes.
   */
  it.skipIf(process.env.ACS_LONG_TESTS !== "1")("keeps a 275-day 96-second replay readable", async () => {
    const ctx = await boot();
    const terra = await tokenFor(ctx, "Terra Directorate");
    const luna = await tokenFor(ctx, "Luna Compact");
    const mars = await tokenFor(ctx, "Mars Authority");
    const db = ctx.sim.db;
    db.exec("UPDATE warehouses SET listed_tons = 0");
    db.exec("DELETE FROM orders");
    db.exec("DELETE FROM reservations");
    db.exec("UPDATE lots SET reserved_tons = 0");
    db.exec("UPDATE corporations SET reserved_credits = 0");
    db.prepare("DELETE FROM facilities WHERE name NOT IN ('Peak Biotech', 'Tharsis Cut')").run();
    db.exec("DELETE FROM sites WHERE facility_id IS NOT NULL AND facility_id NOT IN (SELECT id FROM facilities)");
    db.exec("DELETE FROM sites WHERE facility_id IS NULL");
    db.prepare("DELETE FROM ships WHERE owner_corp_id != ? AND name != 'Tharsis Tug'").run(terra.id);
    db.prepare("UPDATE ships SET tank_tons = 0, flight_json = NULL, state = 'orbiting' WHERE owner_corp_id = ?").run(terra.id);
    const tug = db.prepare("SELECT id, condition FROM ships WHERE name = 'Tharsis Tug'").get() as { id: string; condition: number };
    const arriveAt = ctx.sim.simTime + 800 * 86400;
    db.prepare("UPDATE ships SET state = 'in_transit', body_id = 'mars', flight_json = ? WHERE id = ?").run(
      JSON.stringify({
        toBodyId: "eris",
        fromBodyId: "mars",
        departAt: ctx.sim.simTime,
        arriveAt,
        deltaV: 8,
        deltaVDepart: 4,
        deltaVArrive: 4,
        burnedTons: 1,
        frameId: "sun",
        mu: 1,
        r0: [1, 0, 0],
        v0: [0, 0.1, 0],
        preference: "min_delta_v",
        propellantPerTonneDry: 0.2,
        coastRate: 1,
        conditionAtDeparture: tug.condition,
      }),
      tug.id,
    );
    db.prepare("DELETE FROM lots WHERE container_id IN (SELECT id FROM containers WHERE ship_id = ?)").run(tug.id);
    stock(ctx, luna.id, "moon", { life_support: 100000, machinery_parts: 100000, biotech: 100000, organics: 100000, rare_minerals: 100000 });
    stock(ctx, mars.id, "mars", { life_support: 100000, machinery_parts: 100000, biotech: 100000, electronics: 100000, water_ice: 50 });
    const electronics = (
      db
        .prepare(
          `SELECT COALESCE(SUM(tons - reserved_tons), 0) AS n
           FROM lots l JOIN containers c ON c.id = l.container_id
           WHERE c.owner_corp_id = ? AND c.body_id = 'moon' AND l.commodity = 'electronics'`,
        )
        .get(luna.id) as { n: number }
    ).n;
    expect(electronics).toBeGreaterThan(0.05);
    const ask = await ctx.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: auth(luna.token),
      payload: { bodyId: "moon", commodity: "electronics", side: "sell", quantity: electronics, price: 1_000_000 },
    });
    expect(ask.statusCode, ask.body).toBe(200);
    expect(ask.json().resting).toBeGreaterThan(0);
    const standing = await ctx.app.inject({
      method: "POST",
      url: "/api/standing-orders",
      headers: auth(mars.token),
      payload: { bodyId: "mars", commodity: "water_ice", side: "buy", targetTons: 5000, limitPrice: 10, batchTons: 40 },
    });
    expect(standing.statusCode, standing.body).toBe(200);
    const placed = db.prepare("SELECT id, qty_remaining, price FROM orders WHERE corp_id = ? AND side = 'buy' AND status = 'open'").all(mars.id) as Array<{
      id: string;
      qty_remaining: number;
      price: number;
    }>;
    expect(placed.length).toBeGreaterThan(0);
    const brief = await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(mars.token) });
    const fees = (brief.json().facilitySites as Array<{ sites: Array<{ dailyFee: number }> }>).reduce(
      (sum, body) => sum + body.sites.reduce((inner, site) => inner + site.dailyFee, 0),
      0,
    );
    const burn = fees + (brief.json().corp.payrollPerDay as number);
    expect(burn).toBeGreaterThan(1);
    const reserved = brief.json().corp.reservedCredits as number;
    expect(reserved).toBeGreaterThan(0);
    db.prepare("UPDATE corporations SET credits = ?, unpaid_fees = 0 WHERE id = ?").run(burn * 249.15, mars.id);
    db.exec("DELETE FROM events");
    const epoch = ctx.sim.simTime;
    const horizon = epoch + 275 * 86400;
    let cursor = 0;
    let cursorSet = false;
    let steps = 0;
    while (ctx.sim.simTime < horizon - 1) {
      const day = Math.floor((ctx.sim.simTime - epoch) / 86400);
      if (!cursorSet && day >= 248) {
        cursor = (db.prepare("SELECT COALESCE(MAX(id), 0) AS n FROM events").get() as { n: number }).n;
        cursorSet = true;
      }
      const wobble = ((steps % 7) - 3) * 6;
      const step = Math.min(horizon - ctx.sim.simTime, Math.max(48, 96 + wobble));
      ctx.sim.advance(step);
      steps += 1;
    }
    expect(cursorSet).toBe(true);
    expect(Math.floor((ctx.sim.simTime - epoch) / 86400)).toBeGreaterThanOrEqual(274);

    const shrunk = (db.prepare("SELECT COUNT(*) AS n FROM events WHERE type IN ('order_shrunk', 'offer_shrunk')").get() as { n: number }).n;
    expect(shrunk).toBe(0);
    const squeezes = db
      .prepare(
        `SELECT CAST(sim_time / 86400 AS INTEGER) AS day, COUNT(*) AS n
         FROM events WHERE type = 'credit_squeeze' AND corp_id = ? GROUP BY day`,
      )
      .all(mars.id) as Array<{ day: number; n: number }>;
    expect(squeezes.every((row) => row.n <= 1)).toBe(true);
    const cancelledIds = db
      .prepare("SELECT payload_json AS payload FROM events WHERE type = 'credit_squeeze' AND corp_id = ?")
      .all(mars.id) as Array<{ payload: string }>;
    const seenOrders = new Set<string>();
    for (const row of cancelledIds) {
      const payload = JSON.parse(row.payload) as { orderIds?: string[] };
      for (const id of payload.orderIds ?? []) {
        expect(seenOrders.has(id)).toBe(false);
        seenOrders.add(id);
      }
    }
    for (const id of seenOrders) {
      const status = (db.prepare("SELECT status FROM orders WHERE id = ?").get(id) as { status: string }).status;
      expect(status).toBe("cancelled");
    }

    const starving = db
      .prepare("SELECT event_key, count FROM events WHERE type = 'reservation_starving_plant' AND corp_id = ?")
      .all(luna.id) as Array<{ event_key: string; count: number }>;
    expect(starving).toHaveLength(1);
    expect(starving[0]?.event_key.startsWith("reserve:")).toBe(true);
    expect(starving[0]?.count).toBeLessThan(steps);
    expect(starving[0]?.count).toBeGreaterThan(0);
    const transit = db
      .prepare("SELECT event_key, count FROM events WHERE type = 'transit_upkeep_short' AND corp_id = ?")
      .all(mars.id) as Array<{ event_key: string; count: number }>;
    expect(transit).toHaveLength(1);
    expect(transit[0]?.event_key.startsWith(`transit_upkeep:${tug.id}:`)).toBe(true);
    expect(transit[0]?.count).toBeLessThan(steps);
    expect(transit[0]?.count).toBeGreaterThan(0);

    const perDay = db
      .prepare(
        `SELECT event_key, corp_id, CAST(sim_time / 86400 AS INTEGER) AS day, COUNT(*) AS n
         FROM events WHERE event_key IS NOT NULL
         GROUP BY event_key, corp_id, day
         HAVING n > 50`,
      )
      .all() as unknown[];
    expect(perDay).toEqual([]);

    const totals = db.prepare("SELECT COUNT(*) AS n FROM events").get() as { n: number };
    const info = db.prepare("SELECT COUNT(*) AS n FROM events WHERE severity = 'info'").get() as { n: number };
    const maxPerKey = (
      db
        .prepare(
          `SELECT COALESCE(MAX(n), 0) AS n FROM (
             SELECT COUNT(*) AS n FROM events WHERE event_key IS NOT NULL
             GROUP BY event_key, corp_id, CAST(sim_time / 86400 AS INTEGER)
           )`,
        )
        .get() as { n: number }
    ).n;
    expect(totals.n).toBeLessThanOrEqual(Math.floor(5351 * 0.3));
    expect(info.n / totals.n).toBeLessThanOrEqual(0.6);

    const filtered = await ctx.app.inject({
      method: "GET",
      url: `/api/me/events?since=${cursor}&severity=error,warning&limit=50`,
      headers: auth(mars.token),
    });
    expect(filtered.statusCode, filtered.body).toBe(200);
    const warningPage = filtered.json().events as Array<{ type: string }>;
    const warningAt = warningPage.findIndex((event) => event.type === "credits_negative");
    expect(warningAt).toBeGreaterThanOrEqual(0);
    expect(warningAt).toBeLessThan(10);
    const openIssues = filtered.json().openIssues as Array<{ type: string; key: string | null; severity: string }>;
    expect(openIssues.some((issue) => issue.type === "credits_negative")).toBe(true);

    const unfiltered = await ctx.app.inject({
      method: "GET",
      url: `/api/me/events?since=${cursor}&limit=200`,
      headers: auth(mars.token),
    });
    const plain = unfiltered.json().events as Array<{ type: string }>;
    const plainAt = plain.findIndex((event) => event.type === "credits_negative");
    expect(plainAt).toBeGreaterThanOrEqual(0);
    expect(plainAt).toBeLessThan(50);
    console.log(
      JSON.stringify({
        before: 5351,
        after: totals.n,
        info: info.n,
        infoShare: Number((info.n / totals.n).toFixed(4)),
        maxRowsPerKeyPerDay: maxPerKey,
        creditsNegativeFilteredIndex: warningAt,
        creditsNegativeUnfilteredIndex: plainAt,
        steps,
      }),
    );

    const terraShips = db.prepare("SELECT id, name FROM ships WHERE owner_corp_id = ?").all(terra.id) as Array<{ id: string; name: string }>;
    expect(terraShips.length).toBeGreaterThan(0);
    const terraFeed = await ctx.app.inject({
      method: "GET",
      url: "/api/me/events?since=0&severity=error,warning&limit=20",
      headers: auth(terra.token),
    });
    const terraIssues = terraFeed.json().openIssues as Array<{ type: string; key: string | null; severity: string; message: string }>;
    for (const ship of terraShips) {
      expect(terraIssues.some((issue) => issue.type === "ship_stranded" && issue.key === `ship_stranded:${ship.id}`)).toBe(true);
    }
    const terraBrief = await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(terra.token) });
    const terraAlerts = terraBrief.json().alerts as Array<{ severity: string; type: string }>;
    expect(terraAlerts[0]?.severity).toBe("error");
    expect(terraAlerts[0]?.type).toBe("ship_stranded");
    const marsBrief = await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(mars.token) });
    const marsAlerts = marsBrief.json().alerts as Array<{ severity: string; type: string }>;
    expect(marsAlerts[0]?.severity).toBe("error");
    expect(marsAlerts[0]?.type).toBe("credits_negative");
    expect(marsBrief.json().recentEvents.length).toBeGreaterThan(0);
  }, 1_200_000);
});
