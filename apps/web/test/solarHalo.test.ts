import assert from "node:assert/strict";
import { test } from "node:test";
import { AU_KM, getBody } from "@acs/astro";
import { OVERVIEW_DISTANCE_AU, SYSTEM_VIEW_FOV_DEG, pixelsForWorldLength } from "../src/screenScale.ts";
import {
  SOLAR_HALO_LIMB_DIAMETERS,
  SOLAR_HALO_MERCURY_RADIUS,
  SOLAR_HALO_PRESENCE_DIAMETERS,
  solarHaloProfile,
  solarHaloWorldDiameter,
} from "../src/solarHalo.ts";

const HEIGHT = 800;

function mercuryPerihelionKm(): number {
  const orbit = getBody("mercury").orbit;
  assert.equal(orbit?.model, "jpl");
  if (!orbit || orbit.model !== "jpl") return 0;
  return orbit.el[0] * (1 - orbit.el[1]) * AU_KM;
}

test("from Earth's distance the halo dominates the true disk and stays clear of Mercury", () => {
  const sun = getBody("sun").radiusKm;
  const distance = AU_KM;
  const diameter = solarHaloWorldDiameter(sun, distance, SYSTEM_VIEW_FOV_DEG, HEIGHT);
  const haloPx = pixelsForWorldLength(diameter, distance, SYSTEM_VIEW_FOV_DEG, HEIGHT);
  const diskPx = pixelsForWorldLength(sun * 2, distance, SYSTEM_VIEW_FOV_DEG, HEIGHT);
  assert.ok(haloPx > diskPx * 12, `halo ${haloPx} px should dwarf the ${diskPx} px disk`);
  assert.ok(diameter / sun > SOLAR_HALO_LIMB_DIAMETERS);
  assert.ok(diameter * 0.5 < mercuryPerihelionKm() * SOLAR_HALO_MERCURY_RADIUS);
});

test("the overview holds a minimum pixel size without reaching Mercury", () => {
  const sun = getBody("sun").radiusKm;
  const distance = OVERVIEW_DISTANCE_AU * AU_KM;
  const diameter = solarHaloWorldDiameter(sun, distance, SYSTEM_VIEW_FOV_DEG, HEIGHT);
  const haloPx = pixelsForWorldLength(diameter, distance, SYSTEM_VIEW_FOV_DEG, HEIGHT);
  const diskPx = pixelsForWorldLength(sun * 2, distance, SYSTEM_VIEW_FOV_DEG, HEIGHT);
  assert.ok(haloPx > 80, `overview halo is ${haloPx} px`);
  assert.ok(haloPx > diskPx * 15);
  assert.ok(diameter * 0.5 <= mercuryPerihelionKm() * SOLAR_HALO_MERCURY_RADIUS + 1);
});

test("close to the photosphere the halo tightens to a limb glow", () => {
  const sun = getBody("sun").radiusKm;
  const distance = sun * 1.22;
  const diameter = solarHaloWorldDiameter(sun, distance, SYSTEM_VIEW_FOV_DEG, HEIGHT);
  assert.ok(Math.abs(diameter / sun - SOLAR_HALO_LIMB_DIAMETERS) < 1e-9);
  assert.ok(diameter * 0.5 < distance * 3);
});

test("a far camera does not grow the halo onto Mercury", () => {
  const sun = getBody("sun").radiusKm;
  const peri = mercuryPerihelionKm();
  const diameter = solarHaloWorldDiameter(sun, 40 * AU_KM, SYSTEM_VIEW_FOV_DEG, HEIGHT);
  assert.ok(diameter * 0.5 <= peri * SOLAR_HALO_MERCURY_RADIUS + 1);
  assert.ok(diameter / sun < SOLAR_HALO_PRESENCE_DIAMETERS * 4);
  const closer = solarHaloWorldDiameter(sun, AU_KM, SYSTEM_VIEW_FOV_DEG, HEIGHT);
  const farther = solarHaloWorldDiameter(sun, 4 * AU_KM, SYSTEM_VIEW_FOV_DEG, HEIGHT);
  const closePx = pixelsForWorldLength(closer, AU_KM, SYSTEM_VIEW_FOV_DEG, HEIGHT);
  const farPx = pixelsForWorldLength(farther, 4 * AU_KM, SYSTEM_VIEW_FOV_DEG, HEIGHT);
  assert.ok(closePx > farPx);
});

test("the halo profile fades from a hot core through orange to clear", () => {
  const center = solarHaloProfile(0);
  const mid = solarHaloProfile(0.35);
  const edge = solarHaloProfile(1);
  assert.equal(center.a, 1);
  assert.ok(center.g > mid.g && mid.g > edge.g);
  assert.ok(center.b > mid.b && mid.b > edge.b);
  assert.equal(edge.a, 0);
  assert.ok(edge.r > 200);
  let previous = solarHaloProfile(0).a;
  for (let i = 1; i <= 40; i++) {
    const sample = solarHaloProfile(i / 40);
    assert.ok(sample.a <= previous + 1e-9, `alpha rose at t=${i / 40}`);
    assert.ok(previous - sample.a < 0.2, `alpha stepped at t=${i / 40}`);
    previous = sample.a;
  }
});
