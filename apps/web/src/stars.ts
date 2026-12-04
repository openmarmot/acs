import { AU_KM } from "@acs/astro";
import * as THREE from "three";

/**
 * OrbitControls dolly limit, measured from the focus target, in kilometers.
 * Far enough that Eris's aphelion still fits in the frame when the target is
 * the Sun. The shell is recentered on the camera, so a flight out to this
 * limit still has a full sky.
 */
export const CAMERA_MAX_AU = 260;
export const CAMERA_MAX_DISTANCE = CAMERA_MAX_AU * AU_KM;

/**
 * Initial observer clip planes, in kilometers. The solar pass replaces these
 * every frame. The star shell is a separate pass with its own clip range.
 */
export const CAMERA_NEAR = 1;
export const CAMERA_FAR = CAMERA_MAX_DISTANCE * 2;

/**
 * Backdrop radius in the star pass's own coordinates, not solar kilometers.
 * The shell is drawn in a separate pass, recentered on the camera, with clip
 * planes that bracket this radius. A star stays a point, and the solar pass
 * cannot clip the sky.
 */
export const STAR_SHELL_RADIUS = 12_000;

/** Star-pass clip planes. The shell sits strictly between them. */
export const STAR_SHELL_NEAR = STAR_SHELL_RADIUS * 0.5;
export const STAR_SHELL_FAR = STAR_SHELL_RADIUS * 1.5;

/** Screen size of the fine background field. Stars do not grow as the camera moves. */
export const STAR_PIXEL_SIZE = 2;

/** Screen size of the brighter hero stars. Still a dot, not an object. */
export const STAR_HERO_PIXEL_SIZE = 3.4;

/** Fine stars spread over the whole sky, with a gentle galactic-band concentration. */
export const STAR_COUNT = 3600;

/** Brighter stars. Uniform, so the band stays a density wash rather than a stripe of giants. */
export const STAR_HERO_COUNT = 600;

/** Share of background stars drawn near the tilted galactic plane. */
const BAND_FRACTION = 0.35;

/** Gaussian latitude of that plane, in radians. Wide enough to read as a wash. */
const BAND_SIGMA = (8 * Math.PI) / 180;

/**
 * Pole of the galactic plane, in Three.js world space (Y up, ecliptic is XZ).
 * From the default system camera the great circle runs upper-left to lower-right,
 * clear of the horizontal orbit lines.
 */
const GALACTIC_POLE = { x: -0.46370459, y: -0.81744041, z: 0.34171513 };
const GALACTIC_T1 = { x: -0.59324187, y: 0, z: -0.80502428 };
const GALACTIC_T2 = { x: 0.65805937, y: -0.57601318, z: -0.48493988 };

const HERO_TINTS = ["#cfe2ff", "#ffffff", "#fff3d6", "#ffe4b5"] as const;

/**
 * Random directions on a sphere of `radius`. Every point is at that
 * radius, so none of them sit inside the solar system or on the camera.
 */
export function starShellPositions(
  count = STAR_COUNT,
  radius = STAR_SHELL_RADIUS,
  random: () => number = Math.random,
): Float32Array {
  const data = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const z = random() * 2 - 1;
    const theta = random() * Math.PI * 2;
    const ring = Math.sqrt(Math.max(0, 1 - z * z));
    data[i * 3] = radius * ring * Math.cos(theta);
    data[i * 3 + 1] = radius * z;
    data[i * 3 + 2] = radius * ring * Math.sin(theta);
  }
  return data;
}

/** mulberry32. The same seed always rebuilds the same sky. */
function starRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Background field. `bandFraction` of the stars sit near the tilted plane;
 * the rest are uniform, so the plane is a soft density change.
 */
export function galacticPositions(
  count = STAR_COUNT,
  radius = STAR_SHELL_RADIUS,
  random: () => number = Math.random,
  bandFraction = BAND_FRACTION,
): Float32Array {
  const data = new Float32Array(count * 3);
  const bandCount = Math.round(count * bandFraction);
  for (let i = 0; i < count; i++) {
    let x: number;
    let y: number;
    let z: number;
    if (i < bandCount) {
      const u1 = Math.max(random(), 1e-9);
      const u2 = random();
      const lat = Math.max(-1.15, Math.min(1.15, Math.sqrt(-2 * Math.log(u1)) * Math.cos(Math.PI * 2 * u2) * BAND_SIGMA));
      const lon = random() * Math.PI * 2;
      const cl = Math.cos(lat);
      const sl = Math.sin(lat);
      const cLon = cl * Math.cos(lon);
      const sLon = cl * Math.sin(lon);
      x = GALACTIC_T1.x * cLon + GALACTIC_T2.x * sLon + GALACTIC_POLE.x * sl;
      y = GALACTIC_T1.y * cLon + GALACTIC_T2.y * sLon + GALACTIC_POLE.y * sl;
      z = GALACTIC_T1.z * cLon + GALACTIC_T2.z * sLon + GALACTIC_POLE.z * sl;
    } else {
      const uz = random() * 2 - 1;
      const theta = random() * Math.PI * 2;
      const ring = Math.sqrt(Math.max(0, 1 - uz * uz));
      x = ring * Math.cos(theta);
      y = uz;
      z = ring * Math.sin(theta);
    }
    data[i * 3] = radius * x;
    data[i * 3 + 1] = radius * y;
    data[i * 3 + 2] = radius * z;
  }
  return data;
}

/**
 * Crisp disc with a short anti-aliased fringe.
 * Mipmaps are off: a 2px point would otherwise sample a blurred mip and vanish.
 */
function starDot(): THREE.Texture | null {
  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    console.warn("Could not draw a star dot. Stars stay untextured points.");
    return null;
  }
  const center = size / 2;
  const grd = ctx.createRadialGradient(center, center, 0, center, center, center);
  grd.addColorStop(0, "rgba(255,255,255,1)");
  grd.addColorStop(0.42, "rgba(255,255,255,1)");
  grd.addColorStop(0.62, "rgba(255,255,255,0.55)");
  grd.addColorStop(0.82, "rgba(255,255,255,0.08)");
  grd.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = grd;
  ctx.fillRect(0, 0, size, size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.generateMipmaps = false;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

/** sRGB hex, then scaled. `brightness` multiplies the linear color. */
function paint(color: THREE.Color, hex: string, brightness: number): void {
  color.set(hex);
  color.multiplyScalar(brightness);
}

function colorAttribute(count: number, paintStar: (color: THREE.Color, random: () => number) => void, seed: number): THREE.BufferAttribute {
  const data = new Float32Array(count * 3);
  const color = new THREE.Color();
  const random = starRandom(seed);
  for (let i = 0; i < count; i++) {
    paintStar(color, random);
    data[i * 3] = color.r;
    data[i * 3 + 1] = color.g;
    data[i * 3 + 2] = color.b;
  }
  return new THREE.BufferAttribute(data, 3);
}

function layerPoints(positions: Float32Array, colors: THREE.BufferAttribute, size: number, map: THREE.Texture | null): THREE.Points {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("color", colors);
  const material = new THREE.PointsMaterial({
    color: 0xffffff,
    size,
    sizeAttenuation: false,
    map: map ?? undefined,
    transparent: map != null,
    alphaTest: map ? 0.02 : 0,
    depthWrite: false,
    vertexColors: true,
  });
  const points = new THREE.Points(geometry, material);
  // The lens sits at the shell's center. A bounding-sphere test against that
  // camera is the near-plane edge case this sky should never depend on.
  points.frustumCulled = false;
  return points;
}

function heroTint(random: () => number): string {
  const index = Math.min(HERO_TINTS.length - 1, Math.floor(random() * HERO_TINTS.length));
  return HERO_TINTS[index] ?? "#ffffff";
}

/**
 * Two layers on a shell the camera cannot reach. Pixel size does not grow with zoom.
 * The group is not added to the world scene: draw it before the bodies, then
 * clear depth, so a planet farther than the shell cannot hide behind the points.
 */
export function createStarfield(): THREE.Group {
  const map = starDot();
  const group = new THREE.Group();
  group.frustumCulled = false;
  group.add(
    layerPoints(
      galacticPositions(STAR_COUNT, STAR_SHELL_RADIUS, starRandom(0xa5c0c1)),
      colorAttribute(STAR_COUNT, (color, random) => {
        const hex = random() < 0.45 ? "#c9d6ea" : "#eef2f7";
        paint(color, hex, 0.34 + random() * 0.34);
      }, 0xa5c0c2),
      STAR_PIXEL_SIZE,
      map,
    ),
  );
  group.add(
    layerPoints(
      starShellPositions(STAR_HERO_COUNT, STAR_SHELL_RADIUS, starRandom(0xa5c0c3)),
      colorAttribute(STAR_HERO_COUNT, (color, random) => {
        paint(color, heroTint(random), 0.88 + random() * 0.12);
      }, 0xa5c0c4),
      STAR_HERO_PIXEL_SIZE,
      map,
    ),
  );
  return group;
}

/**
 * Recenter the shell on the lens. Position only: rotating with the camera
 * would freeze the stars on the screen. Call this after the camera moves
 * and before the sky pass.
 */
export function anchorStarfield(stars: THREE.Group, cameraPosition: THREE.Vector3): void {
  stars.position.copy(cameraPosition);
}

export function disposeStarfield(stars: THREE.Group): void {
  const maps = new Set<THREE.Texture>();
  for (const child of stars.children) {
    if (!(child instanceof THREE.Points)) continue;
    child.geometry.dispose();
    const material = child.material as THREE.PointsMaterial;
    if (material.map) maps.add(material.map);
    material.dispose();
  }
  for (const map of maps) map.dispose();
}
