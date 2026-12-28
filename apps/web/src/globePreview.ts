import { getBody, type BodyDef } from "@acs/astro";
import * as THREE from "three";
import { CHARIKLO_OBLIQUITY_DEG, asteroidGeometry, charikloRings } from "./asteroidShape";
import { createStation, poseStationYaw } from "./stationShape";
import { previewSpinRadians } from "./solarSystem";
import { proceduralTexture } from "./surfaces";

/**
 * One WebGL renderer for every body card. Each frame draws the visible globes
 * into that offscreen buffer and blits them onto the cards' 2D canvases.
 * The panel pauses the loop while it is closed or every card is offscreen,
 * and dispose() releases the context when the panel unmounts.
 */

const RENDER = 256;

/** Published maps. Bodies missing here use proceduralTexture(). */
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

/** Axial tilt, degrees. Saturn's rings share the tilted pivot. */
const OBLIQUITY_DEG: Record<string, number> = {
  earth: 23.44,
  mars: 25.19,
  jupiter: 3.13,
  saturn: 26.73,
  uranus: 97.77,
  neptune: 28.32,
};

interface GlobeTarget {
  id: string;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D | null;
  image: ImageData | null;
  visible: boolean;
}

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

function radialRingGeometry(inner: number, outer: number): THREE.BufferGeometry {
  const geo = new THREE.RingGeometry(inner, outer, 96, 1);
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

function sunGlowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas 2d unavailable");
  const grd = ctx.createRadialGradient(128, 128, 28, 128, 128, 128);
  grd.addColorStop(0, "rgba(255, 246, 224, 0.7)");
  grd.addColorStop(0.55, "rgba(255, 200, 120, 0.32)");
  grd.addColorStop(0.78, "rgba(255, 160, 60, 0.14)");
  grd.addColorStop(1, "rgba(255, 140, 40, 0)");
  ctx.fillStyle = grd;
  ctx.fillRect(0, 0, 256, 256);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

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

class GlobeStage {
  readonly failed: boolean;
  private disposed = false;
  private renderer: THREE.WebGLRenderer | null = null;
  private scene: THREE.Scene | null = null;
  private camera: THREE.PerspectiveCamera | null = null;
  private pivot: THREE.Group | null = null;
  private globe: THREE.Mesh | null = null;
  private clouds: THREE.Mesh | null = null;
  private rings: THREE.Mesh | null = null;
  private charikloRings: THREE.Group | null = null;
  private glow: THREE.Sprite | null = null;
  private rockMat: THREE.MeshStandardMaterial | null = null;
  private sunMat: THREE.MeshBasicMaterial | null = null;
  private sphereGeo: THREE.BufferGeometry | null = null;
  private rockGeos = new Map<string, THREE.BufferGeometry>();
  private loader = new THREE.TextureLoader();
  private maps = new Map<string, THREE.Texture>();
  private loading = new Set<string>();
  private cloudMap: THREE.Texture | null = null;
  private ringMap: THREE.Texture | null = null;
  private cloudStarted = false;
  private ringStarted = false;
  private targets = new Set<GlobeTarget>();
  private observer: IntersectionObserver | null = null;
  private observerRoot: Element | null = null;
  private raf = 0;
  private last = 0;
  private pixels: Uint8Array | null = null;
  private readback: "draw" | "pixels" = "draw";
  private checkedReadback = false;
  private stationRoot: THREE.Group | null = null;

  constructor() {
    try {
      this.boot();
      this.failed = false;
    } catch (err) {
      console.warn("Solar system previews could not start a shared WebGL context.", err);
      this.failed = true;
      this.dispose();
    }
  }

  private boot(): void {
    const canvas = document.createElement("canvas");
    canvas.width = RENDER;
    canvas.height = RENDER;
    const renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true,
      preserveDrawingBuffer: true,
      premultipliedAlpha: false,
    });
    this.renderer = renderer;
    renderer.setPixelRatio(1);
    renderer.setSize(RENDER, RENDER, false);
    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(46, 1, 0.1, 40);
    camera.position.set(0.62, 0.38, 3.95);
    camera.lookAt(0, 0, 0);
    scene.add(new THREE.AmbientLight(0xb7c0cc, 0.42));
    const key = new THREE.DirectionalLight(0xfff4e5, 2.4);
    key.position.set(5, 2.2, 4);
    scene.add(key);
    const fill = new THREE.DirectionalLight(0x8aa0c4, 0.45);
    fill.position.set(-4, -1.2, -2);
    scene.add(fill);

    const pivot = new THREE.Group();
    const rockMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.88, metalness: 0.02 });
    const sunMat = new THREE.MeshBasicMaterial({ color: 0xffd27a, toneMapped: false });
    const sphereGeo = new THREE.SphereGeometry(1, 48, 32);
    this.sphereGeo = sphereGeo;
    for (const id of ["bennu", "eros", "hektor", "chariklo", "didymos", "dimorphos"]) {
      const geo = asteroidGeometry(id);
      if (geo) this.rockGeos.set(id, geo);
    }
    const stationRoot = createStation();
    stationRoot.visible = false;
    this.stationRoot = stationRoot;
    const globe = new THREE.Mesh(sphereGeo, rockMat);
    const chariklo = charikloRings("card");
    chariklo.visible = false;
    globe.add(chariklo);
    this.charikloRings = chariklo;
    const clouds = new THREE.Mesh(
      globe.geometry,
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
    clouds.visible = false;
    clouds.renderOrder = 2;
    const rings = new THREE.Mesh(
      radialRingGeometry(1.14, 1.55),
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
    rings.visible = false;
    rings.renderOrder = 2;
    const glowTex = sunGlowTexture();
    const glow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glowTex,
        transparent: true,
        depthWrite: false,
        toneMapped: false,
        opacity: 0.95,
      }),
    );
    glow.scale.set(2.15, 2.15, 1);
    glow.visible = false;
    glow.renderOrder = 1;
    pivot.add(globe, clouds, rings, glow, stationRoot);
    scene.add(pivot);

    this.scene = scene;
    this.camera = camera;
    this.pivot = pivot;
    this.globe = globe;
    this.clouds = clouds;
    this.rings = rings;
    this.glow = glow;
    this.rockMat = rockMat;
    this.sunMat = sunMat;
    document.addEventListener("visibilitychange", this.onVisibility);
  }

  attach(id: string, canvas: HTMLCanvasElement, onUnavailable: () => void): () => void {
    if (this.failed || this.disposed) {
      onUnavailable();
      return () => undefined;
    }
    canvas.width = RENDER;
    canvas.height = RENDER;
    const target: GlobeTarget = {
      id,
      canvas,
      ctx: canvas.getContext("2d", { alpha: true }),
      image: null,
      visible: this.inView(canvas),
    };
    this.targets.add(target);
    this.observe(target);
    this.kick();
    return () => {
      this.targets.delete(target);
      this.observer?.unobserve(canvas);
      this.kick();
    };
  }

  private inView(canvas: HTMLCanvasElement): boolean {
    const box = canvas.getBoundingClientRect();
    if (box.width < 2 || box.height < 2) return false;
    const root = canvas.closest("[data-panel='full']");
    const bounds = root instanceof Element ? root.getBoundingClientRect() : { top: 0, left: 0, right: window.innerWidth, bottom: window.innerHeight };
    return box.bottom > bounds.top && box.top < bounds.bottom && box.right > bounds.left && box.left < bounds.right;
  }

  private observe(target: GlobeTarget): void {
    if (typeof IntersectionObserver !== "function") return;
    const root = target.canvas.closest("[data-panel='full']");
    const rootEl = root instanceof Element ? root : null;
    if (!this.observer || this.observerRoot !== rootEl) {
      this.observer?.disconnect();
      this.observerRoot = rootEl;
      this.observer = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            for (const candidate of this.targets) {
              if (candidate.canvas !== entry.target) continue;
              candidate.visible = entry.isIntersecting;
            }
          }
          this.kick();
        },
        { root: rootEl, rootMargin: "80px" },
      );
      for (const existing of this.targets) this.observer.observe(existing.canvas);
      return;
    }
    this.observer.observe(target.canvas);
  }

  private onVisibility = (): void => {
    if (this.disposed) return;
    if (document.hidden) {
      if (this.raf) cancelAnimationFrame(this.raf);
      this.raf = 0;
      return;
    }
    this.kick();
  };

  private hasVisible(): boolean {
    for (const target of this.targets) {
      if (target.visible && target.canvas.isConnected) return true;
    }
    return false;
  }

  private kick(): void {
    if (this.disposed || this.failed) return;
    if (document.hidden || !this.hasVisible()) {
      if (this.raf) cancelAnimationFrame(this.raf);
      this.raf = 0;
      return;
    }
    if (this.raf === 0) this.raf = requestAnimationFrame(this.tick);
  }

  private tick = (now: number): void => {
    this.raf = 0;
    if (this.disposed) return;
    if (now - this.last < 48) {
      this.kick();
      return;
    }
    this.last = now;
    for (const target of this.targets) {
      if (!target.visible || !target.canvas.isConnected) continue;
      this.draw(target, now);
    }
    this.kick();
  };

  private prep(texture: THREE.Texture, colorSpace: THREE.ColorSpace = THREE.SRGBColorSpace): THREE.Texture {
    texture.colorSpace = colorSpace;
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.ClampToEdgeWrapping;
    texture.anisotropy = Math.min(8, this.renderer?.capabilities.getMaxAnisotropy() ?? 1);
    texture.needsUpdate = true;
    return texture;
  }

  private ensureMap(body: BodyDef): void {
    if (this.maps.has(body.id) || this.loading.has(body.id)) return;
    const file = MAP_FILE[body.id];
    if (!file) {
      this.maps.set(body.id, this.prep(proceduralTexture(body.id)));
      return;
    }
    this.loading.add(body.id);
    this.loader.load(
      `/textures/${file}`,
      (texture) => {
        this.loading.delete(body.id);
        if (this.disposed) {
          texture.dispose();
          return;
        }
        this.maps.set(body.id, this.prep(texture));
      },
      undefined,
      () => {
        this.loading.delete(body.id);
        if (this.disposed) return;
        console.warn(`Texture failed to load (/textures/${file}). Using a generated fallback.`);
        this.maps.set(body.id, this.prep(proceduralTexture(body.id)));
      },
    );
  }

  private ensureClouds(): void {
    if (this.cloudStarted || !this.clouds) return;
    this.cloudStarted = true;
    this.loader.load(
      "/textures/earth_clouds.jpg",
      (texture) => {
        if (this.disposed || !this.clouds) {
          texture.dispose();
          return;
        }
        this.prep(texture, THREE.NoColorSpace);
        texture.wrapS = THREE.RepeatWrapping;
        const material = this.clouds.material as THREE.MeshStandardMaterial;
        material.alphaMap = texture;
        material.opacity = 0.88;
        material.needsUpdate = true;
        this.cloudMap = texture;
      },
      undefined,
      () => {
        console.warn("Texture failed to load (/textures/earth_clouds.jpg). Clouds stay hidden.");
      },
    );
  }

  private ensureRings(): void {
    if (this.ringStarted || !this.rings) return;
    this.ringStarted = true;
    const apply = (texture: THREE.Texture) => {
      if (this.disposed || !this.rings) {
        texture.dispose();
        return;
      }
      this.prep(texture);
      texture.wrapS = THREE.ClampToEdgeWrapping;
      const material = this.rings.material as THREE.MeshStandardMaterial;
      material.map = texture;
      material.needsUpdate = true;
      this.ringMap = texture;
    };
    this.loader.load(
      "/textures/saturn_ring.png",
      apply,
      undefined,
      () => {
        if (this.disposed) return;
        console.warn("Texture failed to load (/textures/saturn_ring.png). Using a generated ring.");
        apply(ringFallbackTexture());
      },
    );
  }

  private applyBody(id: string, now: number): void {
    const body = getBody(id);
    if (this.globe && this.sphereGeo) this.globe.geometry = this.rockGeos.get(body.id) ?? this.sphereGeo;
    if (body.kind !== "station") this.ensureMap(body);
    if (body.id === "earth") this.ensureClouds();
    if (body.id === "saturn") this.ensureRings();
    const map = this.maps.get(body.id) ?? null;
    const spin = previewSpinRadians(body.id, now);
    this.pivot!.rotation.z = ((OBLIQUITY_DEG[body.id] ?? 0) * Math.PI) / 180;
    this.pivot!.rotation.x = body.id === "chariklo" ? (CHARIKLO_OBLIQUITY_DEG * Math.PI) / 180 : 0;
    this.globe!.rotation.y = spin;
    if (this.charikloRings) this.charikloRings.visible = body.id === "chariklo";
    this.clouds!.rotation.y = spin * 1.22;
    if (body.kind === "station") {
      this.globe!.visible = false;
      if (this.stationRoot) {
        this.stationRoot.visible = true;
        poseStationYaw(this.stationRoot, Math.sin(spin) * 0.55);
      }
      this.glow!.visible = false;
      this.clouds!.visible = false;
      this.rings!.visible = false;
      if (this.charikloRings) this.charikloRings.visible = false;
      return;
    }
    this.globe!.visible = true;
    if (this.stationRoot) this.stationRoot.visible = false;
    if (body.kind === "star") {
      this.globe!.material = this.sunMat!;
      this.sunMat!.map = map;
      this.sunMat!.color.set(map ? 0xffffff : body.color);
      this.sunMat!.needsUpdate = true;
      this.glow!.visible = true;
      this.clouds!.visible = false;
      this.rings!.visible = false;
      if (this.charikloRings) this.charikloRings.visible = false;
      return;
    }
    this.globe!.material = this.rockMat!;
    this.rockMat!.map = map;
    this.rockMat!.color.set(map ? tintFor(body.id) : body.color);
    this.rockMat!.roughness = roughnessFor(body);
    this.rockMat!.metalness = metalnessFor(body.id);
    this.rockMat!.emissive.set(0x000000);
    this.rockMat!.emissiveIntensity = 0;
    this.rockMat!.needsUpdate = true;
    this.glow!.visible = false;
    this.clouds!.visible = body.id === "earth" && this.cloudMap != null;
    this.rings!.visible = body.id === "saturn" && this.ringMap != null;
  }

  private draw(target: GlobeTarget, now: number): void {
    if (!this.renderer || !this.scene || !this.camera || !target.ctx) return;
    try {
      this.applyBody(target.id, now);
    } catch {
      return;
    }
    this.renderer.render(this.scene, this.camera);
    this.blit(target);
  }

  private blit(target: GlobeTarget): void {
    const ctx = target.ctx;
    const renderer = this.renderer;
    if (!ctx || !renderer) return;
    if (this.readback === "pixels") {
      this.blitPixels(target);
      return;
    }
    ctx.clearRect(0, 0, RENDER, RENDER);
    ctx.drawImage(renderer.domElement, 0, 0, RENDER, RENDER);
    if (!this.checkedReadback) {
      this.checkedReadback = true;
      const pixel = ctx.getImageData(RENDER / 2, RENDER / 2, 1, 1).data;
      if ((pixel[3] ?? 0) === 0) {
        this.readback = "pixels";
        this.blitPixels(target);
      }
    }
  }

  private blitPixels(target: GlobeTarget): void {
    const ctx = target.ctx;
    const gl = this.renderer?.getContext();
    if (!ctx || !gl) return;
    const rowBytes = RENDER * 4;
    if (!this.pixels || this.pixels.length !== RENDER * rowBytes) this.pixels = new Uint8Array(RENDER * rowBytes);
    gl.readPixels(0, 0, RENDER, RENDER, gl.RGBA, gl.UNSIGNED_BYTE, this.pixels);
    if (!target.image || target.image.width !== RENDER) target.image = ctx.createImageData(RENDER, RENDER);
    const image = target.image.data;
    for (let y = 0; y < RENDER; y++) {
      const src = (RENDER - 1 - y) * rowBytes;
      image.set(this.pixels.subarray(src, src + rowBytes), y * rowBytes);
    }
    ctx.putImageData(target.image, 0, 0);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.observer?.disconnect();
    this.observer = null;
    document.removeEventListener("visibilitychange", this.onVisibility);
    this.targets.clear();
    const renderer = this.renderer;
    for (const geo of this.rockGeos.values()) {
      if (this.globe?.geometry !== geo) geo.dispose();
    }
    this.rockGeos.clear();
    if (renderer && this.scene) {
      const geos = new Set<THREE.BufferGeometry>();
      const textures = new Set<THREE.Texture>();
      const materials = new Set<THREE.Material>();
      const takeTexture = (texture: THREE.Texture | null | undefined) => {
        if (texture) textures.add(texture);
      };
      for (const texture of this.maps.values()) takeTexture(texture);
      takeTexture(this.cloudMap);
      takeTexture(this.ringMap);
      this.scene.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.geometry) geos.add(mesh.geometry);
        const listed = mesh.material;
        const mats = Array.isArray(listed) ? listed : listed ? [listed] : [];
        for (const material of mats) {
          materials.add(material);
          const textured = material as THREE.MeshStandardMaterial;
          takeTexture(textured.map);
          takeTexture(textured.alphaMap);
        }
      });
      for (const geo of geos) geo.dispose();
      for (const texture of textures) texture.dispose();
      for (const material of materials) material.dispose();
    }
    this.maps.clear();
    if (!renderer) return;
    const canvas = renderer.domElement;
    canvas.addEventListener(
      "webglcontextlost",
      (event) => {
        event.preventDefault();
      },
      { once: true },
    );
    renderer.forceContextLoss();
    renderer.dispose();
    this.renderer = null;
  }
}

let stage: GlobeStage | null = null;
let holds = 0;

/** Keep the shared renderer alive while the solar-system panel is mounted. */
export function retainGlobeStage(): () => void {
  holds += 1;
  stage ??= new GlobeStage();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    holds -= 1;
    if (holds <= 0) {
      stage?.dispose();
      stage = null;
      holds = 0;
    }
  };
}

/** Register one card canvas. The returned function detaches it. */
export function attachGlobe(id: string, canvas: HTMLCanvasElement, onUnavailable: () => void): () => void {
  if (!stage) {
    const release = retainGlobeStage();
    const detach = stage!.attach(id, canvas, onUnavailable);
    return () => {
      detach();
      release();
    };
  }
  return stage.attach(id, canvas, onUnavailable);
}
