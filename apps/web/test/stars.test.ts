import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three";
import { AU_KM } from "@acs/astro";
import {
  CAMERA_FAR,
  CAMERA_MAX_DISTANCE,
  CAMERA_NEAR,
  STAR_COUNT,
  STAR_HERO_COUNT,
  STAR_HERO_PIXEL_SIZE,
  STAR_PIXEL_SIZE,
  STAR_SHELL_FAR,
  STAR_SHELL_NEAR,
  STAR_SHELL_RADIUS,
  anchorStarfield,
  galacticPositions,
  starShellPositions,
} from "../src/stars.ts";

function lcg(start: number): () => number {
  let seed = start;
  return () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
}

function assertOnShell(data: Float32Array, count: number): void {
  assert.equal(data.length, count * 3);
  for (let i = 0; i < count; i++) {
    const x = data[i * 3] ?? 0;
    const y = data[i * 3 + 1] ?? 0;
    const z = data[i * 3 + 2] ?? 0;
    const radius = Math.hypot(x, y, z);
    assert.ok(Math.abs(radius - STAR_SHELL_RADIUS) < 0.05, `star ${i} radius ${radius}`);
    assert.ok(radius > STAR_SHELL_NEAR && radius < STAR_SHELL_FAR);
  }
}

test("every star sits on a shell the camera cannot reach", () => {
  assert.ok(CAMERA_NEAR > 0);
  assert.ok(CAMERA_FAR > CAMERA_MAX_DISTANCE);
  assert.ok(CAMERA_MAX_DISTANCE > 40 * AU_KM);
  // The shell is its own pass, recentered on the lens, so its radius is not a solar distance.
  assert.ok(STAR_SHELL_NEAR < STAR_SHELL_RADIUS);
  assert.ok(STAR_SHELL_RADIUS < STAR_SHELL_FAR);
  assert.ok(STAR_PIXEL_SIZE > 0 && STAR_PIXEL_SIZE <= 2.5);
  assert.ok(STAR_HERO_PIXEL_SIZE > STAR_PIXEL_SIZE && STAR_HERO_PIXEL_SIZE <= 4);
  const count = 480;
  const data = starShellPositions(count, STAR_SHELL_RADIUS, lcg(7));
  assertOnShell(data, count);
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < count; i++) {
    const y = data[i * 3 + 1] ?? 0;
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  assert.ok(minY < -STAR_SHELL_RADIUS * 0.5);
  assert.ok(maxY > STAR_SHELL_RADIUS * 0.5);
  assert.equal(starShellPositions(STAR_COUNT).length, STAR_COUNT * 3);
  assert.equal(starShellPositions(STAR_HERO_COUNT).length, STAR_HERO_COUNT * 3);
});

test("the galactic band stays on that same shell", () => {
  const count = 900;
  assertOnShell(galacticPositions(count, STAR_SHELL_RADIUS, lcg(11), 0.35), count);
});

test("the shell recenters on the camera without picking up its rotation", () => {
  const stars = new THREE.Group();
  stars.position.set(1, 2, 3);
  const camera = new THREE.Vector3(29_390, 1.6, -4);
  anchorStarfield(stars, camera);
  assert.equal(stars.position.x, camera.x);
  assert.equal(stars.position.y, camera.y);
  assert.equal(stars.position.z, camera.z);
  assert.equal(stars.rotation.x, 0);
  assert.equal(stars.rotation.y, 0);
  assert.equal(stars.rotation.z, 0);
  camera.set(0, 48, 110);
  assert.equal(stars.position.x, 29_390);
});
