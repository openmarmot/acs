import { BODIES, getBody, type BodyDef } from "@acs/astro";
import * as THREE from "three";
import { CHARIKLO_OBLIQUITY_DEG, asteroidGeometry, charikloRings } from "./asteroidShape";
import { SOLAR_HALO_LIMB_DIAMETERS, solarHaloProfile, solarHaloWorldDiameter } from "./solarHalo";
import { createStation, poseStationYaw } from "./stationShape";

export interface BodyNode {
  id: string;
  pivot: THREE.Group;
  mesh: THREE.Mesh;
  clouds?: THREE.Mesh;
  rings?: THREE.Mesh;
  glow?: THREE.Sprite;
  /** Minimum raycast radius in display units. The visible radius can be smaller. */
  pickRadius: number;
  /** Visible radius after the system-view speck floor. Ship markers read this. */
  shown: number;
  disposed: boolean;
}

const MAP_FILE: Record<string, string> = {
  sun: "sun.jpg",
  mercury: "mercury.jpg",
  venus: "venus.jpg",
  earth: "earth.jpg",
  mars: "mars.jpg",
  jupiter: "jupiter.jpg",
  saturn: "saturn.jpg",
  uranus: "uranus.jpg",
  neptune: "neptune.jpg",
  moon: "moon.jpg",
  phobos: "phobos.jpg",
  deimos: "deimos.jpg",
  io: "io.jpg",
  europa: "europa.jpg",
  ganymede: "ganymede.jpg",
  callisto: "callisto.jpg",
  titan: "titan.jpg",
  enceladus: "enceladus.jpg",
  rhea: "rhea.jpg",
  iapetus: "iapetus.jpg",
  triton: "triton.jpg",
  ceres: "ceres.jpg",
  vesta: "vesta.jpg",
  pluto: "pluto.jpg",
};

/** Approximate sidereal day, seconds. Negative is retrograde. */
const SPIN_S: Record<string, number> = {
  sun: 25.05 * 86400,
  mercury: 58.65 * 86400,
  venus: -243.02 * 86400,
  earth: 86164,
  mars: 88642,
  jupiter: 35730,
  saturn: 38054,
  uranus: -62064,
  neptune: 57996,
  moon: 27.322 * 86400,
  bennu: 4.296061 * 3600,
  eros: 5.27 * 3600,
  didymos: 2.26 * 3600,
  dimorphos: 11.37 * 3600,
  hektor: 6.924 * 3600,
  chariklo: 7.004 * 3600,
  eris: 25.9 * 3600,
  /** A habitat wheel, not a sidereal day. Short enough that the observer shows it turning. */
  earth_l5: 90 * 60,
};

/** Axial tilt relative to the ecliptic, degrees. Saturn's rings share this pivot. */
const OBLIQUITY_DEG: Record<string, number> = {
  earth: 23.44,
  mars: 25.19,
  jupiter: 3.13,
  saturn: 26.73,
  uranus: 97.77,
  neptune: 28.32,
};

const sphereGeo = new THREE.SphereGeometry(1, 48, 32);
const sunGeo = new THREE.SphereGeometry(1, 64, 48);

const loader = new THREE.TextureLoader();

function roughnessFor(body: BodyDef): number {
  if (body.id === "bennu") return 0.96;
  if (body.id === "didymos") return 0.9;
  if (body.id === "dimorphos") return 0.88;
  if (body.id === "eris") return 0.42;
  if (body.id === "chariklo") return 0.93;
  if (body.id === "hektor") return 0.94;
  if (body.id === "eros") return 0.82;
  if (body.id === "europa" || body.id === "enceladus" || body.id === "triton") return 0.36;
  if (body.id === "titan") return 0.7;
  if (body.kind === "planet" && body.radiusKm > 20_000) return 0.86;
  if (body.kind === "star") return 1;
  return 0.88;
}

function metalnessFor(id: string): number {
  if (id === "psyche") return 0.45;
  if (id === "eros") return 0.08;
  return 0.02;
}

function tintFor(id: string): number {
  if (id === "titan") return 0xf0d2a6;
  return 0xffffff;
}

function warnMissingTexture(url: string): void {
  console.warn(`Texture failed to load (${url}). Using a generated fallback instead of an untextured surface.`);
}

/** Soft annulus used when saturn_ring.png cannot be loaded. */
function ringFallbackTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 32;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas 2d unavailable");
  const grd = ctx.createLinearGradient(0, 0, 512, 0);
  grd.addColorStop(0, "rgba(170, 160, 140, 0)");
  grd.addColorStop(0.18, "rgba(206, 192, 164, 0.9)");
  grd.addColorStop(0.62, "rgba(140, 128, 110, 0.45)");
  grd.addColorStop(0.84, "rgba(168, 154, 128, 0.75)");
  grd.addColorStop(1, "rgba(90, 82, 70, 0)");
  ctx.fillStyle = grd;
  ctx.fillRect(0, 0, 512, 32);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

const SOLAR_HALO_TEXELS = 512;
const haloPoint = new THREE.Vector3();

function clamp8(value: number): number {
  return Math.min(255, Math.max(0, Math.round(value)));
}

/** Soft radial sprite. Dither keeps the 8-bit ramp from banding. */
function solarHaloTexture(): THREE.CanvasTexture | null {
  const size = SOLAR_HALO_TEXELS;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const image = ctx.createImageData(size, size);
  const data = image.data;
  const center = (size - 1) / 2;
  const radius = size * 0.5;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const t = Math.min(1, Math.hypot(x - center, y - center) / radius);
      const sample = solarHaloProfile(t);
      const n = hash(x, y, 3) - 0.5;
      const i = (y * size + x) * 4;
      data[i] = clamp8(sample.r + n);
      data[i + 1] = clamp8(sample.g + n);
      data[i + 2] = clamp8(sample.b + n);
      data[i + 3] = clamp8(sample.a * 255 + n);
    }
  }
  ctx.putImageData(image, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.needsUpdate = true;
  return texture;
}

function fitSolarHalo(glow: THREE.Sprite, mesh: THREE.Mesh, renderer: THREE.WebGLRenderer, camera: THREE.Camera): void {
  if (!(camera instanceof THREE.PerspectiveCamera)) return;
  const radiusKm = Math.max(mesh.scale.x, 1e-4);
  mesh.getWorldPosition(haloPoint);
  const distanceKm = Math.max(haloPoint.distanceTo(camera.position), 1e-3);
  const cssHeight = renderer.domElement.clientHeight || 1;
  const diameter = solarHaloWorldDiameter(radiusKm, distanceKm, camera.fov, cssHeight);
  const local = diameter / radiusKm;
  glow.scale.set(local, local, 1);
  glow.updateMatrixWorld(true);
}

function prepareTexture(texture: THREE.Texture, renderer: THREE.WebGLRenderer, colorSpace: THREE.ColorSpace): void {
  texture.colorSpace = colorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  texture.needsUpdate = true;
}

function hash(x: number, y: number, seed: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7 + seed * 17.13) * 43758.5453;
  return n - Math.floor(n);
}

function fade(t: number): number {
  return t * t * (3 - 2 * t);
}

function noise(x: number, y: number, seed: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const tx = fade(x - x0);
  const ty = fade(y - y0);
  const a = hash(x0, y0, seed) + (hash(x0 + 1, y0, seed) - hash(x0, y0, seed)) * tx;
  const b = hash(x0, y0 + 1, seed) + (hash(x0 + 1, y0 + 1, seed) - hash(x0, y0 + 1, seed)) * tx;
  return a + (b - a) * ty;
}

function fbm(x: number, y: number, seed: number): number {
  let v = 0;
  let amp = 0.5;
  let freq = 1;
  for (let i = 0; i < 5; i++) {
    v += amp * noise(x * freq, y * freq, seed + i * 19);
    amp *= 0.5;
    freq *= 2;
  }
  return v;
}

function palette(id: string): { low: number[]; high: number[]; speckle: boolean; craters: number; rim: string } {
  if (id === "eris") return { low: [148, 160, 174], high: [244, 247, 250], speckle: false, craters: 42, rim: "rgba(255, 255, 255, 0.72)" };
  if (id === "bennu") return { low: [10, 10, 12], high: [62, 60, 56], speckle: true, craters: 40, rim: "rgba(120, 116, 108, 0.22)" };
  if (id === "didymos") return { low: [78, 74, 68], high: [176, 168, 154], speckle: true, craters: 52, rim: "rgba(214, 206, 190, 0.28)" };
  if (id === "dimorphos") return { low: [96, 94, 90], high: [198, 194, 186], speckle: true, craters: 28, rim: "rgba(230, 226, 216, 0.26)" };
  if (id === "chariklo") return { low: [14, 16, 18], high: [118, 126, 134], speckle: true, craters: 70, rim: "rgba(198, 210, 220, 0.32)" };
  if (id === "hektor") return { low: [22, 10, 7], high: [118, 52, 30], speckle: false, craters: 84, rim: "rgba(176, 84, 48, 0.3)" };
  if (id === "eros") return { low: [92, 68, 46], high: [198, 162, 118], speckle: false, craters: 96, rim: "rgba(255, 228, 196, 0.2)" };
  if (id === "psyche") return { low: [48, 44, 36], high: [196, 176, 122], speckle: true, craters: 28, rim: "rgba(255, 255, 255, 0.14)" };
  if (id === "pallas") return { low: [36, 34, 32], high: [118, 112, 102], speckle: false, craters: 64, rim: "rgba(255, 255, 255, 0.1)" };
  if (id === "titania" || id === "oberon") return { low: [62, 72, 82], high: [188, 198, 204], speckle: false, craters: 64, rim: "rgba(255, 255, 255, 0.1)" };
  return { low: [58, 52, 46], high: [154, 144, 128], speckle: false, craters: 64, rim: "rgba(255, 255, 255, 0.1)" };
}

/** Generated surface for bodies with no published global map. Eris is bright methane-nitrogen ice. The others are rock. */
export function proceduralTexture(id: string): THREE.CanvasTexture {
  const width = 768;
  const height = 384;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas 2d unavailable");
  const image = ctx.createImageData(width, height);
  const { low, high, speckle, craters, rim } = palette(id);
  let seed = 2166136261;
  for (const ch of id) seed = Math.imul(seed ^ ch.charCodeAt(0), 16777619);
  seed >>>= 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const u = x / width;
      const v = y / height;
      const n = fbm(u * 7, v * 4, seed);
      const grain = hash(x, y, seed);
      let t = Math.min(1, Math.max(0, n * 0.85 + grain * 0.15));
      if (id === "bennu") {
        const lat = Math.abs(v - 0.5) * 2;
        t = Math.min(1, t * (0.7 + 0.22 * (1 - lat * 0.45)));
        if (grain > 0.86) t = Math.min(1, t + 0.32);
      } else if (id === "didymos") {
        const lat = Math.abs(v - 0.5) * 2;
        t = Math.min(1, t * (0.62 + 0.18 * (1 - lat)));
        if (lat < 0.22) t = Math.min(1, t + 0.28 * (1 - lat / 0.22));
        if (lat > 0.62) t *= 0.72;
        if (grain > 0.88) t = Math.min(1, t + 0.26);
      } else if (id === "dimorphos") {
        t = Math.min(1, t * 0.92 + 0.08);
        if (grain > 0.87) t = Math.min(1, t + 0.3);
        if (u > 0.42 && u < 0.62) t *= 0.9;
      } else if (id === "hektor") {
        t *= 0.74 + 0.26 * grain;
      } else if (id === "chariklo") {
        t *= 0.58 + 0.28 * grain;
        if (grain > 0.9) t = Math.min(1, t + 0.34);
      } else if (id === "eris") {
        const lat = Math.abs(v - 0.5) * 2;
        const plain = fbm(u * 2.4, v * 1.6, seed + 11);
        const frost = fbm(u * 9, v * 5, seed + 29);
        t = 0.55 + 0.28 * n + 0.16 * plain;
        if (frost > 0.58) t += 0.08;
        if (lat > 0.72) t += 0.1 * ((lat - 0.72) / 0.28);
        t = Math.min(1, Math.max(0.28, t));
      } else if (speckle && grain > 0.92) t = Math.min(1, t + 0.35);
      const i = (y * width + x) * 4;
      image.data[i] = low[0]! + (high[0]! - low[0]!) * t;
      image.data[i + 1] = low[1]! + (high[1]! - low[1]!) * t;
      image.data[i + 2] = low[2]! + (high[2]! - low[2]!) * t;
      image.data[i + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  const rng = (n: number) => hash(n, n * 3, seed);
  for (let i = 0; i < craters; i++) {
    const cx = rng(i + 1) * width;
    const cy = rng(i + 40) * height;
    const r = 2 + rng(i + 80) * (id === "bennu" || id === "didymos" ? 8 : id === "dimorphos" ? 6 : id === "eris" ? 12 : id === "chariklo" ? 14 : id === "hektor" ? 16 : id === "eros" ? 22 : speckle ? 10 : 18);
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = id === "eris"
      ? `rgba(118, 132, 148, ${0.16 + rng(i + 7) * 0.14})`
      : `rgba(0, 0, 0, ${0.16 + rng(i + 7) * (id === "bennu" ? 0.35 : 0.25)})`;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.72, 0, Math.PI * 2);
    ctx.strokeStyle = rim;
    ctx.lineWidth = Math.max(1, r * 0.12);
    ctx.stroke();
  }
  if (id === "bennu" || id === "didymos" || id === "dimorphos") {
    const count = id === "dimorphos" ? 90 : 70;
    for (let i = 0; i < count; i++) {
      const cx = rng(i + 200) * width;
      const cy = rng(i + 260) * height;
      const r = 1.5 + rng(i + 320) * (id === "dimorphos" ? 4 : 5);
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      const tone = id === "didymos" ? "196, 188, 172" : id === "dimorphos" ? "214, 210, 200" : "150, 146, 138";
      ctx.fillStyle = `rgba(${tone}, ${0.25 + rng(i + 340) * 0.45})`;
      ctx.fill();
    }
  }
  if (id === "eris") {
    for (let i = 0; i < 7; i++) {
      const cx = rng(i + 400) * width;
      const cy = rng(i + 440) * height;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(rng(i + 560) * Math.PI);
      ctx.beginPath();
      ctx.ellipse(0, 0, 36 + rng(i + 480) * 84, 16 + rng(i + 520) * 32, 0, 0, Math.PI * 2);
      ctx.fillStyle = i % 2 === 0
        ? `rgba(232, 238, 244, ${0.28 + rng(i + 600) * 0.22})`
        : `rgba(168, 180, 194, ${0.14 + rng(i + 600) * 0.12})`;
      ctx.fill();
      ctx.restore();
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.needsUpdate = true;
  return texture;
}

function radialRingGeometry(inner: number, outer: number): THREE.BufferGeometry {
  const geo = new THREE.RingGeometry(inner, outer, 192, 1);
  const pos = geo.getAttribute("position");
  const uv = geo.getAttribute("uv");
  for (let i = 0; i < pos.count; i++) {
    const radius = Math.hypot(pos.getX(i), pos.getY(i));
    const t = outer === inner ? 0 : (radius - inner) / (outer - inner);
    uv.setXY(i, t, 0.5);
  }
  uv.needsUpdate = true;
  return geo;
}

function applyMap(node: BodyNode, texture: THREE.Texture, renderer: THREE.WebGLRenderer): void {
  prepareTexture(texture, renderer, THREE.SRGBColorSpace);
  const material = node.mesh.material as THREE.MeshStandardMaterial | THREE.MeshBasicMaterial;
  material.map = texture;
  material.color.set(tintFor(node.id));
  material.needsUpdate = true;
}

function attachRaycast(node: BodyNode): void {
  const center = new THREE.Vector3();
  const hit = new THREE.Vector3();
  const sphere = new THREE.Sphere();
  node.mesh.raycast = (raycaster, intersects) => {
    node.mesh.getWorldPosition(center);
    sphere.center.copy(center);
    sphere.radius = Math.max(node.mesh.scale.x, node.pickRadius);
    const point = raycaster.ray.intersectSphere(sphere, hit);
    if (!point) return;
    const distance = raycaster.ray.origin.distanceTo(point);
    if (distance < raycaster.near || distance > raycaster.far) return;
    intersects.push({ distance, point: point.clone(), object: node.mesh });
  };
}

export function createBodies(renderer: THREE.WebGLRenderer): BodyNode[] {
  const nodes: BodyNode[] = [];
  for (const body of BODIES) {
    const pivot = new THREE.Group();
    const tilt = OBLIQUITY_DEG[body.id];
    if (tilt) pivot.rotation.z = (tilt * Math.PI) / 180;
    if (body.id === "chariklo") pivot.rotation.x = (CHARIKLO_OBLIQUITY_DEG * Math.PI) / 180;
    const station = body.kind === "station";
    const material =
      body.kind === "star"
        ? new THREE.MeshBasicMaterial({ color: body.color, toneMapped: false })
        : new THREE.MeshStandardMaterial({
            color: body.color,
            roughness: roughnessFor(body),
            metalness: metalnessFor(body.id),
          });
    const shape = station ? null : asteroidGeometry(body.id);
    const mesh = new THREE.Mesh(
      shape ?? (body.kind === "star" ? sunGeo : station ? new THREE.SphereGeometry(1, 10, 8) : sphereGeo),
      station ? new THREE.MeshBasicMaterial({ visible: false }) : material,
    );
    if (station) mesh.add(createStation());
    mesh.userData.bodyId = body.id;
    if (body.id === "chariklo") mesh.add(charikloRings("observer"));
    pivot.add(mesh);
    const node: BodyNode = { id: body.id, pivot, mesh, pickRadius: 0.7, shown: 1, disposed: false };
    attachRaycast(node);

    const file = station ? undefined : MAP_FILE[body.id];
    if (file) {
      loader.load(
        `/textures/${file}`,
        (texture) => {
          if (node.disposed) {
            texture.dispose();
            return;
          }
          applyMap(node, texture, renderer);
        },
        undefined,
        () => {
          if (node.disposed) return;
          warnMissingTexture(`/textures/${file}`);
          applyMap(node, proceduralTexture(body.id), renderer);
        },
      );
    } else if (!station) {
      applyMap(node, proceduralTexture(body.id), renderer);
    }

    if (body.id === "earth") {
      const clouds = new THREE.Mesh(
        sphereGeo,
        new THREE.MeshStandardMaterial({
          color: 0xffffff,
          transparent: true,
          opacity: 0,
          depthWrite: false,
          roughness: 0.95,
          metalness: 0,
        }),
      );
      clouds.scale.setScalar(1.012);
      clouds.raycast = () => undefined;
      clouds.renderOrder = 2;
      mesh.add(clouds);
      node.clouds = clouds;
      loader.load(
        "/textures/earth_clouds.jpg",
        (texture) => {
          if (node.disposed) {
            texture.dispose();
            return;
          }
          prepareTexture(texture, renderer, THREE.NoColorSpace);
          const cloudMat = clouds.material as THREE.MeshStandardMaterial;
          cloudMat.alphaMap = texture;
          cloudMat.opacity = 0.88;
          cloudMat.needsUpdate = true;
        },
        undefined,
        () => {
          console.warn("Texture failed to load (/textures/earth_clouds.jpg). Clouds stay hidden instead of an untextured shell.");
        },
      );
    }

    if (body.id === "saturn") {
      const rings = new THREE.Mesh(
        radialRingGeometry(1.15, 2.35),
        new THREE.MeshStandardMaterial({
          color: 0xffffff,
          side: THREE.DoubleSide,
          transparent: true,
          alphaTest: 0.05,
          roughness: 0.62,
          metalness: 0,
          depthWrite: true,
        }),
      );
      rings.rotation.x = Math.PI / 2;
      rings.raycast = () => undefined;
      rings.renderOrder = 2;
      pivot.add(rings);
      node.rings = rings;
      const applyRing = (texture: THREE.Texture) => {
        if (node.disposed) {
          texture.dispose();
          return;
        }
        prepareTexture(texture, renderer, THREE.SRGBColorSpace);
        texture.wrapS = THREE.ClampToEdgeWrapping;
        const ringMat = rings.material as THREE.MeshStandardMaterial;
        ringMat.map = texture;
        ringMat.needsUpdate = true;
      };
      loader.load(
        "/textures/saturn_ring.png",
        applyRing,
        undefined,
        () => {
          if (node.disposed) return;
          warnMissingTexture("/textures/saturn_ring.png");
          applyRing(ringFallbackTexture());
        },
      );
    }

    if (body.id === "sun") {
      const glowTex = solarHaloTexture();
      if (!glowTex) {
        console.warn("Could not draw the solar halo. Skipping it so an untextured sprite is not added to the Sun.");
      } else {
        const glow = new THREE.Sprite(
          new THREE.SpriteMaterial({
            map: glowTex,
            transparent: true,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
            depthTest: true,
            toneMapped: false,
          }),
        );
        // Local scale is in solar radii. fitSolarHalo replaces it each frame
        // from the camera distance; this is only the first-frame size.
        glow.scale.set(SOLAR_HALO_LIMB_DIAMETERS, SOLAR_HALO_LIMB_DIAMETERS, 1);
        glow.center.set(0.5, 0.5);
        glow.raycast = () => undefined;
        glow.frustumCulled = false;
        glow.renderOrder = 1;
        glow.onBeforeRender = (renderer, _scene, camera) => {
          fitSolarHalo(glow, mesh, renderer, camera);
        };
        mesh.add(glow);
        node.glow = glow;
      }
    }

    nodes.push(node);
  }
  return nodes;
}

export function setRingRadii(node: BodyNode, inner: number, outer: number): void {
  const rings = node.rings;
  if (!rings) return;
  const prev = rings.userData as { inner?: number; outer?: number };
  if (prev.inner === inner && prev.outer === outer) return;
  const next = radialRingGeometry(inner, outer);
  rings.geometry.dispose();
  rings.geometry = next;
  rings.userData = { inner, outer };
}

export function spinBody(node: BodyNode, t: number): void {
  const period = SPIN_S[node.id] ?? 1.4 * 86400;
  const turn = ((t / period) % 1 + 1) % 1;
  const kind = getBody(node.id).kind;
  if (kind === "station") {
    // Rock in place so the solar wings stay face-on instead of edge-on.
    poseStationYaw(node.mesh, Math.sin(turn * Math.PI * 2) * 0.6);
    return;
  }
  if (node.id === "bennu" || node.id === "eros" || node.id === "hektor" || node.id === "chariklo" || node.id === "didymos" || node.id === "dimorphos") {
    node.mesh.rotation.y = turn * Math.PI * 2;
    return;
  }
  const material = node.mesh.material as THREE.MeshBasicMaterial | THREE.MeshStandardMaterial;
  if (material.map) material.map.offset.x = turn;
  if (node.clouds) {
    const clouds = node.clouds.material as THREE.MeshStandardMaterial;
    if (clouds.alphaMap) clouds.alphaMap.offset.x = ((t / (period * 0.82)) % 1 + 1) % 1;
  }
}

export function disposeBodies(nodes: BodyNode[]): void {
  const geos = new Set<THREE.BufferGeometry>();
  const textures = new Set<THREE.Texture>();
  const materials = new Set<THREE.Material>();
  for (const node of nodes) {
    node.disposed = true;
    node.pivot.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry) geos.add(mesh.geometry);
      const listed = mesh.material;
      const mats = Array.isArray(listed) ? listed : listed ? [listed] : [];
      for (const mat of mats) {
        materials.add(mat);
        const textured = mat as THREE.MeshStandardMaterial;
        if (textured.map) textures.add(textured.map);
        if (textured.alphaMap) textures.add(textured.alphaMap);
      }
    });
  }
  for (const geo of geos) geo.dispose();
  for (const texture of textures) texture.dispose();
  for (const mat of materials) mat.dispose();
}
