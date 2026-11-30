import assert from "node:assert/strict";
import { test } from "node:test";
import { getBody, viewBodyRadius } from "@acs/astro";
import * as THREE from "three";
import {
  SYSTEM_HULL_PX,
  SYSTEM_VIEW_FOV_DEG,
  SYSTEM_VIEW_REFERENCE_DISTANCE,
  pixelsForWorldLength,
  shownBodyRadius,
  systemHullWorldLength,
  worldLengthForPixels,
} from "../src/screenScale.ts";

/** Viewport used for the numeric example. The ship/planet ratio does not depend on zoom. */
const CSS_HEIGHT = 800;
const FOCUS = { level: "system" } as const;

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

test("the default system camera is the distance a 38px hull is measured at", () => {
  assert.equal(SYSTEM_VIEW_REFERENCE_DISTANCE, Math.hypot(0, 48, 110));
  const hull = systemHullWorldLength(SYSTEM_VIEW_FOV_DEG, CSS_HEIGHT);
  const locked = worldLengthForPixels(SYSTEM_VIEW_REFERENCE_DISTANCE, SYSTEM_VIEW_FOV_DEG, CSS_HEIGHT, SYSTEM_HULL_PX);
  assert.equal(hull, locked);
  const pixels = pixelsForWorldLength(hull, SYSTEM_VIEW_REFERENCE_DISTANCE, SYSTEM_VIEW_FOV_DEG, CSS_HEIGHT);
  assert.ok(Math.abs(pixels - SYSTEM_HULL_PX) < 1e-9);
});

test("the old hull scale stays 38px while a planet shrinks, so the ship grows against it", () => {
  const near = SYSTEM_VIEW_REFERENCE_DISTANCE;
  const far = near * 2;
  const earthDiameter = viewBodyRadius("earth", FOCUS) * 2;
  const oldNear = worldLengthForPixels(near, SYSTEM_VIEW_FOV_DEG, CSS_HEIGHT, SYSTEM_HULL_PX);
  const oldFar = worldLengthForPixels(far, SYSTEM_VIEW_FOV_DEG, CSS_HEIGHT, SYSTEM_HULL_PX);
  assert.ok(Math.abs(oldFar / oldNear - 2) < 1e-9, "zooming out doubled the mesh");

  const shipNear = pixelsForWorldLength(oldNear, near, SYSTEM_VIEW_FOV_DEG, CSS_HEIGHT);
  const shipFar = pixelsForWorldLength(oldFar, far, SYSTEM_VIEW_FOV_DEG, CSS_HEIGHT);
  const earthNear = pixelsForWorldLength(earthDiameter, near, SYSTEM_VIEW_FOV_DEG, CSS_HEIGHT);
  const earthFar = pixelsForWorldLength(earthDiameter, far, SYSTEM_VIEW_FOV_DEG, CSS_HEIGHT);

  assert.ok(Math.abs(shipNear - 38) < 1e-6);
  assert.ok(Math.abs(shipFar - 38) < 1e-6, "the hull did not shrink");
  assert.ok(Math.abs(earthNear / earthFar - 2) < 1e-6, "Earth shrank by half");
  assert.ok(shipFar / earthFar > shipNear / earthNear * 1.9, "the hull grew against Earth");
});

test("a zoom shrinks a system hull and a planet by the same factor", () => {
  const near = SYSTEM_VIEW_REFERENCE_DISTANCE;
  const far = near * 2;
  const closer = near / 2;
  const hull = systemHullWorldLength(SYSTEM_VIEW_FOV_DEG, CSS_HEIGHT);
  const earthDiameter = viewBodyRadius("earth", FOCUS) * 2;
  const jupiterDiameter = viewBodyRadius("jupiter", FOCUS) * 2;

  const ship = (distance: number) => pixelsForWorldLength(hull, distance, SYSTEM_VIEW_FOV_DEG, CSS_HEIGHT);
  const earth = (distance: number) => pixelsForWorldLength(earthDiameter, distance, SYSTEM_VIEW_FOV_DEG, CSS_HEIGHT);
  const jupiter = (distance: number) => pixelsForWorldLength(jupiterDiameter, distance, SYSTEM_VIEW_FOV_DEG, CSS_HEIGHT);

  assert.ok(Math.abs(ship(near) - 38) < 1e-6);
  assert.ok(Math.abs(ship(far) - 19) < 1e-6);
  assert.ok(Math.abs(ship(closer) - 76) < 1e-6);
  assert.ok(Math.abs(earth(near) / earth(far) - 2) < 1e-6);
  assert.ok(Math.abs(ship(near) / earth(near) - ship(far) / earth(far)) < 1e-6);
  assert.ok(Math.abs(ship(near) / earth(near) - ship(closer) / earth(closer)) < 1e-6);
  assert.ok(Math.abs(ship(near) / jupiter(near) - ship(far) / jupiter(far)) < 1e-6);

  // The hull is still enormous next to Earth. That exaggeration is constant.
  assert.ok(ship(near) / earth(near) > 8);
  assert.ok(hull > earthDiameter);
});

test("the hull length is fixed for a viewport, and Three agrees on the pixel span", () => {
  const height = 640;
  const hull = systemHullWorldLength(SYSTEM_VIEW_FOV_DEG, height);
  assert.equal(systemHullWorldLength(SYSTEM_VIEW_FOV_DEG, height), hull);
  const near = SYSTEM_VIEW_REFERENCE_DISTANCE;
  const far = near * 2;
  const formulaNear = pixelsForWorldLength(hull, near, SYSTEM_VIEW_FOV_DEG, height);
  const formulaFar = pixelsForWorldLength(hull, far, SYSTEM_VIEW_FOV_DEG, height);
  assert.ok(Math.abs(threePixels(hull, near, SYSTEM_VIEW_FOV_DEG, height) - formulaNear) < 1e-4);
  assert.ok(Math.abs(threePixels(hull, far, SYSTEM_VIEW_FOV_DEG, height) - formulaFar) < 1e-4);
  assert.ok(Math.abs(formulaNear / formulaFar - 2) < 1e-6);
});

test("dwarf planets and asteroids keep a fixed cap instead of growing as the camera retreats", () => {
  const cap = viewBodyRadius("mercury", FOCUS) * 0.75;
  for (const id of ["ceres", "vesta", "pallas", "psyche", "pluto"]) {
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
