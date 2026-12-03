import { DEFAULT_EPOCH_S } from "@acs/astro";
import * as THREE from "three";

/**
 * Unit meshes for irregular asteroids.
 * The longest radius is 1, so a card preview and a focused view stay inside
 * the same frame as a sphere. Proportions follow published extents: Bennu is a
 * squat spinning top, Eros a 34.4 × 11.2 × 11.2 km shoe, Hektor a contact
 * binary about 403 × 201 km (lobes near 220 and 183 km).
 * A fixed yaw makes the 2026 start show the ridge, the long axis, and the waist.
 */

function fade(t: number): number {
  return t * t * (3 - 2 * t);
}

function hash(ix: number, iy: number, iz: number): number {
  const n = Math.sin(ix * 127.1 + iy * 311.7 + iz * 74.7) * 43758.5453;
  return n - Math.floor(n);
}

function noise(x: number, y: number, z: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const z0 = Math.floor(z);
  const tx = fade(x - x0);
  const ty = fade(y - y0);
  const tz = fade(z - z0);
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
  const n00 = lerp(hash(x0, y0, z0), hash(x0 + 1, y0, z0), tx);
  const n10 = lerp(hash(x0, y0 + 1, z0), hash(x0 + 1, y0 + 1, z0), tx);
  const n01 = lerp(hash(x0, y0, z0 + 1), hash(x0 + 1, y0, z0 + 1), tx);
  const n11 = lerp(hash(x0, y0 + 1, z0 + 1), hash(x0 + 1, y0 + 1, z0 + 1), tx);
  return lerp(lerp(n00, n10, ty), lerp(n01, n11, ty), tz);
}

function fbm(x: number, y: number, z: number): number {
  let value = 0;
  let amp = 0.5;
  let freq = 1;
  for (let i = 0; i < 5; i++) {
    value += amp * noise(x * freq, y * freq, z * freq);
    amp *= 0.5;
    freq *= 2;
  }
  return value;
}

function ellipsoid(x: number, y: number, z: number, a: number, b: number, c: number): number {
  return 1 / Math.hypot(x / a, y / b, z / c);
}

/** Far intersection of a unit ray with an ellipsoid centered at (cx, 0, 0). */
function lobeRadius(x: number, y: number, z: number, cx: number, a: number, b: number, c: number): number {
  const a2 = a * a;
  const b2 = b * b;
  const c2 = c * c;
  const quadA = (x * x) / a2 + (y * y) / b2 + (z * z) / c2;
  if (!(quadA > 0)) return 0;
  const quadB = (-2 * x * cx) / a2;
  const quadC = (cx * cx) / a2 - 1;
  const disc = quadB * quadB - 4 * quadA * quadC;
  if (disc <= 0) return 0;
  const far = (-quadB + Math.sqrt(disc)) / (2 * quadA);
  return far > 0 ? far : 0;
}

function dent(x: number, y: number, z: number, cx: number, cy: number, cz: number, width: number, depth: number): number {
  const scale = Math.hypot(cx, cy, cz) || 1;
  const dot = Math.max(-1, Math.min(1, (x * cx + y * cy + z * cz) / scale));
  const angle = Math.acos(dot);
  if (angle > width) return 0;
  const bowl = Math.cos((angle / width) * Math.PI * 0.5);
  return depth * bowl * bowl;
}

/** Carbonaceous rubble pile. Y is the spin pole: a rounded spinning top, not a disc. */
function bennuRadius(x: number, y: number, z: number): number {
  const lat = Math.asin(Math.max(-1, Math.min(1, y)));
  const equator = Math.abs(Math.cos(lat));
  const top = 0.8 + 0.2 * Math.pow(equator, 0.65);
  const ridge = Math.exp(-(lat * lat) / (0.28 * 0.28)) * 0.045;
  const tri = ellipsoid(x, y, z, 1.04, 1, 1.02);
  const rubble = (fbm(x * 5.5, y * 5.5, z * 5.5) - 0.5) * 0.04;
  const stone = hash(Math.round(x * 12), Math.round(y * 12), Math.round(z * 12));
  const boulder = stone > 0.94 ? 0.028 : 0;
  return tri * (top + ridge) + rubble + boulder;
}

/** Stony elongated body. X is the long axis. A saddle and one large side crater. */
function erosRadius(x: number, y: number, z: number): number {
  const base = ellipsoid(x, y, z, 2.043, 0.665, 0.7);
  const saddle = Math.exp(-(x * x) / 0.07) * 0.11 * base;
  const crater = dent(x, y, z, 0.35, 0.2, 0.92, 0.62, 0.2);
  const grain = (fbm(x * 4.5, y * 7.5, z * 7.5) - 0.5) * 0.04;
  return Math.max(0.22, base - saddle - crater + grain);
}

/**
 * D-type contact binary. X is the long axis.
 * Two overlapped lobes, about 403 km tip to tip and 201 km across, with a waist.
 */
function hektorRadius(x: number, y: number, z: number): number {
  const large = lobeRadius(x, y, z, -86, 120, 100, 96);
  const small = lobeRadius(x, y, z, 96, 100, 84, 80);
  const base = Math.max(large, small);
  const grain = (fbm(x * 3.2, y * 4.4, z * 4.4) - 0.5) * 0.05 * base;
  const crater = dent(x, y, z, -0.42, 0.22, 0.88, 0.5, 0.08) * base;
  return Math.max(base * 0.4, base + grain - crater);
}

function epochTurn(hours: number): number {
  const period = hours * 3600;
  return ((DEFAULT_EPOCH_S / period) % 1 + 1) % 1;
}

/** Yaw that leaves a readable face once spin has run to the 2026 start. */
function openingYaw(hours: number, faceTurns: number): number {
  return (faceTurns - epochTurn(hours)) * Math.PI * 2;
}

function build(radiusAt: (x: number, y: number, z: number) => number, yaw: number): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(1, 72, 56);
  const pos = geo.getAttribute("position");
  const dir = new THREE.Vector3();
  const radii: number[] = [];
  let max = 0;
  for (let i = 0; i < pos.count; i++) {
    dir.fromBufferAttribute(pos, i).normalize();
    const radius = radiusAt(dir.x, dir.y, dir.z);
    radii.push(radius);
    if (radius > max) max = radius;
  }
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  for (let i = 0; i < pos.count; i++) {
    dir.fromBufferAttribute(pos, i).normalize();
    dir.multiplyScalar((radii[i] ?? 1) / max);
    const x = dir.x * cos - dir.z * sin;
    const z = dir.x * sin + dir.z * cos;
    pos.setXYZ(i, x, dir.y, z);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

/** A fresh geometry, or null when this body stays a sphere. */
export function asteroidGeometry(id: string): THREE.BufferGeometry | null {
  if (id === "bennu") return build(bennuRadius, openingYaw(4.296061, 0.08));
  if (id === "eros") return build(erosRadius, openingYaw(5.27, 0.1));
  if (id === "hektor") return build(hektorRadius, openingYaw(6.924, 0.14));
  return null;
}
