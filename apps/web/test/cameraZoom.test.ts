import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MAX_NOTCHES_PER_EVENT,
  WHEEL_NOTCH_PX,
  ZOOM_NOTCH_FACTOR,
  attachExponentialZoom,
  normalizedWheelDelta,
  orbitZoomScale,
  wheelNotches,
  zoomDistance,
  zoomDistanceFactor,
} from "../src/cameraZoom.ts";
import { shipFrameDistance, shipMinDistance } from "../src/focusCamera.ts";
import { hullLengthKm } from "../src/shipShape.ts";
import { CAMERA_MAX_DISTANCE } from "../src/stars.ts";

/** Wheel notches to travel from `from` to `to`, stopping on the limits. */
function notchesBetween(from: number, to: number, min: number, max: number): number {
  const outward = to > from;
  let distance = from;
  let count = 0;
  while (count < 500) {
    const done = outward ? distance >= to * (1 - 1e-12) : distance <= to * (1 + 1e-12);
    if (done) return count;
    const next = zoomDistance(distance, outward ? WHEEL_NOTCH_PX : -WHEEL_NOTCH_PX, min, max);
    assert.ok(next <= max && next >= min);
    assert.ok(outward ? next >= distance : next <= distance);
    if (next === distance) return count;
    distance = next;
    count += 1;
  }
  return count;
}

test("one notch multiplies distance, and the reverse notch divides it back", () => {
  assert.equal(zoomDistanceFactor(0), 1);
  assert.equal(zoomDistance(25, 0, 1, 100), 25);
  assert.equal(zoomDistance(25, Number.NaN, 1, 100), 25);

  const factor = zoomDistanceFactor(WHEEL_NOTCH_PX);
  assert.ok(Math.abs(factor - ZOOM_NOTCH_FACTOR) < 1e-12);
  const back = zoomDistanceFactor(-WHEEL_NOTCH_PX);
  assert.ok(Math.abs(factor * back - 1) < 1e-12);

  const radius = 40;
  const out = zoomDistance(radius, WHEEL_NOTCH_PX, 1e-6, 1e12);
  const twice = zoomDistance(out, WHEEL_NOTCH_PX, 1e-6, 1e12);
  assert.ok(Math.abs(out / radius - ZOOM_NOTCH_FACTOR) < 1e-12);
  assert.ok(Math.abs(twice / out - out / radius) < 1e-12);

  let round = radius;
  for (let i = 0; i < 8; i++) round = zoomDistance(round, WHEEL_NOTCH_PX, 1e-9, 1e15);
  for (let i = 0; i < 8; i++) round = zoomDistance(round, -WHEEL_NOTCH_PX, 1e-9, 1e15);
  assert.ok(Math.abs(round - radius) / radius < 1e-9);
});

test("OrbitControls dolly scale matches the distance factor", () => {
  const radius = 40;
  const outScale = orbitZoomScale(WHEEL_NOTCH_PX);
  const inScale = orbitZoomScale(-WHEEL_NOTCH_PX);
  assert.ok(outScale < 1 && outScale > 0);
  assert.ok(Math.abs(outScale - inScale) < 1e-12);
  assert.equal(orbitZoomScale(0), 1);
  // dollyOut divides by the scale, dollyIn multiplies by it, then the radius is clamped.
  const zoomedOut = radius / outScale;
  const zoomedIn = radius * inScale;
  assert.ok(Math.abs(zoomedOut / radius - ZOOM_NOTCH_FACTOR) < 1e-12);
  assert.ok(Math.abs(radius / zoomedIn - ZOOM_NOTCH_FACTOR) < 1e-12);
  assert.ok(Math.abs(zoomedOut - zoomDistance(radius, WHEEL_NOTCH_PX, 1e-6, 1e12)) < 1e-6);
  assert.ok(Math.abs(zoomedIn - zoomDistance(radius, -WHEEL_NOTCH_PX, 1e-6, 1e12)) < 1e-6);
});

test("trackpad pixels are a fraction of a notch and a spike is capped", () => {
  assert.ok(Math.abs(wheelNotches(10) - 0.1) < 1e-12);
  assert.ok(Math.abs(wheelNotches(WHEEL_NOTCH_PX) - 1) < 1e-12);
  const tap = zoomDistanceFactor(10);
  assert.ok(Math.abs(Math.log(tap) / Math.log(ZOOM_NOTCH_FACTOR) - 0.1) < 1e-12);
  assert.ok(tap < 1.1, "a 10px trackpad event is not a full notch");

  let stepped = 20;
  for (let i = 0; i < 10; i++) stepped = zoomDistance(stepped, 10, 1e-9, 1e18);
  const oneNotch = 20 * ZOOM_NOTCH_FACTOR;
  assert.ok(Math.abs(stepped / oneNotch - 1) < 1e-9);
  assert.ok(stepped < 20 * ZOOM_NOTCH_FACTOR ** 2);

  assert.equal(wheelNotches(100_000), MAX_NOTCHES_PER_EVENT);
  assert.equal(wheelNotches(-100_000), -MAX_NOTCHES_PER_EVENT);
  const spiked = zoomDistanceFactor(100_000);
  assert.ok(Math.abs(spiked - ZOOM_NOTCH_FACTOR ** MAX_NOTCHES_PER_EVENT) < 1e-9);

  // Three Firefox lines, or one page, match one Chrome notch.
  assert.ok(Math.abs(zoomDistanceFactor(3, 1) - ZOOM_NOTCH_FACTOR) < 1e-9);
  assert.ok(Math.abs(zoomDistanceFactor(1, 2) - ZOOM_NOTCH_FACTOR) < 1e-9);

  const pinch = normalizedWheelDelta({ deltaY: 12, deltaMode: 0, ctrlKey: true, clientX: 4, clientY: 9 });
  const scroll = normalizedWheelDelta({ deltaY: 12, deltaMode: 0, ctrlKey: false, clientX: 4, clientY: 9 });
  assert.deepEqual(pinch, scroll);
  assert.equal(pinch.deltaY, 12);
});

test("a step stops on the limit and another step in that direction stays there", () => {
  const min = 10;
  const max = 1000;
  const almostOut = (max / ZOOM_NOTCH_FACTOR) * 1.2;
  assert.equal(zoomDistance(almostOut, WHEEL_NOTCH_PX, min, max), max);
  assert.equal(zoomDistance(max, WHEEL_NOTCH_PX, min, max), max);
  const almostIn = min * ZOOM_NOTCH_FACTOR * 0.8;
  assert.equal(zoomDistance(almostIn, -WHEEL_NOTCH_PX, min, max), min);
  assert.equal(zoomDistance(min, -WHEEL_NOTCH_PX, min, max), min);
});

test("a skiff close-up reaches the system limit in 30 to 50 notches", () => {
  const hull = hullLengthKm("skiff");
  const min = shipMinDistance(hull, 0);
  const frame = shipFrameDistance(hull);
  const max = CAMERA_MAX_DISTANCE;
  assert.ok(min < frame);
  assert.ok(frame < max);

  const fromFrame = notchesBetween(frame, max, min, max);
  const fromMin = notchesBetween(min, max, min, max);
  assert.ok(fromFrame >= 30 && fromFrame <= 50, `frame to system took ${fromFrame} notches`);
  assert.ok(fromMin >= fromFrame && fromMin <= 50, `hull limit to system took ${fromMin} notches`);
  assert.equal(zoomDistance(max, WHEEL_NOTCH_PX, min, max), max);

  const inward = notchesBetween(frame, min, min, max);
  assert.ok(inward > 0 && inward < 10, `frame to hull took ${inward} notches`);
});

test("the controls hooks use the exponential scale and do not boost pinch", () => {
  const controls: {
    _getZoomScale: (delta: number) => number;
    _customWheelEvent: (event: { deltaY: number; deltaMode?: number; clientX?: number; clientY?: number; ctrlKey?: boolean }) => {
      clientX: number;
      clientY: number;
      deltaY: number;
    };
  } = {
    _getZoomScale: () => 0.95,
    _customWheelEvent: (event) => ({ clientX: event.clientX ?? 0, clientY: event.clientY ?? 0, deltaY: event.deltaY * 10 }),
  };
  attachExponentialZoom(controls);
  assert.ok(Math.abs(1 / controls._getZoomScale(WHEEL_NOTCH_PX) - ZOOM_NOTCH_FACTOR) < 1e-12);
  const pinch = controls._customWheelEvent({ deltaY: 30, deltaMode: 0, ctrlKey: true, clientX: 4, clientY: 5 });
  assert.equal(pinch.deltaY, 30);
  assert.equal(pinch.clientX, 4);
  assert.equal(pinch.clientY, 5);
  const lines = controls._customWheelEvent({ deltaY: 3, deltaMode: 1, clientX: 0, clientY: 0 });
  assert.ok(Math.abs(lines.deltaY - WHEEL_NOTCH_PX) < 1e-9);
});
