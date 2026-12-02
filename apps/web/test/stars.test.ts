import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CAMERA_MAX_DISTANCE,
  STAR_COUNT,
  STAR_HERO_COUNT,
  STAR_HERO_PIXEL_SIZE,
  STAR_PIXEL_SIZE,
  STAR_SHELL_RADIUS,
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
    assert.ok(radius > CAMERA_MAX_DISTANCE);
  }
}

test("every star sits on a shell the camera cannot reach", () => {
  assert.ok(STAR_SHELL_RADIUS > CAMERA_MAX_DISTANCE);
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
