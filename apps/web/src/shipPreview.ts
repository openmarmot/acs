import * as THREE from "three";
import { cloneFramedHull, createPreviewAccentMaterial, createPreviewMaterials, type FramedHull } from "./shipMesh";
import { previewAppearance, previewYawRadians, shipPreviewFrame, SHIP_PREVIEW_RENDER } from "./shipPreviewMath";

/**
 * One WebGL renderer for every ship row. Each frame draws the visible hulls
 * into that offscreen buffer and blits them onto the rows' 2D canvases.
 * The panel pauses the loop while it is closed, the tab is hidden, or every
 * row is offscreen. prefers-reduced-motion holds a still three-quarter frame.
 * dispose() releases the context when the panel unmounts.
 */

export interface ShipPreviewSpec {
  shipId: string;
  shipClass: string;
  color: string;
  index: number;
}

interface ShipTarget {
  shipId: string;
  shipClass: string;
  color: string;
  index: number;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  image: ImageData | null;
  visible: boolean;
  staticDrawn: boolean;
}

class ShipStage {
  readonly failed: boolean;
  private disposed = false;
  private renderer: THREE.WebGLRenderer | null = null;
  private scene: THREE.Scene | null = null;
  private camera: THREE.PerspectiveCamera | null = null;
  private pivot: THREE.Group | null = null;
  private structure: THREE.Mesh | null = null;
  private accent: THREE.Mesh | null = null;
  private glow: THREE.Mesh | null = null;
  private structureMat: THREE.Material | null = null;
  private glowMat: THREE.Material | null = null;
  private placeholders: THREE.BufferGeometry[] = [];
  private geos = new Map<string, FramedHull>();
  private accents = new Map<string, THREE.MeshStandardMaterial>();
  private targets = new Set<ShipTarget>();
  private observer: IntersectionObserver | null = null;
  private observerRoot: Element | null = null;
  private raf = 0;
  private virtualNow = 0;
  private lastStamp = 0;
  private pixels: Uint8Array | null = null;
  private readback: "draw" | "pixels" = "draw";
  private checkedReadback = false;
  private reduced = false;
  private motionQuery: MediaQueryList | null = null;

  constructor() {
    try {
      this.boot();
      this.failed = false;
    } catch (err) {
      console.warn("Ship previews could not start a shared WebGL context.", err);
      this.failed = true;
      this.dispose();
    }
  }

  private boot(): void {
    const canvas = document.createElement("canvas");
    canvas.width = SHIP_PREVIEW_RENDER;
    canvas.height = SHIP_PREVIEW_RENDER;
    const renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true,
      preserveDrawingBuffer: true,
      premultipliedAlpha: false,
    });
    this.renderer = renderer;
    renderer.setPixelRatio(1);
    renderer.setSize(SHIP_PREVIEW_RENDER, SHIP_PREVIEW_RENDER, false);
    renderer.setClearColor(0x0c0f16, 1);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    const scene = new THREE.Scene();
    const frame = shipPreviewFrame();
    const camera = new THREE.PerspectiveCamera(frame.fovDeg, 1, 0.05, 40);
    camera.position.set(frame.position[0], frame.position[1], frame.position[2]);
    camera.lookAt(frame.target[0], frame.target[1], frame.target[2]);
    scene.add(new THREE.AmbientLight(0xb7c4d4, 0.55));
    const key = new THREE.DirectionalLight(0xfff6ea, 2.35);
    key.position.set(3.4, 4.6, 2.4);
    scene.add(key);
    const fill = new THREE.DirectionalLight(0x9eb4d0, 0.72);
    fill.position.set(-3.6, 1.1, -2.6);
    scene.add(fill);
    const rim = new THREE.DirectionalLight(0xd7e6ff, 0.48);
    rim.position.set(-1.6, 0.8, 4.4);
    scene.add(rim);

    const neutral = "#9aa6b2";
    const materials = createPreviewMaterials(neutral);
    const structureGeo = new THREE.BufferGeometry();
    const accentGeo = new THREE.BufferGeometry();
    const glowGeo = new THREE.BufferGeometry();
    this.placeholders = [structureGeo, accentGeo, glowGeo];
    const pivot = new THREE.Group();
    const structure = new THREE.Mesh(structureGeo, materials.structure);
    const accent = new THREE.Mesh(accentGeo, materials.accent);
    const glow = new THREE.Mesh(glowGeo, materials.glow);
    glow.renderOrder = 2;
    pivot.add(structure, accent, glow);
    scene.add(pivot);

    this.scene = scene;
    this.camera = camera;
    this.pivot = pivot;
    this.structure = structure;
    this.accent = accent;
    this.glow = glow;
    this.structureMat = materials.structure;
    this.glowMat = materials.glow;
    this.accents.set(neutral, materials.accent);
    if (typeof matchMedia === "function") {
      this.motionQuery = matchMedia("(prefers-reduced-motion: reduce)");
      this.reduced = this.motionQuery.matches;
      this.motionQuery.addEventListener("change", this.onMotion);
    }
    document.addEventListener("visibilitychange", this.onVisibility);
  }

  attach(spec: ShipPreviewSpec, canvas: HTMLCanvasElement, onUnavailable: () => void): () => void {
    if (this.failed || this.disposed) {
      onUnavailable();
      return () => undefined;
    }
    canvas.width = SHIP_PREVIEW_RENDER;
    canvas.height = SHIP_PREVIEW_RENDER;
    const ctx = canvas.getContext("2d", { alpha: true });
    if (!ctx) {
      onUnavailable();
      return () => undefined;
    }
    const target: ShipTarget = {
      shipId: spec.shipId,
      shipClass: spec.shipClass,
      color: spec.color,
      index: spec.index,
      canvas,
      ctx,
      image: null,
      visible: this.inView(canvas),
      staticDrawn: false,
    };
    this.targets.add(target);
    this.observe(target);
    this.kick();
    return () => {
      if (this.disposed) return;
      this.targets.delete(target);
      this.observer?.unobserve(canvas);
      this.kick();
    };
  }

  private scrollRoot(canvas: HTMLCanvasElement): Element | null {
    const wrap = canvas.closest(".fleet-wrap");
    if (wrap instanceof Element) return wrap;
    const panel = canvas.closest("[data-panel='full']");
    return panel instanceof Element ? panel : null;
  }

  private inView(canvas: HTMLCanvasElement): boolean {
    const box = canvas.getBoundingClientRect();
    if (box.width < 2 || box.height < 2) return false;
    const root = this.scrollRoot(canvas);
    const bounds = root ? root.getBoundingClientRect() : { top: 0, left: 0, right: window.innerWidth, bottom: window.innerHeight };
    return box.bottom > bounds.top && box.top < bounds.bottom && box.right > bounds.left && box.left < bounds.right;
  }

  private observe(target: ShipTarget): void {
    if (typeof IntersectionObserver !== "function") return;
    const rootEl = this.scrollRoot(target.canvas);
    if (!this.observer || this.observerRoot !== rootEl) {
      this.observer?.disconnect();
      this.observerRoot = rootEl;
      this.observer = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            for (const candidate of this.targets) {
              if (candidate.canvas !== entry.target) continue;
              candidate.visible = entry.isIntersecting;
              if (!entry.isIntersecting) candidate.staticDrawn = false;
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

  private onMotion = (): void => {
    if (this.disposed) return;
    this.reduced = this.motionQuery?.matches ?? false;
    for (const target of this.targets) target.staticDrawn = false;
    this.kick();
  };

  private onVisibility = (): void => {
    if (this.disposed) return;
    if (document.hidden) {
      if (this.raf) cancelAnimationFrame(this.raf);
      this.raf = 0;
      this.lastStamp = 0;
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

  private needsFrame(): boolean {
    if (!this.hasVisible()) return false;
    if (!this.reduced) return true;
    for (const target of this.targets) {
      if (target.visible && target.canvas.isConnected && !target.staticDrawn) return true;
    }
    return false;
  }

  private kick(): void {
    if (this.disposed || this.failed) return;
    if (document.hidden || !this.needsFrame()) {
      if (this.raf) cancelAnimationFrame(this.raf);
      this.raf = 0;
      this.lastStamp = 0;
      return;
    }
    if (this.raf === 0) this.raf = requestAnimationFrame(this.tick);
  }

  private tick = (now: number): void => {
    this.raf = 0;
    if (this.disposed) return;
    if (!this.reduced && this.lastStamp !== 0 && now - this.lastStamp < 48) {
      this.kick();
      return;
    }
    if (!this.reduced) {
      const dt = this.lastStamp === 0 ? 0 : Math.min(Math.max(now - this.lastStamp, 0), 80);
      this.virtualNow += dt;
    }
    this.lastStamp = now;
    for (const target of this.targets) {
      if (!target.visible || !target.canvas.isConnected) continue;
      if (this.reduced && target.staticDrawn) continue;
      this.draw(target);
      if (this.reduced) target.staticDrawn = true;
    }
    this.kick();
  };

  private ensureGeos(variant: string, shipId: string, shipClass: string): FramedHull {
    const cached = this.geos.get(variant);
    if (cached) return cached;
    const built = cloneFramedHull(shipId, shipClass);
    this.geos.set(variant, built);
    return built;
  }

  private ensureAccent(color: string): THREE.MeshStandardMaterial {
    const cached = this.accents.get(color);
    if (cached) return cached;
    const mat = createPreviewAccentMaterial(color);
    this.accents.set(color, mat);
    return mat;
  }

  private applyShip(target: ShipTarget): void {
    const appearance = previewAppearance(target.shipId, target.shipClass, target.color);
    const geos = this.ensureGeos(appearance.variant, target.shipId, target.shipClass);
    this.structure!.geometry = geos.structure;
    this.accent!.geometry = geos.accent;
    this.glow!.geometry = geos.glow;
    this.accent!.material = this.ensureAccent(appearance.color);
    this.pivot!.rotation.y = previewYawRadians(target.shipId, target.index, this.virtualNow, this.reduced);
  }

  private draw(target: ShipTarget): void {
    if (!this.renderer || !this.scene || !this.camera) return;
    try {
      this.applyShip(target);
    } catch {
      return;
    }
    this.renderer.render(this.scene, this.camera);
    this.blit(target);
  }

  private blit(target: ShipTarget): void {
    const renderer = this.renderer;
    if (!renderer) return;
    if (this.readback === "pixels") {
      this.blitPixels(target);
      return;
    }
    target.ctx.clearRect(0, 0, SHIP_PREVIEW_RENDER, SHIP_PREVIEW_RENDER);
    target.ctx.drawImage(renderer.domElement, 0, 0, SHIP_PREVIEW_RENDER, SHIP_PREVIEW_RENDER);
    if (!this.checkedReadback) {
      this.checkedReadback = true;
      const pixel = target.ctx.getImageData(SHIP_PREVIEW_RENDER / 2, SHIP_PREVIEW_RENDER / 2, 1, 1).data;
      if ((pixel[3] ?? 0) === 0) {
        this.readback = "pixels";
        this.blitPixels(target);
      }
    }
  }

  private blitPixels(target: ShipTarget): void {
    const gl = this.renderer?.getContext();
    if (!gl) return;
    const rowBytes = SHIP_PREVIEW_RENDER * 4;
    if (!this.pixels || this.pixels.length !== SHIP_PREVIEW_RENDER * rowBytes) this.pixels = new Uint8Array(SHIP_PREVIEW_RENDER * rowBytes);
    gl.readPixels(0, 0, SHIP_PREVIEW_RENDER, SHIP_PREVIEW_RENDER, gl.RGBA, gl.UNSIGNED_BYTE, this.pixels);
    if (!target.image || target.image.width !== SHIP_PREVIEW_RENDER) target.image = target.ctx.createImageData(SHIP_PREVIEW_RENDER, SHIP_PREVIEW_RENDER);
    const image = target.image.data;
    for (let y = 0; y < SHIP_PREVIEW_RENDER; y++) {
      const src = (SHIP_PREVIEW_RENDER - 1 - y) * rowBytes;
      image.set(this.pixels.subarray(src, src + rowBytes), y * rowBytes);
    }
    target.ctx.putImageData(target.image, 0, 0);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.observer?.disconnect();
    this.observer = null;
    this.motionQuery?.removeEventListener("change", this.onMotion);
    this.motionQuery = null;
    document.removeEventListener("visibilitychange", this.onVisibility);
    this.targets.clear();
    for (const hull of this.geos.values()) {
      hull.structure.dispose();
      hull.accent.dispose();
      hull.glow.dispose();
    }
    this.geos.clear();
    for (const geo of this.placeholders) geo.dispose();
    this.placeholders = [];
    for (const mat of this.accents.values()) mat.dispose();
    this.accents.clear();
    this.structureMat?.dispose();
    this.structureMat = null;
    this.glowMat?.dispose();
    this.glowMat = null;
    const renderer = this.renderer;
    this.scene = null;
    this.camera = null;
    this.pivot = null;
    this.structure = null;
    this.accent = null;
    this.glow = null;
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

let stage: ShipStage | null = null;
let holds = 0;

/** Keep the shared renderer alive while the Ships panel is mounted. */
export function retainShipStage(): () => void {
  holds += 1;
  stage ??= new ShipStage();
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

/** Register one row canvas. The returned function detaches it. */
export function attachShipPreview(spec: ShipPreviewSpec, canvas: HTMLCanvasElement, onUnavailable: () => void): () => void {
  if (!stage) {
    const release = retainShipStage();
    const detach = stage!.attach(spec, canvas, onUnavailable);
    return () => {
      detach();
      release();
    };
  }
  return stage.attach(spec, canvas, onUnavailable);
}
