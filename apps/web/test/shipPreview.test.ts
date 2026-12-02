import assert from "node:assert/strict";
import { test } from "node:test";
import {
  FRAME_MARGIN,
  HULL_FRAME_RADIUS,
  SHIP_PREVIEW_TURN_MS,
  frameContainsSphere,
  frameDistance,
  previewAppearance,
  previewPhaseRadians,
  previewYawRadians,
  shipPreviewFrame,
} from "../src/shipPreviewMath.ts";

test("the preview camera is an elevated three-quarter view that fits a hull", () => {
  const frame = shipPreviewFrame();
  assert.deepEqual(frame.target, [0, 0, 0]);
  const [x, y, z] = frame.position;
  assert.ok(x > 0 && y > 0 && z > 0);
  const dist = Math.hypot(x, y, z);
  const elevation = Math.asin(y / dist);
  const azimuth = Math.atan2(z, x);
  assert.ok(elevation > 0.45 && elevation < 0.7);
  assert.ok(azimuth > 0.55 && azimuth < 1.05);
  const flank = z / x;
  assert.ok(flank > 0.55 && flank < 1.8);
  assert.ok(frameContainsSphere(frame, HULL_FRAME_RADIUS));
  assert.equal(frameContainsSphere(frame, HULL_FRAME_RADIUS * 4), false);
  const fitted = dist * Math.sin((frame.fovDeg * Math.PI) / 360);
  assert.ok(fitted > HULL_FRAME_RADIUS);
  assert.ok(fitted < HULL_FRAME_RADIUS * FRAME_MARGIN * 1.01);
  assert.ok(Math.abs(dist - frameDistance(HULL_FRAME_RADIUS, frame.fovDeg)) < 1e-9);
});

test("turntable yaw staggers by ship and index, and reduced motion holds still", () => {
  const still = previewYawRadians("ship_alpha", 0, 0, true);
  assert.equal(still, previewPhaseRadians("ship_alpha", 0));
  assert.equal(previewYawRadians("ship_alpha", 0, 0, true), previewYawRadians("ship_alpha", 0, 80_000, true));
  assert.equal(previewYawRadians("ship_alpha", 0, Number.NaN, false), still);

  const started = previewYawRadians("ship_alpha", 0, 0, false);
  const later = previewYawRadians("ship_alpha", 0, 1_000, false);
  const turned = previewYawRadians("ship_alpha", 0, SHIP_PREVIEW_TURN_MS, false);
  assert.ok(later > started);
  assert.ok(Math.abs(turned - started - Math.PI * 2) < 1e-9);

  assert.notEqual(previewPhaseRadians("ship_alpha", 0), previewPhaseRadians("ship_alpha", 1));
  assert.notEqual(previewPhaseRadians("ship_alpha", 0), previewPhaseRadians("ship_beta", 0));

  let max = 0;
  for (let i = 0; i < 40; i++) {
    for (let index = 0; index < 8; index++) max = Math.max(max, previewPhaseRadians(`ship_${i}`, index));
  }
  assert.ok(max > 0.2);
  assert.ok(max < 0.55);
});

test("preview cache identity follows the hull variant and the owner color", () => {
  const terra = previewAppearance("ship_alpha", "hauler", "#2A9AAA");
  assert.equal(terra.key, previewAppearance("ship_alpha", "hauler", "#2a9aaa").key);
  assert.equal(terra.color, "#2a9aaa");
  assert.equal(previewAppearance("ship_alpha", "hauler", "green").key, previewAppearance("ship_alpha", "hauler", null).key);
  assert.notEqual(terra.key, previewAppearance("ship_alpha", "hauler", "#a84b2c").key);
  assert.notEqual(terra.key, previewAppearance("ship_alpha", "tanker", "#2a9aaa").key);
  assert.notEqual(previewAppearance("ship_alpha", "tanker", "#d5e2ee").key, previewAppearance("ship_alpha", "tug", "#d5e2ee").key);

  let shared = false;
  for (let i = 1; i < 2000; i++) {
    const other = previewAppearance(`ship_${i}`, "hauler", terra.color);
    if (other.variant === terra.variant) {
      assert.equal(other.key, previewAppearance(`ship_${i}`, "hauler", "#2A9AAA").key);
      shared = true;
      break;
    }
  }
  assert.equal(shared, true);
  assert.match(terra.variant, /^freighter\|/);
  assert.match(previewAppearance("ship_t", "tanker", "#d5e2ee").variant, /^tanker\|/);
  assert.match(previewAppearance("ship_u", "tug", "#a84b2c").variant, /^utility\|/);

  const prefixes: Record<string, string> = {
    skiff: "skiff",
    barge: "barge",
    hopper: "hopper",
    tug: "utility",
    hauler: "freighter",
    tanker: "tanker",
    clipper: "clipper",
    scout: "scout",
    bulk_freighter: "bulk_freighter",
    supertanker: "supertanker",
    ion_freighter: "ion_freighter",
    superfreighter: "superfreighter",
    deep_liner: "deep_liner",
  };
  const variants = new Set<string>();
  for (const [shipClass, prefix] of Object.entries(prefixes)) {
    const appearance = previewAppearance(`preview_${shipClass}`, shipClass, "#2a9aaa");
    assert.match(appearance.variant, new RegExp(`^${prefix}\\|`));
    variants.add(appearance.variant);
  }
  assert.equal(variants.size, Object.keys(prefixes).length);
});
