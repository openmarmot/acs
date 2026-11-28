import assert from "node:assert/strict";
import { test } from "node:test";
import { arcPosition, getBody, position, viewBodyRadius, viewOffset, type FlightArc } from "@acs/astro";
import {
  COAST_DRAW_RANGE,
  arcViewHelio,
  isCoasting,
  placeShip,
  shipDrawHelio,
  trailInView,
} from "../src/transit.ts";

/** Owner's Compact Tanker, Moon → Earth, geocentric, midway through the coast. */
const T = 821_277_268.9998692;
const TANKER: FlightArc = {
  frameId: "earth",
  mu: 398_600.435507,
  departAt: 821_076_596.8398603,
  arriveAt: 821_424_393.0761199,
  r0: [74_841.16359291971, -397_163.387614429, 15_037.585878269954],
  v0: [-0.24076136159787656, 0.3173186461304488, 0.0013197873223594532],
};

function dist(a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

test("a geocentric coast is framed on its planet, at the same point the hull draws", () => {
  const ship = { state: "in_transit", bodyId: "moon", flight: TANKER };
  const placed = placeShip(ship, T);
  assert.deepEqual(placed.focus, { level: "planet", id: "earth" });
  assert.equal(placed.selectedId, "earth");
  assert.equal(placed.coasting, true);
  assert.equal(isCoasting(ship, T), true);

  const drawn = shipDrawHelio(ship, T, T);
  assert.ok(dist(placed.helioKm, drawn) < 1e-6);
  assert.ok(dist(drawn, arcPosition(TANKER, T)) < 1e-6, "hull position must be arcPosition at the view time");

  const earth = position("earth", T);
  const fromSun = dist(placed.helioKm, { x: 0, y: 0, z: 0 });
  const rawR0 = Math.hypot(...TANKER.r0);
  assert.ok(fromSun > 1e8, `coast is near Earth's orbit, not the raw r0 (${fromSun})`);
  assert.ok(rawR0 < 5e5);
  const geocentric = dist(placed.helioKm, earth);
  assert.ok(geocentric > 10_000 && geocentric < 450_000, `geocentric ${geocentric}`);

  const focus = { level: "planet" as const, id: "earth" };
  const shown = viewOffset(placed.helioKm, T, focus);
  const shownR = Math.hypot(shown.x, shown.y, shown.z);
  assert.ok(shownR > viewBodyRadius("earth", focus), `outside the planet, got ${shownR}`);
  assert.ok(shownR <= COAST_DRAW_RANGE, `hull would be drawn, got ${shownR}`);

  const shipSys = viewOffset(placed.helioKm, T, { level: "system" });
  const earthSys = viewOffset(earth, T, { level: "system" });
  assert.ok(dist(shipSys, earthSys) < 0.5, "system view crushes Moon–Earth onto Earth");
});

test("a planet-frame trail stays on the frame body instead of shearing along its orbit", () => {
  const earth = position("earth", T);
  const pinned = arcViewHelio(TANKER, TANKER.departAt, T);
  const raw = arcPosition(TANKER, TANKER.departAt);
  const pinnedKm = dist(pinned, earth);
  const rawKm = dist(raw, earth);
  assert.ok(pinnedKm < 500_000, `departure sample pinned to Earth, got ${pinnedKm}`);
  assert.ok(rawKm > pinnedKm + 1_000_000, `raw sample includes Earth's motion (${rawKm} vs ${pinnedKm})`);

  const now = arcViewHelio(TANKER, T, T);
  assert.ok(dist(now, earth) < pinnedKm, "mid-coast is closer to Earth than departure");
  assert.equal(trailInView(TANKER, { level: "planet", id: "earth" }), true);
  assert.equal(trailInView(TANKER, { level: "moon", id: "moon" }), true);
  assert.equal(trailInView(TANKER, { level: "system" }), true);
  assert.equal(trailInView(TANKER, { level: "planet", id: "mars" }), false);
});

test("a filed flight that has not departed is framed like an orbiting ship", () => {
  const earth = position("earth", T);
  const future: FlightArc = { ...TANKER, departAt: T + 1_500_000, arriveAt: T + 2_000_000 };
  const waitingShip = { state: "orbiting", bodyId: "earth", flight: future };
  assert.equal(isCoasting(waitingShip, T), false);
  const waiting = placeShip(waitingShip, T);
  assert.equal(waiting.coasting, false);
  assert.deepEqual(waiting.focus, { level: "planet", id: "earth" });
  assert.ok(dist(waiting.helioKm, earth) < 1);
  // The server leaves state orbiting until departAt. Do not coast just because the arc exists.
  const stillParked = { state: "orbiting", bodyId: "earth", flight: TANKER };
  assert.equal(isCoasting(stillParked, T), false);
  assert.ok(dist(shipDrawHelio(stillParked, T), earth) < 1);

  const sunFlight: FlightArc = {
    frameId: "sun",
    mu: getBody("sun").mu,
    departAt: T + 5_000_000,
    arriveAt: T + 20_000_000,
    r0: [2.2e8, 0, 0],
    v0: [0, 24, 0],
  };
  const mars = placeShip({ state: "orbiting", bodyId: "mars", flight: sunFlight }, T);
  assert.equal(mars.coasting, false);
  assert.deepEqual(mars.focus, { level: "planet", id: "mars" });
  assert.ok(dist(mars.helioKm, position("mars", T)) < 1);
});

test("a heliocentric coast is framed in the system view on the propagated arc", () => {
  const sunFlight: FlightArc = {
    frameId: "sun",
    mu: getBody("sun").mu,
    departAt: T - 86_400,
    arriveAt: T + 20_000_000,
    r0: [1.5e8, 0, 0],
    v0: [0, 20, 0],
  };
  const ship = { state: "in_transit", bodyId: "earth", flight: sunFlight };
  const placed = placeShip(ship, T);
  assert.deepEqual(placed.focus, { level: "system" });
  assert.equal(placed.selectedId, "sun");
  assert.equal(placed.coasting, true);
  assert.ok(dist(placed.helioKm, arcPosition(sunFlight, T)) < 1e-4);
  assert.ok(dist(placed.helioKm, shipDrawHelio(ship, T)) < 1e-6);
  assert.equal(trailInView(sunFlight, { level: "system" }), true);
  assert.equal(trailInView(sunFlight, { level: "planet", id: "earth" }), false);
  assert.equal(trailInView(sunFlight, { level: "planet", id: "mars" }), false);
});
