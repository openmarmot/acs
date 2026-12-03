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
 * Stanford torus. A wheel reads as a station even on the small Earth-view
 * speck and on the solar-system card, and the glowing rim survives that scale.
 */
export const ACTIVE_STATION: StationConcept = "torus";

interface Kit {
  steel: THREE.MeshStandardMaterial;
  dark: THREE.MeshStandardMaterial;
  hull: THREE.MeshStandardMaterial;
  window: THREE.MeshStandardMaterial;
  lamp: THREE.MeshStandardMaterial;
  solar: THREE.MeshStandardMaterial;
  radiator: THREE.MeshStandardMaterial;
  dish: THREE.MeshStandardMaterial;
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
      color: 0x1a3f72,
      metalness: 0.42,
      roughness: 0.28,
      emissive: 0x0a2248,
      emissiveIntensity: 0.4,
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

function fit(group: THREE.Group): THREE.Group {
  const bounds = new THREE.Box3().setFromObject(group);
  const center = bounds.getCenter(new THREE.Vector3());
  for (const child of group.children) child.position.sub(center);
  const fitted = new THREE.Box3().setFromObject(group);
  const radius = fitted.getBoundingSphere(new THREE.Sphere()).radius;
  group.scale.setScalar(0.94 / Math.max(radius, 1e-6));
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

/** Open gantry slipway on a truss spine, with work lights, modules, and solar wings. */
function drydockStation(): THREE.Group {
  const group = new THREE.Group();
  const mats = kit();
  const spine = 1.55;
  const half = spine / 2;
  for (const y of [-0.1, 0.1]) {
    for (const z of [-0.1, 0.1]) box(group, mats.dark, spine, 0.02, 0.02, 0, y, z);
  }
  for (let x = -half; x <= half + 1e-6; x += 0.28) {
    box(group, mats.steel, 0.018, 0.2, 0.018, x, 0, 0.1);
    box(group, mats.steel, 0.018, 0.2, 0.018, x, 0, -0.1);
    box(group, mats.steel, 0.018, 0.018, 0.2, x, 0.1, 0);
    box(group, mats.steel, 0.018, 0.018, 0.2, x, -0.1, 0);
  }

  // Open slipway: uprights and a roof beam, no floor, so a hull can sit in the bay.
  for (const x of [-0.42, -0.14, 0.14, 0.42]) {
    box(group, mats.steel, 0.03, 0.46, 0.03, x, 0.28, 0.22);
    box(group, mats.steel, 0.03, 0.46, 0.03, x, 0.28, -0.22);
    box(group, mats.hull, 0.04, 0.03, 0.5, x, 0.5, 0);
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.045, 12, 10), mats.lamp);
    lamp.position.set(x, 0.44, 0);
    add(group, lamp);
  }
  box(group, mats.hull, 0.92, 0.025, 0.03, 0, 0.5, 0.22);
  box(group, mats.hull, 0.92, 0.025, 0.03, 0, 0.5, -0.22);
  box(group, mats.dark, 0.7, 0.02, 0.02, 0, 0.22, 0.22);
  box(group, mats.dark, 0.7, 0.02, 0.02, 0, 0.22, -0.22);

  cyl(group, mats.hull, 0.12, 0.36, -1.02, 0.12, 0, "x");
  box(group, mats.window, 0.18, 0.07, 0.12, -1.02, 0.22, 0);
  box(group, mats.steel, 0.16, 0.2, 0.16, -0.78, 0.16, 0);
  cyl(group, mats.dark, 0.045, 0.16, 0.95, 0.1, 0, "x");

  box(group, mats.solar, 0.016, 0.62, 0.28, 1.18, 0.22, 0.34);
  box(group, mats.solar, 0.016, 0.62, 0.28, 1.18, 0.22, -0.34);
  cyl(group, mats.dark, 0.012, 0.62, 1.18, 0.22, 0, "z");
  for (const z of [-0.34, 0.34]) {
    for (const y of [0.02, 0.22, 0.42]) box(group, mats.steel, 0.02, 0.012, 0.26, 1.19, y, z);
  }
  box(group, mats.radiator, 0.2, 0.36, 0.012, -0.4, 0.34, 0.42);
  box(group, mats.radiator, 0.2, 0.36, 0.012, -0.4, 0.34, -0.42);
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
