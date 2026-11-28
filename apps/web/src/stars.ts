import * as THREE from "three";

/**
 * The camera cannot dolly past this. The star shell sits outside it, so a star
 * can never pass in front of the lens. A size-attenuated point that close is
 * drawn as a large untextured square: gl_PointSize divides by view depth.
 */
export const CAMERA_MAX_DISTANCE = 6000;

/** Backdrop radius, comfortably beyond the farthest camera dolly. */
export const STAR_SHELL_RADIUS = 12_000;

/** Constant screen size. Stars are a backdrop, not objects the view can approach. */
export const STAR_PIXEL_SIZE = 1.5;

export const STAR_COUNT = 1200;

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

function starDot(): THREE.Texture | null {
  const canvas = document.createElement("canvas");
  canvas.width = 32;
  canvas.height = 32;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    console.warn("Could not draw a star dot. Stars stay 1.5px points instead of untextured squares.");
    return null;
  }
  const grd = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
  grd.addColorStop(0, "rgba(255,255,255,1)");
  grd.addColorStop(0.55, "rgba(255,255,255,0.9)");
  grd.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = grd;
  ctx.fillRect(0, 0, 32, 32);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

/** Distant dots. Pixel size does not grow as the camera zooms or flies past. */
export function createStarfield(): THREE.Points {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(starShellPositions(), 3));
  const map = starDot();
  const material = new THREE.PointsMaterial({
    color: 0x9aa6b8,
    size: STAR_PIXEL_SIZE,
    sizeAttenuation: false,
    map: map ?? undefined,
    transparent: map != null,
    alphaTest: map ? 0.35 : 0,
    depthWrite: false,
  });
  return new THREE.Points(geometry, material);
}

export function disposeStarfield(stars: THREE.Points): void {
  stars.geometry.dispose();
  const material = stars.material as THREE.PointsMaterial;
  material.map?.dispose();
  material.dispose();
}
