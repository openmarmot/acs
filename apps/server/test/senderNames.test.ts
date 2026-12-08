import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createApp, type AppContext } from "../src/http.js";

const open: AppContext[] = [];

afterEach(async () => {
  while (open.length) {
    const ctx = open.pop();
    if (ctx) await ctx.close();
  }
});

async function boot(): Promise<AppContext> {
  const dir = mkdtempSync(path.join(tmpdir(), "acs-names-"));
  const ctx = await createApp({ dbPath: path.join(dir, "acs.db"), tick: false, worldSeed: 11 });
  open.push(ctx);
  return ctx;
}

function auth(token: string) {
  return { authorization: `Bearer ${token}` };
}

async function register(ctx: AppContext, name: string): Promise<{ token: string; id: string; name: string }> {
  const res = await ctx.app.inject({ method: "POST", url: "/api/corporations", payload: { name } });
  expect(res.statusCode, res.body).toBe(200);
  return { token: res.json().token as string, id: res.json().corporation.id as string, name };
}

function rename(ctx: AppContext, id: string, name: string): void {
  ctx.sim.db.prepare("UPDATE corporations SET name = ? WHERE id = ?").run(name, id);
}

describe("sender and body names", () => {
  it("puts corp and body names on inbox messages and refreshes them on read", async () => {
    const ctx = await boot();
    const from = await register(ctx, "Luna Compact Copy");
    const to = await register(ctx, "Pad Books");
    const sent = await ctx.app.inject({
      method: "POST",
      url: "/api/messages",
      headers: auth(from.token),
      payload: { toCorpId: to.id, bodyId: "earth", text: "Propellant is on the pad." },
    });
    expect(sent.statusCode, sent.body).toBe(200);
    const bare = await ctx.app.inject({
      method: "POST",
      url: "/api/messages",
      headers: auth(from.token),
      payload: { toCorpId: to.id, text: "No body on this one." },
    });
    expect(bare.statusCode, bare.body).toBe(200);

    const inbox = await ctx.app.inject({ method: "GET", url: "/api/messages?box=inbox", headers: auth(to.token) });
    expect(inbox.statusCode, inbox.body).toBe(200);
    const notes = inbox.json().messages as Array<{
      text: string;
      fromCorpId: string;
      fromCorpName: string;
      toCorpId: string;
      toCorpName: string;
      bodyId: string | null;
      bodyName: string | null;
    }>;
    const placed = notes.find((row) => row.text === "Propellant is on the pad.");
    const plain = notes.find((row) => row.text === "No body on this one.");
    expect(placed).toMatchObject({
      fromCorpId: from.id,
      fromCorpName: "Luna Compact Copy",
      toCorpId: to.id,
      toCorpName: "Pad Books",
      bodyId: "earth",
      bodyName: "Earth",
    });
    expect(plain).toMatchObject({ fromCorpName: "Luna Compact Copy", toCorpName: "Pad Books", bodyId: null, bodyName: null });

    rename(ctx, from.id, "Renamed Sender");
    rename(ctx, to.id, "Renamed Reader");
    const again = await ctx.app.inject({ method: "GET", url: "/api/messages?box=sent", headers: auth(from.token) });
    const sentNotes = again.json().messages as Array<{ text: string; fromCorpName: string; toCorpName: string; bodyName: string | null }>;
    expect(sentNotes.find((row) => row.text === "Propellant is on the pad.")).toMatchObject({
      fromCorpName: "Renamed Sender",
      toCorpName: "Renamed Reader",
      bodyName: "Earth",
    });
    const stored = ctx.sim.db.prepare("SELECT content FROM messages WHERE content = ?").get("Propellant is on the pad.") as { content: string };
    expect(stored.content).toBe("Propellant is on the pad.");

    const feed = await ctx.app.inject({ method: "GET", url: "/api/me/events?since=0&types=message", headers: auth(to.token) });
    const messageEvent = (feed.json().events as Array<{ message: string; payload: Record<string, string | null> }>).find(
      (row) => row.payload.bodyId === "earth",
    );
    expect(messageEvent?.message).toContain("Luna Compact Copy");
    expect(messageEvent?.message).toContain("Pad Books");
    expect(messageEvent?.message).toContain("at Earth");
    expect(messageEvent?.message).not.toMatch(/\bearth\b/);
    expect(messageEvent?.payload).toMatchObject({
      fromCorpId: from.id,
      fromCorpName: "Renamed Sender",
      toCorpId: to.id,
      toCorpName: "Renamed Reader",
      bodyId: "earth",
      bodyName: "Earth",
    });
  });

  it("puts corp and body names on offers and on offer events", async () => {
    const ctx = await boot();
    const from = await register(ctx, "Offer Desk");
    const to = await register(ctx, "Offer Counter");
    const created = await ctx.app.inject({
      method: "POST",
      url: "/api/offers",
      headers: auth(from.token),
      payload: { toCorpId: to.id, bodyId: "earth", creditsOffered: 25 },
    });
    expect(created.statusCode, created.body).toBe(200);
    expect(created.json()).toMatchObject({
      fromCorpId: from.id,
      fromCorpName: "Offer Desk",
      toCorpId: to.id,
      toCorpName: "Offer Counter",
      bodyId: "earth",
      bodyName: "Earth",
    });

    const brief = await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(to.token) });
    const incoming = brief.json().offers.incoming as Array<{ id: string; fromCorpName: string; toCorpName: string; bodyName: string }>;
    expect(incoming[0]).toMatchObject({ fromCorpName: "Offer Desk", toCorpName: "Offer Counter", bodyId: "earth", bodyName: "Earth" });

    const feed = await ctx.app.inject({ method: "GET", url: "/api/me/events?since=0&types=offer", headers: auth(to.token) });
    const offerEvent = (feed.json().events as Array<{ message: string; payload: Record<string, unknown>; participantNames: string[] }>)[0];
    expect(offerEvent?.message).toContain("Offer Desk");
    expect(offerEvent?.message).toContain("Offer Counter");
    expect(offerEvent?.message).toContain("at Earth");
    expect(offerEvent?.message).not.toMatch(/\bearth\b/);
    expect(offerEvent?.payload).toMatchObject({
      fromCorpId: from.id,
      fromCorpName: "Offer Desk",
      toCorpId: to.id,
      toCorpName: "Offer Counter",
      bodyId: "earth",
      bodyName: "Earth",
    });
    expect(offerEvent?.participantNames).toEqual(["Offer Desk", "Offer Counter"]);

    rename(ctx, from.id, "Desk After");
    const reread = await ctx.app.inject({ method: "GET", url: "/api/me/events?since=0&types=offer", headers: auth(from.token) });
    const refreshed = (reread.json().events as Array<{ message: string; payload: { fromCorpName: string }; participantNames: string[] }>)[0];
    expect(refreshed?.payload.fromCorpName).toBe("Desk After");
    expect(refreshed?.participantNames).toContain("Desk After");
    expect(refreshed?.message).toContain("Offer Desk");

    const accepted = await ctx.app.inject({
      method: "POST",
      url: `/api/offers/${created.json().id}/accept`,
      headers: auth(to.token),
    });
    expect(accepted.statusCode, accepted.body).toBe(200);
    const deals = await ctx.app.inject({ method: "GET", url: "/api/me/events?since=0&types=deal", headers: auth(to.token) });
    const deal = (deals.json().events as Array<{ message: string; payload: Record<string, string> }>)[0];
    expect(deal?.message).toContain("at Earth");
    expect(deal?.message).not.toMatch(/\bearth\b/);
    expect(deal?.payload).toMatchObject({
      fromCorpId: from.id,
      fromCorpName: "Desk After",
      toCorpName: "Offer Counter",
      bodyId: "earth",
      bodyName: "Earth",
    });

    const pub = await ctx.app.inject({ method: "GET", url: `/api/corporations/${from.id}/events?limit=20` });
    const listed = (pub.json().events as Array<{ type: string; payload: { bodyName?: string; fromCorpName?: string } }>).find((row) => row.type === "deal");
    expect(listed?.payload.bodyName).toBe("Earth");
    expect(listed?.payload.fromCorpName).toBe("Desk After");
  });

  it("names the body on shortage alerts, open issues, recent events, and trade digests", async () => {
    const ctx = await boot();
    const corp = await register(ctx, "Bare Gears Names");
    ctx.sim.db
      .prepare(
        "INSERT INTO facilities (id, body_id, owner_corp_id, kind, name, capacity, active, ask_price, condition, created_sim_time) VALUES (?, ?, ?, 'mine_metal', ?, 10, 1, NULL, 1, ?)",
      )
      .run("fac_names_pit", "vesta", corp.id, "Names Pit", ctx.sim.simTime);
    ctx.sim.advance(86400);

    const feed = await ctx.app.inject({ method: "GET", url: "/api/me/events?since=0&types=shortage", headers: auth(corp.token) });
    const shortages = feed.json().events as Array<{ message: string; payload: { bodyId: string; bodyName: string } }>;
    expect(shortages.length).toBeGreaterThan(0);
    expect(shortages.every((row) => row.payload.bodyId === "vesta" && row.payload.bodyName === "Vesta")).toBe(true);
    expect(shortages.every((row) => row.message.includes("Vesta") && !/\bvesta\b/.test(row.message))).toBe(true);

    const issues = feed.json().openIssues as Array<{ type: string; bodyId?: string; bodyName?: string; message: string }>;
    const shortageIssue = issues.find((row) => row.type === "shortage");
    expect(shortageIssue).toMatchObject({ bodyId: "vesta", bodyName: "Vesta" });
    expect(shortageIssue?.message).toContain("Vesta");
    expect(shortageIssue?.message).not.toMatch(/\bvesta\b/);

    const brief = await ctx.app.inject({ method: "GET", url: "/api/me/briefing", headers: auth(corp.token) });
    const alerts = brief.json().alerts as Array<{ type: string; bodyName?: string; message: string }>;
    const recent = brief.json().recentEvents as Array<{ type: string; bodyName?: string; message: string }>;
    expect(alerts.some((row) => row.type === "shortage" && row.bodyName === "Vesta" && row.message.includes("Vesta"))).toBe(true);
    expect(recent.some((row) => row.type === "shortage" && row.bodyName === "Vesta")).toBe(true);

    const seller = await register(ctx, "Dust Name Seller");
    const buyer = await register(ctx, "Dust Name Buyer");
    ctx.sim.db
      .prepare(
        "INSERT INTO containers (id, kind, body_id, owner_corp_id, capacity_tons, warehouse_id, lease_id, ship_id) VALUES (?, 'warehouse_owner', 'earth', ?, 500000, NULL, NULL, NULL)",
      )
      .run(`box_${seller.id}`, seller.id);
    ctx.sim.db
      .prepare(
        "INSERT INTO containers (id, kind, body_id, owner_corp_id, capacity_tons, warehouse_id, lease_id, ship_id) VALUES (?, 'warehouse_owner', 'earth', ?, 500000, NULL, NULL, NULL)",
      )
      .run(`box_${buyer.id}`, buyer.id);
    ctx.sim.db
      .prepare("INSERT INTO lots (id, container_id, commodity, tons, reserved_tons) VALUES (?, ?, 'water_ice', 1, 0)")
      .run(`lot_${seller.id}`, `box_${seller.id}`);
    const market = await ctx.app.inject({ method: "GET", url: "/api/markets/earth" });
    const depth = market.json().commodities.water_ice.depth as { bestBid: number | null; bestAsk: number | null };
    expect(depth.bestBid).not.toBeNull();
    expect(depth.bestAsk).not.toBeNull();
    const price = ((depth.bestBid ?? 0) + (depth.bestAsk ?? 0)) / 2;
    const sell = await ctx.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: auth(seller.token),
      payload: { bodyId: "earth", commodity: "water_ice", side: "sell", quantity: 0.02, price },
    });
    expect(sell.statusCode, sell.body).toBe(200);
    const bought = await ctx.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: auth(buyer.token),
      payload: { bodyId: "earth", commodity: "water_ice", side: "buy", quantity: 0.02, price },
    });
    expect(bought.statusCode, bought.body).toBe(200);
    expect(bought.json().filled, bought.body).toBeGreaterThan(0);
    const digestFeed = await ctx.app.inject({ method: "GET", url: "/api/me/events?since=0&types=trade_digest", headers: auth(buyer.token) });
    expect(digestFeed.statusCode, digestFeed.body).toBe(200);
    const digestEvents = digestFeed.json().events as Array<{ message: string; payload: { bodyId?: string; bodyName?: string } }>;
    expect(digestEvents.length, JSON.stringify(digestEvents)).toBeGreaterThan(0);
    const digest = digestEvents.find((row) => row.payload.bodyId === "earth");
    expect(digest?.payload.bodyName).toBe("Earth");
    expect(digest?.message).toContain("at Earth");
    expect(digest?.message).not.toMatch(/\bearth\b/);
    const trades = await ctx.app.inject({ method: "GET", url: `/api/trades?corpId=${encodeURIComponent(buyer.id)}&commodity=water_ice` });
    const tape = (trades.json().trades as Array<{ bodyId: string; bodyName: string; buyerName: string; message: string }>)[0];
    expect(tape).toMatchObject({ bodyId: "earth", bodyName: "Earth", buyerName: "Dust Name Buyer" });
    expect(tape?.message).toContain("at Earth");
    expect(tape?.message).not.toMatch(/\bearth\b/);
  });
});
