import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CORP_KEY,
  TOKEN_KEY,
  TOKEN_REJECTED,
  TokenRejected,
  clearControl,
  corpNameError,
  startingCreditsError,
  freeCredits,
  constructResultNote,
  loadCommand,
  lockSummary,
  parseBriefing,
  parseConstructResult,
  publicMessage,
  readControl,
  writeControl,
  type TokenStore,
} from "../src/control.ts";

class MemoryStore implements TokenStore {
  readonly values = new Map<string, string>();
  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }
  removeItem(key: string): void {
    this.values.delete(key);
  }
}

test("control token round-trips in the store and clears without leaving the id", () => {
  const store = new MemoryStore();
  writeControl(store, "acs_abc", "corp_terra");
  assert.deepEqual(readControl(store), { token: "acs_abc", corpId: "corp_terra" });
  assert.equal(store.getItem(TOKEN_KEY), "acs_abc");
  clearControl(store);
  assert.equal(readControl(store), null);
  assert.equal(store.getItem(CORP_KEY), null);
});

test("a token with whitespace is refused and the error does not quote it", () => {
  const store = new MemoryStore();
  const secret = `acs_${"ab".repeat(24)} secret`;
  assert.throws(
    () => writeControl(store, secret, "corp_x"),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.equal(err.message.includes(secret), false);
      assert.equal(err.message.includes("acs_"), false);
      return true;
    },
  );
  assert.equal(store.getItem(TOKEN_KEY), null);
  store.setItem(TOKEN_KEY, "not a token");
  store.setItem(CORP_KEY, "corp_x");
  assert.equal(readControl(store), null);
  assert.equal(store.getItem(TOKEN_KEY), null);
  assert.equal(store.getItem(CORP_KEY), null);
});

test("corporation names follow the server rule", () => {
  assert.equal(corpNameError("  "), "name must be a non-empty string.");
  assert.equal(corpNameError("A"), CORP_NAME_VISIBLE);
  assert.equal(corpNameError("Ab"), null);
  assert.equal(corpNameError("Helios Mining"), null);
  assert.equal(corpNameError("O'Neill-3.2"), null);
  assert.equal(corpNameError("A".repeat(39)), null);
  assert.equal(corpNameError("A".repeat(40)), CORP_NAME_VISIBLE);
  assert.equal(corpNameError("Bad_Name"), CORP_NAME_VISIBLE);
  assert.equal(corpNameError("  Kepler Cartage  "), null);
});

const CORP_NAME_VISIBLE =
  "Corporation name must be 2–39 characters and start with a letter or number (letters, numbers, spaces, apostrophes, dots, hyphens).";

test("starting credits accept a whole number in range and reject the rest", () => {
  assert.equal(startingCreditsError("100000"), null);
  assert.equal(startingCreditsError(" 0 "), null);
  assert.equal(startingCreditsError("10000000"), null);
  assert.equal(startingCreditsError("250000"), null);
  assert.match(startingCreditsError(""), /whole number/);
  assert.match(startingCreditsError("-1"), /whole number/);
  assert.match(startingCreditsError("250000.5"), /whole number/);
  assert.match(startingCreditsError("lots"), /whole number/);
  assert.match(startingCreditsError("10000001"), /whole number/);
});

test("public errors lose a bearer token", () => {
  const secret = `acs_${"cd".repeat(24)}`;
  assert.equal(publicMessage(`bad ${secret}`), "Request failed.");
  assert.equal(publicMessage("name is taken", secret), "name is taken");
  assert.equal(publicMessage(`see ${secret}`, secret), "Request failed.");
});

test("briefing inventory merges reserved tonnes by order and drops any token", () => {
  const secret = `acs_${"ef".repeat(24)}`;
  const view = parseBriefing({
    token: secret,
    corp: { id: "corp_terra", name: "Terra Directorate", color: "#2a9aaa", credits: 50000, reservedCredits: 3636, token: secret },
    alerts: ["Peak Electrolysis idle: needs 9.6 t water_ice, 80 t reserved by your ask order_ice"],
    sites: [
      {
        bodyId: "earth",
        freeStorageTons: 4000,
        inventory: { propellant: 220, water_ice: 0, metal_ore: 10 },
        containers: [
          {
            name: "Quito Depot",
            reservations: [
              { commodity: "propellant", tons: 50, orderId: "order_fuel", offerId: null, side: "sell", price: 180, bodyId: "earth" },
              { commodity: "propellant", tons: 30, orderId: "order_fuel", offerId: null, side: "sell", price: 180, bodyId: "earth" },
              { commodity: "propellant", tons: 12, orderId: "order_other", offerId: null, side: "sell", price: 200, bodyId: "earth" },
            ],
          },
        ],
      },
    ],
    fleet: [{ id: "ship_runner", name: "Directorate Runner", state: "orbiting", bodyId: "earth", from: null, to: null, tank: 80, cargo: 0, capacity: 200, dryMass: 40 }],
    orders: [
      { id: "order_ice", bodyId: "earth", commodity: "water_ice", side: "buy", qty: 40, price: 90, fillableNow: false, reason: "no counterparty asks", lockedCredits: 3636, lockedGoods: null },
      { id: "order_fuel", bodyId: "earth", commodity: "propellant", side: "sell", qty: 80, price: 180, fillableNow: false, reason: "no counterparty bids", lockedCredits: 0, lockedGoods: { commodity: "propellant", tons: 80 } },
    ],
    standingOrders: [{ id: "stand_1" }],
    constructions: [],
    offers: {
      incoming: [
        {
          id: "offer_in",
          fromCorpId: "corp_luna",
          toCorpId: "corp_terra",
          bodyId: "earth",
          creditsOffered: 2000,
          creditsRequested: 0,
          goodsOffered: [],
          goodsRequested: [{ commodity: "propellant", tons: 5 }],
          reservedCredits: 2000,
          reservedGoods: [],
          note: "pad",
          status: "open",
          expiresAt: 820886400,
          expiresIso: "2026-01-06T00:00:00.000Z",
        },
      ],
      outgoing: [],
    },
    messages: [{ text: secret }],
  });
  assert.ok(view);
  assert.equal(JSON.stringify(view).includes(secret), false);
  assert.equal(view.corp.name, "Terra Directorate");
  assert.equal(view.corp.reservedCredits, 3636);
  assert.equal(view.alerts.length, 1);
  assert.equal(view.sites[0]?.depot, false);
  const propellant = view.sites[0]?.stock.find((item) => item.commodity === "propellant");
  assert.ok(propellant);
  assert.equal(propellant.tons, 220);
  assert.equal(propellant.reservedTons, 92);
  assert.equal(propellant.reservations.length, 2);
  const fuel = propellant.reservations.find((line) => line.orderId === "order_fuel");
  assert.ok(fuel);
  assert.equal(fuel.tons, 80);
  assert.equal(fuel.side, "sell");
  assert.equal(fuel.price, 180);
  assert.equal(fuel.bodyId, "earth");
  assert.equal(view.sites[0]?.stock.some((item) => item.commodity === "water_ice"), false);
  assert.equal(view.orders[0]?.id, "order_ice");
  assert.equal(lockSummary(view.orders[0]!), "3,636 cr");
  assert.equal(lockSummary(view.orders[1]!), "80 t propellant");
  assert.equal(view.standingOrderCount, 1);
  assert.equal(view.standingOrders[0]?.id, "stand_1");
  assert.equal(view.standingOrders[0]?.fillableNow, false);
  assert.deepEqual(view.offerCounts, { incoming: 1, outgoing: 0 });
  assert.equal(view.offers.incoming[0]?.creditsOffered, 2000);
  assert.equal(view.offers.incoming[0]?.goodsRequested[0]?.tons, 5);
  assert.equal(view.offers.incoming[0]?.note, "pad");
  assert.equal(view.offers.incoming[0]?.expiresIso, "2026-01-06T00:00:00.000Z");
  assert.equal(view.fleet[0]?.name, "Directorate Runner");
  assert.equal(freeCredits(view.corp.credits, view.corp.reservedCredits), 46364);
  assert.equal(view.corp.spendingBlocked, false);
});

test("briefing spending.blocked is the command-center lock, and zero credits is not a lock", () => {
  const blocked = parseBriefing({
    corp: {
      id: "corp_x",
      name: "Broke",
      credits: -42400,
      spending: { blocked: true, reason: "credits_negative", credits: -42400, neededToUnblock: 42400 },
    },
  });
  assert.equal(blocked?.corp.spendingBlocked, true);
  const open = parseBriefing({
    corp: { id: "corp_y", name: "Even", credits: 0, spending: { blocked: false } },
  });
  assert.equal(open?.corp.spendingBlocked, false);
  const legacy = parseBriefing({ corp: { id: "corp_z", name: "Old", credits: -3, spendingBlocked: true } });
  assert.equal(legacy?.corp.spendingBlocked, true);
});

test("briefing keeps a depot mark only on the site that has one", () => {
  const view = parseBriefing({
    corp: { id: "corp_x", name: "Hopper Co", credits: 1 },
    sites: [
      { bodyId: "earth_l5", depot: true, freeStorageTons: 55, inventory: {} },
      { bodyId: "earth", freeStorageTons: 0, inventory: {} },
    ],
  });
  assert.equal(view?.sites.find((site) => site.bodyId === "earth_l5")?.depot, true);
  assert.equal(view?.sites.find((site) => site.bodyId === "earth")?.depot, false);
});

test("construction note repeats a storage warning and stays quiet when there is none", () => {
  const warned = parseConstructResult({
    id: "job_x",
    completesAt: 820540800,
    creditsPaid: 8000,
    name: "Ceres Ice",
    warnings: ["Ceres has no warehouse or rented bay of yours. Ceres Ice output will be lost until you build a warehouse or rent a bay there."],
  });
  assert.ok(warned);
  assert.equal(warned.warnings.length, 1);
  assert.match(constructResultNote(warned, "2026-01-02"), /Ceres Ice output will be lost/);
  const clear = parseConstructResult({ id: "job_y", completesAt: 820540800, creditsPaid: 6000, name: null });
  assert.deepEqual(clear?.warnings, []);
  assert.equal(constructResultNote(clear!, "2026-01-02").includes("output will be lost"), false);
});

test("a rejected briefing throws TokenRejected and does not echo the token", async () => {
  const secret = `acs_${"11".repeat(24)}`;
  const previous = globalThis.fetch;
  globalThis.fetch = async (input: RequestInfo | URL) => {
    const url = String(input);
    assert.equal(url.includes(secret), false);
    return new Response(JSON.stringify({ error: "unauthorized", message: `no match for ${secret}` }), { status: 401 });
  };
  try {
    await assert.rejects(
      () => loadCommand(secret),
      (err: unknown) => {
        assert.ok(err instanceof TokenRejected);
        assert.equal(err.message, TOKEN_REJECTED);
        assert.equal(err.message.includes(secret), false);
        return true;
      },
    );
  } finally {
    globalThis.fetch = previous;
  }
});
