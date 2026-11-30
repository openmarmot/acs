import { viewBodyRadius, type BodyDef, type ViewFocus } from "@acs/astro";

/**
 * How big a system-view hull is, and how a zoom changes that size.
 *
 * OrbitControls zooms a perspective camera by dollying it. The field of view
 * stays 50°. There is no level-of-detail step. A body's mesh keeps one world
 * radius, so it covers half as many pixels when the camera is twice as far.
 *
 * The old hull scale did the opposite of that. Each frame it asked how long
 * a 38px segment is at the ship's current distance, and set the mesh to that
 * length. The length grew in proportion to distance, so the hull stayed 38px
 * while planets shrank. Against those planets the ship looked bigger.
 *
 * The length below is that same 38px hull, measured once at the default
 * system camera. It still depends on the viewport and the field of view, so
 * the default framing keeps a readable ship on a short or a tall window. It
 * does not depend on the live camera distance, so a zoom shrinks the hull at
 * the same rate as a planet. The hull stays far larger than a real ship.
 */

/** CSS pixels a system-view hull covers at the default camera. */
export const SYSTEM_HULL_PX = 38;

/** Field of view of the observer camera, in degrees. Zoom does not change it. */
export const SYSTEM_VIEW_FOV_DEG = 50;

/**
 * Where the system view places the camera: `(0, 48, 110)`, looking at the Sun.
 * `scene.ts` frames the system with this offset. Its length is the distance
 * at which a hull is `SYSTEM_HULL_PX` tall.
 */
export const SYSTEM_VIEW_CAMERA = { x: 0, y: 48, z: 110 } as const;

export const SYSTEM_VIEW_REFERENCE_DISTANCE = Math.hypot(
  SYSTEM_VIEW_CAMERA.x,
  SYSTEM_VIEW_CAMERA.y,
  SYSTEM_VIEW_CAMERA.z,
);

/**
 * World-unit height of the perspective view at `distance`.
 * This is the old ship scale's only use of the camera: it grows with distance,
 * and it also grows if the field of view widens. It does not read a zoom
 * property. OrbitControls leaves that at 1 and moves the camera instead.
 */
export function visibleHeight(distance: number, fovDeg: number): number {
  const vFov = (fovDeg * Math.PI) / 180;
  return 2 * Math.tan(vFov / 2) * Math.max(distance, 0.05);
}

/**
 * World length that covers `cssPixels` at `distance`.
 * This is the old system-view hull scale. Pass the live camera distance and
 * the hull grows as you zoom out, which holds its pixel size still.
 */
export function worldLengthForPixels(distance: number, fovDeg: number, cssHeight: number, cssPixels: number): number {
  return (visibleHeight(distance, fovDeg) * cssPixels) / Math.max(cssHeight, 1);
}

/** CSS pixels a world length covers at `distance`. */
export function pixelsForWorldLength(worldLength: number, distance: number, fovDeg: number, cssHeight: number): number {
  const height = Math.max(cssHeight, 1);
  return (worldLength / visibleHeight(distance, fovDeg)) * height;
}

/**
 * World length of a system-view hull.
 * Equal to the old 38px scale at the default camera, and independent of
 * wherever the camera has dollied since.
 */
export function systemHullWorldLength(fovDeg: number, cssHeight: number): number {
  return worldLengthForPixels(SYSTEM_VIEW_REFERENCE_DISTANCE, fovDeg, cssHeight, SYSTEM_HULL_PX);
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
export function shownBodyRadius(body: BodyDef, focus: ViewFocus): number {
  const real = viewBodyRadius(body.id, focus);
  if (focus.level !== "system" || (body.kind !== "dwarf" && body.kind !== "asteroid")) return real;
  const cap = viewBodyRadius("mercury", focus) * 0.75;
  return Math.max(real, cap);
}
