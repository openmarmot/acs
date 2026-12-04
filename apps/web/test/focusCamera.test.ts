import assert from "node:assert/strict";
import { test } from "node:test";
import { position, viewBodyRadius, viewOffset } from "@acs/astro";
import {
  FOCUS_DISTANCE_FACTOR,
  FOCUS_DISTANCE_FLOOR,
  FOCUS_SURFACE_FACTOR,
  MARKER_REVEAL_FLOOR,
  MIN_MARKER_PX,
  OVERVIEW_MIN_DISTANCE,
  enclosedOrbitRadius,
  focusFrameDistance,
  focusMinDistance,
  labelBesideParent,
  markerRevealDistance,
  markerWorldDiameter,
  pickRadiusFor,
  shipFrameDistance,
  shipMinDistance,
  smoothstep,
  worldClipPlanes,
} from "../src/focusCamera.ts";
import { SYSTEM_VIEW_CAMERA, SYSTEM_VIEW_FOV_DEG, pixelsForWorldLength, systemHullWorldLength } from "../src/screenScale.ts";

test("a focus flight eases in and out and stays inside the unit interval", () => {
  assert.equal(smoothstep(0), 0);
  assert.equal(smoothstep(1), 1);
  assert.equal(smoothstep(-1), 0);
  assert.equal(smoothstep(2), 1);
  assert.ok(smoothstep(0.5) > 0.4 && smoothstep(0.5) < 0.6);
  assert.ok(smoothstep(0.2) < 0.2);
});

test("the camera stays outside a body and outside a parent that swallows it", () => {
  const earthRadius = viewBodyRadius("earth");
  const earthFrame = focusFrameDistance(earthRadius, 0);
  const earthMin = focusMinDistance(earthRadius, 0);
  assert.ok(earthFrame > earthRadius * 4, `Earth opens with context, got ${earthFrame}`);
  assert.ok(earthMin >= earthRadius * FOCUS_SURFACE_FACTOR);
  assert.ok(earthMin < earthFrame);

  const t = 86_400 * 40;
  const earth = viewOffset(position("earth", t));
  const moon = viewOffset(position("moon", t));
  const separation = Math.hypot(moon.x - earth.x, moon.y - earth.y, moon.z - earth.z);
  const enclosed = enclosedOrbitRadius(moon, [{ ...earth, radius: earthRadius }]);
  assert.ok(separation < earthRadius);
  assert.ok(Math.abs(enclosed - (earthRadius + separation)) < 1e-9);
  const moonFrame = focusFrameDistance(viewBodyRadius("moon"), enclosed);
  const moonMin = focusMinDistance(viewBodyRadius("moon"), enclosed);
  assert.ok(moonMin >= enclosed, "dolly cannot enter Earth while aimed at the Moon");
  assert.ok(moonFrame >= moonMin);
  assert.ok(moonFrame >= FOCUS_DISTANCE_FLOOR);
  // The Moon's disk reaches Earth's center, but that overlap is smaller than Earth itself.
  const moonOnEarth = enclosedOrbitRadius(earth, [{ ...moon, radius: viewBodyRadius("moon") }]);
  assert.ok(moonOnEarth > 0 && moonOnEarth < earthRadius);
  assert.equal(focusFrameDistance(earthRadius, moonOnEarth), earthRadius * FOCUS_DISTANCE_FACTOR);
});

test("a station frames on its neighborhood and a ship frames on its hull", () => {
  const station = viewBodyRadius("earth_l5");
  assert.ok(station < 0.01);
  assert.equal(focusFrameDistance(station, 0), FOCUS_DISTANCE_FLOOR);
  assert.ok(focusMinDistance(station, 0) > station);

  const hull = systemHullWorldLength();
  assert.ok(shipFrameDistance(hull, 0) > hull * 4);
  assert.ok(shipMinDistance(hull, 0) >= hull * 0.9);
  assert.ok(shipMinDistance(hull, 4) > 4);
});

test("markers stay hidden at the overview distance and readable up close", () => {
  const overview = Math.hypot(SYSTEM_VIEW_CAMERA.x, SYSTEM_VIEW_CAMERA.y, SYSTEM_VIEW_CAMERA.z);
  const earthReveal = markerRevealDistance(viewBodyRadius("earth"));
  assert.ok(earthReveal >= MARKER_REVEAL_FLOOR);
  assert.ok(overview > earthReveal, "the default camera is outside the marker range");
  assert.ok(markerRevealDistance(viewBodyRadius("jupiter")) > focusFrameDistance(viewBodyRadius("jupiter"), 0) * 0.9);

  const close = markerWorldDiameter(2, 800, 0.0002);
  const pixels = pixelsForWorldLength(close, 2, SYSTEM_VIEW_FOV_DEG, 800);
  assert.ok(Math.abs(pixels - MIN_MARKER_PX) < 1e-6);
  const huge = markerWorldDiameter(2, 800, 5);
  assert.equal(huge, 5);
});

test("pick targets shrink to the mesh up close and stay capped far away", () => {
  const shown = viewBodyRadius("earth");
  const far = pickRadiusFor(shown, 120, 800);
  const close = pickRadiusFor(shown, 2, 800);
  assert.equal(far, 0.72);
  assert.equal(close, shown);
  assert.equal(OVERVIEW_MIN_DISTANCE, 0.35);
});

test("labels of buried bodies sit outside the parent disk", () => {
  const nudged = labelBesideParent({
    bodyX: 102,
    bodyY: 100,
    parentX: 100,
    parentY: 100,
    parentRadiusPx: 40,
    gapPx: 16,
  });
  assert.ok(Math.hypot(nudged.x - 100, nudged.y - 100) >= 56 - 1e-6);
  const already = labelBesideParent({
    bodyX: 180,
    bodyY: 100,
    parentX: 100,
    parentY: 100,
    parentRadiusPx: 40,
    gapPx: 16,
  });
  assert.equal(already.x, 180);
  assert.equal(already.y, 100);
});

test("world clip planes stay outside the surface and cover the map", () => {
  const close = worldClipPlanes(2.2, 18, 1.9);
  assert.ok(close.near < 1.9 * 0.5);
  assert.ok(close.near > 0);
  assert.ok(close.far > 18 + 100);
  const grazed = worldClipPlanes(0.35, 16, 0.06);
  assert.ok(grazed.near < 0.06);
  assert.ok(grazed.far / grazed.near < 80_000);
});
