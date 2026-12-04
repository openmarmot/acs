import { getBody } from "./bodies.js";
import type { Vec3 } from "./math.js";

/**
 * Display transform for the observer. Kepler states stay in kilometers, and
 * the view uses those kilometers directly: positions, radii, and ring sizes
 * are not compressed or exaggerated.
 *
 * The observer has a single map. Choosing a body flies the camera to that
 * body's place on this map. A moon's separation from its planet is the real
 * one, so the moon sits outside the planet's disk.
 */

/**
 * Which body the observer UI has selected.
 * The level is a breadcrumb (system, planet, or moon). It does not change
 * distances or radii.
 */
export type ViewFocus =
  | { level: "system" }
  | { level: "planet"; id: string }
  | { level: "moon"; id: string };

/**
 * Saturn's main ring annulus, km from the planet's center.
 * Inner edge is the D ring; outer edge is the A ring. NASA NSSDCA Saturnian
 * Rings Fact Sheet. The ring texture fades in across the faint inner edge.
 */
const SATURN_RING_INNER_KM = 66_900;
const SATURN_RING_OUTER_KM = 136_780;

/** Catalog mean radius, in kilometers. */
export function viewBodyRadius(id: string): number {
  return getBody(id).radiusKm;
}

/** Saturn's rings in kilometers, on the same scale as Saturn itself. */
export function viewRingRadii(): { inner: number; outer: number } {
  return { inner: SATURN_RING_INNER_KM, outer: SATURN_RING_OUTER_KM };
}

/**
 * Ecliptic position for a heliocentric kilometer vector.
 * The map is 1:1 with kilometers. A ship sample, an orbit vertex, and the
 * body mesh share this coordinate.
 */
export function viewOffset(helioKm: Vec3): Vec3 {
  return { x: helioKm.x, y: helioKm.y, z: helioKm.z };
}

/**
 * Direction of motion in the same ecliptic frame as `viewOffset`.
 * The map is linear, so the drawn tangent is the velocity.
 */
export function displayTangent(offsetKm: Vec3, velocityKmS: Vec3): Vec3 {
  if (!Number.isFinite(offsetKm.x + offsetKm.y + offsetKm.z)) return { x: 0, y: 0, z: 0 };
  return { x: velocityKmS.x, y: velocityKmS.y, z: velocityKmS.z };
}
