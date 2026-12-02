import { displayColor, hashString, hullParams, variantKey } from "./shipShape.ts";

/**
 * Pure framing, turntable, and cache identity for the Ships panel thumbnails.
 * The shared renderer in shipPreview.ts is the only WebGL user of these.
 *
 * A framed hull is centered and about one unit long on X. Measured across
 * hauler, tanker, and tug variants, the bounding sphere stays under 0.62.
 */

/** Covers the largest measured hull sphere, plus the engine glow. */
export const HULL_FRAME_RADIUS = 0.66;

/** Vertical field of view for the square thumbnail camera. */
export const FRAME_FOV_DEG = 28;

/** Extra distance so the sphere does not kiss the frame. */
export const FRAME_MARGIN = 1.16;

/** Radians above the deck. High enough to read pods and tanks. */
export const FRAME_ELEVATION = 0.56;

/** Radians off the nose, toward the flank. A three-quarter view. */
export const FRAME_AZIMUTH = 0.78;

/** One gentle turn of the turntable. */
export const SHIP_PREVIEW_TURN_MS = 18_000;

/** Offscreen buffer. CSS scales it down onto the row. */
export const SHIP_PREVIEW_RENDER = 192;

const ID_SPREAD = 0.22;
const INDEX_STEP = 0.04;
const INDEX_SLOTS = 6;

export interface ShipPreviewFrame {
  fovDeg: number;
  position: readonly [number, number, number];
  target: readonly [number, number, number];
}

export interface PreviewAppearance {
  /** Hull variant. Geometry can be shared across liveries. */
  variant: string;
  /** Owner color, normalized. Materials can be shared across hulls. */
  color: string;
  /** Variant plus livery. Two ships with the same key look the same. */
  key: string;
}

/** Distance that keeps a sphere inside a square perspective view. */
export function frameDistance(radius: number, fovDeg: number, margin = FRAME_MARGIN): number {
  const half = (fovDeg * Math.PI) / 360;
  return (radius / Math.sin(half)) * margin;
}

/** Elevated three-quarter camera for a unit hull at the origin. +X is the nose. */
export function shipPreviewFrame(radius = HULL_FRAME_RADIUS): ShipPreviewFrame {
  const distance = frameDistance(radius, FRAME_FOV_DEG, FRAME_MARGIN);
  const horiz = Math.cos(FRAME_ELEVATION) * distance;
  return {
    fovDeg: FRAME_FOV_DEG,
    position: [Math.cos(FRAME_AZIMUTH) * horiz, Math.sin(FRAME_ELEVATION) * distance, Math.sin(FRAME_AZIMUTH) * horiz],
    target: [0, 0, 0],
  };
}

/** True when the sphere around the target fits in the square view. */
export function frameContainsSphere(frame: ShipPreviewFrame, radius: number): boolean {
  const dx = frame.position[0] - frame.target[0];
  const dy = frame.position[1] - frame.target[1];
  const dz = frame.position[2] - frame.target[2];
  const dist = Math.hypot(dx, dy, dz);
  const half = (frame.fovDeg * Math.PI) / 360;
  return dist * Math.sin(half) + 1e-9 >= radius;
}

/** Small starting offset so neighboring rows are not locked to one angle. */
export function previewPhaseRadians(shipId: string, index: number): number {
  const unit = (hashString(`${shipId}|preview`) % 1000) / 1000;
  const slot = ((index % INDEX_SLOTS) + INDEX_SLOTS) % INDEX_SLOTS;
  return unit * ID_SPREAD + slot * INDEX_STEP;
}

/**
 * Turntable yaw. Reduced motion keeps the staggered three-quarter pose and
 * ignores the clock. Otherwise yaw advances one turn per SHIP_PREVIEW_TURN_MS.
 */
export function previewYawRadians(shipId: string, index: number, nowMs: number, reducedMotion: boolean): number {
  const phase = previewPhaseRadians(shipId, index);
  if (reducedMotion || !Number.isFinite(nowMs)) return phase;
  return phase + (nowMs / SHIP_PREVIEW_TURN_MS) * Math.PI * 2;
}

/** Cache identity for one hull shape in one corporation color. */
export function previewAppearance(shipId: string, shipClass: string | undefined, color: string | null | undefined): PreviewAppearance {
  const variant = variantKey(hullParams(shipId, shipClass));
  const livery = displayColor(color);
  return { variant, color: livery, key: `${variant}|${livery}` };
}
