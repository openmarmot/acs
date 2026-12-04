import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { hullParams, variantKey, type HullParams } from "./shipShape.ts";

/**
 * Procedural hulls from shared primitives. One merged mesh per variant for the
 * structure, one for the livery stripe, and a separate bell glow that can be
 * toggled. Materials are shared. Local space is meters of a unit-length ship:
 * +X is the nose, -X is the engine bell, +Y is up.
 */

const HULL = "#d7dee6";
const HULL_DARK = "#a8b2be";
const POD = "#c5ced8";
const POD_BAND = "#8b97a5";
const TRUSS = "#616c7a";
const TANK = "#e3e9f0";
const RADIATOR = "#1a222c";
const RADIATOR_EDGE = "#3a4a5c";
const CREW = "#eef2f6";
const WINDOW = "#17212c";
const ENGINE = "#6e655c";
const SHIELD = "#3c4550";
const DRILL = "#9aa3ab";
const GRAPPLE = "#c0c8d0";

const unitBox = new THREE.BoxGeometry(1, 1, 1);
const unitSphere = new THREE.SphereGeometry(1, 22, 16);
const unitCyl = new THREE.CylinderGeometry(1, 1, 1, 18);
const axisX = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, -Math.PI / 2));
const identity = new THREE.Quaternion();

const colors = new Map<string, THREE.Color>();

function colorOf(hex: string): THREE.Color {
  let color = colors.get(hex);
  if (!color) {
    color = new THREE.Color(hex);
    colors.set(hex, color);
  }
  return color;
}

function paint(geo: THREE.BufferGeometry, hex: string): THREE.BufferGeometry {
  const color = colorOf(hex);
  const count = geo.getAttribute("position").count;
  const data = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    data[i * 3] = color.r;
    data[i * 3 + 1] = color.g;
    data[i * 3 + 2] = color.b;
  }
  geo.setAttribute("color", new THREE.BufferAttribute(data, 3));
  return geo;
}

function compose(position: THREE.Vector3, rotation: THREE.Quaternion, scale: THREE.Vector3): THREE.Matrix4 {
  return new THREE.Matrix4().compose(position, rotation, scale);
}

function box(hex: string, position: [number, number, number], size: [number, number, number]): THREE.BufferGeometry {
  return paint(slab(position, size), hex);
}

/** Unpainted box. Livery pieces share one material, so they carry no vertex color. */
function slab(position: [number, number, number], size: [number, number, number]): THREE.BufferGeometry {
  const geo = unitBox.clone();
  geo.applyMatrix4(compose(new THREE.Vector3(...position), identity, new THREE.Vector3(...size)));
  return geo;
}

function sphere(hex: string, position: [number, number, number], radius: number): THREE.BufferGeometry {
  const geo = unitSphere.clone();
  geo.applyMatrix4(compose(new THREE.Vector3(...position), identity, new THREE.Vector3(radius, radius, radius)));
  return paint(geo, hex);
}

/** Cylinder along +X. `length` is the X extent, `radius` the cross-section. */
function cylinder(hex: string, position: [number, number, number], radius: number, length: number): THREE.BufferGeometry {
  const geo = unitCyl.clone();
  geo.applyMatrix4(compose(new THREE.Vector3(...position), axisX, new THREE.Vector3(radius, length, radius)));
  return paint(geo, hex);
}

function beam(hex: string, from: [number, number, number], to: [number, number, number], thickness: number): THREE.BufferGeometry {
  const dir = new THREE.Vector3(to[0] - from[0], to[1] - from[1], to[2] - from[2]);
  const length = Math.max(dir.length(), 1e-4);
  dir.multiplyScalar(1 / length);
  const rotation = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(1, 0, 0), dir);
  const mid = new THREE.Vector3((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, (from[2] + to[2]) / 2);
  const geo = unitBox.clone();
  geo.applyMatrix4(compose(mid, rotation, new THREE.Vector3(length, thickness, thickness)));
  return paint(geo, hex);
}

/** Nozzle along X. The narrow throat is the +X end, the wide exit the -X end. */
function bell(hex: string, position: [number, number, number], throat: number, exit: number, length: number): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(throat, exit, length, 22, 1, true);
  geo.applyMatrix4(compose(new THREE.Vector3(...position), axisX, new THREE.Vector3(1, 1, 1)));
  return paint(geo, hex);
}

function band(position: [number, number, number], radius: number, width: number): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(radius, radius, width, 22, 1, true);
  geo.applyMatrix4(compose(new THREE.Vector3(...position), axisX, new THREE.Vector3(1, 1, 1)));
  return geo;
}

interface Parts {
  structure: THREE.BufferGeometry[];
  accent: THREE.BufferGeometry[];
  glow: THREE.BufferGeometry[];
}

function addTruss(parts: Parts, x0: number, x1: number, halfW: number, halfH: number, segments: number): void {
  const beamT = 0.016;
  const mid = (x0 + x1) / 2;
  const length = x1 - x0;
  const corners: Array<[number, number]> = [
    [halfW, halfH],
    [halfW, -halfH],
    [-halfW, halfH],
    [-halfW, -halfH],
  ];
  for (const [z, y] of corners) {
    parts.structure.push(box(TRUSS, [mid, y, z], [length, beamT, beamT]));
  }
  const steps = Math.max(2, segments);
  for (let i = 0; i <= steps; i++) {
    const x = x0 + (length * i) / steps;
    parts.structure.push(box(TRUSS, [x, 0, halfW], [beamT, halfH * 2, beamT]));
    parts.structure.push(box(TRUSS, [x, 0, -halfW], [beamT, halfH * 2, beamT]));
    parts.structure.push(box(TRUSS, [x, halfH, 0], [beamT, beamT, halfW * 2]));
    parts.structure.push(box(TRUSS, [x, -halfH, 0], [beamT, beamT, halfW * 2]));
    if (i === steps) continue;
    const xNext = x0 + (length * (i + 1)) / steps;
    for (const z of [halfW, -halfW]) {
      parts.structure.push(beam(TRUSS, [x, -halfH, z], [xNext, halfH, z], 0.01));
      parts.structure.push(beam(TRUSS, [x, halfH, z], [xNext, -halfH, z], 0.01));
    }
  }
}

function addEngineAt(parts: Parts, throatX: number, y: number, z: number, flare: number, scale = 1): void {
  const throat = 0.05 * scale;
  const exit = 0.155 * flare * scale;
  const bellLen = 0.24 * scale;
  parts.structure.push(cylinder(SHIELD, [throatX + 0.11 * scale, y, z], 0.105 * scale, 0.03 * scale));
  parts.structure.push(cylinder(ENGINE, [throatX + 0.045 * scale, y, z], 0.072 * scale, 0.1 * scale));
  parts.structure.push(bell(ENGINE, [throatX - bellLen / 2, y, z], throat, exit, bellLen));
  const exitX = throatX - bellLen;
  const glowLen = bellLen * 0.72;
  parts.glow.push(bell("#ffb060", [exitX + glowLen * 0.28, y, z], throat * 0.35, exit * 0.82, glowLen));
}

function addEngine(parts: Parts, throatX: number, flare: number): void {
  addEngineAt(parts, throatX, 0, 0, flare, 1);
}

/** Cone tip toward +X. `tipX` is the point, `length` runs back toward the engines. */
function noseCone(hex: string, tipX: number, radius: number, length: number): THREE.BufferGeometry {
  const geo = new THREE.ConeGeometry(radius, length, 16);
  geo.applyMatrix4(compose(new THREE.Vector3(tipX - length / 2, 0, 0), axisX, new THREE.Vector3(1, 1, 1)));
  return paint(geo, hex);
}

/** Ring standing in the YZ plane, hole facing the nose. */
function ionRing(hex: string, x: number, radius: number, tube: number): THREE.BufferGeometry {
  const geo = new THREE.TorusGeometry(radius, tube, 8, 20);
  const rotation = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.PI / 2, 0));
  geo.applyMatrix4(compose(new THREE.Vector3(x, 0, 0), rotation, new THREE.Vector3(1, 1, 1)));
  return paint(geo, hex);
}

/** Vertical fins. The close-up camera looks along the ship's flanks, so the panel face points outward. */
function addRadiators(parts: Parts, x: number, scale: number): void {
  const len = 0.3 * Math.min(Math.max(scale, 0.75), 1.35);
  const height = 0.34 * Math.min(Math.max(scale, 0.8), 1.25);
  const count = scale < 0.9 ? 1 : 2;
  for (const side of [-1, 1]) {
    for (let i = 0; i < count; i++) {
      const z = side * (0.125 + i * 0.04);
      parts.structure.push(box(RADIATOR, [x, 0, z], [len, height, 0.012]));
      parts.structure.push(box(RADIATOR_EDGE, [x, 0, z], [len * 0.94, 0.012, 0.02]));
    }
  }
}

function addCrew(parts: Parts, x: number, radius: number): void {
  parts.structure.push(cylinder(CREW, [x, 0, 0], radius, 0.16));
  parts.structure.push(sphere(CREW, [x + 0.08, 0, 0], radius));
  parts.structure.push(sphere(CREW, [x - 0.07, 0, 0], radius * 0.92));
  parts.structure.push(box(WINDOW, [x + 0.04, radius * 0.62, 0], [0.07, 0.018, radius * 1.15]));
  parts.accent.push(slab([x, radius + 0.01, 0], [0.22, 0.012, 0.02]));
}

function addFreighter(parts: Parts, params: HullParams): void {
  const halfW = 0.085;
  const halfH = 0.065;
  const x0 = -0.32;
  const x1 = 0.34;
  addTruss(parts, x0, x1, halfW, halfH, params.spineSegments);
  addEngine(parts, x0 - 0.01, params.bellFlare);
  addRadiators(parts, -0.18, params.radiator);
  addCrew(parts, x1 + 0.08, 0.068);
  parts.accent.push(slab([(x0 + x1) / 2, halfH + 0.014, 0], [(x1 - x0) * 0.92, 0.012, 0.018]));

  const perRow = Math.ceil(params.podCount / 2);
  const span = x1 - x0 - 0.06;
  const step = span / perRow;
  for (let i = 0; i < params.podCount; i++) {
    const above = i < perRow;
    const row = above ? 1 : -1;
    const col = i % perRow;
    const x = x0 + 0.03 + step * (col + 0.5);
    const y = row * (halfH + 0.078);
    const podL = step * 0.8;
    parts.structure.push(box(POD, [x, y, 0], [podL, 0.12, 0.15]));
    parts.structure.push(box(POD_BAND, [x, y, 0], [podL * 0.1, 0.124, 0.154]));
    parts.accent.push(slab([x, y + row * 0.064, 0], [podL * 0.62, 0.008, 0.07]));
  }
}

function addTanker(parts: Parts, params: HullParams): void {
  const x0 = -0.26;
  const x1 = 0.28;
  addTruss(parts, x0, x1, 0.055, 0.048, params.spineSegments);
  addEngine(parts, x0 - 0.01, params.bellFlare);
  addRadiators(parts, x0 + 0.04, params.radiator * 0.9);
  addCrew(parts, x1 + 0.08, 0.062);
  parts.accent.push(slab([(x0 + x1) / 2, 0.064, 0], [(x1 - x0) * 0.88, 0.012, 0.016]));

  const cols = Math.ceil(params.tankCount / 2);
  const span = (x1 - x0) * 0.84;
  const step = span / cols;
  for (let i = 0; i < params.tankCount; i++) {
    const side = i % 2 === 0 ? 1 : -1;
    const col = Math.floor(i / 2);
    const radius = 0.1 + (i % 3) * 0.012;
    const x = x0 + span * 0.08 + step * (col + 0.5);
    const y = side * 0.012;
    const z = side * (0.02 + radius);
    parts.structure.push(sphere(TANK, [x, y, z], radius));
    parts.accent.push(band([x, y, z], radius * 1.02, 0.016));
  }
}

function addDrill(parts: Parts): void {
  parts.structure.push(cylinder(DRILL, [0.48, 0, 0], 0.038, 0.26));
  parts.structure.push(cylinder(SHIELD, [0.36, 0, 0], 0.07, 0.028));
  const bit = new THREE.ConeGeometry(0.052, 0.14, 16);
  bit.applyMatrix4(compose(new THREE.Vector3(0.66, 0, 0), axisX, new THREE.Vector3(1, 1, 1)));
  parts.structure.push(paint(bit, DRILL));
}

function addGrapple(parts: Parts): void {
  for (const side of [-1, 1]) {
    const shoulder: [number, number, number] = [0.32, 0.02, side * 0.09];
    const wrist: [number, number, number] = [0.54, -0.01, side * 0.22];
    parts.structure.push(beam(GRAPPLE, shoulder, wrist, 0.03));
    parts.structure.push(beam(GRAPPLE, wrist, [0.64, 0.07, side * 0.27], 0.016));
    parts.structure.push(beam(GRAPPLE, wrist, [0.64, -0.09, side * 0.27], 0.016));
  }
}

function addUtility(parts: Parts, params: HullParams): void {
  parts.structure.push(box(HULL, [0.04, 0, 0], [0.48, 0.2, 0.26]));
  parts.structure.push(box(HULL_DARK, [0.04, -0.09, 0], [0.42, 0.035, 0.28]));
  parts.structure.push(box(HULL, [0.3, 0.01, 0], [0.12, 0.15, 0.18]));
  parts.structure.push(box(CREW, [0.0, 0.145, 0], [0.2, 0.1, 0.16]));
  parts.structure.push(box(WINDOW, [0.06, 0.17, 0], [0.08, 0.028, 0.12]));
  parts.accent.push(slab([0.02, 0.108, 0], [0.52, 0.014, 0.028]));
  addTruss(parts, -0.36, -0.18, 0.07, 0.055, params.spineSegments);
  addEngine(parts, -0.36, params.bellFlare);
  addRadiators(parts, -0.24, params.radiator * 0.75);
  if (params.tool === "drill") addDrill(parts);
  else addGrapple(parts);
}

/**
 * Stripped dinghy. Open floor and rails, two pebble tanks, one small bell.
 * No enclosed hull, so it does not read as a tug.
 */
function addSkiff(parts: Parts, params: HullParams): void {
  parts.structure.push(box(HULL_DARK, [0.02, -0.055, 0], [0.58, 0.028, 0.2]));
  parts.structure.push(box(TRUSS, [0.02, 0.02, 0.1], [0.52, 0.016, 0.016]));
  parts.structure.push(box(TRUSS, [0.02, 0.02, -0.1], [0.52, 0.016, 0.016]));
  parts.structure.push(box(TRUSS, [0.28, 0.0, 0], [0.016, 0.08, 0.2]));
  parts.structure.push(sphere(CREW, [0.2, 0.03, 0], 0.05));
  parts.structure.push(box(WINDOW, [0.23, 0.05, 0], [0.03, 0.016, 0.05]));
  parts.structure.push(sphere(TANK, [0.0, -0.01, 0.07], 0.042));
  parts.structure.push(sphere(TANK, [-0.02, -0.01, -0.07], 0.038));
  parts.accent.push(slab([0.02, -0.038, 0], [0.4, 0.01, 0.03]));
  addEngine(parts, -0.3, params.bellFlare * 0.85);
}

/** Wide blunt box. The hold is the hull. One fat bell sits under a flat stern. */
function addBarge(parts: Parts, params: HullParams): void {
  parts.structure.push(box(POD, [0.04, 0.0, 0], [0.78, 0.24, 0.48]));
  parts.structure.push(box(HULL_DARK, [0.04, -0.1, 0], [0.74, 0.04, 0.5]));
  parts.structure.push(box(HULL, [0.44, 0.0, 0], [0.08, 0.2, 0.4]));
  parts.structure.push(box(POD_BAND, [0.04, 0.0, 0], [0.04, 0.25, 0.49]));
  parts.structure.push(box(WINDOW, [0.36, 0.1, 0], [0.06, 0.03, 0.16]));
  for (const z of [-0.22, 0.22]) {
    parts.structure.push(box(TRUSS, [-0.28, 0.08, z], [0.08, 0.16, 0.03]));
  }
  parts.accent.push(slab([0.04, 0.128, 0], [0.62, 0.012, 0.08]));
  addEngine(parts, -0.4, params.bellFlare * 1.15);
}

/** Compact shuttle: a short fuselage, a delta wing, and a tail fin. */
function addHopper(parts: Parts, params: HullParams): void {
  parts.structure.push(cylinder(HULL, [0.04, 0.01, 0], 0.062, 0.46));
  parts.structure.push(sphere(CREW, [0.26, 0.04, 0], 0.068));
  parts.structure.push(box(WINDOW, [0.3, 0.07, 0], [0.05, 0.02, 0.07]));
  const span = 0.36 * Math.min(Math.max(params.radiator, 0.9), 1.1);
  parts.structure.push(box(RADIATOR, [0.0, -0.03, 0], [0.24, 0.014, span]));
  parts.structure.push(box(RADIATOR_EDGE, [0.0, -0.03, 0], [0.22, 0.02, 0.02]));
  parts.structure.push(box(HULL_DARK, [-0.16, 0.08, 0], [0.1, 0.14, 0.014]));
  parts.structure.push(box(POD, [0.02, -0.07, 0], [0.2, 0.05, 0.12]));
  parts.accent.push(slab([0.04, 0.08, 0], [0.28, 0.01, 0.02]));
  addEngineAt(parts, -0.24, -0.01, 0.07, params.bellFlare, 0.62);
  addEngineAt(parts, -0.24, -0.01, -0.07, params.bellFlare, 0.62);
}

/** Needle courier. A long thin body, a sharp nose, and one large bell. */
function addClipper(parts: Parts, params: HullParams): void {
  parts.structure.push(cylinder(HULL, [0.0, 0, 0], 0.036, 0.78));
  parts.structure.push(noseCone(HULL, 0.52, 0.04, 0.24));
  parts.structure.push(box(WINDOW, [0.22, 0.03, 0], [0.08, 0.012, 0.04]));
  parts.structure.push(box(HULL_DARK, [0.12, 0, 0], [0.06, 0.012, 0.14]));
  parts.structure.push(box(RADIATOR, [-0.18, 0, 0], [0.16, 0.01, 0.1 * params.radiator]));
  parts.accent.push(slab([0.0, 0.042, 0], [0.7, 0.008, 0.012]));
  addEngine(parts, -0.42, params.bellFlare * 1.2);
}

/** Pathfinder. A slim tank and a sensor dish on the nose. */
function addScout(parts: Parts, params: HullParams): void {
  parts.structure.push(cylinder(TANK, [-0.04, 0, 0], 0.058, 0.48));
  parts.structure.push(cylinder(POD_BAND, [-0.04, 0, 0], 0.064, 0.03));
  parts.structure.push(sphere(CREW, [0.22, 0.02, 0], 0.055));
  parts.structure.push(cylinder(SHIELD, [0.36, 0, 0], 0.125, 0.016));
  parts.structure.push(sphere(WINDOW, [0.34, 0, 0], 0.035));
  parts.structure.push(box(TRUSS, [0.08, 0.1, 0], [0.012, 0.12 * params.radiator, 0.012]));
  parts.structure.push(box(RADIATOR, [0.08, 0.15 * params.radiator, 0], [0.08, 0.012, 0.1]));
  parts.accent.push(slab([-0.04, 0.066, 0], [0.36, 0.01, 0.016]));
  addEngine(parts, -0.34, params.bellFlare);
}

/** Ore hauler. Cylindrical pods slung on both flanks, not stacked above a spine. */
function addBulkFreighter(parts: Parts, params: HullParams): void {
  addTruss(parts, -0.28, 0.3, 0.05, 0.04, 4);
  parts.structure.push(cylinder(CREW, [0.38, 0.02, 0], 0.05, 0.12));
  parts.structure.push(box(WINDOW, [0.4, 0.06, 0], [0.05, 0.016, 0.06]));
  const xs = [-0.16, 0.02, 0.2];
  for (const x of xs) {
    for (const z of [-1, 1]) {
      parts.structure.push(cylinder(POD, [x, -0.01, z * 0.12], 0.052, 0.15));
      parts.structure.push(cylinder(POD_BAND, [x, -0.01, z * 0.12], 0.056, 0.02));
      parts.accent.push(slab([x, 0.02, z * 0.12], [0.08, 0.01, 0.02]));
    }
  }
  parts.structure.push(box(RADIATOR, [-0.2, 0, 0.16], [0.18 * params.radiator, 0.16, 0.01]));
  parts.structure.push(box(RADIATOR, [-0.2, 0, -0.16], [0.18 * params.radiator, 0.16, 0.01]));
  addEngineAt(parts, -0.34, 0, 0.07, params.bellFlare, 0.72);
  addEngineAt(parts, -0.34, 0, -0.07, params.bellFlare, 0.72);
}

/** Tank train. Four fat cylinders in a line, not a cluster of side spheres. */
function addSupertanker(parts: Parts, params: HullParams): void {
  const xs = [-0.22, -0.02, 0.18, 0.38];
  for (const x of xs) {
    parts.structure.push(cylinder(TANK, [x, 0, 0], 0.09, 0.16));
    parts.structure.push(cylinder(POD_BAND, [x, 0, 0], 0.096, 0.018));
    parts.accent.push(band([x, 0, 0], 0.098, 0.012));
  }
  parts.structure.push(sphere(CREW, [0.52, 0.02, 0], 0.055));
  parts.structure.push(box(WINDOW, [0.55, 0.04, 0], [0.03, 0.016, 0.06]));
  parts.structure.push(box(RADIATOR, [-0.34, 0.04, 0.12], [0.12 * params.radiator, 0.14, 0.01]));
  parts.structure.push(box(RADIATOR, [-0.34, 0.04, -0.12], [0.12 * params.radiator, 0.14, 0.01]));
  for (const z of [-0.05, 0, 0.05]) addEngineAt(parts, -0.4, 0, z, params.bellFlare, 0.48);
}

/** Long spine, three ion rings, flank radiators, and a square of small bells. */
function addIonFreighter(parts: Parts, params: HullParams): void {
  parts.structure.push(box(TRUSS, [0.02, 0, 0], [0.86, 0.028, 0.028]));
  for (const x of [-0.22, 0.04, 0.28]) parts.structure.push(ionRing(RADIATOR_EDGE, x, 0.1, 0.012));
  const fin = 0.18 * params.radiator;
  parts.structure.push(box(RADIATOR, [0.02, 0, 0.13], [0.62, fin, 0.01]));
  parts.structure.push(box(RADIATOR, [0.02, 0, -0.13], [0.62, fin, 0.01]));
  parts.structure.push(box(POD, [0.08, 0.06, 0], [0.16, 0.05, 0.07]));
  parts.structure.push(box(POD, [0.08, -0.06, 0], [0.16, 0.05, 0.07]));
  parts.structure.push(sphere(CREW, [0.42, 0.02, 0], 0.048));
  parts.accent.push(slab([0.02, 0.02, 0], [0.7, 0.01, 0.016]));
  for (const y of [-0.035, 0.035]) {
    for (const z of [-0.035, 0.035]) addEngineAt(parts, -0.46, y, z, params.bellFlare, 0.38);
  }
}

/** Twin spines with a heavy bay slung between them, and an engine on each spine. */
function addSuperfreighter(parts: Parts, params: HullParams): void {
  for (const z of [-0.13, 0.13]) {
    parts.structure.push(box(TRUSS, [0.0, 0.06, z], [0.7, 0.02, 0.02]));
    parts.structure.push(box(TRUSS, [0.0, -0.06, z], [0.7, 0.02, 0.02]));
    parts.structure.push(box(TRUSS, [-0.32, 0, z], [0.02, 0.14, 0.02]));
    parts.structure.push(box(TRUSS, [0.32, 0, z], [0.02, 0.14, 0.02]));
    addEngineAt(parts, -0.4, 0, z, params.bellFlare, 0.58);
  }
  parts.structure.push(box(POD, [0.02, 0, 0], [0.52, 0.18, 0.22]));
  parts.structure.push(box(POD_BAND, [0.02, 0, 0], [0.04, 0.19, 0.23]));
  parts.structure.push(box(HULL, [0.36, 0.05, 0], [0.14, 0.08, 0.3]));
  parts.structure.push(box(WINDOW, [0.4, 0.08, 0], [0.04, 0.02, 0.12]));
  parts.structure.push(box(RADIATOR, [-0.16, 0.12, 0], [0.2 * params.radiator, 0.1, 0.012]));
  parts.accent.push(slab([0.02, 0.098, 0], [0.4, 0.012, 0.06]));
}

/** Sleek flagship: a tapered hull, long low radiators, and a row of drive bells. */
function addDeepLiner(parts: Parts, params: HullParams): void {
  parts.structure.push(cylinder(HULL, [0.04, 0, 0], 0.05, 0.68));
  parts.structure.push(noseCone(HULL, 0.5, 0.05, 0.22));
  parts.structure.push(cylinder(CREW, [0.22, 0, 0], 0.058, 0.1));
  parts.structure.push(box(WINDOW, [0.24, 0.04, 0], [0.1, 0.014, 0.07]));
  const reach = 0.32 * Math.min(Math.max(params.radiator, 0.85), 1.2);
  parts.structure.push(box(RADIATOR, [-0.02, 0, 0], [0.58, 0.012, reach]));
  parts.structure.push(box(RADIATOR_EDGE, [-0.02, 0, reach / 2 - 0.01], [0.5, 0.02, 0.012]));
  parts.structure.push(box(RADIATOR_EDGE, [-0.02, 0, -reach / 2 + 0.01], [0.5, 0.02, 0.012]));
  parts.accent.push(slab([0.02, 0.058, 0], [0.62, 0.01, 0.014]));
  for (const z of [-0.08, -0.04, 0, 0.04, 0.08]) addEngineAt(parts, -0.36, 0, z, params.bellFlare, 0.36);
}

function buildParts(params: HullParams): Parts {
  const parts: Parts = { structure: [], accent: [], glow: [] };
  if (params.role === "tanker") addTanker(parts, params);
  else if (params.role === "utility") addUtility(parts, params);
  else if (params.role === "freighter") addFreighter(parts, params);
  else if (params.role === "skiff") addSkiff(parts, params);
  else if (params.role === "barge") addBarge(parts, params);
  else if (params.role === "hopper") addHopper(parts, params);
  else if (params.role === "clipper") addClipper(parts, params);
  else if (params.role === "scout") addScout(parts, params);
  else if (params.role === "bulk_freighter") addBulkFreighter(parts, params);
  else if (params.role === "supertanker") addSupertanker(parts, params);
  else if (params.role === "ion_freighter") addIonFreighter(parts, params);
  else if (params.role === "superfreighter") addSuperfreighter(parts, params);
  else if (params.role === "deep_liner") addDeepLiner(parts, params);
  else addFreighter(parts, params);
  return parts;
}

function merge(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const merged = mergeGeometries(geos, false);
  for (const geo of geos) geo.dispose();
  if (!merged) throw new Error("Ship hull produced no triangles.");
  merged.computeBoundingSphere();
  return merged;
}

interface VariantGeos {
  structure: THREE.BufferGeometry;
  accent: THREE.BufferGeometry;
  glow: THREE.BufferGeometry;
}

const variants = new Map<string, VariantGeos>();

function variantGeos(params: HullParams): VariantGeos {
  const key = variantKey(params);
  const cached = variants.get(key);
  if (cached) return cached;
  const parts = buildParts(params);
  const built: VariantGeos = {
    structure: merge(parts.structure),
    accent: merge(parts.accent),
    glow: merge(parts.glow),
  };
  variants.set(key, built);
  return built;
}

let structureMat: THREE.MeshStandardMaterial | null = null;
const accentMats = new Map<string, THREE.MeshStandardMaterial>();
let glowMat: THREE.MeshBasicMaterial | null = null;
let selectMat: THREE.LineBasicMaterial | null = null;

/** Lit by the scene sun, like a planet. Emissive paint kept the night side bright. */
function makeStructureMaterial(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    vertexColors: true,
    metalness: 0.46,
    roughness: 0.48,
  });
}

function structureMaterial(): THREE.MeshStandardMaterial {
  if (structureMat) return structureMat;
  structureMat = makeStructureMaterial();
  // A little self-light so a hull still reads when it is parked on the night side.
  structureMat.emissive.set(0x9aa8b4);
  structureMat.emissiveIntensity = 0.55;
  return structureMat;
}

/** Corporation stripe. A little emissive keeps the color readable on the night side. */
function makeAccentMaterial(hex: string): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: hex,
    metalness: 0.34,
    roughness: 0.4,
    emissive: new THREE.Color(hex),
    emissiveIntensity: 0.18,
  });
}

function accentMaterial(hex: string): THREE.MeshStandardMaterial {
  const cached = accentMats.get(hex);
  if (cached) return cached;
  const mat = makeAccentMaterial(hex);
  accentMats.set(hex, mat);
  return mat;
}

function selectionMaterial(): THREE.LineBasicMaterial {
  if (selectMat) return selectMat;
  selectMat = new THREE.LineBasicMaterial({ color: 0x7ee0ff, toneMapped: false, transparent: true, opacity: 0.95 });
  return selectMat;
}

function makeGlowMaterial(): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    color: 0xff9a3c,
    transparent: true,
    opacity: 0.85,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
    side: THREE.DoubleSide,
  });
}

function glowMaterial(): THREE.MeshBasicMaterial {
  if (glowMat) return glowMat;
  glowMat = makeGlowMaterial();
  return glowMat;
}

export interface HullMaterialSet {
  structure: THREE.MeshStandardMaterial;
  accent: THREE.MeshStandardMaterial;
  glow: THREE.MeshBasicMaterial;
}

/** Fresh copies of the scene hull materials. The caller disposes them. */
export function createPreviewMaterials(accentHex: string): HullMaterialSet {
  return {
    structure: makeStructureMaterial(),
    accent: makeAccentMaterial(accentHex),
    glow: makeGlowMaterial(),
  };
}

/** Another corporation stripe, matching the scene accent. The caller disposes it. */
export function createPreviewAccentMaterial(accentHex: string): THREE.MeshStandardMaterial {
  return makeAccentMaterial(accentHex);
}

export interface FramedHull {
  structure: THREE.BufferGeometry;
  accent: THREE.BufferGeometry;
  glow: THREE.BufferGeometry;
}

/**
 * Unit-length copies of the hull the scene draws. The transform is baked in,
 * so disposing these buffers does not touch the shared scene cache.
 */
export function cloneFramedHull(shipId: string, shipClass: string | undefined): FramedHull {
  const source = variantGeos(hullParams(shipId, shipClass));
  const structure = source.structure.clone();
  const accent = source.accent.clone();
  const glow = source.glow.clone();
  const scratch = new THREE.MeshBasicMaterial();
  const inner = new THREE.Group();
  const structureMesh = new THREE.Mesh(structure, scratch);
  const accentMesh = new THREE.Mesh(accent, scratch);
  inner.add(structureMesh, accentMesh);
  centerAndScale(inner);
  inner.updateMatrixWorld(true);
  structure.applyMatrix4(structureMesh.matrixWorld);
  accent.applyMatrix4(accentMesh.matrixWorld);
  const glowMesh = new THREE.Mesh(glow, scratch);
  inner.add(glowMesh);
  inner.updateMatrixWorld(true);
  glow.applyMatrix4(glowMesh.matrixWorld);
  scratch.dispose();
  structure.computeBoundingSphere();
  accent.computeBoundingSphere();
  glow.computeBoundingSphere();
  return { structure, accent, glow };
}

function centerAndScale(inner: THREE.Group): void {
  const box3 = new THREE.Box3().setFromObject(inner);
  const size = box3.getSize(new THREE.Vector3());
  const center = box3.getCenter(new THREE.Vector3());
  const span = Math.max(size.x, 1e-4);
  inner.scale.setScalar(1 / span);
  inner.position.copy(center).multiplyScalar(-1 / span);
}

export interface ShipModel {
  group: THREE.Group;
  glow: THREE.Mesh;
}

/** A unit-length hull. The caller scales it into the view. */
export function createShipModel(shipId: string, shipClass: string | undefined, accentHex: string): ShipModel {
  const params = hullParams(shipId, shipClass);
  const geos = variantGeos(params);
  const structure = new THREE.Mesh(geos.structure, structureMaterial());
  const accent = new THREE.Mesh(geos.accent, accentMaterial(accentHex));
  const glow = new THREE.Mesh(geos.glow, glowMaterial());
  glow.visible = false;
  glow.renderOrder = 2;
  const inner = new THREE.Group();
  inner.name = "hull";
  inner.add(structure, accent);
  centerAndScale(inner);
  const group = new THREE.Group();
  group.add(inner);
  const bounds = new THREE.Box3().setFromObject(group);
  const size = bounds.getSize(new THREE.Vector3()).multiplyScalar(1.12);
  const center = bounds.getCenter(new THREE.Vector3());
  const bracket = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(size.x, size.y, size.z)), selectionMaterial());
  bracket.position.copy(center);
  bracket.name = "select";
  bracket.visible = false;
  group.add(bracket);
  inner.add(glow);
  group.userData.shipId = shipId;
  return { group, glow };
}

export function disposeShipFactory(): void {
  for (const variant of variants.values()) {
    variant.structure.dispose();
    variant.accent.dispose();
    variant.glow.dispose();
  }
  variants.clear();
  structureMat?.dispose();
  structureMat = null;
  for (const mat of accentMats.values()) mat.dispose();
  accentMats.clear();
  glowMat?.dispose();
  glowMat = null;
  selectMat?.dispose();
  selectMat = null;
}
