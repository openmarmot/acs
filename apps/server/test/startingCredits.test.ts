import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { MAX_STARTING_CREDITS, STARTING_CREDITS } from "../src/content.js";
import { createApp, type AppContext } from "../src/http.js";

const open: AppContext[] = [];

afterEach(async () => {
  while (open.length) {
    const ctx = open.pop();
    if (ctx) await ctx.close();
  }
});

async function boot(): Promise<AppContext> {
  const dir = mkdtempSync(path.join(tmpdir(), "acs-credits-"));
  const ctx = await createApp({ dbPath: path.join(dir, "acs.db"), tick: false, worldSeed: 7 });
  open.push(ctx);
  return ctx;
}

function storedCredits(ctx: AppContext, id: string): number {
  return (ctx.sim.db.prepare("SELECT credits FROM corporations WHERE id = ?").get(id) as { credits: number }).credits;
}

function named(ctx: AppContext, name: string): { id: string } | undefined {
  return ctx.sim.db.prepare("SELECT id FROM corporations WHERE name = ?").get(name) as { id: string } | undefined;
}

describe("starting credits", () => {
  it("starts a corporation at 100,000 when startingCredits is omitted", async () => {
    const ctx = await boot();
    const res = await ctx.app.inject({ method: "POST", url: "/api/corporations", payload: { name: "Default Purse" } });
    expect(res.statusCode, res.body).toBe(200);
    const body = res.json();
    expect(body.corporation.credits).toBe(STARTING_CREDITS);
    expect(body.corporation.credits).toBe(100_000);
    expect(storedCredits(ctx, body.corporation.id)).toBe(100_000);
    const briefing = await ctx.app.inject({
      method: "GET",
      url: "/api/me/briefing",
      headers: { authorization: `Bearer ${body.token}` },
    });
    expect(briefing.statusCode, briefing.body).toBe(200);
    expect(briefing.json().corp.credits).toBe(100_000);
  });

  it("stores and returns a custom starting balance", async () => {
    const ctx = await boot();
    const res = await ctx.app.inject({
      method: "POST",
      url: "/api/corporations",
      payload: { name: "Rich Start", startingCredits: 250_000 },
    });
    expect(res.statusCode, res.body).toBe(200);
    const body = res.json();
    expect(body.corporation.credits).toBe(250_000);
    expect(storedCredits(ctx, body.corporation.id)).toBe(250_000);
    const profile = await ctx.app.inject({ method: "GET", url: `/api/corporations/${body.corporation.id}` });
    expect(profile.json().credits).toBe(250_000);
    expect(MAX_STARTING_CREDITS).toBe(10_000_000);
    const cap = await ctx.app.inject({
      method: "POST",
      url: "/api/corporations",
      payload: { name: "Cap Start", startingCredits: MAX_STARTING_CREDITS },
    });
    expect(cap.statusCode, cap.body).toBe(200);
    expect(cap.json().corporation.credits).toBe(10_000_000);
    const broke = await ctx.app.inject({
      method: "POST",
      url: "/api/corporations",
      payload: { name: "Broke Start", startingCredits: 0 },
    });
    expect(broke.statusCode, broke.body).toBe(200);
    expect(broke.json().corporation.credits).toBe(0);
    expect(storedCredits(ctx, broke.json().corporation.id)).toBe(0);
  });

  it("rejects negative, fractional, non-numeric, and over-limit starting credits", async () => {
    const ctx = await boot();
    const cases: Array<{ name: string; startingCredits: unknown }> = [
      { name: "Negative Start", startingCredits: -1 },
      { name: "Fraction Start", startingCredits: 250_000.5 },
      { name: "Text Start", startingCredits: "250000" },
      { name: "Words Start", startingCredits: "lots" },
      { name: "Null Start", startingCredits: null },
      { name: "Flag Start", startingCredits: true },
      { name: "Over Start", startingCredits: 10_000_001 },
    ];
    for (const payload of cases) {
      const res = await ctx.app.inject({ method: "POST", url: "/api/corporations", payload });
      expect(res.statusCode, `${payload.name}: ${res.body}`).toBe(400);
      expect(res.json().error).toBe("bad_starting_credits");
      expect(res.json().message).toMatch(/whole number from 0 to 10000000/);
      expect(named(ctx, payload.name)).toBeUndefined();
    }
  });
});
