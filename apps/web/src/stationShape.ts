import * as THREE from "three";

/**
 * Three station concepts, each fitted inside a unit sphere so the observer
 * and the solar-system cards scale them like a planet mesh.
 *
 * `ACTIVE_STATION` is the one the game draws. The other builders stay so a
 * later swap is this one constant.
 */
export type StationConcept = "torus" | "drydock" | "spindle";

/**
 * Modular drydock. The solar wings are the silhouette: eight ISS-style
 * blankets on a cross-truss, with the slipway in the middle.
 */
export const ACTIVE_STATION: StationConcept = "drydock";

interface Kit {
  steel: THREE.MeshStandardMaterial;
  dark: THREE.MeshStandardMaterial;
  hull: THREE.MeshStandardMaterial;
  window: THREE.MeshStandardMaterial;
  lamp: THREE.MeshStandardMaterial;
  solar: THREE.MeshStandardMaterial;
  radiator: THREE.MeshStandardMaterial;
  dish: THREE.MeshStandardMaterial;
  cell: THREE.MeshStandardMaterial;
}

function kit(): Kit {
  return {
    steel: new THREE.MeshStandardMaterial({
      color: 0xc9d5de,
      metalness: 0.74,
      roughness: 0.34,
      emissive: 0x121c24,
      emissiveIntensity: 0.18,
    }),
    dark: new THREE.MeshStandardMaterial({
      color: 0x24303b,
      metalness: 0.66,
      roughness: 0.46,
      emissive: 0x0c141b,
      emissiveIntensity: 0.12,
    }),
    hull: new THREE.MeshStandardMaterial({
      color: 0x9eb2c2,
      metalness: 0.58,
      roughness: 0.4,
      emissive: 0x142028,
      emissiveIntensity: 0.16,
    }),
    window: new THREE.MeshStandardMaterial({
      color: 0xfff3d4,
      emissive: 0xffb85a,
      emissiveIntensity: 0.85,
      roughness: 0.22,
      metalness: 0.04,
    }),
    lamp: new THREE.MeshStandardMaterial({
      color: 0xf4fdff,
      emissive: 0xb7f4ff,
      emissiveIntensity: 1.8,
      roughness: 0.18,
      metalness: 0,
    }),
    solar: new THREE.MeshStandardMaterial({
      color: 0x10233f,
      metalness: 0.48,
      roughness: 0.32,
      emissive: 0x071628,
      emissiveIntensity: 0.35,
    }),
    cell: new THREE.MeshStandardMaterial({
      color: 0xd4893a,
      metalness: 0.28,
      roughness: 0.42,
      emissive: 0x5a2e10,
      emissiveIntensity: 0.45,
    }),
    radiator: new THREE.MeshStandardMaterial({
      color: 0xd7e0e7,
      metalness: 0.36,
      roughness: 0.55,
      emissive: 0x1a242c,
      emissiveIntensity: 0.2,
    }),
    dish: new THREE.MeshStandardMaterial({
      color: 0xeef3f7,
      metalness: 0.82,
      roughness: 0.24,
      emissive: 0x1c242c,
      emissiveIntensity: 0.12,
    }),
  };
}

function add(group: THREE.Group, mesh: THREE.Mesh): THREE.Mesh {
  group.add(mesh);
  return mesh;
}

function box(group: THREE.Group, mat: THREE.Material, w: number, h: number, d: number, x: number, y: number, z: number, yaw = 0): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  mesh.position.set(x, y, z);
  mesh.rotation.y = yaw;
  return add(group, mesh);
}

function cyl(
  group: THREE.Group,
  mat: THREE.Material,
  radius: number,
  height: number,
  x: number,
  y: number,
  z: number,
  axis: "x" | "y" | "z" = "y",
): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, height, 18), mat);
  mesh.position.set(x, y, z);
  if (axis === "x") mesh.rotation.z = Math.PI / 2;
  if (axis === "z") mesh.rotation.x = Math.PI / 2;
  return add(group, mesh);
}

function beam(
  group: THREE.Group,
  mat: THREE.Material,
  from: readonly [number, number, number],
  to: readonly [number, number, number],
  thickness = 0.028,
): THREE.Mesh {
  const a = new THREE.Vector3(from[0], from[1], from[2]);
  const b = new THREE.Vector3(to[0], to[1], to[2]);
  const delta = b.clone().sub(a);
  const length = Math.max(delta.length(), thickness);
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(thickness, thickness, length), mat);
  mesh.position.copy(a).add(b).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), delta.normalize());
  return add(group, mesh);
}

function fit(group: THREE.Group): THREE.Group {
  const bounds = new THREE.Box3().setFromObject(group);
  const center = bounds.getCenter(new THREE.Vector3());
  for (const child of group.children) child.position.sub(center);
  const fitted = new THREE.Box3().setFromObject(group);
  const radius = fitted.getBoundingSphere(new THREE.Sphere()).radius;
  // Stay inside the unit sphere the observer and the card cameras frame.
  group.scale.setScalar(0.9 / Math.max(radius, 1e-6));
  return group;
}

/** Wheel habitat, docking hub, spokes, a glowing rim, solar wings, and radiators. */
function torusStation(): THREE.Group {
  const group = new THREE.Group();
  const mats = kit();
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.085, 20, 96), mats.hull);
  ring.rotation.x = Math.PI / 2;
  add(group, ring);
  const glow = new THREE.Mesh(new THREE.TorusGeometry(0.69, 0.016, 10, 96), mats.window);
  glow.rotation.x = Math.PI / 2;
  add(group, glow);
  const inner = new THREE.Mesh(new THREE.TorusGeometry(0.545, 0.012, 8, 80), mats.window);
  inner.rotation.x = Math.PI / 2;
  add(group, inner);

  cyl(group, mats.steel, 0.12, 0.26, 0, 0, 0);
  cyl(group, mats.dark, 0.055, 0.34, 0, 0, 0);
  cyl(group, mats.steel, 0.07, 0.05, 0, 0.16, 0);
  cyl(group, mats.steel, 0.07, 0.05, 0, -0.16, 0);

  for (let i = 0; i < 6; i++) {
    const angle = (i / 6) * Math.PI * 2;
    const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.03, 0.03), mats.steel);
    spoke.position.set(Math.cos(angle) * 0.32, 0, Math.sin(angle) * 0.32);
    spoke.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), new THREE.Vector3(Math.cos(angle), 0, Math.sin(angle)));
    add(group, spoke);
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.02, 10, 8), mats.lamp);
    lamp.position.set(Math.cos(angle) * 0.62, 0.09, Math.sin(angle) * 0.62);
    add(group, lamp);
  }

  // Wings stand outside the wheel so they read from the side, not hidden in the ring.
  for (const side of [-1, 1]) {
    cyl(group, mats.dark, 0.015, 0.34, side * 0.86, 0.12, 0, "x");
    box(group, mats.solar, 0.02, 0.42, 0.55, side * 1.04, 0.16, 0);
    for (const z of [-0.16, 0, 0.16]) box(group, mats.steel, 0.024, 0.4, 0.012, side * 1.05, 0.16, z);
  }
  box(group, mats.radiator, 0.22, 0.32, 0.012, 0, -0.08, 0.9);
  box(group, mats.radiator, 0.22, 0.32, 0.012, 0, -0.08, -0.9);
  cyl(group, mats.dark, 0.012, 0.28, 0, -0.08, 0.74, "z");
  cyl(group, mats.dark, 0.012, 0.28, 0, -0.08, -0.74, "z");
  return fit(group);
}

/**
 * Slipway in the middle, eight photovoltaic wings on a cross-truss.
 * Every mast, rib, radiator, and module overlaps the piece it hangs from.
 */
function drydockStation(): THREE.Group {
  const group = new THREE.Group();
  const mats = kit();

  // Longitudinal spine. The cross-truss and the gantry sit on these rails.
  const spine0 = -0.95;
  const spine1 = 0.72;
  for (const y of [-0.1, 0.1] as const) {
    for (const z of [-0.1, 0.1] as const) {
      beam(group, mats.dark, [spine0, y, z], [spine1, y, z], 0.026);
    }
  }
  for (let x = spine0; x <= spine1 + 1e-6; x += 0.3) {
    beam(group, mats.steel, [x, -0.1, -0.1], [x, 0.1, -0.1]);
    beam(group, mats.steel, [x, -0.1, 0.1], [x, 0.1, 0.1]);
    beam(group, mats.steel, [x, 0.1, -0.1], [x, 0.1, 0.1]);
    beam(group, mats.steel, [x, -0.1, -0.1], [x, -0.1, 0.1]);
  }

  // Pressurized module wrapped around the port end of the spine.
  cyl(group, mats.hull, 0.16, 0.5, -0.78, 0.12, 0, "x");
  cyl(group, mats.steel, 0.1, 0.08, -1.06, 0.12, 0, "x");
  box(group, mats.window, 0.22, 0.05, 0.14, -0.78, 0.27, 0);
  box(group, mats.steel, 0.14, 0.16, 0.14, -0.48, 0.14, 0);

  // Open slipway. Posts start on the top rails and meet the roof beams.
  for (const x of [-0.42, -0.08, 0.26, 0.58]) {
    for (const z of [-0.1, 0.1] as const) {
      beam(group, mats.steel, [x, 0.1, z], [x, 0.58, z], 0.032);
    }
    beam(group, mats.hull, [x, 0.56, -0.1], [x, 0.56, 0.1], 0.03);
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.046, 12, 10), mats.lamp);
    lamp.position.set(x, 0.52, 0);
    add(group, lamp);
  }
  beam(group, mats.hull, [-0.42, 0.56, -0.1], [0.58, 0.56, -0.1], 0.03);
  beam(group, mats.hull, [-0.42, 0.56, 0.1], [0.58, 0.56, 0.1], 0.03);
  beam(group, mats.dark, [-0.42, 0.28, -0.1], [0.58, 0.28, -0.1], 0.02);
  beam(group, mats.dark, [-0.42, 0.28, 0.1], [0.58, 0.28, 0.1], 0.02);

  // Radiators grown out of the spine, not hung in empty space.
  for (const side of [-1, 1] as const) {
    beam(group, mats.dark, [-0.15, 0.1, side * 0.1], [-0.15, 0.16, side * 0.5], 0.036);
    box(group, mats.radiator, 0.46, 0.4, 0.02, -0.15, 0.16, side * 0.5);
  }

  // Integrated truss along X, through the spine, out to the alpha joints.
  const trussY = 0;
  const trussZ = 0;
  beam(group, mats.steel, [-2.15, trussY, trussZ], [2.15, trussY, trussZ], 0.055);
  for (const y of [-0.06, 0.06] as const) {
    for (const z of [-0.06, 0.06] as const) {
      beam(group, mats.dark, [-2.05, y, z], [2.05, y, z], 0.02);
    }
  }
  for (const x of [-1.7, -1.15, -0.55, 0.55, 1.15, 1.7]) {
    beam(group, mats.steel, [x, -0.06, -0.06], [x, 0.06, 0.06], 0.02);
    beam(group, mats.steel, [x, -0.06, 0.06], [x, 0.06, -0.06], 0.02);
  }

  // Eight blankets: a dual pair on each end, in front of the truss and behind it.
  const wings: Array<[number, number, number]> = [];
  for (const end of [-1, 1] as const) {
    cyl(group, mats.dark, 0.09, 0.16, end * 1.28, 0, 0, "x");
    for (const face of [-1, 1] as const) {
      for (const deck of [-1, 1] as const) {
        const x = end * (face > 0 ? 1.72 : 2.08);
        const y = deck * 0.4;
        const z = face * 0.42;
        wings.push([x, y, z]);
      }
    }
  }
  for (const [x, y, z] of wings) {
    beam(group, mats.steel, [Math.sign(x) * 1.28, 0, 0], [x, y, z], 0.034);
    box(group, mats.solar, 1.25, 0.62, 0.022, x, y, z);
    const cells = 4;
    const span = 1.16;
    const gap = 0.035;
    const seg = (span - gap * (cells - 1)) / cells;
    let cursor = x - span / 2 + seg / 2;
    for (let i = 0; i < cells; i++) {
      box(group, mats.cell, seg, 0.52, 0.014, cursor, y, z + Math.sign(z) * 0.014);
      if (i < cells - 1) {
        const rib = cursor + seg / 2 + gap / 2;
        beam(group, mats.steel, [rib, y - 0.24, z], [rib, y + 0.24, z], 0.022);
      }
      cursor += seg + gap;
    }
    beam(group, mats.dark, [x - 0.5, y, z], [x + 0.5, y, z], 0.018);
  }

  return fit(group);
}

/** Two habitat rings on a docking spindle, with a dish and radiator fins. */
function spindleStation(): THREE.Group {
  const group = new THREE.Group();
  const mats = kit();
  cyl(group, mats.steel, 0.045, 1.45, 0, 0, 0);
  for (const y of [-0.55, -0.15, 0.22, 0.55]) cyl(group, mats.dark, 0.07, 0.05, 0, y, 0);

  const upper = new THREE.Mesh(new THREE.TorusGeometry(0.4, 0.055, 16, 80), mats.hull);
  upper.rotation.x = Math.PI / 2;
  upper.position.y = 0.32;
  add(group, upper);
  const upperGlow = new THREE.Mesh(new THREE.TorusGeometry(0.45, 0.012, 8, 72), mats.window);
  upperGlow.rotation.x = Math.PI / 2;
  upperGlow.position.y = 0.32;
  add(group, upperGlow);

  const lower = new THREE.Mesh(new THREE.TorusGeometry(0.46, 0.05, 16, 80), mats.hull);
  lower.rotation.x = Math.PI / 2;
  lower.position.y = -0.34;
  lower.userData.counterRing = true;
  lower.userData.baseYaw = 0.55;
  lower.rotation.y = 0.55;
  add(group, lower);
  const lowerGlow = new THREE.Mesh(new THREE.TorusGeometry(0.505, 0.011, 8, 72), mats.window);
  lowerGlow.rotation.x = Math.PI / 2;
  lowerGlow.position.y = -0.34;
  lowerGlow.userData.counterRing = true;
  lowerGlow.userData.baseYaw = 0.55;
  lowerGlow.rotation.y = 0.55;
  add(group, lowerGlow);

  for (let i = 0; i < 4; i++) {
    const angle = (i / 4) * Math.PI * 2;
    const dir = new THREE.Vector3(Math.cos(angle), 0, Math.sin(angle));
    const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.022, 0.022), mats.steel);
    spoke.position.copy(dir).multiplyScalar(0.2);
    spoke.position.y = 0.32;
    spoke.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), dir);
    add(group, spoke);
    const spokeB = spoke.clone();
    spokeB.position.y = -0.34;
    spokeB.rotation.y += 0.55;
    add(group, spokeB);
  }

  const dish = new THREE.Mesh(new THREE.SphereGeometry(0.16, 24, 16, 0, Math.PI * 2, 0, Math.PI * 0.48), mats.dish);
  dish.position.y = 0.78;
  add(group, dish);
  cyl(group, mats.dark, 0.012, 0.1, 0, 0.7, 0);
  const feed = new THREE.Mesh(new THREE.SphereGeometry(0.02, 8, 8), mats.lamp);
  feed.position.y = 0.66;
  add(group, feed);

  for (let i = 0; i < 4; i++) {
    const angle = (i / 4) * Math.PI * 2 + Math.PI / 8;
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.22, 0.012), mats.radiator);
    fin.position.set(Math.cos(angle) * 0.2, 0, Math.sin(angle) * 0.2);
    fin.rotation.y = -angle;
    add(group, fin);
  }
  for (const y of [0.32, -0.34]) {
    for (let i = 0; i < 6; i++) {
      const angle = (i / 6) * Math.PI * 2 + (y < 0 ? 0.55 : 0);
      const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.016, 8, 8), mats.lamp);
      const radius = y < 0 ? 0.46 : 0.4;
      lamp.position.set(Math.cos(angle) * radius, y + 0.06, Math.sin(angle) * radius);
      add(group, lamp);
    }
  }
  return fit(group);
}

export function createStation(concept: StationConcept = ACTIVE_STATION): THREE.Group {
  if (concept === "drydock") return drydockStation();
  if (concept === "spindle") return spindleStation();
  return torusStation();
}

/** Yaw for the whole station. A tagged ring spins the other way. */
export function poseStationYaw(root: THREE.Object3D, yaw: number): void {
  root.rotation.y = yaw;
  root.traverse((obj) => {
    if (obj === root || obj.userData.counterRing !== true) return;
    const base = typeof obj.userData.baseYaw === "number" ? obj.userData.baseYaw : 0;
    obj.rotation.y = base - yaw * 2;
  });
}
