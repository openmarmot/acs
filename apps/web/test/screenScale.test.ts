import assert from "node:assert/strict";
import { test } from "node:test";
import { AU_KM, getBody } from "@acs/astro";
import * as THREE from "three";
import { CAMERA_MAX_DISTANCE } from "../src/stars.ts";
import { hullLengthKm } from "../src/shipShape.ts";
import {
  OVERVIEW_DISTANCE_AU,
  SHIP_GLYPH_PX,
  SHIP_MODEL_SHOW_PX,
  SYSTEM_VIEW_CAMERA,
  SYSTEM_VIEW_FOV_DEG,
  pixelsForWorldLength,
  shipModelVisible,
  shownBodyRadius,
  worldLengthForPixels,
} from "../src/screenScale.ts";

/** Viewport used for the numeric example. */
const CSS_HEIGHT = 800;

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

function placeCamera(distanceKm: number): THREE.PerspectiveCamera {
  const len = Math.hypot(SYSTEM_VIEW_CAMERA.x, SYSTEM_VIEW_CAMERA.y, SYSTEM_VIEW_CAMERA.z);
  const camera = new THREE.PerspectiveCamera(SYSTEM_VIEW_FOV_DEG, 16 / 9, 1, distanceKm * 4);
  camera.position.set(
    (SYSTEM_VIEW_CAMERA.x / len) * distanceKm,
    (SYSTEM_VIEW_CAMERA.y / len) * distanceKm,
    (SYSTEM_VIEW_CAMERA.z / len) * distanceKm,
  );
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  return camera;
}

/** True when a sphere of `radiusKm` around the Sun stays inside the frame. */
function framesRadius(camera: THREE.PerspectiveCamera, radiusKm: number): boolean {
  for (let i = 0; i < 12; i++) {
    const angle = (i / 12) * Math.PI * 2;
    const samples = [
      new THREE.Vector3(Math.cos(angle) * radiusKm, 0, Math.sin(angle) * radiusKm),
      new THREE.Vector3(0, Math.sin(angle) * radiusKm, Math.cos(angle) * radiusKm),
    ];
    for (const sample of samples) {
      const ndc = sample.project(camera);
      if (!(Math.abs(ndc.x) < 0.98 && Math.abs(ndc.y) < 0.98 && ndc.z < 1)) return false;
    }
  }
  return true;
}

test("the overview frames Mars and a full zoom-out frames the outer system", () => {
  const distance = Math.hypot(SYSTEM_VIEW_CAMERA.x, SYSTEM_VIEW_CAMERA.y, SYSTEM_VIEW_CAMERA.z);
  assert.ok(Math.abs(distance / AU_KM - OVERVIEW_DISTANCE_AU) < 1e-9);
  const overview = placeCamera(distance);
  assert.equal(framesRadius(overview, 1.524 * AU_KM), true);
  assert.equal(framesRadius(overview, 0.387 * AU_KM), true);

  const pulled = placeCamera(CAMERA_MAX_DISTANCE);
  assert.equal(framesRadius(pulled, 30.1 * AU_KM), true);
  const eris = getBody("eris").orbit;
  assert.equal(eris?.model, "fixed");
  if (!eris || eris.model !== "fixed") return;
  const apKm = eris.aKm * (1 + eris.e);
  assert.equal(framesRadius(pulled, apKm), true);
});

test("a zoom changes pixel size and Three agrees", () => {
  const height = 640;
  const hull = hullLengthKm("hauler");
  const near = 20;
  const far = 40;
  const formulaNear = pixelsForWorldLength(hull, near, SYSTEM_VIEW_FOV_DEG, height);
  const formulaFar = pixelsForWorldLength(hull, far, SYSTEM_VIEW_FOV_DEG, height);
  assert.ok(Math.abs(threePixels(hull, near, SYSTEM_VIEW_FOV_DEG, height) - formulaNear) < 1e-4);
  assert.ok(Math.abs(threePixels(hull, far, SYSTEM_VIEW_FOV_DEG, height) - formulaFar) < 1e-4);
  assert.ok(Math.abs(formulaNear / formulaFar - 2) < 1e-6);
});

test("holding a pixel size still grows the world length with distance", () => {
  const near = 10;
  const far = 20;
  const compensatedNear = worldLengthForPixels(near, SYSTEM_VIEW_FOV_DEG, CSS_HEIGHT, SHIP_GLYPH_PX);
  const compensatedFar = worldLengthForPixels(far, SYSTEM_VIEW_FOV_DEG, CSS_HEIGHT, SHIP_GLYPH_PX);
  assert.ok(Math.abs(compensatedFar / compensatedNear - 2) < 1e-9);
  assert.ok(Math.abs(pixelsForWorldLength(compensatedFar, far, SYSTEM_VIEW_FOV_DEG, CSS_HEIGHT) - SHIP_GLYPH_PX) < 1e-6);
});

test("the real hull is spacecraft-sized and appears only when it is large on screen", () => {
  const hauler = hullLengthKm("hauler");
  const skiff = hullLengthKm("skiff");
  const liner = hullLengthKm("deep_liner");
  assert.ok(skiff < hauler && hauler < liner);
  assert.ok(liner < 1);
  assert.ok(hauler * 1000 > 50 && hauler * 1000 < 400);
  assert.ok(liner < getBody("earth").radiusKm / 1000);

  const framed = pixelsForWorldLength(hauler, hauler * 7, SYSTEM_VIEW_FOV_DEG, CSS_HEIGHT);
  assert.ok(framed > SHIP_MODEL_SHOW_PX);
  assert.equal(shipModelVisible(false, framed), true);
  const overview = pixelsForWorldLength(hauler, OVERVIEW_DISTANCE_AU * AU_KM, SYSTEM_VIEW_FOV_DEG, CSS_HEIGHT);
  assert.ok(overview < 1);
  assert.equal(shipModelVisible(false, overview), false);
  assert.equal(shipModelVisible(true, SHIP_MODEL_SHOW_PX - 1), true);
  assert.equal(shipModelVisible(false, SHIP_MODEL_SHOW_PX - 1), false);
});

test("every body keeps its catalog radius", () => {
  for (const id of ["sun", "mercury", "earth", "moon", "earth_l5", "bennu", "ceres", "jupiter", "pluto", "eris"]) {
    assert.equal(shownBodyRadius(getBody(id)), getBody(id).radiusKm);
  }
  assert.ok(shownBodyRadius(getBody("ceres")) < shownBodyRadius(getBody("mercury")));
  assert.ok(shownBodyRadius(getBody("bennu")) < 1);
});
