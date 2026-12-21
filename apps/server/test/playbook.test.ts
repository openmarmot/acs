import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createApp, type AppContext } from "../src/http.js";

const open: AppContext[] = [];

async function boot(): Promise<AppContext> {
  const dir = mkdtempSync(path.join(tmpdir(), "acs-"));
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

describe("GET /play.md", () => {
  it("rewrites loopback example URLs to the request Host", async () => {
    const ctx = await boot();
    const play = await ctx.app.inject({
      method: "GET",
      url: "/play.md",
      headers: { host: "10.11.0.10:8787" },
    });
    expect(play.statusCode).toBe(200);
    expect(play.body).toContain("http://10.11.0.10:8787");
    expect(play.body).not.toContain("http://127.0.0.1:8787");
    expect(play.body.includes("127.0.0.1")).toBe(false);
  });

  it("rewrites loopback example URLs from forwarded proto and host", async () => {
    const ctx = await boot();
    const play = await ctx.app.inject({
      method: "GET",
      url: "/play.md",
      headers: {
        host: "127.0.0.1:8787",
        "x-forwarded-proto": "https",
        "x-forwarded-host": "acs.example.com",
      },
    });
    expect(play.statusCode).toBe(200);
    expect(play.body).toContain("https://acs.example.com");
    expect(play.body).not.toContain("http://127.0.0.1:8787");
    expect(play.body.includes("127.0.0.1")).toBe(false);
  });
});
