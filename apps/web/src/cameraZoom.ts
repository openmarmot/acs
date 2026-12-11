/**
 * Exponential dolly for the true-scale solar map.
 *
 * OrbitControls multiplies the camera's distance to its target, then clamps.
 * The stock step is `0.95` per 100 pixels of wheel delta (about 5% at
 * zoomSpeed 1). A skiff's framed close-up is ~0.15 km and the dolly limit
 * that fits Eris is 260 AU, a ratio near 2.5×10^11, so that 5% step takes
 * about 500 notches. A 10–15% step is still about 190–280.
 * `ZOOM_NOTCH_FACTOR` (1.85) crosses it in 43 notches from a skiff's framed
 * close-up, and in 47 from the closest dolly just outside that hull. The
 * fraction is the same at every distance.
 *
 * Wheel movement is measured in pixels. A Chrome mouse notch is 100 pixels
 * and one step. A trackpad event of a few pixels is that fraction of a step,
 * not a full notch. Pinch arrives as a wheel event with ctrlKey; it uses the
 * same pixel scale. OrbitControls multiplies those events by 10, which makes
 * a pinch hyper-sensitive once the step is this large, so that gain is not
 * applied. Rotate and pan damping are untouched: the dolly is still one
 * multiply inside `update`, then the existing min/max clamp, so a step that
 * would pass a limit stops on it.
 */

/** Distance multiplier for one standard wheel notch. */
export const ZOOM_NOTCH_FACTOR = 1.85;

/** Pixel `deltaY` that counts as one notch. A Chrome mouse-wheel tick is 100. */
export const WHEEL_NOTCH_PX = 100;

/**
 * Most notches one event may apply.
 * A mouse tick is 1. A single trackpad spike cannot cross the system.
 */
export const MAX_NOTCHES_PER_EVENT = 4;

/** Firefox reports lines. Three lines match one Chrome notch. */
const WHEEL_LINE_PX = WHEEL_NOTCH_PX / 3;

export interface WheelSample {
  deltaY: number;
  deltaMode?: number;
  clientX?: number;
  clientY?: number;
  /** Set on a trackpad pinch. It does not change the scale. */
  ctrlKey?: boolean;
}

/** `deltaY` converted to pixels. Pixel mode is unchanged. */
export function wheelDeltaPixels(deltaY: number, deltaMode = 0): number {
  if (!Number.isFinite(deltaY) || deltaY === 0) return 0;
  if (deltaMode === 1) return deltaY * WHEEL_LINE_PX;
  if (deltaMode === 2) return deltaY * WHEEL_NOTCH_PX;
  return deltaY;
}

/** Signed notches for one wheel event. Positive moves the camera out. */
export function wheelNotches(deltaY: number, deltaMode = 0): number {
  const pixels = wheelDeltaPixels(deltaY, deltaMode);
  if (!Number.isFinite(pixels) || pixels === 0) return 0;
  const notches = pixels / WHEEL_NOTCH_PX;
  if (notches > MAX_NOTCHES_PER_EVENT) return MAX_NOTCHES_PER_EVENT;
  if (notches < -MAX_NOTCHES_PER_EVENT) return -MAX_NOTCHES_PER_EVENT;
  return notches;
}

/** Factor applied to the camera-to-target distance. 1 leaves it unchanged. */
export function zoomDistanceFactor(deltaY: number, deltaMode = 0): number {
  const notches = wheelNotches(deltaY, deltaMode);
  if (notches === 0) return 1;
  return Math.pow(ZOOM_NOTCH_FACTOR, notches);
}

/**
 * Next dolly distance, in the same units as `distance`.
 * A step that would pass `min` or `max` lands on that limit and stays there.
 */
export function zoomDistance(distance: number, deltaY: number, min: number, max: number, deltaMode = 0): number {
  const next = distance * zoomDistanceFactor(deltaY, deltaMode);
  const lo = Math.min(min, max);
  const hi = Math.max(min, max);
  if (!Number.isFinite(next)) return deltaY > 0 ? hi : lo;
  return Math.min(hi, Math.max(lo, next));
}

/**
 * Value OrbitControls uses for `_scale` on dolly-in.
 * Dolly-out divides by the same value, so the radius moves by `zoomDistanceFactor`.
 * `pixelDelta` is already in pixels.
 */
export function orbitZoomScale(pixelDelta: number): number {
  const notches = wheelNotches(pixelDelta, 0);
  if (notches === 0) return 1;
  return Math.pow(ZOOM_NOTCH_FACTOR, -Math.abs(notches));
}

/**
 * Wheel payload after line/page conversion.
 * Pinch (`ctrlKey`) is not amplified.
 */
export function normalizedWheelDelta(event: WheelSample): { clientX: number; clientY: number; deltaY: number } {
  return {
    clientX: event.clientX ?? 0,
    clientY: event.clientY ?? 0,
    deltaY: wheelDeltaPixels(event.deltaY, event.deltaMode ?? 0),
  };
}

/**
 * Point OrbitControls' wheel and drag-dolly at the exponential step.
 * Touch pinch still follows the finger-spacing ratio at `zoomSpeed` 1.
 * Min and max distance stay on the controls and keep clamping each step.
 */
export function attachExponentialZoom(controls: object): void {
  const target = controls as {
    _getZoomScale: (delta: number) => number;
    _customWheelEvent: (event: WheelSample) => { clientX: number; clientY: number; deltaY: number };
  };
  target._getZoomScale = (delta) => orbitZoomScale(delta);
  target._customWheelEvent = (event) => normalizedWheelDelta(event);
}
