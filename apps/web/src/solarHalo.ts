import { AU_KM, getBody } from "@acs/astro";
import { worldLengthForPixels } from "./screenScale.ts";

/**
 * Sprite diameter in solar radii when the camera is close to the photosphere.
 * A rim just outside the true sphere, so the quad does not fill the view.
 */
export const SOLAR_HALO_LIMB_DIAMETERS = 4.8;

/**
 * Sprite diameter in solar radii from Earth's distance inward, until the
 * close-in cap takes over. The soft wing is the bloom; the sphere stays
 * the catalog radius. The disc still ends inside Mercury's perihelion.
 */
export const SOLAR_HALO_PRESENCE_DIAMETERS = 52;

/** Minimum on-screen sprite size, CSS pixels, including the faint outer wing. */
export const SOLAR_HALO_MIN_PX = 110;

/**
 * Largest sprite radius as a fraction of camera distance.
 * The edge of a 50° view then lands in the transparent wing.
 */
export const SOLAR_HALO_VIEW_RADIUS = 0.5;

/**
 * Largest sprite radius as a fraction of Mercury's perihelion.
 * The quad never reaches Mercury, so the glow cannot cover that planet.
 */
export const SOLAR_HALO_MERCURY_RADIUS = 0.88;

function mercuryPerihelionKm(): number {
  const orbit = getBody("mercury").orbit;
  if (orbit && orbit.model === "jpl") return orbit.el[0] * (1 - orbit.el[1]) * AU_KM;
  return 0.3075 * AU_KM;
}

function smooth01(edge0: number, edge1: number, value: number): number {
  const span = edge1 - edge0;
  const x = span === 0 ? 0 : Math.min(1, Math.max(0, (value - edge0) / span));
  return x * x * (3 - 2 * x);
}

/**
 * Color of the halo at radius fraction `t` (0 center, 1 rim).
 * A hot core, then warm yellow, then orange, then clear. Alpha is the
 * additive weight and reaches 0 at the rim so the sprite has no hard edge.
 */
export function solarHaloProfile(t: number): { r: number; g: number; b: number; a: number } {
  const x = Math.min(1, Math.max(0, t));
  const core = Math.exp(-x * x * 280);
  const wing = Math.exp(-x * x * 12);
  const tail = Math.exp(-x * x * 2.1);
  const fade = 1 - smooth01(0.86, 1, x);
  const a = Math.min(1, (core * 0.75 + wing * 0.62 + tail * 0.42) * fade);
  const g = 254 - 140 * (1 - Math.exp(-x * 1.5));
  const b = 230 - 190 * (1 - Math.exp(-x * 2.0));
  return { r: 255, g, b, a };
}

/**
 * World-space sprite diameter, in kilometers.
 * Near the Sun the halo tracks the photosphere. From Earth's distance it is
 * the presence disc, which perspective then scales. Farther away it holds
 * `SOLAR_HALO_MIN_PX` until that would reach Mercury, and then it stops.
 */
export function solarHaloWorldDiameter(radiusKm: number, distanceKm: number, fovDeg: number, cssHeight: number): number {
  const radius = Math.max(radiusKm, 1e-4);
  const distance = Math.max(distanceKm, 1e-3);
  const limb = radius * SOLAR_HALO_LIMB_DIAMETERS;
  const presence = radius * SOLAR_HALO_PRESENCE_DIAMETERS;
  const floor = worldLengthForPixels(distance, fovDeg, cssHeight, SOLAR_HALO_MIN_PX);
  const viewCap = Math.max(distance * SOLAR_HALO_VIEW_RADIUS * 2, limb);
  const mercuryCap = Math.max(mercuryPerihelionKm() * SOLAR_HALO_MERCURY_RADIUS * 2, limb);
  return Math.min(Math.max(presence, floor), viewCap, mercuryCap);
}
