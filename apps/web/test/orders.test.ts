import assert from "node:assert/strict";
import { test } from "node:test";
import {
  TokenRejected,
  alertsForOrder,
  bookLevels,
  bookOwnerLabel,
  cancelOrder,
  cancelStanding,
  orderReserve,
  parseBriefing,
  parseOrderDraft,
  parseStandingDraft,
  placeOrder,
  placeStanding,
  reservePreview,
  standingParent,
} from "../src/control.ts";

test("a bid reserves quantity times price times the buyer fee, and an ask reserves tonnes", () => {
  const bid = { bodyId: "earth", commodity: "propellant", side: "buy" as const, quantity: 10, price: 180 };
  assert.deepEqual(orderReserve(bid, 0.01), { credits: 1818, tons: 0 });
  assert.equal(reservePreview(bid, 0.01, "Earth"), "Bid 10 t propellant at 180 cr on Earth. Buyer fee 1%. This reserves 1,818 credits.");
  const ask = { bodyId: "earth", commodity: "metal_ore", side: "sell" as const, quantity: 400, price: 50 };
  assert.deepEqual(orderReserve(ask, 0.01), { credits: 0, tons: 400 });
  assert.match(reservePreview(ask, 0.01, "Earth"), /Buyer fee 1%.*reserves 400 tonnes/);
  assert.equal(orderReserve({ side: "buy", quantity: 1.5, price: 10 }, 0.01).credits, 15.15);
});

test("order drafts reject a non-positive quantity and keep the API field names", () => {
  const bad = parseOrderDraft({ bodyId: "earth", commodity: "propellant", side: "buy", quantity: "0", price: "10" });
  assert.equal(bad.ok, false);
  if (!bad.ok) assert.equal(bad.error, "Quantity must be greater than 0.");
  const draft = parseOrderDraft({ bodyId: " earth ", commodity: "water_ice", side: "sell", quantity: "12.5", price: "70" });
  assert.equal(draft.ok, true);
  if (draft.ok) assert.deepEqual(draft.draft, { bodyId: "earth", commodity: "water_ice", side: "sell", quantity: 12.5, price: 70 });
  const standing = parseStandingDraft({
    bodyId: "moon",
    commodity: "propellant",
    side: "buy",
    targetTons: "80",
    limitPrice: "160",
    batchTons: "20",
  });
  assert.equal(standing.ok, true);
  if (standing.ok) {
    assert.equal(standing.draft.targetTons, 80);
    assert.equal(standing.draft.limitPrice, 160);
    assert.equal(standing.draft.batchTons, 20);
  }
});

test("plant alerts attach to the order id they name, and standing parents match the open child", () => {
  const alert = "Escondida Metals idle: needs 16 t metal_ore, 400 t reserved by your ask ord_abcd1234";
  assert.deepEqual(alertsForOrder([alert, "something else"], "ord_abcd1234"), [alert]);
  assert.deepEqual(alertsForOrder([alert], "ord_abcd"), []);
  assert.deepEqual(alertsForOrder(["ord_abcd1234x idle"], "ord_abcd1234"), []);
  const parent = standingParent("ord_child", [
    { id: "std_1", bodyId: "earth", commodity: "water_ice", side: "buy", targetTons: 10, limitPrice: 5, batchTons: 2, openOrderId: "ord_child", fillableNow: false, reason: "no counterparty asks" },
  ]);
  assert.equal(parent?.id, "std_1");
  assert.equal(standingParent("ord_other", []), null);
});

test("the book keeps ids and owners and drops levels that have neither", () => {
  const levels = bookLevels({
    propellant: {
      bids: [
        { id: "ord_bid", qty: 10, price: 100, corpId: "corp_terra" },
        { qty: 4, price: 90 },
        { id: "ord_mm", qty: 40, price: 72, corpId: null, marketMaker: true, ownerName: "Local Exchange" },
      ],
      asks: [{ id: "ord_ask", qty: 80, price: 180, corpId: "corp_luna", ownerName: "Luna Compact" }],
    },
  });
  assert.equal(levels.length, 3);
  assert.equal(levels[0]?.id, "ord_bid");
  assert.equal(levels[0]?.side, "buy");
  assert.equal(levels[0]?.marketMaker, false);
  assert.equal(levels[1]?.id, "ord_mm");
  assert.equal(levels[1]?.marketMaker, true);
  assert.equal(bookOwnerLabel(levels[1]!), "Local Exchange");
  assert.equal(levels[2]?.corpId, "corp_luna");
  assert.equal(levels[2]?.side, "sell");
  assert.equal(bookOwnerLabel(levels[2]!), "Luna Compact");
});

test("briefing standing orders keep fillableNow, the reason, and the open child", () => {
  const view = parseBriefing({
    corp: { id: "corp_terra", name: "Terra Directorate", color: "#2a9aaa", credits: 1, reservedCredits: 0 },
    standingOrders: [
      {
        id: "std_ice",
        bodyId: "earth",
        commodity: "water_ice",
        side: "buy",
        targetTons: 300,
        limitPrice: 100,
        batchTons: 40,
        openOrderId: "ord_ice",
        fillableNow: false,
        reason: "no counterparty asks",
      },
    ],
  });
  assert.ok(view);
  assert.equal(view.standingOrders.length, 1);
  assert.equal(view.standingOrders[0]?.fillableNow, false);
  assert.equal(view.standingOrders[0]?.reason, "no counterparty asks");
  assert.equal(view.standingOrders[0]?.openOrderId, "ord_ice");
  assert.equal(view.standingOrders[0]?.targetTons, 300);
  assert.equal(view.standingOrderCount, 1);
});

test("place, cancel, and standing calls use the API fields and surface its error text", async () => {
  const secret = `acs_${"ab".repeat(24)}`;
  const previous = globalThis.fetch;
  const seen: Array<{ url: string; method: string; body: string; auth: string }> = [];
  globalThis.fetch = async (input, init) => {
    const headers = init?.headers as Record<string, string>;
    seen.push({
      url: String(input),
      method: init?.method ?? "GET",
      body: typeof init?.body === "string" ? init.body : "",
      auth: headers.authorization,
    });
    const url = String(input);
    if (url === "/api/orders" && init?.method === "POST") {
      return new Response(
        JSON.stringify({
          error: "insufficient_credits",
          message: "This buy reserves 1818.00 credits (10 t at 180 plus the 1.0% exchange fee). You have 0.00 credits free.",
        }),
        { status: 400 },
      );
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };
  try {
    await assert.rejects(
      () => placeOrder(secret, { bodyId: "earth", commodity: "propellant", side: "buy", quantity: 10, price: 180 }),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.match(err.message, /1818\.00 credits/);
        assert.equal(err.message.includes(secret), false);
        return true;
      },
    );
    assert.equal(seen[0]?.url, "/api/orders");
    assert.equal(seen[0]?.auth, `Bearer ${secret}`);
    assert.equal(seen[0]?.url.includes(secret), false);
    assert.deepEqual(JSON.parse(seen[0]?.body ?? ""), { bodyId: "earth", commodity: "propellant", side: "buy", quantity: 10, price: 180 });
  } finally {
    globalThis.fetch = previous;
  }
});

test("a successful order and standing order return ids, and delete hits the order path", async () => {
  const previous = globalThis.fetch;
  const seen: string[] = [];
  globalThis.fetch = async (input, init) => {
    seen.push(`${init?.method ?? "GET"} ${String(input)} ${typeof init?.body === "string" ? init.body : ""}`);
    const url = String(input);
    if (url === "/api/orders") return new Response(JSON.stringify({ id: "ord_new", filled: 0, resting: 10, feeRate: 0.01 }), { status: 200 });
    if (url === "/api/standing-orders") return new Response(JSON.stringify({ id: "std_new" }), { status: 200 });
    if (url === "/api/orders/ord_new") return new Response(JSON.stringify({ ok: true }), { status: 200 });
    if (url === "/api/standing-orders/std_new") return new Response(JSON.stringify({ ok: true }), { status: 200 });
    return new Response(JSON.stringify({ error: "unauthorized", message: "no" }), { status: 401 });
  };
  try {
    const placed = await placeOrder("acs_ok", { bodyId: "earth", commodity: "metal_ore", side: "sell", quantity: 400, price: 50 });
    assert.deepEqual(placed, { id: "ord_new", filled: 0, resting: 10, feeRate: 0.01 });
    const standing = await placeStanding("acs_ok", {
      bodyId: "earth",
      commodity: "rare_minerals",
      side: "buy",
      targetTons: 1,
      limitPrice: 50,
      batchTons: 1,
    });
    assert.equal(standing.id, "std_new");
    await cancelOrder("acs_ok", "ord_new");
    await cancelStanding("acs_ok", "std_new");
    assert.match(seen[2] ?? "", /^DELETE \/api\/orders\/ord_new/);
    assert.match(seen[3] ?? "", /^DELETE \/api\/standing-orders\/std_new/);
    const posted = JSON.parse(seen[1]?.split(" ").slice(2).join(" ") ?? "");
    assert.deepEqual(posted, { bodyId: "earth", commodity: "rare_minerals", side: "buy", targetTons: 1, limitPrice: 50, batchTons: 1 });
    await assert.rejects(() => cancelOrder("acs_ok", "missing"), (err: unknown) => err instanceof TokenRejected);
  } finally {
    globalThis.fetch = previous;
  }
});
