import assert from "node:assert/strict";
import { test } from "node:test";
import { AU_KM, position, viewBodyRadius, viewOffset } from "@acs/astro";
import {
  FOCUS_DISTANCE_FACTOR,
  FOCUS_SURFACE_FACTOR,
  LABEL_FADE_PX,
  LABEL_PARENT_PAD_PX,
  MARKER_MESH_PX,
  MIN_MARKER_PX,
  OVERVIEW_MIN_DISTANCE,
  childLabelOpacity,
  enclosedOrbitRadius,
  focusFrameDistance,
  focusMinDistance,
  markerAlpha,
  pickRadiusFor,
  shipFrameDistance,
  shipMinDistance,
  followOrbitTarget,
  shouldPinOrbitTarget,
  smoothstep,
  subtractOrigin,
  worldClipPlanes,
} from "../src/focusCamera.ts";
import { hullLengthKm } from "../src/shipShape.ts";
import { SYSTEM_VIEW_FOV_DEG, pixelsForWorldLength } from "../src/screenScale.ts";

test("a moving look point keeps the orbit offset, including one a drag just set", () => {
  const camera = { x: 12.5, y: -4, z: 7.25 };
  const target = { x: 1, y: 2, z: 3 };
  const offset = { x: camera.x - target.x, y: camera.y - target.y, z: camera.z - target.z };
  // About a frame of heliocentric motion at 10000×.
  const look = { x: 151_000, y: -220_000, z: 41_000 };
  followOrbitTarget(camera, target, look);
  assert.deepEqual(target, look);
  assert.ok(Math.abs(camera.x - (look.x + offset.x)) < 1e-6);
  assert.ok(Math.abs(camera.y - (look.y + offset.y)) < 1e-6);
  assert.ok(Math.abs(camera.z - (look.z + offset.z)) < 1e-6);

  const yaw = 0.65;
  const ox = camera.x - target.x;
  const oz = camera.z - target.z;
  camera.x = target.x + ox * Math.cos(yaw) - oz * Math.sin(yaw);
  camera.z = target.z + ox * Math.sin(yaw) + oz * Math.cos(yaw);
  const dragged = { x: camera.x - target.x, y: camera.y - target.y, z: camera.z - target.z };
  const next = { x: look.x + 48_000, y: look.y - 12_500, z: look.z + 9_000 };
  followOrbitTarget(camera, target, next);
  assert.deepEqual(target, next);
  assert.ok(Math.abs(camera.x - (next.x + dragged.x)) < 1e-6);
  assert.ok(Math.abs(camera.y - (next.y + dragged.y)) < 1e-6);
  assert.ok(Math.abs(camera.z - (next.z + dragged.z)) < 1e-6);
  assert.ok(Math.abs(dragged.x - offset.x) > 1, "the drag changed the orbit");
});

test("rotating and zooming keep a selection pinned; a flight still owns the camera", () => {
  assert.equal(shouldPinOrbitTarget({ flying: false, deferredFlight: false, focused: true }), true);
  assert.equal(shouldPinOrbitTarget({ flying: true, deferredFlight: false, focused: true }), false);
  assert.equal(shouldPinOrbitTarget({ flying: false, deferredFlight: true, focused: true }), false);
  assert.equal(shouldPinOrbitTarget({ flying: false, deferredFlight: false, focused: false }), false);
});

test("a focus flight eases in and out and stays inside the unit interval", () => {
  assert.equal(smoothstep(0), 0);
  assert.equal(smoothstep(1), 1);
  assert.equal(smoothstep(-1), 0);
  assert.equal(smoothstep(2), 1);
  assert.ok(smoothstep(0.5) > 0.4 && smoothstep(0.5) < 0.6);
  assert.ok(smoothstep(0.2) < 0.2);
});

test("the camera stops just outside the real surface", () => {
  const earthRadius = viewBodyRadius("earth");
  const earthMin = focusMinDistance(earthRadius, 0);
  assert.ok(Math.abs(earthMin / earthRadius - FOCUS_SURFACE_FACTOR) < 1e-12);
  const earthFrame = focusFrameDistance(earthRadius, 0);
  assert.equal(earthFrame, earthRadius * FOCUS_DISTANCE_FACTOR);
  assert.ok(earthMin < earthFrame);

  const t = 86_400 * 40;
  const earth = viewOffset(position("earth", t));
  const moon = viewOffset(position("moon", t));
  const separation = Math.hypot(moon.x - earth.x, moon.y - earth.y, moon.z - earth.z);
  assert.ok(separation > earthRadius * 40, "the Moon is outside Earth");
  const enclosed = enclosedOrbitRadius(moon, [{ ...earth, radius: earthRadius }]);
  assert.equal(enclosed, 0);
  const frame = focusFrameDistance(viewBodyRadius("moon"), 0);
  assert.ok(focusMinDistance(viewBodyRadius("moon"), 0) < frame);
});

test("Earth's frame holds the Moon outside the planet, and a ship frames its hull", () => {
  const moonDistance = 384_399;
  const frame = focusFrameDistance(viewBodyRadius("earth"), moonDistance);
  const half = Math.atan((moonDistance * 1.08) / frame);
  const fovHalf = (SYSTEM_VIEW_FOV_DEG * Math.PI) / 360;
  assert.ok(half < fovHalf * 0.9, `Moon sits too close to the edge (${half} vs ${fovHalf})`);
  assert.ok(half > fovHalf * 0.55, "Moon is not left as a speck on Earth's limb");
  assert.ok(frame > moonDistance);

  const station = viewBodyRadius("earth_l5");
  assert.equal(station, 4);
  assert.equal(focusFrameDistance(station, 0), station * FOCUS_DISTANCE_FACTOR);
  assert.ok(Math.abs(focusMinDistance(station, 0) / station - FOCUS_SURFACE_FACTOR) < 1e-12);

  const hull = hullLengthKm("hauler");
  assert.ok(hull < 1);
  assert.equal(shipFrameDistance(hull), hull * 7);
  assert.ok(Math.abs(shipMinDistance(hull, 0) / hull - 0.85) < 1e-12);
  assert.ok(shipMinDistance(hull, 0) < shipFrameDistance(hull));
  assert.ok(shipMinDistance(hull, 10) > 10);
});

test("markers replace sub-pixel bodies and pick targets follow that choice", () => {
  assert.equal(markerAlpha(1), 1);
  assert.equal(markerAlpha(MARKER_MESH_PX), 0);
  assert.ok(markerAlpha(5) > 0 && markerAlpha(5) < 1);
  const shown = viewBodyRadius("earth");
  const far = pickRadiusFor(shown, 5 * AU_KM, 800);
  const farPx = pixelsForWorldLength(far * 2, 5 * AU_KM, SYSTEM_VIEW_FOV_DEG, 800);
  assert.ok(Math.abs(farPx - MIN_MARKER_PX) < 0.2);
  const close = pickRadiusFor(shown, shown * 4, 800);
  assert.equal(close, shown);
  assert.ok(OVERVIEW_MIN_DISTANCE > viewBodyRadius("sun"));
  assert.ok(OVERVIEW_MIN_DISTANCE < viewBodyRadius("sun") * 1.3);
});

test("child labels fade when they would sit on the parent", () => {
  const hidden = childLabelOpacity(4, 10);
  assert.equal(hidden, 0);
  const limit = 10 * 0.5 + LABEL_PARENT_PAD_PX;
  const shown = childLabelOpacity(limit + LABEL_FADE_PX + 2, 10);
  assert.equal(shown, 1);
  const mid = childLabelOpacity(limit + LABEL_FADE_PX / 2, 10);
  assert.ok(Math.abs(mid - 0.5) < 1e-9);
});

test("a meter-scale offset survives at 40 AU only after a float64 subtract", () => {
  const au = 40 * AU_KM;
  const origin = { x: au, y: -0.25 * au, z: 0.5 * au };
  const absolute = new Float64Array([origin.x + 0.01, origin.y - 0.004, origin.z + 0.008]);
  assert.equal(Math.fround(origin.x + 0.01), Math.fround(origin.x));
  const out: number[] = [];
  subtractOrigin(absolute, origin, out);
  assert.ok(Math.abs(out[0] - 0.01) < 1e-6, `x ${out[0]}`);
  assert.ok(Math.abs(out[1] + 0.004) < 1e-6, `y ${out[1]}`);
  assert.ok(Math.abs(out[2] - 0.008) < 1e-6, `z ${out[2]}`);
  assert.ok(Math.abs(Math.fround(out[0]) - 0.01) < 1e-5);
});

test("world clip planes stay outside the surface and cover the outer system", () => {
  const close = worldClipPlanes(8_000, 1_400);
  assert.ok(close.near > 0);
  assert.ok(close.near < 1_400);
  assert.ok(close.far > 40 * AU_KM);
  const grazed = worldClipPlanes(6_700, 40);
  assert.ok(grazed.near < 40);
  assert.ok(grazed.near > 0);
  assert.ok(grazed.far / grazed.near > 1_000_000);
});
