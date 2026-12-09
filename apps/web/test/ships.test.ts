import assert from "node:assert/strict";
import { test } from "node:test";
import {
  TokenRejected,
  cargoResultNote,
  cargoRoute,
  cancelShipLaunch,
  flightKindLabel,
  launchShip,
  listShipForSale,
  moveShipCargo,
  orderQuoteLegs,
  parseFlightQuote,
  parsePositive,
  parseShipAction,
  quoteShip,
  shipActionMode,
  siteStockLine,
  unloadChoices,
  unlistShip,
  type FlightLegView,
} from "../src/control.ts";

const minLeg: FlightLegView = {
  kind: "min_delta_v",
  propellantBurn: 40.125,
  tankAfter: 119.875,
  departIso: "2026-01-02T00:00:00.000Z",
  arriveIso: "2026-01-05T00:00:00.000Z",
  shortfall: 0,
  feasible: true,
  deltaV: 3.2,
  arrivalConditionWithParts: 1,
  arrivalConditionWithoutParts: 0.997,
};

const fasterLeg: FlightLegView = {
  kind: "faster",
  propellantBurn: 55,
  tankAfter: 105,
  departIso: "2026-01-02T06:00:00.000Z",
  arriveIso: "2026-01-03T00:00:00.000Z",
  shortfall: 0,
  feasible: true,
  deltaV: 4.4,
  arrivalConditionWithParts: 1,
  arrivalConditionWithoutParts: 0.999,
};

test("propellant load names the tank, and any other commodity names the hold", () => {
  const fuel = cargoRoute({ direction: "load", commodity: "propellant", tons: 10, shipName: "Directorate Runner", placeLabel: "Earth" });
  assert.equal(fuel.commodity, "propellant");
  assert.equal(fuel.quantity, "10 t");
  assert.match(fuel.source, /unreserved propellant at Earth/);
  assert.match(fuel.source, /warehouses, rented bays, and the hold on Directorate Runner/);
  assert.match(fuel.source, /Not from another ship's tank/);
  assert.match(fuel.source, /does not take a container id/);
  assert.match(fuel.destination, /propellant tank on Directorate Runner/);
  assert.match(fuel.destination, /does not go into the cargo hold/);

  const ice = cargoRoute({ direction: "load", commodity: "water_ice", tons: 5, shipName: "Directorate Runner", placeLabel: "Earth" });
  assert.match(ice.destination, /cargo hold on Directorate Runner/);
  assert.match(ice.destination, /Only propellant goes in the tank/);
  assert.doesNotMatch(ice.destination, /propellant tank on/);
});

test("unload names the tank or the hold as the source and site storage as the destination", () => {
  const fuel = cargoRoute({ direction: "unload", commodity: "propellant", tons: 4, shipName: "Directorate Runner", placeLabel: "Earth" });
  assert.match(fuel.source, /propellant tank on Directorate Runner/);
  assert.match(fuel.source, /then any propellant in its cargo hold/);
  assert.match(fuel.destination, /another parked ship's tank at Earth/);
  assert.match(fuel.destination, /Not a dry hold/);
  assert.match(fuel.destination, /does not take a container id/);

  const ore = cargoRoute({ direction: "unload", commodity: "metal_ore", tons: 2, shipName: "Directorate Runner", placeLabel: "Earth" });
  assert.match(ore.source, /cargo hold on Directorate Runner/);
  assert.match(ore.source, /tank is only for propellant/);
});

test("site inventory is labeled as site inventory, and the tank is not part of it", () => {
  const line = siteStockLine({ tons: 220, reservedTons: 80 }, "propellant", "Earth");
  assert.ok(line);
  assert.match(line, /Site inventory at Earth lists 220 t propellant, 80 t reserved, 140 t unreserved/);
  assert.match(line, /Docked holds are in that sum/);
  assert.match(line, /propellant tank is not/);
  assert.equal(siteStockLine(null, "propellant", "Earth"), null);
});

test("a quote keeps the server burn, tank, departure, and arrival and does not invent a faster leg", () => {
  const quote = parseFlightQuote({
    dryRun: true,
    fromBodyId: "earth",
    toBodyId: "moon",
    preference: "min_delta_v",
    tankTons: 160,
    tankCapacity: 160,
    selected: minLeg,
    options: [fasterLeg, { ...minLeg }, { kind: "faster", propellantBurn: 1 }],
  });
  assert.ok(quote);
  assert.equal(quote.options.length, 2);
  assert.equal(quote.options.some((leg) => leg.kind === "faster" && leg.propellantBurn === 1), false);
  const ordered = orderQuoteLegs(quote.options);
  assert.deepEqual(ordered.map((leg) => leg.kind), ["min_delta_v", "faster"]);
  assert.equal(ordered[0]?.propellantBurn, 40.125);
  assert.equal(ordered[0]?.tankAfter, 119.875);
  assert.equal(ordered[0]?.departIso, minLeg.departIso);
  assert.equal(ordered[0]?.arriveIso, minLeg.arriveIso);
  assert.equal(ordered[0]?.arrivalConditionWithParts, 1);
  assert.equal(ordered[0]?.arrivalConditionWithoutParts, 0.997);
  assert.equal(quote.selected.arrivalConditionWithParts, 1);
  assert.equal(quote.oneWay, false);
  assert.equal(quote.returnLeg, null);
  assert.equal(flightKindLabel("min_delta_v"), "Minimum Δv");
  assert.equal(flightKindLabel("faster"), "Faster");

  const only = parseFlightQuote({ fromBodyId: "earth", toBodyId: "moon", selected: minLeg, options: [minLeg] });
  assert.equal(only?.options.length, 1);
  assert.equal(only?.options.some((leg) => leg.kind === "faster"), false);
});

test("a quote without a selected burn is refused", () => {
  assert.equal(parseFlightQuote({ fromBodyId: "earth", toBodyId: "moon", selected: { kind: "min_delta_v" }, options: [] }), null);
});

test("unload offers propellant in the tank and the hold together", () => {
  const choices = unloadChoices({ tankTons: 80, cargo: { propellant: 5, water_ice: 2, metal_ore: 0 } });
  assert.deepEqual(choices, [
    { commodity: "propellant", place: "tank_and_hold", aboard: 85 },
    { commodity: "water_ice", place: "hold", aboard: 2 },
  ]);
  const holdOnly = unloadChoices({ tankTons: 0, cargo: { propellant: 5 } });
  assert.deepEqual(holdOnly, [{ commodity: "propellant", place: "hold", aboard: 5 }]);
  assert.equal(shipActionMode({ status: "orbiting", flight: null }), "docked");
  assert.equal(shipActionMode({ status: "orbiting", flight: { toBodyId: "moon" } }), "departing");
  assert.equal(shipActionMode({ status: "departing", flight: null }), "departing");
  assert.equal(shipActionMode({ status: "in_transit", flight: null }), "transit");
});

test("the cargo result repeats the server tonnes and says when the move was clamped", () => {
  assert.equal(
    cargoResultNote({
      direction: "load",
      moved: 10,
      requested: 10,
      clamped: false,
      commodity: "propellant",
      tankTons: 90,
      tankCapacity: 160,
    }),
    "Loaded 10 t of 10 t requested into the propellant tank. Tank is now 90 / 160 t.",
  );
  assert.match(
    cargoResultNote({
      direction: "unload",
      moved: 2,
      requested: 5,
      clamped: true,
      commodity: "water_ice",
      tankTons: 80,
      tankCapacity: 160,
    }),
    /Unloaded 2 t of 5 t requested from the cargo hold\. The server clamped the move\./,
  );
  const bad = parsePositive("0", "Quantity");
  assert.equal(bad.ok, false);
});

test("ship actions hit load, unload, quote, launch, cancel, list, and unlist", async () => {
  const previous = globalThis.fetch;
  const seen: Array<{ method: string; url: string; body: string }> = [];
  globalThis.fetch = async (input, init) => {
    const method = init?.method ?? "GET";
    const url = String(input);
    const body = typeof init?.body === "string" ? init.body : "";
    const headers = init?.headers as Record<string, string> | undefined;
    seen.push({ method, url, body });
    if (headers?.authorization === "Bearer acs_no") return new Response(JSON.stringify({ message: "unauthorized" }), { status: 401 });
    if (url.endsWith("/ship_full/load")) return new Response(JSON.stringify({ message: "The tank is full at 160 t." }), { status: 400 });
    if (url.endsWith("/load")) return new Response(JSON.stringify({ loaded: 10, requested: 10, clamped: false, commodity: "propellant", tankTons: 90, tankCapacity: 160 }), { status: 200 });
    if (url.endsWith("/unload")) return new Response(JSON.stringify({ unloaded: 2, requested: 2, clamped: false, commodity: "water_ice", tankTons: 90, tankCapacity: 160 }), { status: 200 });
    if (url.includes("/quote")) {
      return new Response(JSON.stringify({ fromBodyId: "earth", toBodyId: "moon", preference: url.includes("faster") ? "faster" : "min_delta_v", selected: url.includes("faster") ? fasterLeg : minLeg, options: [minLeg, fasterLeg] }), { status: 200 });
    }
    if (url.endsWith("/launch")) return new Response(JSON.stringify({ ...minLeg, dryRun: false, toBodyId: "moon" }), { status: 200 });
    if (url.endsWith("/cancel-launch")) return new Response(JSON.stringify({ ok: true }), { status: 200 });
    if (url === "/api/assets/list") return new Response(JSON.stringify({ ok: true }), { status: 200 });
    if (url === "/api/assets/unlist") return new Response(JSON.stringify({ ok: true, listed: false }), { status: 200 });
    return new Response(JSON.stringify({ message: "missing" }), { status: 500 });
  };
  try {
    const loaded = await moveShipCargo("acs_ok", "ship_runner", "load", "propellant", 10);
    assert.equal(loaded.moved, 10);
    assert.equal(loaded.tankTons, 90);
    const unloaded = await moveShipCargo("acs_ok", "ship_runner", "unload", "water_ice", 2);
    assert.equal(unloaded.direction, "unload");
    const quoted = await quoteShip("acs_ok", "ship_runner", "moon");
    assert.equal(quoted.options.length, 2);
    assert.equal(quoted.selected.propellantBurn, 40.125);
    const faster = await quoteShip("acs_ok", "ship_runner", "moon", "faster");
    assert.equal(faster.selected.kind, "faster");
    const filed = await launchShip("acs_ok", "ship_runner", "moon", "min_delta_v");
    assert.equal(filed.propellantBurn, 40.125);
    assert.equal(filed.tankAfter, 119.875);
    await cancelShipLaunch("acs_ok", "ship_runner");
    await listShipForSale("acs_ok", "ship_runner", 12345);
    await unlistShip("acs_ok", "ship_runner");

    assert.equal(seen[0]?.method, "POST");
    assert.equal(seen[0]?.url, "/api/ships/ship_runner/load");
    assert.deepEqual(JSON.parse(seen[0]?.body ?? ""), { commodity: "propellant", tons: 10 });
    assert.equal(seen[1]?.url, "/api/ships/ship_runner/unload");
    assert.equal(seen[2]?.url, "/api/ships/ship_runner/quote?to=moon");
    assert.equal(seen[3]?.url, "/api/ships/ship_runner/quote?to=moon&preference=faster");
    assert.equal(seen[4]?.url, "/api/ships/ship_runner/launch");
    assert.deepEqual(JSON.parse(seen[4]?.body ?? ""), { toBodyId: "moon", preference: "min_delta_v" });
    assert.equal(seen[5]?.url, "/api/ships/ship_runner/cancel-launch");
    assert.deepEqual(JSON.parse(seen[6]?.body ?? ""), { assetType: "ship", assetId: "ship_runner", price: 12345 });
    assert.deepEqual(JSON.parse(seen[7]?.body ?? ""), { assetType: "ship", assetId: "ship_runner" });
    await launchShip("acs_ok", "ship_runner", "moon", "min_delta_v", true);
    assert.deepEqual(JSON.parse(seen[8]?.body ?? ""), { toBodyId: "moon", preference: "min_delta_v", acceptOneWay: true });

    await assert.rejects(() => moveShipCargo("acs_ok", "ship_full", "load", "propellant", 1), /The tank is full at 160 t\./);
    await assert.rejects(() => quoteShip("acs_no", "ship_runner", "moon"), (err: unknown) => err instanceof TokenRejected);
  } finally {
    globalThis.fetch = previous;
  }
});

test("a quote keeps return fuel and destination fuel from the server", () => {
  const quote = parseFlightQuote({
    fromBodyId: "earth",
    toBodyId: "moon",
    selected: minLeg,
    options: [minLeg],
    tankAfterArrival: 4.5,
    returnLeg: 23.9,
    oneWay: true,
    inactiveDestination: false,
    destinationFuel: {
      exchangeActive: true,
      exchangeStock: 0,
      exchangeAsk: 0,
      corpAsks: 12,
      refineries: 1,
      depot: false,
    },
  });
  assert.ok(quote);
  assert.equal(quote.tankAfterArrival, 4.5);
  assert.equal(quote.returnLeg, 23.9);
  assert.equal(quote.oneWay, true);
  assert.equal(quote.inactiveDestination, false);
  assert.equal(quote.destinationFuel?.exchangeStock, 0);
  assert.equal(quote.destinationFuel?.corpAsks, 12);
  assert.equal(quote.destinationFuel?.refineries, 1);
  assert.equal(quote.destinationFuel?.depot, false);
});

test("a ship action view keeps the owner, the ask, and a filed burn", () => {
  const view = parseShipAction({
    id: "ship_runner",
    name: "Directorate Runner",
    ownerId: "corp_terra",
    status: "departing",
    bodyId: "earth",
    bodyName: "Earth",
    tankTons: 40,
    fuelCapacity: 160,
    cargoCapacity: 50,
    cargo: { water_ice: 5, propellant: 0 },
    askPrice: null,
    flight: { fromBodyId: "earth", toBodyId: "moon", departIso: minLeg.departIso, arriveIso: minLeg.arriveIso, propellantBurn: 40, tankAfter: 40, kind: "min_delta_v" },
  });
  assert.equal(view?.ownerId, "corp_terra");
  assert.equal(view?.askPrice, null);
  assert.equal(view?.flight?.propellantBurn, 40);
  assert.equal(view?.flight?.tankAfter, 40);
  assert.equal(parseShipAction({ id: "ship_x" }), null);
});
