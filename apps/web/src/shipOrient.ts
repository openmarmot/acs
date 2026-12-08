import * as THREE from "three";

/**
 * Scene up, which is ecliptic north after the view swaps ecliptic Y/Z into
 * Three.js. Hull roll is taken from this axis, never from the camera.
 */
const REFERENCE_UP = new THREE.Vector3(0, 1, 0);

/** Stand-in when the heading is parallel to the reference up. */
const FALLBACK_UP = new THREE.Vector3(0, 0, 1);

const nose = new THREE.Vector3();
const up = new THREE.Vector3();
const right = new THREE.Vector3();
const basis = new THREE.Matrix4();

/**
 * Point the hull's nose (+X) along `heading` and roll it about that axis so
 * local +Y follows the scene up projected onto the plane perpendicular to
 * the heading. The camera is not an input: orbiting it cannot roll the hull.
 *
 * A heading parallel to the scene up has no unique projection, so the roll
 * falls back to scene +Z. That keeps a rigid basis instead of a zero cross
 * product. A zero heading points the nose along +X.
 */
export function shipHullQuaternion(heading: THREE.Vector3, out = new THREE.Quaternion()): THREE.Quaternion {
  nose.copy(heading);
  if (nose.lengthSq() < 1e-10) nose.set(1, 0, 0);
  else nose.normalize();

  up.copy(REFERENCE_UP);
  up.addScaledVector(nose, -up.dot(nose));
  if (up.lengthSq() < 1e-8) {
    up.copy(FALLBACK_UP);
    up.addScaledVector(nose, -up.dot(nose));
    if (up.lengthSq() < 1e-8) up.set(0, 0, 1);
    else up.normalize();
  } else {
    up.normalize();
  }

  right.crossVectors(nose, up).normalize();
  basis.makeBasis(nose, up, right);
  return out.setFromRotationMatrix(basis);
}
