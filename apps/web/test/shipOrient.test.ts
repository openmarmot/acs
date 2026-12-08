import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three";
import { shipHullQuaternion } from "../src/shipOrient.ts";

/** Angle of the relative rotation, in radians. 0 means the same attitude. */
function rotationAngle(a: THREE.Quaternion, b: THREE.Quaternion): number {
  const dot = Math.min(1, Math.abs(a.dot(b)));
  return 2 * Math.acos(dot);
}

/**
 * The old camera-facing roll: the flank perpendicular to the nose is turned
 * toward the camera. Kept here so the test can show that orbit still demands
 * a different attitude, and the hull no longer follows it.
 */
function cameraFacingQuaternion(heading: THREE.Vector3, fromShipToCamera: THREE.Vector3): THREE.Quaternion {
  const nose = heading.clone();
  if (nose.lengthSq() < 1e-10) nose.set(1, 0, 0);
  else nose.normalize();
  const flank = fromShipToCamera.clone();
  flank.addScaledVector(nose, -flank.dot(nose));
  if (flank.lengthSq() < 1e-8) flank.set(0, 0, 1);
  else flank.normalize();
  const up = new THREE.Vector3().crossVectors(flank, nose).normalize();
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(nose, up, flank));
}

function expectRigid(q: THREE.Quaternion, heading: THREE.Vector3): void {
  assert.ok(Math.abs(q.length() - 1) < 1e-8);
  assert.ok(Number.isFinite(q.x + q.y + q.z + q.w));
  const nose = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
  const localUp = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
  const localRight = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
  const expected = heading.lengthSq() < 1e-10 ? new THREE.Vector3(1, 0, 0) : heading.clone().normalize();
  assert.ok(nose.distanceTo(expected) < 1e-6, `nose ${nose.toArray()} heading ${expected.toArray()}`);
  assert.ok(Math.abs(nose.dot(localUp)) < 1e-6);
  assert.ok(Math.abs(nose.dot(localRight)) < 1e-6);
  assert.ok(Math.abs(localUp.dot(localRight)) < 1e-6);
  assert.ok(Math.abs(new THREE.Matrix4().makeRotationFromQuaternion(q).determinant() - 1) < 1e-6);
}

test("orbiting the camera does not change the hull quaternion", () => {
  const heading = new THREE.Vector3(1, 0.15, -0.4);
  const ship = new THREE.Vector3(20, -5, 8);
  const fixed = shipHullQuaternion(heading);
  let cameraRollDiverged = false;
  for (let i = 0; i < 16; i++) {
    const angle = (i / 16) * Math.PI * 2;
    const camera = new THREE.Vector3(ship.x + Math.cos(angle) * 40, ship.y + Math.sin(angle) * 22, ship.z + Math.sin(angle) * 40);
    const again = shipHullQuaternion(heading);
    assert.ok(rotationAngle(fixed, again) < 1e-8, `roll changed on orbit step ${i}`);
    const facing = cameraFacingQuaternion(heading, camera.clone().sub(ship));
    if (rotationAngle(fixed, facing) > 0.4) cameraRollDiverged = true;
    expectRigid(again, heading);
  }
  assert.ok(cameraRollDiverged, "a camera orbit would have rolled a camera-facing hull");
});

test("opposite camera positions keep one roll, where a camera-facing hull would flip", () => {
  const heading = new THREE.Vector3(1, 0, 0);
  const port = shipHullQuaternion(heading);
  const starboard = shipHullQuaternion(heading);
  assert.ok(rotationAngle(port, starboard) < 1e-8);
  const fromPort = new THREE.Vector3(0, 2, 40);
  const fromStarboard = new THREE.Vector3(0, 2, -40);
  const facingPort = cameraFacingQuaternion(heading, fromPort);
  const facingStarboard = cameraFacingQuaternion(heading, fromStarboard);
  assert.ok(rotationAngle(facingPort, facingStarboard) > Math.PI * 0.9);
  assert.ok(rotationAngle(port, facingStarboard) > Math.PI * 0.9);
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(port);
  assert.ok(up.dot(new THREE.Vector3(0, 1, 0)) > 0.99);
});

test("a heading parallel to scene up still yields a rigid basis", () => {
  for (const heading of [new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, -4, 0)]) {
    const q = shipHullQuaternion(heading);
    expectRigid(q, heading);
    const localUp = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
    assert.ok(localUp.dot(new THREE.Vector3(0, 0, 1)) > 0.99, "fallback roll is scene +Z");
  }
});

test("a zero heading points the nose along +X", () => {
  const q = shipHullQuaternion(new THREE.Vector3(0, 0, 0));
  expectRigid(q, new THREE.Vector3(0, 0, 0));
});
