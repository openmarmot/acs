import { AU_KM, type BodyDef } from "@acs/astro";

/**
 * Pixel size of a true-scale length, and where the overview camera sits.
 *
 * World units are kilometers. OrbitControls zooms by dollying a perspective
 * camera; the field of view stays 50°. A body's mesh keeps its catalog
 * radius, so it covers half as many pixels when the camera is twice as far.
 * Anything that would be smaller than a few pixels is a screen-space marker
 * instead of a stretched mesh. Ships use the same rule: a fixed-pixel glyph
 * until the real hull would be large enough to read.
 */

/** Field of view of the observer camera, in degrees. Zoom does not change it. */
export const SYSTEM_VIEW_FOV_DEG = 50;

/**
 * Default camera distance, in AU. Mars's orbit fits inside the vertical
 * field with a margin; the belt and the outer planets need a zoom out.
 */
export const OVERVIEW_DISTANCE_AU = 4.6;

const OVERVIEW_DIR_Y = 48;
const OVERVIEW_DIR_Z = 110;
const OVERVIEW_DIR_LEN = Math.hypot(OVERVIEW_DIR_Y, OVERVIEW_DIR_Z);
const OVERVIEW_DISTANCE_KM = OVERVIEW_DISTANCE_AU * AU_KM;

/**
 * Where the overview places the camera, in kilometers, looking at the Sun.
 * The direction matches the old elevated view so the ecliptic reads as a
 * set of ellipses rather than edge-on lines.
 */
export const SYSTEM_VIEW_CAMERA = {
  x: 0,
  y: (OVERVIEW_DIR_Y / OVERVIEW_DIR_LEN) * OVERVIEW_DISTANCE_KM,
  z: (OVERVIEW_DIR_Z / OVERVIEW_DIR_LEN) * OVERVIEW_DISTANCE_KM,
} as const;

/** Fixed on-screen size of a ship glyph, in CSS pixels. The hull is not scaled up to this. */
export const SHIP_GLYPH_PX = 7;

/** Show the real hull once it covers this many CSS pixels. */
export const SHIP_MODEL_SHOW_PX = 14;

/** Hide the hull again only after it shrinks below this, so the swap does not flicker. */
export const SHIP_MODEL_HIDE_PX = 9;

/**
 * World-unit height of the perspective view at `distance`.
 * It grows with distance and with the field of view. OrbitControls leaves
 * zoom at 1 and moves the camera instead.
 */
export function visibleHeight(distance: number, fovDeg: number): number {
  const vFov = (fovDeg * Math.PI) / 180;
  return 2 * Math.tan(vFov / 2) * Math.max(distance, 1e-6);
}

/**
 * World length that covers `cssPixels` at `distance`.
 * Passing the live camera distance holds a pixel size still as the camera dollies.
 */
export function worldLengthForPixels(distance: number, fovDeg: number, cssHeight: number, cssPixels: number): number {
  return (visibleHeight(distance, fovDeg) * cssPixels) / Math.max(cssHeight, 1);
}

/** CSS pixels a world length covers at `distance`, when the segment is broadside. */
export function pixelsForWorldLength(worldLength: number, distance: number, fovDeg: number, cssHeight: number): number {
  const height = Math.max(cssHeight, 1);
  return (worldLength / visibleHeight(distance, fovDeg)) * height;
}

/**
 * True when the hull mesh should be drawn.
 * `showing` is the previous frame, so the threshold has a little hysteresis.
 */
export function shipModelVisible(showing: boolean, hullPx: number): boolean {
  if (showing) return hullPx >= SHIP_MODEL_HIDE_PX;
  return hullPx >= SHIP_MODEL_SHOW_PX;
}

/**
 * Catalog radius in kilometers. Dwarfs, asteroids, and stations are not enlarged.
 * A body smaller than a few pixels is drawn with a marker instead.
 */
export function shownBodyRadius(body: BodyDef): number {
  return body.radiusKm;
}
