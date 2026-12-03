import assert from "node:assert/strict";
import { test } from "node:test";
import { getBody, viewBodyRadius } from "@acs/astro";
import * as THREE from "three";
import {
  MIN_RETICLE_PX,
  SYSTEM_VIEW_CAMERA,
  SYSTEM_VIEW_FOV_DEG,
  pixelsForWorldLength,
  reticleFloorScale,
  shownBodyRadius,
  systemHullWorldLength,
  worldLengthForPixels,
} from "../src/screenScale.ts";

/** Viewport used for the numeric example. The ship/planet ratio does not depend on zoom. */
const CSS_HEIGHT = 800;
const FOCUS = { level: "system" } as const;
/** Corner-to-corner size of the unit reticle in `shipField.ts`. */
const RETICLE_SPAN_X = 1.44;
const RETICLE_SPAN_Y = 0.68;
const REFERENCE_DISTANCE = Math.hypot(SYSTEM_VIEW_CAMERA.x, SYSTEM_VIEW_CAMERA.y, SYSTEM_VIEW_CAMERA.z);

/** Pixel span of a vertical world length, using Three's own perspective camera. */
function threePixels(worldLength: number, distance: number, fovDeg: number, height: number): number {
  const camera = new THREE.PerspectiveCamera(fovDeg, 1, 0.01, 100_000);
  camera.position.set(0, 0, distance);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const top = new THREE.Vector3(0, worldLength / 2, 0).project(camera);
  const bottom = new THREE.Vector3(0, -worldLength / 2, 0).project(camera);
  return Math.abs(top.y - bottom.y) * 0.5 * height;
}

/**
 * The old dwarf and asteroid radius from `scene.ts`.
 * World radius grew with camera distance, up to 3/4 of Mercury, so the body
 * stayed about 3.2px until that cap.
 */
function legacyDwarfRadius(id: string, distance: number, height: number): number {
  const real = viewBodyRadius(id, FOCUS);
  const cap = viewBodyRadius("mercury", FOCUS) * 0.75;
  const fov = (SYSTEM_VIEW_FOV_DEG * Math.PI) / 180;
  const diameter = (3.2 / Math.max(height, 1)) * Math.max(distance, 1) * 2 * Math.tan(fov / 2);
  return Math.max(real, Math.min(cap, diameter / 2));
}

test("a system hull is Earth's diameter and does not depend on camera distance", () => {
  const earthDiameter = viewBodyRadius("earth", FOCUS) * 2;
  const hull = systemHullWorldLength();
  assert.equal(hull, earthDiameter);
  assert.equal(systemHullWorldLength(), hull);
  assert.equal(REFERENCE_DISTANCE, Math.hypot(0, 48, 110));

  const near = REFERENCE_DISTANCE;
  const far = near * 2;
  const closer = near / 2;
  const ship = (distance: number) => pixelsForWorldLength(hull, distance, SYSTEM_VIEW_FOV_DEG, CSS_HEIGHT);
  const earth = (distance: number) => pixelsForWorldLength(earthDiameter, distance, SYSTEM_VIEW_FOV_DEG, CSS_HEIGHT);
  assert.ok(Math.abs(ship(near) / earth(near) - 1) < 1e-9);
  assert.ok(Math.abs(ship(near) / ship(far) - 2) < 1e-6);
  assert.ok(Math.abs(earth(near) / earth(far) - 2) < 1e-6);
  assert.ok(Math.abs(ship(near) / earth(near) - ship(far) / earth(far)) < 1e-6);
  assert.ok(Math.abs(ship(near) / earth(near) - ship(closer) / earth(closer)) < 1e-6);
});

test("holding a pixel size still would grow the mesh with distance, so the hull does not", () => {
  const near = REFERENCE_DISTANCE;
  const far = near * 2;
  const compensatedNear = worldLengthForPixels(near, SYSTEM_VIEW_FOV_DEG, CSS_HEIGHT, 38);
  const compensatedFar = worldLengthForPixels(far, SYSTEM_VIEW_FOV_DEG, CSS_HEIGHT, 38);
  assert.ok(Math.abs(compensatedFar / compensatedNear - 2) < 1e-9);
  assert.ok(Math.abs(pixelsForWorldLength(compensatedFar, far, SYSTEM_VIEW_FOV_DEG, CSS_HEIGHT) - 38) < 1e-6);
  assert.ok(systemHullWorldLength() < compensatedNear);
});

test("a zoom shrinks the hull, and Three agrees on the pixel span", () => {
  const height = 640;
  const hull = systemHullWorldLength();
  const near = REFERENCE_DISTANCE;
  const far = near * 2;
  const formulaNear = pixelsForWorldLength(hull, near, SYSTEM_VIEW_FOV_DEG, height);
  const formulaFar = pixelsForWorldLength(hull, far, SYSTEM_VIEW_FOV_DEG, height);
  assert.ok(Math.abs(threePixels(hull, near, SYSTEM_VIEW_FOV_DEG, height) - formulaNear) < 1e-4);
  assert.ok(Math.abs(threePixels(hull, far, SYSTEM_VIEW_FOV_DEG, height) - formulaFar) < 1e-4);
  assert.ok(Math.abs(formulaNear / formulaFar - 2) < 1e-6);
});

test("the reticle floor holds about 11px and does not change the hull", () => {
  const hull = systemHullWorldLength();
  const far = REFERENCE_DISTANCE;
  const sine = 0.6;
  const raised = reticleFloorScale({
    hull,
    distance: far,
    fovDeg: SYSTEM_VIEW_FOV_DEG,
    cssHeight: CSS_HEIGHT,
    spanX: RETICLE_SPAN_X,
    spanY: RETICLE_SPAN_Y,
    sine,
  });
  assert.ok(raised > 1);
  const longer = Math.max(
    pixelsForWorldLength(hull * RETICLE_SPAN_X * sine * raised, far, SYSTEM_VIEW_FOV_DEG, CSS_HEIGHT),
    pixelsForWorldLength(hull * RETICLE_SPAN_Y * raised, far, SYSTEM_VIEW_FOV_DEG, CSS_HEIGHT),
  );
  assert.ok(Math.abs(longer - MIN_RETICLE_PX) < 1e-6);
  assert.equal(systemHullWorldLength(), hull);

  const close = far / 6;
  const held = reticleFloorScale({
    hull,
    distance: close,
    fovDeg: SYSTEM_VIEW_FOV_DEG,
    cssHeight: CSS_HEIGHT,
    spanX: RETICLE_SPAN_X,
    spanY: RETICLE_SPAN_Y,
    sine: 1,
  });
  assert.equal(held, 1);
  const closePx = pixelsForWorldLength(hull * RETICLE_SPAN_X, close, SYSTEM_VIEW_FOV_DEG, CSS_HEIGHT);
  assert.ok(closePx > MIN_RETICLE_PX);
});

test("dwarf planets and asteroids keep a fixed cap instead of growing as the camera retreats", () => {
  const cap = viewBodyRadius("mercury", FOCUS) * 0.75;
  for (const id of ["bennu", "eros", "hektor", "chariklo", "ceres", "vesta", "pallas", "psyche", "pluto", "eris"]) {
    const shown = shownBodyRadius(getBody(id), FOCUS);
    assert.equal(shown, cap);
    assert.ok(shown < viewBodyRadius("mercury", FOCUS));
    assert.ok(shown > viewBodyRadius(id, FOCUS));
  }
  assert.equal(shownBodyRadius(getBody("earth"), FOCUS), viewBodyRadius("earth", FOCUS));
  assert.equal(shownBodyRadius(getBody("ceres"), { level: "planet", id: "ceres" }), viewBodyRadius("ceres", { level: "planet", id: "ceres" }));

  const close = 16;
  const mid = 32;
  const pulledBack = legacyDwarfRadius("ceres", close, CSS_HEIGHT);
  const further = legacyDwarfRadius("ceres", mid, CSS_HEIGHT);
  assert.ok(further > pulledBack, "the old radius grew when the camera moved from 16 to 32");
  assert.ok(further < cap);
  assert.equal(shownBodyRadius(getBody("ceres"), FOCUS), cap);
});
