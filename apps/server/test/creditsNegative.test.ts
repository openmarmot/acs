import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createApp, type AppContext } from "../src/http.js";
import { creditBlockDetails, creditsNegativeMessage, spendActions } from "../src/sim.js";

const open: AppContext[] = [];

afterEach(async () => {
  while (open.length) {
    const ctx = open.pop();
    if (ctx) await ctx.close();
  }
});

async function boot(): Promise<AppContext> {
  const dir = mkdtempSync(path.join(tmpdir(), "acs-neg-"));
  const ctx = await createApp({ dbPath: path.join(dir, "acs.db"), tick: false, worldSeed: 11 });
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

function creditRows(ctx: AppContext, corpId: string): Array<{ type: string; open: number; count: number; message: string; payload: string }> {
  return ctx.sim.db
    .prepare(
      "SELECT type, open, count, message, payload_json AS payload FROM events WHERE corp_id = ? AND type IN ('credits_negative', 'credits_negative_resolved') ORDER BY id",
    )
    .all(corpId) as Array<{ type: string; open: number; count: number; message: string; payload: string }>;
}

describe("negative-credit block", () => {
  it("returns credits_negative with one payload, and spending lists the same gates", async () => {
    const ctx = await boot();
    const broke = await register(ctx, "Floor Ledger");
    const buyer = await register(ctx, "Still Solvent");
    stockAt(ctx, broke.id, "earth", {
      water_ice: 5,
      refined_metals: 20,
      machinery_parts: 8,
    });
    stockAt(ctx, broke.id, "moon", {});
    stockAt(ctx, buyer.id, "earth", { water_ice: 5 });
    ctx.sim.db
      .prepare(
        "INSERT INTO warehouses (id, body_id, owner_corp_id, name, capacity_tons, listed_tons, listed_rate, ask_price, created_sim_time) VALUES ('wh_floor', 'earth', ?, 'Pad Shed', 100, 0, NULL, 50, ?)",
      )
      .run(buyer.id, ctx.sim.simTime);
    ctx.sim.db
      .prepare(
        "INSERT INTO containers (id, kind, body_id, owner_corp_id, capacity_tons, warehouse_id, lease_id, ship_id) VALUES ('box_wh_floor', 'warehouse_owner', 'earth', ?, 100, 'wh_floor', NULL, NULL)",
      )
      .run(buyer.id);
    ctx.sim.db
      .prepare(
        "INSERT INTO ships (id, owner_corp_id, name, class, state, body_id, dry_mass_tons, isp_s, tank_tons, tank_capacity, cargo_capacity, crew, ask_price, flight_json, condition, created_sim_time) VALUES ('ship_floor', ?, 'Floor Skiff', 'skiff', 'orbiting', 'earth', 8, 320, 0, 20, 10, 1, NULL, '{\"burnedTons\":0}', 1, ?)",
      )
      .run(broke.id, ctx.sim.simTime);
    ctx.sim.db
      .prepare(
        "INSERT INTO containers (id, kind, body_id, owner_corp_id, capacity_tons, warehouse_id, lease_id, ship_id) VALUES ('hold_ship_floor', 'hold', 'earth', ?, 10, NULL, NULL, 'ship_floor')",
      )
      .run(broke.id);
    ctx.sim.db.prepare("UPDATE corporations SET credits = -42400, reserved_credits = 80, unpaid_fees = 0 WHERE id = ?").run(broke.id);

    const details = creditBlockDetails(-42400, 80);
    const message = creditsNegativeMessage(-42400);
    const expectBlocked = (res: { statusCode: number; body: string; json: () => { error?: string; message?: string; details?: unknown } }) => {
      expect(res.statusCode, res.body).toBe(400);
      expect(res.json().error).toBe("credits_negative");
      expect(res.json().message).toBe(message);
      expect(res.json().details).toEqual(details);
    };

    expectBlocked(
      await ctx.app.inject({
        method: "POST",
        url: "/api/orders",
        headers: auth(broke.token),
        payload: { bodyId: "earth", commodity: "water_ice", side: "buy", quantity: 1, price: 1 },
      }),
    );
    expectBlocked(
      await ctx.app.inject({
        method: "POST",
        url: "/api/construction",
        headers: auth(broke.token),
        payload: { bodyId: "earth", recipe: "warehouse_small", name: "No Hull" },
      }),
    );
    expectBlocked(
      await ctx.app.inject({
        method: "POST",
        url: "/api/assets/buy",
        headers: auth(broke.token),
        payload: { assetType: "warehouse", assetId: "wh_floor" },
      }),
    );
    expectBlocked(
      await ctx.app.inject({
        method: "POST",
        url: "/api/offers",
        headers: auth(broke.token),
        payload: { toCorpId: buyer.id, bodyId: "earth", creditsOffered: 1 },
      }),
    );
    const inbound = await ctx.app.inject({
      method: "POST",
      url: "/api/offers",
      headers: auth(buyer.token),
      payload: { toCorpId: broke.id, bodyId: "earth", creditsRequested: 5 },
    });
    expect(inbound.statusCode, inbound.body).toBe(200);
    expectBlocked(
      await ctx.app.inject({
        method: "POST",
        url: `/api/offers/${inbound.json().id}/accept`,
        headers: auth(broke.token),
        payload: {},
      }),
    );
    const quote = (await ctx.app.inject({ method: "GET", url: "/api/contracts/quote?fromBodyId=earth&toBodyId=moon" })).json();
    expectBlocked(
      await ctx.app.inject({
        method: "POST",
        url: "/api/contracts",
        headers: auth(broke.token),
        payload: {
          commodity: "water_ice",
          tons: 1,
          fromBodyId: "earth",
          toBodyId: "moon",
          creditsPerTon: 10,
          deadlineDays: quote.minDeadlineDays,
        },
      }),
    );

    const resting = await ctx.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: auth(broke.token),
      payload: { bodyId: "earth", commodity: "water_ice", side: "sell", quantity: 1, price: 1_000_000 },
    });
    expect(resting.statusCode, resting.body).toBe(200);
    const cancelled = await ctx.app.inject({
      method: "DELETE",
      url: `/api/orders/${resting.json().id}`,
      headers: auth(broke.token),
    });
    expect(cancelled.statusCode, cancelled.body).toBe(200);
    const launch = await ctx.app.inject({
      method: "POST",
      url: "/api/ships/ship_floor/cancel-launch",
      headers: auth(broke.token),
      payload: {},
    });
    expect(launch.statusCode, launch.body).toBe(200);
    const markets = await ctx.app.inject({ method: "GET", url: "/api/markets/earth" });
    expect(markets.statusCode, markets.body).toBe(200);

    const briefing = await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(broke.token) });
    expect(briefing.statusCode, briefing.body).toBe(200);
    expect(spendActions("blocked")).toEqual(["buy", "build", "buy_asset", "credit_offer", "post_contract"]);
    expect(spendActions("allowed")).toEqual(["sell", "cancel_order", "cancel_launch", "read_markets", "read_briefing"]);
    expect(briefing.json().corp.spending).toEqual({
      blocked: true,
      reason: "credits_negative",
      credits: -42400,
      neededToUnblock: 42400,
      blockedActions: spendActions("blocked"),
      allowedActions: spendActions("allowed"),
    });
    expect(briefing.json().corp.spendingBlocked).toBeUndefined();

    const bid = await ctx.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: auth(buyer.token),
      payload: { bodyId: "earth", commodity: "water_ice", side: "buy", quantity: 1, price: 10 },
    });
    expect(bid.statusCode, bid.body).toBe(200);
    const before = ctx.sim.db.prepare("SELECT credits FROM corporations WHERE id = ?").get(broke.id) as { credits: number };
    const sold = await ctx.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: auth(broke.token),
      payload: { bodyId: "earth", commodity: "water_ice", side: "sell", quantity: 1, price: 10 },
    });
    expect(sold.statusCode, sold.body).toBe(200);
    expect(sold.json().filled).toBeCloseTo(1, 4);
    const after = ctx.sim.db.prepare("SELECT credits FROM corporations WHERE id = ?").get(broke.id) as { credits: number };
    expect(after.credits).toBeGreaterThan(before.credits);

    ctx.sim.db.prepare("UPDATE corporations SET credits = 40, reserved_credits = 0, unpaid_fees = 0 WHERE id = ?").run(broke.id);
    const clear = await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(broke.token) });
    expect(clear.json().corp.spending).toEqual({ blocked: false });
    const short = await ctx.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: auth(broke.token),
      payload: { bodyId: "earth", commodity: "water_ice", side: "buy", quantity: 20, price: 100 },
    });
    expect(short.statusCode).toBe(400);
    expect(short.json().error).toBe("insufficient_credits");
    expect(short.json().message).not.toMatch(/Can't spend/);
  });

  it("reports a standing buy skipped for negative credits without an event each tick", async () => {
    const ctx = await boot();
    const corp = await register(ctx, "Standing Floor");
    const seller = await register(ctx, "Ask On Earth");
    stockAt(ctx, corp.id, "earth", { water_ice: 2 });
    stockAt(ctx, seller.id, "earth", { water_ice: 30 });
    const ask = await ctx.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: auth(seller.token),
      payload: { bodyId: "earth", commodity: "water_ice", side: "sell", quantity: 10, price: 1 },
    });
    expect(ask.statusCode, ask.body).toBe(200);
    ctx.sim.db.prepare("UPDATE corporations SET credits = -42400, reserved_credits = 0, unpaid_fees = 0 WHERE id = ?").run(corp.id);
    const posted = await ctx.app.inject({
      method: "POST",
      url: "/api/standing-orders",
      headers: auth(corp.token),
      payload: { bodyId: "earth", commodity: "water_ice", side: "buy", targetTons: 10, limitPrice: 100, batchTons: 4 },
    });
    expect(posted.statusCode, posted.body).toBe(200);
    const before = await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(corp.token) });
    const standing = before.json().standingOrders.find((row: { side: string }) => row.side === "buy");
    expect(standing.fillableNow).toBe(false);
    expect(standing.openOrderId).toBeNull();
    expect(standing.reason).toBe(creditsNegativeMessage(-42400));

    ctx.sim.db.prepare("DELETE FROM events WHERE corp_id = ? AND type IN ('credits_negative', 'credits_negative_resolved', 'action_rejected')").run(corp.id);
    ctx.sim.advance(4 * 86400);
    const child = ctx.sim.db.prepare("SELECT COUNT(*) AS n FROM orders WHERE standing_id = ?").get(posted.json().id) as { n: number };
    expect(child.n).toBe(0);
    const rejected = ctx.sim.db.prepare("SELECT COUNT(*) AS n FROM events WHERE corp_id = ? AND type = 'action_rejected'").get(corp.id) as { n: number };
    expect(rejected.n).toBe(0);
    const paused = ctx.sim.db.prepare("SELECT COUNT(*) AS n FROM events WHERE corp_id = ? AND type = 'standing_paused'").get(corp.id) as { n: number };
    expect(paused.n).toBeLessThanOrEqual(1);
    const blocks = creditRows(ctx, corp.id).filter((row) => row.type === "credits_negative");
    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.count).toBe(1);
    expect(blocks[0]?.open).toBe(1);

    const covered = await ctx.app.inject({
      method: "POST",
      url: "/api/standing-orders",
      headers: auth(corp.token),
      payload: { bodyId: "earth", commodity: "water_ice", side: "buy", targetTons: 1, limitPrice: 100, batchTons: 1 },
    });
    expect(covered.statusCode, covered.body).toBe(200);
    const again = await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(corp.token) });
    const atTarget = again.json().standingOrders.find((row: { id: string }) => row.id === covered.json().id);
    expect(atTarget.reason).toBe("inventory is already at or above targetTons");

    const selling = await ctx.app.inject({
      method: "POST",
      url: "/api/standing-orders",
      headers: auth(corp.token),
      payload: { bodyId: "earth", commodity: "water_ice", side: "sell", targetTons: 1, limitPrice: 1, batchTons: 1 },
    });
    expect(selling.statusCode, selling.body).toBe(200);
    const book = await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(corp.token) });
    const askStanding = book.json().standingOrders.find((row: { id: string }) => row.id === selling.json().id);
    expect(askStanding.openOrderId).toBeTruthy();
    expect(askStanding.reason).not.toBe(creditsNegativeMessage(-42400));
  });

  it("logs one credits_negative event per transition into and out of the block", async () => {
    const ctx = await boot();
    const corp = await register(ctx, "Transition Ledger");
    ctx.sim.db.prepare("DELETE FROM events WHERE corp_id = ? AND type IN ('credits_negative', 'credits_negative_resolved')").run(corp.id);
    ctx.sim.advance(86400);
    expect(creditRows(ctx, corp.id)).toEqual([]);

    ctx.sim.db.prepare("UPDATE corporations SET credits = -42400, reserved_credits = 12, unpaid_fees = 0 WHERE id = ?").run(corp.id);
    ctx.sim.advance(86400);
    ctx.sim.advance(86400);
    ctx.sim.advance(86400);
    const entered = creditRows(ctx, corp.id);
    expect(entered.map((row) => row.type)).toEqual(["credits_negative"]);
    expect(entered[0]?.count).toBe(1);
    expect(entered[0]?.open).toBe(1);
    expect(entered[0]?.message).toBe(creditsNegativeMessage(-42400));
    expect(JSON.parse(entered[0]?.payload ?? "{}")).toEqual(creditBlockDetails(-42400, 12));

    ctx.sim.db.prepare("UPDATE corporations SET credits = 25, reserved_credits = 0 WHERE id = ?").run(corp.id);
    ctx.sim.advance(86400);
    ctx.sim.advance(86400);
    const left = creditRows(ctx, corp.id);
    expect(left.map((row) => row.type)).toEqual(["credits_negative", "credits_negative_resolved"]);
    expect(left[0]?.open).toBe(0);
    expect(left[1]?.message).toMatch(/can spend again/);

    ctx.sim.db.prepare("UPDATE corporations SET credits = -8, reserved_credits = 0 WHERE id = ?").run(corp.id);
    ctx.sim.advance(86400);
    ctx.sim.advance(86400);
    const again = creditRows(ctx, corp.id);
    expect(again.map((row) => row.type)).toEqual(["credits_negative", "credits_negative_resolved", "credits_negative"]);
    expect(again[2]?.count).toBe(1);
    expect(again[2]?.open).toBe(1);
    expect(again[2]?.message).toBe(creditsNegativeMessage(-8));
    expect(again.filter((row) => row.type === "credits_negative_resolved")).toHaveLength(1);
  });
});
