import { viewBodyRadius, type BodyDef, type ViewFocus } from "@acs/astro";

/**
 * How big a system-view hull is, and how a zoom changes that size.
 *
 * OrbitControls zooms a perspective camera by dollying it. The field of view
 * stays 50°. There is no level-of-detail step. A body's mesh keeps one world
 * radius, so it covers half as many pixels when the camera is twice as far.
 *
 * A system-view hull is Earth's diameter in that same view. The length does
 * not read the live camera distance, so a zoom shrinks the hull at the same
 * rate as a planet. The owner reticle scales with that hull. Its longer
 * on-screen axis has a floor, and only that floor uses camera distance.
 */

/** Field of view of the observer camera, in degrees. Zoom does not change it. */
export const SYSTEM_VIEW_FOV_DEG = 50;

/** Where the system view places the camera: `(0, 48, 110)`, looking at the Sun. */
export const SYSTEM_VIEW_CAMERA = { x: 0, y: 48, z: 110 } as const;

/**
 * Longer on-screen axis of a system-view reticle, in CSS pixels.
 * The hull itself is not raised to meet this.
 */
export const MIN_RETICLE_PX = 11;

const SYSTEM_FOCUS: ViewFocus = { level: "system" };

/**
 * World-unit height of the perspective view at `distance`.
 * It grows with distance and with the field of view. It does not read a zoom
 * property. OrbitControls leaves that at 1 and moves the camera instead.
 */
export function visibleHeight(distance: number, fovDeg: number): number {
  const vFov = (fovDeg * Math.PI) / 180;
  return 2 * Math.tan(vFov / 2) * Math.max(distance, 0.05);
}

/**
 * World length that covers `cssPixels` at `distance`.
 * Passing the live camera distance holds a pixel size still as the camera
 * dollies. The hull does not use this. The reticle floor does.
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
 * World length of every system-view hull.
 * Earth's diameter in the system view. Independent of the camera.
 */
export function systemHullWorldLength(): number {
  return 2 * viewBodyRadius("earth", SYSTEM_FOCUS);
}

/**
 * Local scale applied on top of the hull so the reticle's longer on-screen
 * axis is at least `MIN_RETICLE_PX`.
 *
 * `spanX` is the unit reticle's corner-to-corner length, `spanY` its height.
 * `sine` is the sine of the angle between the hull axis and the view ray:
 * 1 when the length is fully broadside. The height axis faces the camera.
 * The result is at least 1, so a close view lets the bracket grow with the hull.
 */
export function reticleFloorScale(opts: {
  hull: number;
  distance: number;
  fovDeg: number;
  cssHeight: number;
  spanX: number;
  spanY: number;
  sine: number;
}): number {
  if (!(opts.hull > 0)) return 1;
  const sine = Math.min(1, Math.max(0, opts.sine));
  const xPx = pixelsForWorldLength(opts.hull * opts.spanX * sine, opts.distance, opts.fovDeg, opts.cssHeight);
  const yPx = pixelsForWorldLength(opts.hull * opts.spanY, opts.distance, opts.fovDeg, opts.cssHeight);
  const visible = Math.max(xPx, yPx, 0.01);
  return Math.max(1, MIN_RETICLE_PX / visible);
}

/**
 * Display radius of a body.
 * Planets, the Sun, and moons already use a fixed radius from `viewBodyRadius`.
 * Dwarf planets and asteroids used to raise that radius with camera distance,
 * up to 3/4 of Mercury, so a close zoom-out held them at about 3.2px. That is
 * the same compensation as the old hull. They now keep that Mercury cap as a
 * fixed exaggeration, still smaller than Mercury, and the camera scales them
 * with everything else. Planet and moon focuses are unchanged.
 */
/**
 * A station's catalog radius is a habitat a few kilometers across. In the
 * Earth view that would be a point. This floor keeps the station readable
 * beside the Moon. A focused station is already magnified past the floor.
 */
const STATION_LOCAL_FLOOR = 0.5;

export function shownBodyRadius(body: BodyDef, focus: ViewFocus): number {
  const real = viewBodyRadius(body.id, focus);
  if (body.kind === "station" && focus.level !== "system") return Math.max(real, STATION_LOCAL_FLOOR);
  if (focus.level !== "system" || (body.kind !== "dwarf" && body.kind !== "asteroid")) return real;
  const cap = viewBodyRadius("mercury", focus) * 0.75;
  return Math.max(real, cap);
}
