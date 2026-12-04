import { getBody } from "./bodies.js";
import { AU_KM } from "./constants.js";
import { dot, norm, scale, sub, type Vec3 } from "./math.js";

/**
 * Display transform for the observer. Kepler states stay in kilometers; this
 * module only maps those positions and the catalog mean radii into one view.
 *
 * The observer has a single map. Heliocentric distance uses a square root
 * (`16 * sqrt(au)`), so Neptune still fits and Eris's aphelion stays near 158
 * display units. Body radii keep their real ratios (Jupiter is about 11 Earth
 * radii). A true Sun would hide the inner planets, so the photosphere is
 * capped to leave a gap outside Mercury at perihelion. It is still the largest
 * body.
 *
 * Choosing a body does not build a second map. The observer flies the camera
 * toward that body's place on this one. A moon's true separation is much
 * smaller than its parent's exaggerated disk, so the moon sits inside that
 * disk; the observer marks it instead of magnifying the map.
 */

/**
 * Which body the observer UI has selected.
 * The level is a breadcrumb (system, planet, or moon). It does not change
 * distances or radii: those always use the system map above.
 */
export type ViewFocus =
  | { level: "system" }
  | { level: "planet"; id: string }
  | { level: "moon"; id: string };

/** `display = SCALE * au^EXPONENT`. Square root is the system-view compression. */
const SYSTEM_DISTANCE_SCALE = 16;
const SYSTEM_DISTANCE_EXPONENT = 0.5;

/** Earth radius in system-view units. Every other body scales from this by mean radius. */
const SYSTEM_EARTH_RADIUS = 0.28;

/**
 * Clear space outside the solar photosphere at Mercury's perihelion, as a
 * fraction of the Sun's display radius. Mercury's own radius sits in that gap.
 */
const SUN_PERIHELION_MARGIN = 0.35;

/**
 * Saturn's main ring annulus, km from the planet's center.
 * Inner edge is the D ring; outer edge is the A ring. NASA NSSDCA Saturnian
 * Rings Fact Sheet. The ring texture fades in across the faint inner edge.
 */
const SATURN_RING_INNER_KM = 66_900;
const SATURN_RING_OUTER_KM = 136_780;

function systemDistanceKm(km: number): number {
  if (!(km > 0)) return 0;
  const au = km / AU_KM;
  return SYSTEM_DISTANCE_SCALE * Math.pow(au, SYSTEM_DISTANCE_EXPONENT);
}

function systemViewOffset(km: Vec3): Vec3 {
  const r = norm(km);
  if (!(r > 0)) return { x: 0, y: 0, z: 0 };
  return scale(km, systemDistanceKm(r) / r);
}

function jplPair(id: string): { aAu: number; e: number } | null {
  const orbit = getBody(id).orbit;
  if (!orbit || orbit.model !== "jpl") return null;
  return { aAu: orbit.el[0] ?? 0, e: orbit.el[1] ?? 0 };
}

function mercuryPerihelionDisplay(): number {
  const el = jplPair("mercury");
  const au = el ? el.aAu * (1 - el.e) : 0.307;
  return systemDistanceKm(au * AU_KM);
}

function linearSystemRadius(id: string): number {
  const earthKm = getBody("earth").radiusKm;
  return SYSTEM_EARTH_RADIUS * (getBody(id).radiusKm / earthKm);
}

function systemBodyRadius(id: string): number {
  const linear = linearSystemRadius(id);
  if (id !== "sun") return linear;
  const peri = mercuryPerihelionDisplay();
  const mercuryR = linearSystemRadius("mercury");
  const cap = (peri - mercuryR) / (1 + SUN_PERIHELION_MARGIN);
  return Math.min(linear, Math.max(cap, 0));
}

/** Display radius of a body on the one solar map. */
export function viewBodyRadius(id: string): number {
  return systemBodyRadius(id);
}

/** Saturn's rings in display units, on the same scale as Saturn itself. */
export function viewRingRadii(): { inner: number; outer: number } {
  const bodyR = getBody("saturn").radiusKm;
  const shown = systemBodyRadius("saturn");
  return {
    inner: shown * (SATURN_RING_INNER_KM / bodyR),
    outer: shown * (SATURN_RING_OUTER_KM / bodyR),
  };
}

/**
 * Ecliptic display offset for a heliocentric kilometer position.
 * Sun-centered and square-root compressed. A ship sample, an orbit vertex,
 * and the body mesh share this coordinate.
 */
export function viewOffset(helioKm: Vec3): Vec3 {
  return systemViewOffset(helioKm);
}

/**
 * Direction of motion in the same ecliptic frame as `viewOffset`.
 * `offsetKm` is the heliocentric vector that view scales. `velocityKmS` is
 * that vector's rate. The radial map multiplies the radial part of the
 * velocity by the square-root exponent and leaves the tangential part alone,
 * which is the tangent of the drawn trail.
 */
export function displayTangent(offsetKm: Vec3, velocityKmS: Vec3): Vec3 {
  const r = norm(offsetKm);
  if (!(r > 0)) return velocityKmS;
  const vr = dot(offsetKm, velocityKmS) / r;
  const radial = scale(offsetKm, vr / r);
  return sub(velocityKmS, scale(radial, 1 - SYSTEM_DISTANCE_EXPONENT));
}
