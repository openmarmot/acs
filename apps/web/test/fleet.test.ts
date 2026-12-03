import assert from "node:assert/strict";
import { test } from "node:test";
import {
  OPEN_FLEET_QUERY,
  cargoTons,
  classBreakdown,
  classChoices,
  classLabel,
  crewIndex,
  departureRemaining,
  extrapolatedSim,
  fillRatio,
  filterFleet,
  fleetSummary,
  formatDuration,
  nextFleetSort,
  ownerBreakdown,
  ownerChoices,
  parseShipList,
  percentLabel,
  selectFleet,
  sortFleet,
  statusBreakdown,
  statusMatches,
  transitProgress,
  withCrew,
  type FleetQuery,
  type FleetShip,
} from "../src/fleet.ts";

function query(partial: Partial<FleetQuery> = {}): FleetQuery {
  return { ...OPEN_FLEET_QUERY, ...partial };
}

function hull(partial: Partial<FleetShip> & Pick<FleetShip, "id" | "name">): FleetShip {
  return {
    class: "hauler",
    ownerId: "corp_terra",
    ownerName: "Terra Directorate",
    state: "orbiting",
    status: "orbiting",
    bodyId: "earth",
    tankTons: 80,
    tankCapacity: 160,
    cargoCapacity: 50,
    cargo: {},
    dryMass: null,
    ispS: null,
    condition: null,
    role: null,
    crew: 6,
    askPrice: null,
    flight: null,
    ...partial,
  };
}

const coast = {
  fromBodyId: "earth",
  toBodyId: "moon",
  departAt: 1_000,
  arriveAt: 2_000,
  departIso: "2026-01-02T00:00:00.000Z",
  arriveIso: "2026-01-03T00:00:00.000Z",
};

test("a ship list keeps tank, hold, crew, ask, and flight, and drops a broken row", () => {
  const parsed = parseShipList({
    ships: [
      {
        id: "ship_runner",
        name: "Directorate Runner",
        class: "hauler",
        ownerId: "corp_terra",
        ownerName: "Terra Directorate",
        state: "in_transit",
        status: "in_transit",
        bodyId: "earth",
        tank: 40,
        fuelCapacity: 160,
        cargoCapacity: 50,
        cargo: { water_ice: 4, propellant: 0, metal_ore: 0 },
        crew: 6,
        condition: 0.5,
        askPrice: null,
        flight: coast,
      },
      { id: "ship_bad" },
      {
        id: "ship_sale",
        name: "Surplus Hauler",
        class: "tanker",
        ownerId: "corp_luna",
        ownerName: "Luna Compact",
        forSale: { askPrice: 48000 },
        cargo: { rare_minerals: 1.5 },
      },
      "nope",
    ],
  });
  assert.ok(parsed);
  assert.equal(parsed.length, 2);
  const runner = parsed[0];
  assert.ok(runner);
  assert.equal(runner.tankTons, 40);
  assert.equal(runner.tankCapacity, 160);
  assert.deepEqual(runner.cargo, { water_ice: 4 });
  assert.equal(cargoTons(runner.cargo), 4);
  assert.equal(runner.crew, 6);
  assert.equal(runner.condition, 0.5);
  assert.equal(runner.askPrice, null);
  assert.equal(runner.status, "in_transit");
  assert.equal(runner.flight?.toBodyId, "moon");
  assert.equal(runner.flight?.departAt, 1_000);
  const sale = parsed[1];
  assert.equal(sale?.class, "tanker");
  assert.equal(sale?.askPrice, 48000);
  assert.equal(sale?.status, "orbiting");
  assert.equal(sale?.crew, null);
  assert.equal(sale?.condition, null);
  assert.equal(parseShipList(null), null);
  assert.equal(parseShipList({ ships: "no" }), null);
  assert.deepEqual(parseShipList({ ships: [] }), []);
});

test("a missing status follows state and a filed flight, and snapshot crew fills a blank", () => {
  const parsed = parseShipList({
    ships: [
      { id: "ship_coast", name: "Coast", state: "in_transit", bodyId: "earth" },
      { id: "ship_wait", name: "Wait", state: "orbiting", bodyId: "mars", flight: coast },
      { id: "ship_known", name: "Known", crew: 4, crewIgnored: true },
    ],
  });
  assert.ok(parsed);
  assert.equal(parsed[0]?.status, "in_transit");
  assert.equal(parsed[1]?.status, "departing");
  assert.equal(parsed[1]?.flight?.fromBodyId, "earth");
  const filled = withCrew(parsed, crewIndex([{ id: "ship_coast", crew: 5 }, { id: "ship_known", crew: 9 }, { id: "ship_wait", crew: -1 }, { id: "ship_x", crew: Number.NaN }]));
  assert.equal(filled[0]?.crew, 5);
  assert.equal(filled[1]?.crew, null);
  assert.equal(filled[2]?.crew, 4);
  assert.equal(classLabel("water_hauler"), "Water hauler");
  assert.equal(classLabel(""), "Ship");
});

test("transit progress and the sim clock stay inside the arc", () => {
  const ship = hull({ id: "ship_coast", name: "Coast", status: "in_transit", state: "in_transit", flight: coast });
  const mid = transitProgress(ship, 1_500);
  assert.equal(mid.active, true);
  assert.equal(mid.fraction, 0.5);
  assert.equal(mid.remainingSec, 500);
  const early = transitProgress(ship, 100);
  assert.equal(early.fraction, 0);
  assert.equal(early.remainingSec, 1_900);
  const late = transitProgress(ship, 9_000);
  assert.equal(late.fraction, 1);
  assert.equal(late.remainingSec, 0);
  const instant = transitProgress({ status: "in_transit", flight: { ...coast, departAt: 50, arriveAt: 50 } }, 50);
  assert.equal(instant.fraction, 1);
  assert.equal(transitProgress(hull({ id: "ship_park", name: "Park" }), 1_500).active, false);
  const waiting = hull({ id: "ship_wait", name: "Wait", status: "departing", flight: coast });
  assert.equal(transitProgress(waiting, 1_200).active, false);
  assert.equal(departureRemaining(waiting, 400), 600);
  assert.equal(departureRemaining(waiting, 5_000), 0);
  assert.equal(departureRemaining(ship, 1_200), null);
  assert.equal(formatDuration(0), "now");
  assert.equal(formatDuration(45), "45s");
  assert.equal(formatDuration(90), "1m 30s");
  assert.equal(formatDuration(3600), "1h");
  assert.equal(formatDuration(3660), "1h 1m");
  assert.equal(formatDuration(86400), "1d");
  assert.equal(formatDuration(90000), "1d 1h");
  assert.equal(formatDuration(Number.NaN), "—");
  assert.equal(extrapolatedSim(100, 60, false, 1_000, 4_000), 280);
  assert.equal(extrapolatedSim(100, 60, true, 1_000, 4_000), 100);
  assert.equal(extrapolatedSim(100, 0, false, 1_000, 4_000), 100);
  assert.equal(extrapolatedSim(Number.NaN, 60, false, 1_000, 4_000), 0);
  assert.equal(fillRatio(40, 160), 0.25);
  assert.equal(fillRatio(200, 160), 1);
  assert.equal(fillRatio(10, 0), 0);
  assert.equal(percentLabel(0.256), "26%");
});

test("filters match owner, class, status, sale, and every search token", () => {
  const ships = [
    hull({ id: "ship_park", name: "Surplus Hauler", askPrice: 35000, cargo: { water_ice: 2 } }),
    hull({ id: "ship_wait", name: "Pad Wait", status: "departing", flight: coast }),
    hull({
      id: "ship_coast",
      name: "Directorate Runner",
      status: "in_transit",
      state: "in_transit",
      flight: { ...coast, fromBodyId: "moon", toBodyId: "earth" },
      class: "tug",
      crew: null,
    }),
    hull({ id: "ship_luna", name: "Compact Tanker", class: "tanker", ownerId: "corp_luna", ownerName: "Luna Compact", bodyId: "moon", crew: 5, tankTons: 10, tankCapacity: 280 }),
  ];
  assert.equal(statusMatches(ships[1]!, "orbiting"), true);
  assert.equal(statusMatches(ships[2]!, "orbiting"), false);
  assert.equal(statusMatches(ships[2]!, "in_transit"), true);
  assert.deepEqual(
    filterFleet(ships, query({ status: "orbiting" })).map((ship) => ship.id),
    ["ship_park", "ship_wait", "ship_luna"],
  );
  assert.deepEqual(
    filterFleet(ships, query({ status: "in_transit" })).map((ship) => ship.id),
    ["ship_coast"],
  );
  assert.deepEqual(
    filterFleet(ships, query({ ownerId: "corp_luna", shipClass: "tanker" })).map((ship) => ship.id),
    ["ship_luna"],
  );
  assert.deepEqual(
    filterFleet(ships, query({ forSale: true })).map((ship) => ship.id),
    ["ship_park"],
  );
  assert.deepEqual(
    filterFleet(ships, query({ search: "TERRA moon" })).map((ship) => ship.id),
    ["ship_wait", "ship_coast"],
  );
  assert.deepEqual(
    filterFleet(ships, query({ search: "compact ice" })).map((ship) => ship.id),
    [],
  );
  assert.deepEqual(ownerChoices(ships).map((row) => row.name), ["Luna Compact", "Terra Directorate"]);
  assert.deepEqual(classChoices(ships), ["tug", "hauler", "tanker"]);
});

test("sort columns flip, and missing crew or ask stays last", () => {
  const ships = [
    hull({ id: "ship_b", name: "Bravo", class: "tug", ownerName: "Mars Authority", ownerId: "corp_mars", tankTons: 9, tankCapacity: 90, cargo: { water_ice: 6 }, cargoCapacity: 12, crew: 4, askPrice: 100, status: "orbiting" }),
    hull({ id: "ship_a", name: "Alpha", class: "hauler", tankTons: 80, tankCapacity: 160, cargo: { water_ice: 10 }, cargoCapacity: 50, crew: null, askPrice: null, status: "in_transit", flight: coast }),
    hull({ id: "ship_c", name: "Charlie", class: "tanker", ownerName: "Luna Compact", ownerId: "corp_luna", tankTons: 280, tankCapacity: 280, cargo: {}, cargoCapacity: 20, crew: 9, askPrice: 50000, status: "departing", flight: { ...coast, departAt: 3_000, arriveAt: 4_000 } }),
  ];
  assert.deepEqual(
    sortFleet(ships, "name", "asc", 1_200).map((ship) => ship.id),
    ["ship_a", "ship_b", "ship_c"],
  );
  assert.deepEqual(
    sortFleet(ships, "name", "desc", 1_200).map((ship) => ship.id),
    ["ship_c", "ship_b", "ship_a"],
  );
  assert.deepEqual(
    sortFleet(ships, "class", "asc", 1_200).map((ship) => ship.id),
    ["ship_a", "ship_c", "ship_b"],
  );
  assert.deepEqual(
    sortFleet(ships, "owner", "asc", 1_200).map((ship) => ship.id),
    ["ship_c", "ship_b", "ship_a"],
  );
  assert.deepEqual(
    sortFleet(ships, "status", "asc", 1_200).map((ship) => ship.id),
    ["ship_a", "ship_c", "ship_b"],
  );
  const later = hull({
    id: "ship_late",
    name: "Late",
    status: "in_transit",
    flight: { ...coast, arriveAt: 9_000 },
  });
  assert.deepEqual(
    sortFleet([later, ships[0]!], "status", "asc", 1_200).map((ship) => ship.id),
    ["ship_late", "ship_b"],
  );
  assert.equal(sortFleet([later, ships[0]!], "status", "asc", 1_200)[0]?.id, "ship_late");
  const sooner = hull({ id: "ship_soon", name: "Soon", status: "in_transit", flight: { ...coast, arriveAt: 1_100 } });
  assert.deepEqual(
    sortFleet([later, sooner], "status", "asc", 1_000).map((ship) => ship.id),
    ["ship_soon", "ship_late"],
  );
  assert.deepEqual(
    sortFleet(ships, "propellant", "desc", 0).map((ship) => ship.id),
    ["ship_c", "ship_a", "ship_b"],
  );
  assert.deepEqual(
    sortFleet(ships, "cargo", "desc", 0).map((ship) => ship.id),
    ["ship_b", "ship_a", "ship_c"],
  );
  assert.deepEqual(
    sortFleet(ships, "crew", "desc", 0).map((ship) => ship.id),
    ["ship_c", "ship_b", "ship_a"],
  );
  assert.deepEqual(
    sortFleet(ships, "crew", "asc", 0).map((ship) => ship.id),
    ["ship_b", "ship_c", "ship_a"],
  );
  assert.deepEqual(
    sortFleet(ships, "ask", "asc", 0).map((ship) => ship.id),
    ["ship_b", "ship_c", "ship_a"],
  );
  assert.deepEqual(
    sortFleet(ships, "ask", "desc", 0).map((ship) => ship.id),
    ["ship_c", "ship_b", "ship_a"],
  );
  const flipped = nextFleetSort(query({ sort: "name", direction: "asc" }), "name");
  assert.equal(flipped.direction, "desc");
  const jumped = nextFleetSort(flipped, "propellant");
  assert.equal(jumped.sort, "propellant");
  assert.equal(jumped.direction, "desc");
  assert.deepEqual(
    selectFleet(ships, query({ forSale: true, sort: "ask", direction: "asc" }), 0).map((ship) => ship.id),
    ["ship_b", "ship_c"],
  );
});

test("fleet totals and breakdowns count hulls, cargo, and listings", () => {
  const ships = [
    hull({ id: "ship_park", name: "Park", cargo: { water_ice: 10 }, askPrice: 35000 }),
    hull({ id: "ship_wait", name: "Wait", status: "departing", flight: coast, cargo: { metal_ore: 5 } }),
    hull({ id: "ship_coast", name: "Coast", status: "in_transit", class: "tanker", ownerId: "corp_luna", ownerName: "Luna Compact", cargoCapacity: 20, cargo: { water_ice: 20 } }),
    hull({ id: "ship_tug", name: "Tug", class: "tug", ownerId: "corp_mars", ownerName: "Mars Authority", cargoCapacity: 12 }),
    hull({ id: "ship_extra", name: "Extra", ownerId: "corp_extra", ownerName: "Extra Corp" }),
  ];
  const summary = fleetSummary(ships);
  assert.equal(summary.total, 5);
  assert.equal(summary.orbiting, 3);
  assert.equal(summary.departing, 1);
  assert.equal(summary.inTransit, 1);
  assert.equal(summary.atBody, 4);
  assert.equal(summary.cargoTons, 35);
  assert.equal(summary.cargoCapacity, 50 + 50 + 20 + 12 + 50);
  assert.equal(summary.forSale, 1);
  assert.ok(Math.abs(summary.cargoUtilization - 35 / summary.cargoCapacity) < 1e-12);
  assert.deepEqual(
    classBreakdown(ships).map((row) => [row.id, row.value]),
    [
      ["tug", 1],
      ["hauler", 3],
      ["tanker", 1],
    ],
  );
  assert.deepEqual(
    statusBreakdown(ships).map((row) => [row.id, row.value]),
    [
      ["orbiting", 3],
      ["departing", 1],
      ["in_transit", 1],
    ],
  );
  const owners = ownerBreakdown(ships, 2);
  assert.deepEqual(
    owners.map((row) => [row.id, row.value]),
    [
      ["corp_terra", 2],
      ["corp_extra", 1],
      ["other", 2],
    ],
  );
  assert.deepEqual(fleetSummary([]), {
    total: 0,
    orbiting: 0,
    departing: 0,
    inTransit: 0,
    atBody: 0,
    cargoTons: 0,
    cargoCapacity: 0,
    cargoUtilization: 0,
    forSale: 0,
  });
});
