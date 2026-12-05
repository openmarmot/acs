import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  COMMODITIES,
  EXCHANGE_IMPORT_FRACTION,
  EXCHANGE_IMPORT_LINE,
  EXCHANGE_OPENING_BODIES,
  exchangeDailyConsumption,
  exchangeStocksCommodity,
  exchangeTargetStock,
  siteCapsFor,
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

async function boot(seed = 105): Promise<AppContext> {
  const dir = mkdtempSync(path.join(tmpdir(), "acs-stock-"));
  const ctx = await createApp({ dbPath: path.join(dir, "acs.db"), tick: false, worldSeed: seed });
  open.push(ctx);
  return ctx;
}

function exchangeTons(ctx: AppContext, bodyId: string, commodity: string): number {
  const row = ctx.sim.db.prepare("SELECT tons AS n FROM body_stock WHERE body_id = ? AND commodity = ?").get(bodyId, commodity) as { n: number } | undefined;
  return row?.n ?? 0;
}

function purseCredits(ctx: AppContext, bodyId: string): number {
  const row = ctx.sim.db.prepare("SELECT credits AS n FROM body_purses WHERE body_id = ?").get(bodyId) as { n: number } | undefined;
  return row?.n ?? 0;
}

function setExchangeStock(ctx: AppContext, bodyId: string, commodity: string, qty: number): void {
  ctx.sim.db.prepare("DELETE FROM body_stock WHERE body_id = ? AND commodity = ?").run(bodyId, commodity);
  if (qty > 0) {
    ctx.sim.db.prepare("INSERT INTO body_stock (body_id, commodity, tons, reserved_tons) VALUES (?, ?, ?, 0)").run(bodyId, commodity, qty);
  }
}

/** Hold the event slot so a random shortage cannot move the commodity under test. */
function holdEvent(ctx: AppContext, bodyId: string, days: number): void {
  ctx.sim.db.prepare("DELETE FROM demand_events WHERE body_id = ?").run(bodyId);
  ctx.sim.db
    .prepare("INSERT INTO demand_events (body_id, commodity, kind, started_at, ends_at, days) VALUES (?, 'luxury_goods', 'glut', ?, ?, ?)")
    .run(bodyId, ctx.sim.simTime, ctx.sim.simTime + days * 86400, days);
}

function clearWarehouse(ctx: AppContext, bodyId: string, commodity?: string): void {
  if (commodity) {
    ctx.sim.db
      .prepare(
        `DELETE FROM lots WHERE commodity = ? AND container_id IN (
           SELECT id FROM containers WHERE body_id = ? AND kind IN ('warehouse_owner', 'bay')
         )`,
      )
      .run(commodity, bodyId);
    return;
  }
  ctx.sim.db
    .prepare(
      `DELETE FROM lots WHERE container_id IN (
         SELECT id FROM containers WHERE body_id = ? AND kind IN ('warehouse_owner', 'bay')
       )`,
    )
    .run(bodyId);
}

describe("exchange opening stock and import trickle", () => {
  it("asks every commodity except luxury on Earth, Mars, and the Moon, and leaves frontier bodies empty", async () => {
    const ctx = await boot();
    expect(ctx.sim.db.prepare("SELECT value FROM meta WHERE key = 'exchange_opening_stock'").get()).toEqual({ value: "1" });
    const dayOne: Record<string, Record<string, number>> = {};
    for (const bodyId of EXCHANGE_OPENING_BODIES) {
      const market = await ctx.app.inject({ method: "GET", url: `/api/markets/${bodyId}` });
      expect(market.statusCode, market.body).toBe(200);
      expect(market.json().localExchange.active).toBe(true);
      expect(market.json().localExchange.demandEvent).toBeNull();
      const stocks: Record<string, number> = {};
      for (const commodity of COMMODITIES) {
        const row = market.json().commodities[commodity] as {
          exchangeStock: number;
          targetStock: number;
          depth: { askCount: number; totalAskTons: number };
          asks: Array<{ marketMaker: boolean }>;
        };
        stocks[commodity] = row.exchangeStock;
        if (!exchangeStocksCommodity(commodity)) {
          expect(row.exchangeStock).toBe(0);
          expect(row.depth.askCount).toBe(0);
          continue;
        }
        expect(row.exchangeStock).toBeGreaterThan(0);
        expect(row.exchangeStock).toBeCloseTo(row.targetStock, 4);
        expect(row.depth.askCount).toBeGreaterThan(0);
        expect(row.asks.some((level) => level.marketMaker)).toBe(true);
        expect(row.depth.totalAskTons).toBeCloseTo(row.exchangeStock, 4);
      }
      dayOne[bodyId] = stocks;
    }
    expect(Object.keys(dayOne)).toEqual([...EXCHANGE_OPENING_BODIES]);
    for (const bodyId of ["ceres", "psyche", "vesta", "enceladus", "jupiter"]) {
      const market = await ctx.app.inject({ method: "GET", url: `/api/markets/${bodyId}` });
      for (const commodity of COMMODITIES) {
        const row = market.json().commodities[commodity] as { exchangeStock: number; depth: { askCount: number; bidCount: number } };
        expect(row.exchangeStock).toBe(0);
        expect(row.depth.askCount).toBe(0);
      }
    }
  });

  it("imports once per sim day without paying the purse, and a short step does not", async () => {
    const low = await boot();
    const high = await boot();
    for (const ctx of [low, high]) {
      ctx.sim.db.prepare("UPDATE body_tastes SET taste = 1 WHERE body_id = 'earth' AND commodity = 'water_ice'").run();
      holdEvent(ctx, "earth", 5);
      clearWarehouse(ctx, "earth", "water_ice");
    }
    setExchangeStock(low, "earth", "water_ice", 10);
    setExchangeStock(high, "earth", "water_ice", 100_000);
    const lowPurse = purseCredits(low, "earth");
    const highPurse = purseCredits(high, "earth");
    const early = await boot();
    early.sim.db.prepare("UPDATE body_tastes SET taste = 1 WHERE body_id = 'earth' AND commodity = 'water_ice'").run();
    holdEvent(early, "earth", 5);
    clearWarehouse(early, "earth", "water_ice");
    setExchangeStock(early, "earth", "water_ice", 10);
    early.sim.advance(3_600);
    expect(exchangeTons(early, "earth", "water_ice")).toBeCloseTo(10, 6);

    low.sim.advance(86400);
    high.sim.advance(86400);
    const target = exchangeTargetStock(siteCapsFor("earth").sites, "water_ice", 1, 1);
    const take = exchangeDailyConsumption(10, 1, 1);
    expect(target).toBe(180);
    expect(exchangeTons(low, "earth", "water_ice")).toBeCloseTo(10 - take + tons(target * EXCHANGE_IMPORT_FRACTION), 4);
    expect(exchangeTons(high, "earth", "water_ice")).toBeCloseTo(100_000 - exchangeDailyConsumption(100_000, 1, 1), 4);
    expect(purseCredits(low, "earth") - lowPurse).toBeCloseTo(purseCredits(high, "earth") - highPurse, 4);
    expect(exchangeTons(low, "earth", "luxury_goods")).toBe(0);
    expect(exchangeTons(low, "ceres", "water_ice")).toBe(0);
  });

  it("does not import or consume on an inactive legacy body or on an active frontier body", async () => {
    const ctx = await boot();
    ctx.sim.db.prepare("DELETE FROM lots WHERE container_id IN (SELECT id FROM containers WHERE body_id = 'moon')").run();
    ctx.sim.db.prepare("DELETE FROM containers WHERE body_id = 'moon'").run();
    ctx.sim.db.prepare("DELETE FROM ships WHERE body_id = 'moon'").run();
    ctx.sim.db.prepare("DELETE FROM warehouses WHERE body_id = 'moon'").run();
    ctx.sim.db.prepare("DELETE FROM facilities WHERE body_id = 'moon'").run();
    ctx.sim.db.prepare("DELETE FROM sites WHERE body_id = 'moon'").run();
    setExchangeStock(ctx, "moon", "water_ice", 5);
    const moonPurse = purseCredits(ctx, "moon");
    ctx.sim.db
      .prepare(
        "INSERT INTO containers (id, kind, body_id, owner_corp_id, capacity_tons, warehouse_id, lease_id, ship_id) VALUES ('box_ceres_touch', 'warehouse_owner', 'ceres', (SELECT id FROM corporations LIMIT 1), 1, NULL, NULL, NULL)",
      )
      .run();
    ctx.sim.db.prepare("UPDATE body_tastes SET taste = 1 WHERE body_id = 'ceres' AND commodity = 'water_ice'").run();
    holdEvent(ctx, "ceres", 5);
    setExchangeStock(ctx, "ceres", "water_ice", 10);
    ctx.sim.advance(2 * 86400);
    const closed = await ctx.app.inject({ method: "GET", url: "/api/markets/moon" });
    expect(closed.json().localExchange.active).toBe(false);
    expect(exchangeTons(ctx, "moon", "water_ice")).toBeCloseTo(5, 6);
    expect(purseCredits(ctx, "moon")).toBeCloseTo(moonPurse, 4);
    expect(closed.json().commodities.water_ice.depth.askCount).toBe(0);
    expect(closed.json().commodities.water_ice.depth.bidCount).toBe(0);
    const take = exchangeDailyConsumption(10, 1, 1);
    const left = 10 - take;
    const second = exchangeDailyConsumption(left, 1, 1);
    expect(exchangeTons(ctx, "ceres", "water_ice")).toBeCloseTo(left - second, 4);
    expect(exchangeTons(ctx, "ceres", "water_ice")).toBeLessThan(10);
  });

  it("settles an idle exchange near half of target when no corporation is supplying it", async () => {
    const ctx = await boot();
    ctx.sim.db.prepare("UPDATE facilities SET active = 0").run();
    const days = 220;
    for (const bodyId of EXCHANGE_OPENING_BODIES) {
      clearWarehouse(ctx, bodyId);
      ctx.sim.db.prepare("UPDATE body_tastes SET taste = 1 WHERE body_id = ?").run(bodyId);
      holdEvent(ctx, bodyId, days + 30);
      for (const commodity of COMMODITIES) {
        if (!exchangeStocksCommodity(commodity)) {
          setExchangeStock(ctx, bodyId, commodity, 0);
          continue;
        }
        const target = exchangeTargetStock(siteCapsFor(bodyId).sites, commodity, 1, 1);
        setExchangeStock(ctx, bodyId, commodity, target);
      }
    }
    ctx.sim.advance(days * 86400);
    for (const bodyId of EXCHANGE_OPENING_BODIES) {
      for (const commodity of COMMODITIES) {
        const stock = exchangeTons(ctx, bodyId, commodity);
        if (!exchangeStocksCommodity(commodity)) {
          expect(stock).toBe(0);
          continue;
        }
        const target = exchangeTargetStock(siteCapsFor(bodyId).sites, commodity, 1, 1);
        expect(stock).toBeGreaterThan(0);
        if (target >= 20) {
          const line = EXCHANGE_IMPORT_LINE * target;
          expect(stock).toBeGreaterThan(line * 0.9);
          expect(stock).toBeLessThan(line * 1.15);
        } else {
          // The 0.1 t floor is larger than 1% of a small target, so the pile rests under the half-target line.
          const resting = target - 10;
          expect(stock).toBeGreaterThan(resting - 1.5);
          expect(stock).toBeLessThan(resting + 2);
        }
      }
    }
    expect(exchangeTons(ctx, "ceres", "metal_ore")).toBe(0);
  }, 180_000);

  it("keeps exchange stock above zero after 60 idle days and does not stock a frontier", async () => {
    const ctx = await boot();
    ctx.sim.advance(60 * 86400);
    const after: Record<string, Record<string, number>> = {};
    for (const bodyId of EXCHANGE_OPENING_BODIES) {
      after[bodyId] = {};
      for (const commodity of COMMODITIES) {
        const stock = exchangeTons(ctx, bodyId, commodity);
        after[bodyId][commodity] = stock;
        if (!exchangeStocksCommodity(commodity)) expect(stock).toBe(0);
        else expect(stock).toBeGreaterThan(0);
      }
    }
    for (const commodity of COMMODITIES) expect(exchangeTons(ctx, "ceres", commodity)).toBe(0);
    expect(after.earth?.water_ice).toBeGreaterThan(0);
    expect(after.moon?.machinery_parts).toBeGreaterThan(0);
    expect(after.mars?.organics).toBeGreaterThan(0);
  }, 180_000);

  it("tops an existing world up to opening stock once and does not require a reset", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "acs-migrate-"));
    const dbPath = path.join(dir, "acs.db");
    const first = await createApp({ dbPath, tick: false, worldSeed: 105 });
    const taste = (first.sim.db.prepare("SELECT taste AS n FROM body_tastes WHERE body_id = 'earth' AND commodity = 'water_ice'").get() as { n: number }).n;
    const target = tons(exchangeTargetStock(siteCapsFor("earth").sites, "water_ice", taste, 1));
    expect(exchangeTons(first, "earth", "water_ice")).toBeCloseTo(target, 4);
    setExchangeStock(first, "earth", "water_ice", 1);
    setExchangeStock(first, "earth", "luxury_goods", 2);
    setExchangeStock(first, "ceres", "water_ice", 7);
    first.sim.db.prepare("DELETE FROM meta WHERE key = 'exchange_opening_stock'").run();
    await first.close();

    const second = await createApp({ dbPath, tick: false, worldSeed: 105 });
    open.push(second);
    expect(exchangeTons(second, "earth", "water_ice")).toBeCloseTo(target, 4);
    expect(exchangeTons(second, "earth", "luxury_goods")).toBeCloseTo(2, 6);
    expect(exchangeTons(second, "ceres", "water_ice")).toBeCloseTo(7, 6);
    expect(second.sim.db.prepare("SELECT value FROM meta WHERE key = 'exchange_opening_stock'").get()).toEqual({ value: "1" });
    const market = await second.app.inject({ method: "GET", url: "/api/markets/earth" });
    const ask = (market.json().commodities.water_ice.asks as Array<{ marketMaker: boolean; qty: number }>).find((level) => level.marketMaker);
    expect(ask?.qty).toBeCloseTo(target, 4);

    setExchangeStock(second, "earth", "metal_ore", 100_000);
    second.sim.db.prepare("DELETE FROM meta WHERE key = 'exchange_opening_stock'").run();
    await second.close();
    open.pop();

    const third = await createApp({ dbPath, tick: false, worldSeed: 105 });
    open.push(third);
    expect(exchangeTons(third, "earth", "metal_ore")).toBeCloseTo(100_000, 4);
    expect(exchangeTons(third, "earth", "water_ice")).toBeCloseTo(target, 4);
    setExchangeStock(third, "earth", "water_ice", 4);
    await third.close();
    open.pop();

    const fourth = await createApp({ dbPath, tick: false, worldSeed: 105 });
    open.push(fourth);
    expect(exchangeTons(fourth, "earth", "water_ice")).toBeCloseTo(4, 6);
  });
});
