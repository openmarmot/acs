import { AU_KM, getBody } from "@acs/astro";
import { SYSTEM_VIEW_FOV_DEG, pixelsForWorldLength, worldLengthForPixels } from "./screenScale.ts";

/**
 * Camera framing for a selection on the true-scale solar map.
 * Distances are kilometers. The map itself does not change when the selection does.
 */

/** Camera distance as a multiple of the focused body's real radius, when it has no satellites to show. */
export const FOCUS_DISTANCE_FACTOR = 8;

/** Dolly stops this multiple of the real radius from the center, just outside the surface. */
export const FOCUS_SURFACE_FACTOR = 1.22;

/** Overview dolly limit: just outside the photosphere, so the Sun stays a body you can approach. */
export const OVERVIEW_MIN_DISTANCE = getBody("sun").radiusKm * FOCUS_SURFACE_FACTOR;

/** How long a focus flight takes, milliseconds. */
export const FOCUS_ANIMATION_MS = 900;

/** Marker disc diameter in CSS pixels. Bodies smaller than a few pixels use this instead of the mesh. */
export const MIN_MARKER_PX = 8;

/**
 * Once the real diameter covers this many CSS pixels, the marker is gone and the mesh is the body.
 * Matches the end of `markerAlpha`.
 */
export const MARKER_MESH_PX = 8;

/** Extra pixels past a parent's on-screen radius before a child label may be fully visible. */
export const LABEL_PARENT_PAD_PX = 22;

/** Width of the fade from a hidden child label to a fully visible one, CSS pixels. */
export const LABEL_FADE_PX = 16;

/**
 * Slack on a satellite's current separation so the framed view still holds
 * the child through the eccentric part of the orbit.
 */
export const SATELLITE_SPAN_MARGIN = 1.08;

/** Share of the vertical half-angle the outermost satellite is allowed to occupy. */
export const SATELLITE_FOV_FILL = 0.78;

export function smoothstep(t: number): number {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
}

export interface OrbitPoint {
  x: number;
  y: number;
  z: number;
}

/**
 * Carry the camera with a moving orbit pivot.
 * The offset from rotating or zooming is unchanged, so the selection stays
 * centered. Call this on the live position every frame, including while the
 * pointer is dragging.
 */
export function followOrbitTarget(camera: OrbitPoint, target: OrbitPoint, look: OrbitPoint): void {
  const dx = look.x - target.x;
  const dy = look.y - target.y;
  const dz = look.z - target.z;
  target.x = look.x;
  target.y = look.y;
  target.z = look.z;
  camera.x += dx;
  camera.y += dy;
  camera.z += dz;
}

/**
 * Pin the orbit pivot to the selection this frame.
 * Rotating and zooming are not a release. A focus flight still owns the
 * camera, and a selection made mid-drag waits so that flight can play
 * when the pointer comes up.
 */
export function shouldPinOrbitTarget(state: { flying: boolean; deferredFlight: boolean; focused: boolean }): boolean {
  return state.focused && !state.flying && !state.deferredFlight;
}

export interface Sphere {
  x: number;
  y: number;
  z: number;
  radius: number;
}

/**
 * Smallest orbit radius around `target` that stays outside every sphere
 * containing the target. Returns 0 when nothing contains the target.
 * At true scale a moon is outside its planet, so this stays 0 for that pair.
 */
export function enclosedOrbitRadius(target: { x: number; y: number; z: number }, bodies: readonly Sphere[]): number {
  let need = 0;
  for (const body of bodies) {
    if (!(body.radius > 0)) continue;
    const distance = Math.hypot(target.x - body.x, target.y - body.y, target.z - body.z);
    if (distance < body.radius) need = Math.max(need, body.radius + distance);
  }
  return need;
}

/**
 * Where the camera rests after flying to a body.
 * A body with satellites frames the real satellite system. A body without
 * them opens at a few radii, close enough to read the surface.
 */
export function focusFrameDistance(radiusKm: number, farthestChildKm: number): number {
  const radius = Math.max(radiusKm, 0);
  const child = Math.max(farthestChildKm, 0) * SATELLITE_SPAN_MARGIN;
  const half = ((SYSTEM_VIEW_FOV_DEG * 0.5 * SATELLITE_FOV_FILL) * Math.PI) / 180;
  const childFrame = child > 0 ? child / Math.tan(half) : 0;
  const bodyFrame = Math.max(radius * FOCUS_DISTANCE_FACTOR, radius * FOCUS_SURFACE_FACTOR * 1.5);
  return Math.max(bodyFrame, childFrame);
}

/** Closest dolly. Just outside the focused surface, and outside any body that still contains the target. */
export function focusMinDistance(radiusKm: number, enclosedRadius: number): number {
  const radius = Math.max(radiusKm, 0);
  const surface = radius * FOCUS_SURFACE_FACTOR;
  const outside = enclosedRadius > 0 ? enclosedRadius + Math.max(radius * 0.05, 1e-3) : 0;
  return Math.max(surface, outside, 1e-4);
}

/** Where the camera rests on a ship: far enough that the real hull reads, in kilometers. */
export function shipFrameDistance(hullLengthKm: number): number {
  return Math.max(hullLengthKm, 1e-4) * 7;
}

/** Closest dolly on a ship. Just outside the hull, and outside a body that contains the ship. */
export function shipMinDistance(hullLengthKm: number, enclosedRadius: number): number {
  const hull = Math.max(hullLengthKm, 0) * 0.85;
  const outside = enclosedRadius > 0 ? enclosedRadius + Math.max(hull, 1e-3) : 0;
  return Math.max(hull, outside, 1e-4);
}

/**
 * Marker opacity from the body's true on-screen diameter.
 * Fully on below 3px, gone once the mesh itself covers `MARKER_MESH_PX`.
 */
export function markerAlpha(trueDiameterPx: number): number {
  const start = 3;
  const end = MARKER_MESH_PX;
  if (trueDiameterPx >= end) return 0;
  if (trueDiameterPx <= start) return 1;
  return (end - trueDiameterPx) / (end - start);
}

/**
 * Click radius in kilometers.
 * A resolved body is picked on its real surface. A speck keeps a marker-sized target.
 */
export function pickRadiusFor(shown: number, distance: number, cssHeight: number): number {
  const safeDistance = Math.max(distance, 1e-3);
  const shownRadius = Math.max(shown, 0);
  const diameterPx = pixelsForWorldLength(shownRadius * 2, safeDistance, SYSTEM_VIEW_FOV_DEG, cssHeight);
  if (diameterPx >= MARKER_MESH_PX) return shownRadius;
  const pad = worldLengthForPixels(safeDistance, SYSTEM_VIEW_FOV_DEG, cssHeight, MIN_MARKER_PX) * 0.5;
  return Math.max(shownRadius, pad);
}

/**
 * Opacity of a child label given its screen distance from the parent, in CSS pixels.
 * `parentSpanPx` is the parent's on-screen diameter (mesh or marker, whichever is larger).
 * The label is hidden while it would sit on the parent and fades in once it clears that disc.
 */
export function childLabelOpacity(separationPx: number, parentSpanPx: number): number {
  const limit = Math.max(parentSpanPx, 0) * 0.5 + LABEL_PARENT_PAD_PX;
  if (separationPx >= limit + LABEL_FADE_PX) return 1;
  if (separationPx <= limit) return 0;
  return (separationPx - limit) / LABEL_FADE_PX;
}

/**
 * Clip planes for the solar scene, in kilometers.
 * The star shell is a separate pass and is not included here. The renderer
 * uses a logarithmic depth buffer, so this near/far ratio is safe from a
 * ship hull out to the Kuiper belt. `surfaceGapKm` is the distance from the
 * lens to the nearest real surface; the near plane stays inside that gap.
 */
export function worldClipPlanes(distanceKm: number, surfaceGapKm: number): { near: number; far: number } {
  const far = 400 * AU_KM;
  const gap = Math.max(surfaceGapKm, 1e-4);
  let near = Math.min(Math.max(distanceKm, 0) * 1e-3, gap * 0.2);
  near = Math.max(near, 1e-5);
  if (!(near < gap)) near = gap * 0.2;
  if (!(near < far)) near = far * 1e-6;
  return { near, far };
}

/**
 * Kilometers relative to a camera origin.
 * Subtract in float64 before uploading positions. A float32 heliocentric
 * coordinate at tens of AU cannot hold a meter-scale offset.
 */
export function subtractOrigin(
  absolute: ArrayLike<number>,
  origin: { x: number; y: number; z: number },
  out: number[],
): void {
  out.length = 0;
  for (let i = 0; i < absolute.length; i += 3) {
    out.push(absolute[i] - origin.x, absolute[i + 1] - origin.y, absolute[i + 2] - origin.z);
  }
}
