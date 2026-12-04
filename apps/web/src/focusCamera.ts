import { SYSTEM_VIEW_FOV_DEG, worldLengthForPixels } from "./screenScale.ts";

/**
 * Camera framing for a selection on the one solar map.
 * Distances are display units. The map itself does not change.
 */

/** Camera distance as a multiple of the focused body's displayed radius. */
export const FOCUS_DISTANCE_FACTOR = 8;

/** Dolly stops this multiple of the displayed radius from the center. */
export const FOCUS_SURFACE_FACTOR = 1.22;

/**
 * Stations and other specks still open on a neighborhood.
 * A microscopic dolly would put the near plane inside the mesh.
 */
export const FOCUS_DISTANCE_FLOOR = 1.45;

/** Overview dolly limit, unchanged from the unfocused system view. */
export const OVERVIEW_MIN_DISTANCE = 0.35;

/** How long a focus flight takes, milliseconds. */
export const FOCUS_ANIMATION_MS = 900;

/** Marker disc is at least this many CSS pixels once the camera is in range. */
export const MIN_MARKER_PX = 11;

/** A moon or station marker appears once the camera is at least this close. */
export const MARKER_REVEAL_FLOOR = 28;

export function smoothstep(t: number): number {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
}

export interface Sphere {
  x: number;
  y: number;
  z: number;
  radius: number;
}

/**
 * Smallest orbit radius around `target` that stays outside every sphere
 * containing the target.
 *
 * A moon's display position sits inside its parent's exaggerated disk. An
 * orbit shorter than parentRadius + separation still has angles inside that
 * disk, so the dolly stop has to be at least that sum.
 * Returns 0 when nothing contains the target.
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

/** Where the camera rests after flying to a body. Far enough to see the neighborhood. */
export function focusFrameDistance(shownRadius: number, enclosedRadius: number): number {
  const radius = Math.max(shownRadius, 0);
  const proportional = radius * FOCUS_DISTANCE_FACTOR;
  const outside = enclosedRadius > 0 ? enclosedRadius * 2.5 : 0;
  return Math.max(proportional, outside, FOCUS_DISTANCE_FLOOR);
}

/** Closest dolly. Outside the focused mesh, and outside any body that contains it. */
export function focusMinDistance(shownRadius: number, enclosedRadius: number): number {
  const radius = Math.max(shownRadius, 0);
  const surface = radius * FOCUS_SURFACE_FACTOR;
  const outside = enclosedRadius > 0 ? enclosedRadius + Math.max(radius * 0.05, 0.02) : 0;
  return Math.max(surface, outside, 0.05);
}

export function shipFrameDistance(hullLength: number, enclosedRadius: number): number {
  return Math.max(Math.max(hullLength, 0) * 7, enclosedRadius > 0 ? enclosedRadius * 2.5 : 0, 3.2);
}

export function shipMinDistance(hullLength: number, enclosedRadius: number): number {
  const hull = Math.max(hullLength, 0) * 0.9;
  const outside = enclosedRadius > 0 ? enclosedRadius + 0.02 : 0;
  return Math.max(hull, outside, 0.15);
}

/** Show a moon or station once the camera is this close to it. The overview sits farther out. */
export function markerRevealDistance(parentRadius: number): number {
  return Math.max(MARKER_REVEAL_FLOOR, Math.max(parentRadius, 0) * 10);
}

/** World diameter of a marker: the true size, or a pixel floor when that would vanish. */
export function markerWorldDiameter(distance: number, cssHeight: number, trueDiameter: number): number {
  const floor = worldLengthForPixels(Math.max(distance, 0.05), SYSTEM_VIEW_FOV_DEG, cssHeight, MIN_MARKER_PX);
  return Math.max(Math.max(trueDiameter, 0), floor);
}

/**
 * Click radius in display units.
 * Far away, a body keeps a modest target so the overview stays clickable.
 * Up close, the target shrinks to the mesh so it does not cover a neighbor.
 */
export function pickRadiusFor(shown: number, distance: number, cssHeight: number): number {
  const pixelRadius = worldLengthForPixels(Math.max(distance, 0.05), SYSTEM_VIEW_FOV_DEG, cssHeight, 18) * 0.5;
  return Math.max(Math.max(shown, 0), Math.min(pixelRadius, 0.72));
}

/**
 * Clip planes for the solar scene. The star shell is a separate pass and is
 * not included here. `surfaceGap` is the distance from the lens to the nearest
 * displayed surface; the near plane stays inside that gap.
 */
export function worldClipPlanes(distance: number, originDistance: number, surfaceGap: number): { near: number; far: number } {
  const far = Math.max(480, originDistance + 480);
  const gap = Math.max(surfaceGap, 0.008);
  const near = Math.min(gap * 0.35, Math.max(0.002, Math.max(distance, 0) * 0.01));
  const raised = Math.max(near, far / 50_000);
  return { near: Math.min(raised, gap * 0.45), far };
}

/**
 * Move a label that would sit on its parent out to the limb.
 * `body` and `parent` are CSS pixels. Returns the label's CSS position.
 */
export function labelBesideParent(opts: {
  bodyX: number;
  bodyY: number;
  parentX: number;
  parentY: number;
  parentRadiusPx: number;
  gapPx: number;
}): { x: number; y: number } {
  let dx = opts.bodyX - opts.parentX;
  let dy = opts.bodyY - opts.parentY;
  const length = Math.hypot(dx, dy);
  if (length < 0.5) {
    dx = 0.72;
    dy = -0.7;
  } else {
    dx /= length;
    dy /= length;
  }
  const desired = Math.max(opts.parentRadiusPx, 0) + Math.max(opts.gapPx, 0);
  if (length >= desired) return { x: opts.bodyX, y: opts.bodyY };
  return { x: opts.parentX + dx * desired, y: opts.parentY + dy * desired };
}
