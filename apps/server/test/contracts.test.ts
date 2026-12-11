import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CONTRACT_DEADLINE_BUFFER_DAYS, CONTRACT_DEADLINE_MAX_EXTRA_DAYS, SHIP_CLASSES, contractDeadlineBounds, contractDeadlineMessage } from "../src/content.js";
import { createApp, type AppContext } from "../src/http.js";

const open: AppContext[] = [];

afterEach(async () => {
  while (open.length) {
    const ctx = open.pop();
    if (ctx) await ctx.close();
  }
});

async function boot(): Promise<AppContext> {
  const dir = mkdtempSync(path.join(tmpdir(), "acs-ctr-"));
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

function stockAt(ctx: AppContext, corpId: string, bodyId: string, tons = 5000): void {
  const boxId = `box_${corpId}_${bodyId}`;
  ctx.sim.db
    .prepare(
      "INSERT INTO containers (id, kind, body_id, owner_corp_id, capacity_tons, warehouse_id, lease_id, ship_id) VALUES (?, 'warehouse_owner', ?, ?, ?, NULL, NULL, NULL)",
    )
    .run(boxId, bodyId, corpId, tons);
}

function parkShip(ctx: AppContext, corpId: string, bodyId: string, commodity: string, qty: number): string {
  const spec = SHIP_CLASSES.hauler;
  if (!spec) throw new Error("hauler missing");
  const id = `ship_${corpId}_${bodyId}`;
  ctx.sim.db
    .prepare(
      "INSERT INTO ships (id, owner_corp_id, name, class, state, body_id, dry_mass_tons, isp_s, tank_tons, tank_capacity, cargo_capacity, crew, ask_price, flight_json, condition, created_sim_time) VALUES (?, ?, ?, 'hauler', 'orbiting', ?, ?, ?, 0, ?, ?, ?, NULL, NULL, 1, ?)",
    )
    .run(id, corpId, `Hauler ${id}`, bodyId, spec.dry, spec.isp, spec.tank, spec.cargo, spec.crew, ctx.sim.simTime);
  const hold = `hold_${id}`;
  ctx.sim.db
    .prepare(
      "INSERT INTO containers (id, kind, body_id, owner_corp_id, capacity_tons, warehouse_id, lease_id, ship_id) VALUES (?, 'hold', ?, ?, ?, NULL, NULL, ?)",
    )
    .run(hold, bodyId, corpId, spec.cargo, id);
  if (qty > 0) {
    ctx.sim.db.prepare("INSERT INTO lots (id, container_id, commodity, tons, reserved_tons) VALUES (?, ?, ?, ?, 0)").run(`lot_${id}`, hold, commodity, qty);
  }
  return id;
}

function corp(ctx: AppContext, id: string): { credits: number; reserved_credits: number; unpaid_fees: number } {
  return ctx.sim.db.prepare("SELECT credits, reserved_credits, unpaid_fees FROM corporations WHERE id = ?").get(id) as {
    credits: number;
    reserved_credits: number;
    unpaid_fees: number;
  };
}

function contractRow(ctx: AppContext, id: string): { status: string; escrow_credits: number; filled_tons: number; tons: number } {
  return ctx.sim.db.prepare("SELECT status, escrow_credits, filled_tons, tons FROM contracts WHERE id = ?").get(id) as {
    status: string;
    escrow_credits: number;
    filled_tons: number;
    tons: number;
  };
}

function stored(ctx: AppContext, corpId: string, bodyId: string, commodity: string): number {
  const row = ctx.sim.db
    .prepare(
      `SELECT COALESCE(SUM(lots.tons), 0) AS n
       FROM lots JOIN containers ON containers.id = lots.container_id
       WHERE containers.owner_corp_id = ? AND containers.body_id = ? AND containers.kind != 'hold' AND lots.commodity = ?`,
    )
    .get(corpId, bodyId, commodity) as { n: number };
  return row.n;
}

/** Live server step: about 96 game-seconds, summing exactly to `seconds`. */
function advanceLive(sim: { advance(dt: number): void }, seconds: number): void {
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

const PAIRS = [
  ["earth", "moon"],
  ["moon", "earth"],
  ["earth", "mars"],
  ["mars", "earth"],
  ["mars", "moon"],
  ["moon", "mars"],
] as const;

describe("freight contracts", () => {
  it("quotes the slow route and rejects a deadline outside ceil(tripDays) + 60 through 365 more", async () => {
    const ctx = await boot();
    const poster = await register(ctx, "Window Clerk");
    stockAt(ctx, poster.id, "moon");
    const reported: Array<Record<string, number | string>> = [];
    for (const [from, to] of PAIRS) {
      const quote = await ctx.app.inject({ method: "GET", url: `/api/contracts/quote?fromBodyId=${from}&toBodyId=${to}` });
      expect(quote.statusCode, quote.body).toBe(200);
      const body = quote.json();
      const bounds = contractDeadlineBounds(body.tripDays);
      expect(body.minDeadlineDays).toBe(bounds.minDeadlineDays);
      expect(body.maxDeadlineDays).toBe(bounds.maxDeadlineDays);
      expect(body.bufferDays).toBe(CONTRACT_DEADLINE_BUFFER_DAYS);
      expect(body.maxExtraDays).toBe(CONTRACT_DEADLINE_MAX_EXTRA_DAYS);
      expect(body.minDeadlineDays).toBe(Math.ceil(body.tripDays) + CONTRACT_DEADLINE_BUFFER_DAYS);
      expect(body.maxDeadlineDays).toBe(body.minDeadlineDays + CONTRACT_DEADLINE_MAX_EXTRA_DAYS);
      reported.push({
        from,
        to,
        tripDays: body.tripDays,
        aboutDays: Math.ceil(body.tripDays),
        minDeadlineDays: body.minDeadlineDays,
        maxDeadlineDays: body.maxDeadlineDays,
      });
      const low = await ctx.app.inject({
        method: "POST",
        url: "/api/contracts",
        headers: auth(poster.token),
        payload: { commodity: "machinery_parts", tons: 1, fromBodyId: from, toBodyId: to, creditsPerTon: 10, deadlineDays: body.minDeadlineDays - 1 },
      });
      expect(low.statusCode, low.body).toBe(400);
      expect(low.json().error).toBe("bad_deadline");
      expect(low.json().message).toBe(contractDeadlineMessage(body.fromBodyName, body.toBodyName, body.tripDays));
      expect(low.json().message).toContain("min_delta_v");
      expect(low.json().message).not.toContain("slowest route");
      expect(low.json().message).toContain(`${body.minDeadlineDays}–${body.maxDeadlineDays}`);
      expect(low.json().details.tripDays).toBeCloseTo(body.tripDays, 6);
      expect(low.json().details.minDeadlineDays).toBe(body.minDeadlineDays);
      expect(low.json().details.maxDeadlineDays).toBe(body.maxDeadlineDays);
      const high = await ctx.app.inject({
        method: "POST",
        url: "/api/contracts",
        headers: auth(poster.token),
        payload: { commodity: "machinery_parts", tons: 1, fromBodyId: from, toBodyId: to, creditsPerTon: 10, deadlineDays: body.maxDeadlineDays + 1 },
      });
      expect(high.statusCode, high.body).toBe(400);
      expect(high.json().message).toBe(low.json().message);
    }
    expect(reported).toHaveLength(PAIRS.length);
    const same = await ctx.app.inject({ method: "GET", url: "/api/contracts/quote?fromBodyId=earth&toBodyId=earth" });
    expect(same.statusCode).toBe(400);
    expect(same.json().error).toBe("same_body");
    const rules = await ctx.app.inject({ method: "GET", url: "/api/world/recipes" });
    expect(rules.json().freightContracts.deadlineBufferDays).toBe(60);
    expect(rules.json().freightContracts.deadlineMaxExtraDays).toBe(365);
    expect(rules.json().freightContracts.fee).toBe(0);
  });

  it("reserves escrow, pays a partial delivery, and keeps the escrow off the spendable balance", async () => {
    const ctx = await boot();
    const poster = await register(ctx, "Luna Want");
    const carrier = await register(ctx, "Haul Co");
    stockAt(ctx, poster.id, "moon");
    const quote = await ctx.app.inject({ method: "GET", url: "/api/contracts/quote?fromBodyId=earth&toBodyId=moon" });
    expect(quote.statusCode, quote.body).toBe(200);
    const window = quote.json();
    const before = corp(ctx, poster.id);
    const ceres = (await ctx.app.inject({ method: "GET", url: "/api/contracts/quote?fromBodyId=earth&toBodyId=ceres" })).json();
    const bare = await ctx.app.inject({
      method: "POST",
      url: "/api/contracts",
      headers: auth(poster.token),
      payload: { commodity: "machinery_parts", tons: 4, fromBodyId: "earth", toBodyId: "ceres", creditsPerTon: 10, deadlineDays: ceres.minDeadlineDays },
    });
    expect(bare.statusCode, bare.body).toBe(400);
    expect(bare.json().error).toBe("insufficient_storage");
    parkShip(ctx, poster.id, "ceres", "machinery_parts", 0);
    const holdOnly = await ctx.app.inject({
      method: "POST",
      url: "/api/contracts",
      headers: auth(poster.token),
      payload: { commodity: "machinery_parts", tons: 4, fromBodyId: "earth", toBodyId: "ceres", creditsPerTon: 10, deadlineDays: ceres.minDeadlineDays },
    });
    expect(holdOnly.statusCode, holdOnly.body).toBe(400);
    expect(holdOnly.json().error).toBe("insufficient_storage");

    const posted = await ctx.app.inject({
      method: "POST",
      url: "/api/contracts",
      headers: auth(poster.token),
      payload: {
        commodity: "machinery_parts",
        tons: 10,
        fromBodyId: "earth",
        toBodyId: "moon",
        creditsPerTon: 100,
        deadlineDays: window.minDeadlineDays,
      },
    });
    expect(posted.statusCode, posted.body).toBe(200);
    const contract = posted.json();
    expect(contract.escrowCredits).toBeCloseTo(1000, 4);
    expect(contract.remainingTons).toBeCloseTo(10, 4);
    expect(contract.tripDays).toBeCloseTo(window.tripDays, 6);
    const held = corp(ctx, poster.id);
    expect(held.credits).toBeCloseTo(before.credits, 4);
    expect(held.reserved_credits).toBeCloseTo(before.reserved_credits + 1000, 4);
    const briefing = await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(poster.token) });
    const lines = briefing.json().corp.creditReservations as Array<{ kind: string; id: string; amount: number }>;
    const line = lines.find((row) => row.id === contract.id);
    expect(line).toMatchObject({ kind: "contract", amount: 1000 });
    const sum = lines.reduce((total, row) => total + row.amount, 0);
    expect(sum).toBeCloseTo(briefing.json().corp.reservedCredits, 4);

    const bid = await ctx.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: auth(poster.token),
      payload: { bodyId: "moon", commodity: "water_ice", side: "buy", quantity: 982, price: 100 },
    });
    expect(bid.statusCode, bid.body).toBe(400);
    expect(bid.json().error).toBe("insufficient_credits");
    expect(bid.json().details.freeCredits).toBeLessThan(before.credits - 999);
    expect(corp(ctx, poster.id).reserved_credits).toBeCloseTo(held.reserved_credits, 4);

    const shipId = parkShip(ctx, carrier.id, "moon", "machinery_parts", 10);
    const ownShip = parkShip(ctx, poster.id, "moon", "machinery_parts", 10);
    const own = await ctx.app.inject({
      method: "POST",
      url: `/api/contracts/${contract.id}/deliver`,
      headers: auth(poster.token),
      payload: { shipId: ownShip, tons: 1 },
    });
    expect(own.statusCode, own.body).toBe(400);
    expect(own.json().error).toBe("own_contract");
    const elsewhere = parkShip(ctx, carrier.id, "earth", "machinery_parts", 10);
    const wrong = await ctx.app.inject({
      method: "POST",
      url: `/api/contracts/${contract.id}/deliver`,
      headers: auth(carrier.token),
      payload: { shipId: elsewhere, tons: 1 },
    });
    expect(wrong.statusCode, wrong.body).toBe(400);
    expect(wrong.json().error).toBe("wrong_body");

    const carrierBefore = corp(ctx, carrier.id);
    const part = await ctx.app.inject({
      method: "POST",
      url: `/api/contracts/${contract.id}/deliver`,
      headers: auth(carrier.token),
      payload: { shipId, tons: 4 },
    });
    expect(part.statusCode, part.body).toBe(200);
    expect(part.json()).toMatchObject({ tons: 4, creditsPaid: 400, remainingTons: 6, status: "open" });
    expect(stored(ctx, poster.id, "moon", "machinery_parts")).toBeCloseTo(4, 4);
    expect(corp(ctx, carrier.id).credits).toBeCloseTo(carrierBefore.credits + 400, 4);
    expect(corp(ctx, poster.id).credits).toBeCloseTo(before.credits - 400, 4);
    expect(corp(ctx, poster.id).reserved_credits).toBeCloseTo(before.reserved_credits + 600, 4);
    expect(contractRow(ctx, contract.id).escrow_credits).toBeCloseTo(600, 4);

    const listed = await ctx.app.inject({ method: "GET", url: "/api/contracts" });
    expect(listed.statusCode).toBe(200);
    expect(listed.json().contracts).toHaveLength(1);
    expect(listed.json().contracts[0]).toMatchObject({
      id: contract.id,
      posterCorpId: poster.id,
      commodity: "machinery_parts",
      remainingTons: 6,
      fromBodyId: "earth",
      toBodyId: "moon",
      creditsPerTon: 100,
    });
    expect(listed.json().contracts[0].tripDays).toBeCloseTo(window.tripDays, 6);

    const events = ctx.sim.db
      .prepare("SELECT type, public FROM events WHERE type IN ('contract_posted', 'contract_filled') ORDER BY id ASC")
      .all() as Array<{ type: string; public: number }>;
    expect(events.map((row) => row.type)).toEqual(["contract_posted", "contract_filled"]);
    expect(events.every((row) => row.public === 1)).toBe(true);

    const rest = await ctx.app.inject({
      method: "POST",
      url: `/api/contracts/${contract.id}/deliver`,
      headers: auth(carrier.token),
      payload: { shipId, tons: 6 },
    });
    expect(rest.statusCode, rest.body).toBe(200);
    expect(rest.json()).toMatchObject({ tons: 6, creditsPaid: 600, remainingTons: 0, status: "filled", escrowCredits: 0 });
    expect(stored(ctx, poster.id, "moon", "machinery_parts")).toBeCloseTo(10, 4);
    expect(corp(ctx, carrier.id).credits).toBeCloseTo(carrierBefore.credits + 1000, 4);
    expect(corp(ctx, poster.id).reserved_credits).toBeCloseTo(before.reserved_credits, 4);
    expect((await ctx.app.inject({ method: "GET", url: "/api/contracts" })).json().contracts).toHaveLength(0);
    const again = await ctx.app.inject({
      method: "POST",
      url: `/api/contracts/${contract.id}/deliver`,
      headers: auth(carrier.token),
      payload: { shipId, tons: 1 },
    });
    expect(again.statusCode).toBe(400);
    expect(again.json().error).toBe("bad_contract");
  });

  it("refunds unfilled escrow on cancel and exactly once when the deadline passes", async () => {
    const ctx = await boot();
    const poster = await register(ctx, "Refund Desk");
    const carrier = await register(ctx, "Partial Haul");
    stockAt(ctx, poster.id, "moon");
    const quote = (await ctx.app.inject({ method: "GET", url: "/api/contracts/quote?fromBodyId=earth&toBodyId=moon" })).json();
    const posted = await ctx.app.inject({
      method: "POST",
      url: "/api/contracts",
      headers: auth(poster.token),
      payload: { commodity: "water_ice", tons: 8, fromBodyId: "earth", toBodyId: "moon", creditsPerTon: 50, deadlineDays: quote.minDeadlineDays },
    });
    expect(posted.statusCode, posted.body).toBe(200);
    const id = posted.json().id as string;
    const shipId = parkShip(ctx, carrier.id, "moon", "water_ice", 8);
    const part = await ctx.app.inject({
      method: "POST",
      url: `/api/contracts/${id}/deliver`,
      headers: auth(carrier.token),
      payload: { shipId, tons: 3 },
    });
    expect(part.statusCode, part.body).toBe(200);
    const cancel = await ctx.app.inject({
      method: "POST",
      url: `/api/contracts/${id}/cancel`,
      headers: auth(poster.token),
      payload: {},
    });
    expect(cancel.statusCode, cancel.body).toBe(200);
    expect(cancel.json()).toMatchObject({ status: "cancelled", refundedCredits: 250 });
    expect(stored(ctx, poster.id, "moon", "water_ice")).toBeCloseTo(3, 4);
    expect(contractRow(ctx, id).status).toBe("cancelled");
    expect(corp(ctx, poster.id).reserved_credits).toBeCloseTo(0, 4);
    expect(corp(ctx, poster.id).credits).toBeCloseTo(100000 - 150, 4);
    const twice = await ctx.app.inject({ method: "POST", url: `/api/contracts/${id}/cancel`, headers: auth(poster.token), payload: {} });
    expect(twice.statusCode).toBe(400);
    expect(corp(ctx, poster.id).credits).toBeCloseTo(100000 - 150, 4);

    const other = await ctx.app.inject({
      method: "POST",
      url: "/api/contracts",
      headers: auth(poster.token),
      payload: { commodity: "water_ice", tons: 2, fromBodyId: "earth", toBodyId: "moon", creditsPerTon: 80, deadlineDays: quote.minDeadlineDays },
    });
    expect(other.statusCode, other.body).toBe(200);
    const expiring = other.json();
    const creditsBefore = corp(ctx, poster.id).credits;
    const reservedBefore = corp(ctx, poster.id).reserved_credits;
    expect(reservedBefore).toBeCloseTo(160, 4);
    ctx.sim.advance(expiring.deadlineAt - ctx.sim.simTime + 10);
    expect(contractRow(ctx, expiring.id).status).toBe("expired");
    expect(corp(ctx, poster.id).credits).toBeCloseTo(creditsBefore, 4);
    expect(corp(ctx, poster.id).reserved_credits).toBeCloseTo(0, 4);
    const expiredEvents = ctx.sim.db.prepare("SELECT COUNT(*) AS n FROM events WHERE type = 'contract_expired' AND public = 1").get() as { n: number };
    expect(expiredEvents.n).toBe(1);
    ctx.sim.advance(86400);
    expect(corp(ctx, poster.id).credits).toBeCloseTo(creditsBefore, 4);
    expect(corp(ctx, poster.id).reserved_credits).toBeCloseTo(0, 4);
    expect((ctx.sim.db.prepare("SELECT COUNT(*) AS n FROM events WHERE type = 'contract_expired'").get() as { n: number }).n).toBe(1);

    const live = await ctx.app.inject({
      method: "POST",
      url: "/api/contracts",
      headers: auth(poster.token),
      payload: { commodity: "water_ice", tons: 1, fromBodyId: "earth", toBodyId: "moon", creditsPerTon: 40, deadlineDays: quote.minDeadlineDays },
    });
    expect(live.statusCode, live.body).toBe(200);
    const liveId = live.json().id as string;
    const liveDeadline = live.json().deadlineAt as number;
    ctx.sim.advance(liveDeadline - ctx.sim.simTime - 1800);
    expect(contractRow(ctx, liveId).status).toBe("open");
    const midCredits = corp(ctx, poster.id).credits;
    const midReserved = corp(ctx, poster.id).reserved_credits;
    expect(midReserved).toBeCloseTo(40, 4);
    advanceLive(ctx.sim, 3600);
    expect(contractRow(ctx, liveId).status).toBe("expired");
    expect(corp(ctx, poster.id).credits).toBeCloseTo(midCredits, 4);
    expect(corp(ctx, poster.id).reserved_credits).toBeCloseTo(0, 4);
    advanceLive(ctx.sim, 3600);
    expect(corp(ctx, poster.id).credits).toBeCloseTo(midCredits, 4);
    expect(corp(ctx, poster.id).reserved_credits).toBeCloseTo(0, 4);
    expect((ctx.sim.db.prepare("SELECT COUNT(*) AS n FROM events WHERE type = 'contract_expired' AND payload_json LIKE ?").get(`%${liveId}%`) as { n: number }).n).toBe(1);
  }, 120_000);

  it("keeps freight escrow out of site fees and payroll, and still pays the carrier", async () => {
    const ctx = await boot();
    const poster = await register(ctx, "Escrow Floor");
    const carrier = await register(ctx, "Paid Hauler");
    stockAt(ctx, poster.id, "moon");
    ctx.sim.db
      .prepare(
        "INSERT INTO sites (id, body_id, owner_corp_id, facility_id, mine_right, ask_price, claim_job_id, created_sim_time) VALUES ('site_fee_ctr', 'ceres', ?, NULL, NULL, NULL, NULL, 0)",
      )
      .run(poster.id);
    const quote = (await ctx.app.inject({ method: "GET", url: "/api/contracts/quote?fromBodyId=earth&toBodyId=moon" })).json();
    const posted = await ctx.app.inject({
      method: "POST",
      url: "/api/contracts",
      headers: auth(poster.token),
      payload: { commodity: "electronics", tons: 10, fromBodyId: "earth", toBodyId: "moon", creditsPerTon: 100, deadlineDays: quote.minDeadlineDays },
    });
    expect(posted.statusCode, posted.body).toBe(200);
    const id = posted.json().id as string;
    ctx.sim.db.prepare("UPDATE corporations SET credits = reserved_credits + 10, unpaid_fees = 0 WHERE id = ?").run(poster.id);
    ctx.sim.db.prepare("DELETE FROM unpaid_by_body WHERE corp_id = ?").run(poster.id);
    ctx.sim.advance(86400);
    const after = corp(ctx, poster.id);
    const row = contractRow(ctx, id);
    expect(row.status).toBe("open");
    expect(row.escrow_credits).toBeCloseTo(1000, 4);
    expect(after.reserved_credits).toBeCloseTo(1000, 4);
    expect(after.credits).toBeGreaterThanOrEqual(1000 - 1e-4);
    expect(after.credits).toBeCloseTo(1000, 2);
    expect(after.unpaid_fees).toBeGreaterThan(10);

    const blocked = await ctx.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: auth(poster.token),
      payload: { bodyId: "moon", commodity: "water_ice", side: "buy", quantity: 1, price: 50 },
    });
    expect(blocked.statusCode, blocked.body).toBe(400);
    expect(blocked.json().error).toBe("insufficient_credits");

    const shipId = parkShip(ctx, carrier.id, "moon", "electronics", 10);
    const carrierBefore = corp(ctx, carrier.id).credits;
    const posterBefore = corp(ctx, poster.id).credits;
    const delivered = await ctx.app.inject({
      method: "POST",
      url: `/api/contracts/${id}/deliver`,
      headers: auth(carrier.token),
      payload: { shipId, tons: 10 },
    });
    expect(delivered.statusCode, delivered.body).toBe(200);
    expect(delivered.json().creditsPaid).toBeCloseTo(1000, 4);
    expect(corp(ctx, carrier.id).credits).toBeCloseTo(carrierBefore + 1000, 4);
    expect(corp(ctx, poster.id).credits).toBeCloseTo(posterBefore - 1000, 4);
    expect(corp(ctx, poster.id).reserved_credits).toBeCloseTo(0, 4);
    expect(stored(ctx, poster.id, "moon", "electronics")).toBeCloseTo(10, 4);
  });
});
