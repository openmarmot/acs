import { parkingRadiusKm, type FlightArc, type Vec3 } from "@acs/astro";
import * as THREE from "three";
import { Line2 } from "three/addons/lines/Line2.js";
import { LineGeometry } from "three/addons/lines/LineGeometry.js";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import { subtractOrigin } from "./focusCamera";
import { pixelsForWorldLength, SHIP_GLYPH_PX, shipModelVisible, SYSTEM_VIEW_FOV_DEG, worldLengthForPixels } from "./screenScale";
import { displayColor, hullLengthKm, parkSlot } from "./shipShape";
import { createShipModel, disposeShipFactory } from "./shipMesh";
import { arcSampleInBounds, arcViewHelio, coastAhead, isCoasting, shipDrawHelio } from "./transit";

/**
 * Hulls are their real length, in kilometers, with an owner-colored reticle.
 * Far away the hull would be smaller than a pixel, so a fixed-size glyph is
 * drawn instead and the mesh stays hidden. The mesh appears once it is large
 * enough to read. Parked ships sit on the body's parking orbit.
 */

export interface FieldShip {
  id: string;
  class?: string;
  ownerId: string;
  ownerColor?: string;
  state: string;
  bodyId: string;
  flight: (FlightArc & { fromBodyId: string; toBodyId: string }) | null;
}

const HIGHLIGHT = "#7ee0ff";
/**
 * Hit radius in reticle lengths. The bracket corners sit inside this sphere.
 * The hit object is scaled with the reticle, including the screen-size floor,
 * so the visible bracket stays clickable. The hull mesh is not.
 */
const HIT_RADIUS = 1.05;

/** Open corner brackets around a unit-length hull. One shared geometry. */
function reticleGeometry(): THREE.BufferGeometry {
  const x = 0.72;
  const y = 0.34;
  const z = 0.4;
  const tick = 0.18;
  const corners: Array<[number, number, number]> = [
    [x, y, z],
    [x, y, -z],
    [x, -y, z],
    [x, -y, -z],
    [-x, y, z],
    [-x, y, -z],
    [-x, -y, z],
    [-x, -y, -z],
  ];
  const data: number[] = [];
  for (const [cx, cy, cz] of corners) {
    const sx = Math.sign(cx);
    const sy = Math.sign(cy);
    const sz = Math.sign(cz);
    data.push(cx, cy, cz, cx - sx * tick, cy, cz);
    data.push(cx, cy, cz, cx, cy - sy * tick, cz);
    data.push(cx, cy, cz, cx, cy, cz - sz * tick);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(data, 3));
  return geo;
}

interface ModelRecord {
  group: THREE.Group;
  glow: THREE.Mesh;
  reticle: THREE.LineSegments;
  hit: THREE.Object3D;
  hull: THREE.Object3D;
  className: string;
  ownerId: string;
  color: string;
  showingModel: boolean;
}

export class ShipField {
  readonly root = new THREE.Group();
  private readonly modelsRoot = new THREE.Group();
  private readonly trails = new THREE.Group();
  private readonly models = new Map<string, ModelRecord>();
  private readonly reticleGeo = reticleGeometry();
  private readonly reticleMats = new Map<string, THREE.LineBasicMaterial>();
  private readonly reticleCyan = new THREE.LineBasicMaterial({
    color: HIGHLIGHT,
    transparent: true,
    opacity: 0.95,
    depthWrite: false,
    depthTest: false,
    toneMapped: false,
  });
  private readonly anchor = new THREE.Object3D();
  private readonly hoverMark = new THREE.Object3D();
  private readonly shipCenter = new THREE.Vector3();
  private readonly resolution = new THREE.Vector2(1, 1);
  private anchorLive = false;
  private centerLive = false;
  private coastLive = false;
  private hoverId: string | null = null;
  private readonly raycaster = new THREE.Raycaster();
  private readonly hitCenter = new THREE.Vector3();
  private readonly hitScale = new THREE.Vector3();
  private readonly hitPoint = new THREE.Vector3();
  private readonly hitSphere = new THREE.Sphere();
  private camera: THREE.PerspectiveCamera | null = null;
  private cssHeight = 1;
  private pointer: { x: number; y: number } | null = null;
  private modelSig = "";
  private trailSig = "";
  private readonly basis = new THREE.Matrix4();
  private readonly nose = new THREE.Vector3();
  private readonly up = new THREE.Vector3();
  private readonly right = new THREE.Vector3();
  private readonly scratch = new THREE.Vector3();
  private readonly ahead = new THREE.Vector3();
  /** Corner-to-corner length of the unit reticle. The glyph uses this so the long axis stays a fixed pixel size. */
  private reticleSpanX = 1.44;
  private readonly placed = new Map<string, THREE.Vector3>();
  private readonly anchorAbs = new THREE.Vector3();
  private readonly hoverAbs = new THREE.Vector3();
  private readonly trailShift: number[] = [];

  constructor() {
    this.root.add(this.trails);
    this.root.add(this.modelsRoot);
    this.root.add(this.anchor);
    this.root.add(this.hoverMark);
    const attr = this.reticleGeo.getAttribute("position");
    let maxX = 0;
    for (let i = 0; i < attr.count; i++) maxX = Math.max(maxX, Math.abs(attr.getX(i)));
    this.reticleSpanX = maxX * 2;
  }

  hovered(): string | null {
    return this.hoverId;
  }

  hoverAnchor(): THREE.Object3D | null {
    return this.hoverId ? this.hoverMark : null;
  }

  highlightedAnchor(): THREE.Object3D | null {
    return this.anchorLive ? this.anchor : null;
  }

  /** Ship center, for the camera. The name label sits above this. */
  framedCenter(): THREE.Vector3 | null {
    return this.centerLive ? this.shipCenter : null;
  }

  /** The highlighted ship is coasting and on screen, so the camera may follow it. */
  framingCoast(): boolean {
    return this.coastLive;
  }

  /** Pixel distance from an NDC pointer to a ship's center. Null when it is not drawn. */
  pointerDistance(shipId: string, ndc: { x: number; y: number }): number | null {
    const model = this.models.get(shipId);
    const camera = this.camera;
    if (!model?.group.visible || !camera) return null;
    model.group.getWorldPosition(this.hitCenter);
    this.hitCenter.project(camera);
    const width = this.cssHeight * camera.aspect;
    const dx = (this.hitCenter.x - ndc.x) * width * 0.5;
    const dy = (this.hitCenter.y - ndc.y) * this.cssHeight * 0.5;
    return Math.hypot(dx, dy);
  }

  /** Drop the hover for this frame when a body is the nearer target. */
  suppressHover(): void {
    this.hoverId = null;
  }

  /**
   * Ship under the pointer, using the generous hit sphere. Pass ndc to test a
   * click; otherwise the last pointer position is used.
   */
  pick(ndc?: { x: number; y: number } | null): string | null {
    const pointer = ndc === undefined ? this.pointer : ndc;
    const camera = this.camera;
    if (!pointer || !camera) return null;
    this.modelsRoot.updateMatrixWorld(true);
    this.raycaster.setFromCamera(new THREE.Vector2(pointer.x, pointer.y), camera);
    let best: { id: string; distance: number } | null = null;
    for (const model of this.models.values()) {
      if (!model.group.visible) continue;
      const id = model.hit.userData.shipId as string | undefined;
      if (!id) continue;
      model.hit.getWorldPosition(this.hitCenter);
      model.hit.getWorldScale(this.hitScale);
      this.hitSphere.center.copy(this.hitCenter);
      this.hitSphere.radius = HIT_RADIUS * Math.max(this.hitScale.x, this.hitScale.y, this.hitScale.z);
      const point = this.raycaster.ray.intersectSphere(this.hitSphere, this.hitPoint);
      if (!point) continue;
      const distance = this.raycaster.ray.origin.distanceTo(point);
      if (distance < this.raycaster.near || distance > this.raycaster.far) continue;
      if (!best || distance < best.distance) best = { id, distance };
    }
    return best?.id ?? null;
  }

  update(opts: {
    ships: FieldShip[];
    highlight: string | null;
    t: number;
    viewWidth: number;
    viewHeight: number;
    cssHeight: number;
    camera: THREE.PerspectiveCamera;
    pointer: { x: number; y: number } | null;
    project: (helio: Vec3, time: number) => THREE.Vector3;
  }): void {
    this.camera = opts.camera;
    this.cssHeight = Math.max(opts.cssHeight, 1);
    this.pointer = opts.pointer;
    this.resolution.set(Math.max(opts.viewWidth, 1), Math.max(opts.viewHeight, 1));
    for (const child of this.trails.children) {
      const material = (child as Line2).material as LineMaterial;
      material.resolution.copy(this.resolution);
    }
    const modelSig = opts.ships.map((ship) => `${ship.id}:${ship.class ?? ""}:${ship.ownerId}:${displayColor(ship.ownerColor)}`).join("|");
    if (modelSig !== this.modelSig) {
      this.rebuildModels(opts.ships);
      this.modelSig = modelSig;
    }
    const trailSig = `${opts.highlight ?? ""}:${opts.ships
      .filter((ship) => ship.state === "in_transit" && ship.flight)
      .map((ship) => `${ship.id}:${displayColor(ship.ownerColor)}:${ship.flight?.frameId}:${ship.flight?.departAt}:${ship.flight?.arriveAt}`)
      .join("|")}`;
    if (trailSig !== this.trailSig) {
      this.rebuildTrails(opts);
      this.trailSig = trailSig;
    }
    this.place(opts);
  }

  dispose(): void {
    this.clearTrails();
    for (const model of this.models.values()) {
      model.group.traverse((obj) => {
        if (obj.name === "select") (obj as THREE.LineSegments).geometry.dispose();
      });
      model.group.removeFromParent();
    }
    this.models.clear();
    this.reticleGeo.dispose();
    for (const mat of this.reticleMats.values()) mat.dispose();
    this.reticleMats.clear();
    this.reticleCyan.dispose();
    disposeShipFactory();
  }

  private reticleMaterial(hex: string): THREE.LineBasicMaterial {
    const cached = this.reticleMats.get(hex);
    if (cached) return cached;
    const mat = new THREE.LineBasicMaterial({
      color: hex,
      transparent: true,
      opacity: 0.75,
      depthWrite: false,
      depthTest: false,
      toneMapped: false,
    });
    this.reticleMats.set(hex, mat);
    return mat;
  }

  /**
   * Move hulls and trails from heliocentric kilometers to camera-relative
   * kilometers. Labels are placed first, while positions are still absolute.
   */
  beginRelative(origin: THREE.Vector3): void {
    for (const [id, abs] of this.placed) {
      const model = this.models.get(id);
      if (!model) continue;
      model.group.position.set(abs.x - origin.x, abs.y - origin.y, abs.z - origin.z);
    }
    if (this.anchorLive) {
      this.anchor.position.set(this.anchorAbs.x - origin.x, this.anchorAbs.y - origin.y, this.anchorAbs.z - origin.z);
    }
    if (this.hoverId) {
      this.hoverMark.position.set(this.hoverAbs.x - origin.x, this.hoverAbs.y - origin.y, this.hoverAbs.z - origin.z);
    }
    for (const child of this.trails.children) {
      const abs = (child as Line2).userData.abs as Float64Array | undefined;
      if (!abs) continue;
      subtractOrigin(abs, origin, this.trailShift);
      ((child as Line2).geometry as LineGeometry).setPositions(this.trailShift);
    }
  }

  /** Put hulls back on heliocentric coordinates for the next tick and for picking. */
  endRelative(): void {
    for (const [id, abs] of this.placed) {
      const model = this.models.get(id);
      if (model) model.group.position.copy(abs);
    }
    if (this.anchorLive) this.anchor.position.copy(this.anchorAbs);
    if (this.hoverId) this.hoverMark.position.copy(this.hoverAbs);
  }

  private rebuildModels(ships: FieldShip[]): void {
    const live = new Set(ships.map((ship) => ship.id));
    for (const [id, model] of this.models) {
      if (live.has(id)) continue;
      model.group.removeFromParent();
      this.models.delete(id);
      this.placed.delete(id);
    }
    for (const ship of ships) {
      const className = ship.class ?? "";
      const color = displayColor(ship.ownerColor);
      const existing = this.models.get(ship.id);
      if (existing && existing.className === className && existing.ownerId === ship.ownerId && existing.color === color) continue;
      if (existing) {
        existing.group.traverse((obj) => {
          if (obj.name === "select") (obj as THREE.LineSegments).geometry.dispose();
        });
        existing.group.removeFromParent();
      }
      const built = createShipModel(ship.id, ship.class, color);
      const hull = built.group.getObjectByName("hull");
      if (!hull) throw new Error("Ship hull group missing.");
      const reticle = new THREE.LineSegments(this.reticleGeo, this.reticleMaterial(color));
      reticle.name = "reticle";
      reticle.visible = false;
      reticle.frustumCulled = false;
      built.group.add(reticle);
      const hit = new THREE.Object3D();
      hit.name = "hit";
      hit.userData.shipId = ship.id;
      built.group.add(hit);
      built.group.visible = false;
      built.group.frustumCulled = false;
      this.modelsRoot.add(built.group);
      this.models.set(ship.id, {
        group: built.group,
        glow: built.glow,
        reticle,
        hit,
        hull,
        className,
        ownerId: ship.ownerId,
        color,
        showingModel: false,
      });
    }
  }

  private clearTrails(): void {
    for (const child of [...this.trails.children]) {
      this.trails.remove(child);
      const line = child as Line2;
      line.geometry.dispose();
      (line.material as LineMaterial).dispose();
    }
  }

  private rebuildTrails(opts: {
    ships: FieldShip[];
    highlight: string | null;
    t: number;
    project: (helio: Vec3, time: number) => THREE.Vector3;
  }): void {
    this.clearTrails();
    const steps = 56;
    for (const ship of opts.ships) {
      if (!isCoasting(ship, opts.t) || !ship.flight) continue;
      const arc = ship.flight;
      const span = Math.max(arc.arriveAt - arc.departAt, 1);
      const runs: Array<Array<{ point: THREE.Vector3; u: number }>> = [];
      let run: Array<{ point: THREE.Vector3; u: number }> = [];
      for (let i = 0; i <= steps; i++) {
        const at = arc.departAt + (span * i) / steps;
        // A sample off the conic is a spike. Break the polyline instead of joining across it.
        if (!arcSampleInBounds(arc, at)) {
          if (run.length) runs.push(run);
          run = [];
          continue;
        }
        run.push({ point: opts.project(arcViewHelio(arc, at, opts.t), opts.t), u: i / steps });
      }
      if (run.length) runs.push(run);
      const selected = ship.id === opts.highlight;
      const base = new THREE.Color(selected ? HIGHLIGHT : displayColor(ship.ownerColor));
      for (const points of runs) {
        if (points.length < 2) continue;
        const flat: number[] = [];
        const colors: number[] = [];
        for (const sample of points) {
          flat.push(sample.point.x, sample.point.y, sample.point.z);
          // Gone at the departure point, a hairline by the time the arc reaches its destination.
          const gain = 0.12 + 0.88 * sample.u;
          colors.push(base.r * gain, base.g * gain, base.b * gain);
        }
        const geo = new LineGeometry();
        geo.setPositions(flat);
        geo.setColors(colors);
        const mat = new LineMaterial({
          color: 0xffffff,
          vertexColors: true,
          linewidth: 1,
          transparent: true,
          opacity: selected ? 0.8 : 0.62,
          depthWrite: false,
          depthTest: false,
          worldUnits: false,
        });
        mat.resolution.copy(this.resolution);
        const line = new Line2(geo, mat);
        line.frustumCulled = false;
        line.userData.abs = Float64Array.from(flat);
        this.trails.add(line);
      }
    }
  }

  /** Present the flank to the camera so a close hull reads as a ship, not a needle. */
  private orientBroadside(group: THREE.Group, direction: THREE.Vector3): void {
    const camera = this.camera;
    if (!camera) {
      this.orient(group, direction);
      return;
    }
    this.nose.copy(direction);
    if (this.nose.lengthSq() < 1e-10) this.nose.set(1, 0, 0);
    else this.nose.normalize();
    this.right.copy(camera.position).sub(this.scratch);
    this.right.addScaledVector(this.nose, -this.right.dot(this.nose));
    if (this.right.lengthSq() < 1e-8) this.right.set(0, 0, 1);
    else this.right.normalize();
    this.up.crossVectors(this.right, this.nose).normalize();
    this.basis.makeBasis(this.nose, this.up, this.right);
    group.quaternion.setFromRotationMatrix(this.basis);
  }

  private orient(group: THREE.Group, direction: THREE.Vector3): void {
    this.nose.copy(direction);
    if (this.nose.lengthSq() < 1e-10) this.nose.set(1, 0, 0);
    else this.nose.normalize();
    this.up.set(0, 1, 0);
    this.up.addScaledVector(this.nose, -this.up.dot(this.nose));
    if (this.up.lengthSq() < 1e-8) this.up.set(0, 0, 1);
    else this.up.normalize();
    this.right.crossVectors(this.nose, this.up).normalize();
    this.basis.makeBasis(this.nose, this.up, this.right);
    group.quaternion.setFromRotationMatrix(this.basis);
  }

  private place(opts: {
    ships: FieldShip[];
    highlight: string | null;
    t: number;
    project: (helio: Vec3, time: number) => THREE.Vector3;
  }): void {
    const peers = new Map<string, string[]>();
    for (const ship of opts.ships) {
      if (isCoasting(ship, opts.t)) continue;
      const list = peers.get(ship.bodyId);
      if (list) list.push(ship.id);
      else peers.set(ship.bodyId, [ship.id]);
    }

    let highlightAt: THREE.Vector3 | null = null;
    let highlightCoasting = false;
    const seen = new Set<string>();

    for (const ship of opts.ships) {
      const model = this.models.get(ship.id);
      if (!model) continue;
      seen.add(ship.id);
      const coasting = isCoasting(ship, opts.t);
      const hullKm = hullLengthKm(ship.class);
      this.scratch.set(0, 0, 0);

      if (coasting && ship.flight) {
        const arc = ship.flight;
        const at = Math.min(Math.max(opts.t, arc.departAt), arc.arriveAt);
        this.scratch.copy(opts.project(shipDrawHelio(ship, at, opts.t), opts.t));
        const ahead = coastAhead(arc, at);
        // scenePosition swaps ecliptic y/z into Three.js.
        this.ahead.set(ahead.x, ahead.z, ahead.y);
      } else {
        this.scratch.copy(opts.project(shipDrawHelio(ship, opts.t, opts.t), opts.t));
        const slot = parkSlot(ship.id, peers.get(ship.bodyId) ?? [ship.id]);
        const radius = parkingRadiusKm(ship.bodyId) + hullKm * (2 + slot.lane * 1.5);
        this.scratch.x += Math.cos(slot.angle) * radius;
        this.scratch.z += Math.sin(slot.angle) * radius;
        this.ahead.set(-Math.sin(slot.angle), 0, Math.cos(slot.angle));
      }

      const distance = this.camera ? Math.max(this.camera.position.distanceTo(this.scratch), 1e-4) : 1e9;
      const fov = this.camera?.fov ?? SYSTEM_VIEW_FOV_DEG;
      const hullPx = pixelsForWorldLength(hullKm, distance, fov, this.cssHeight);
      const showMesh = shipModelVisible(model.showingModel, hullPx);
      model.showingModel = showMesh;
      model.hull.visible = showMesh;
      model.group.visible = true;
      // The glyph stands in for the hull until the mesh is large enough to read.
      // Up close the engine bell stays lit so the real model reads against space.
      model.glow.visible = showMesh;
      model.reticle.visible = !showMesh;
      const selected = ship.id === opts.highlight;
      model.reticle.material = selected ? this.reticleCyan : this.reticleMaterial(displayColor(ship.ownerColor));
      model.reticle.scale.setScalar(1);
      model.hit.scale.setScalar(1);
      if (showMesh) model.group.scale.setScalar(Math.max(hullKm, 1e-6));
      else {
        const glyph = worldLengthForPixels(distance, fov, this.cssHeight, SHIP_GLYPH_PX);
        model.group.scale.setScalar(glyph / Math.max(this.reticleSpanX, 1e-4));
      }
      model.group.position.copy(this.scratch);
      let abs = this.placed.get(ship.id);
      if (!abs) {
        abs = new THREE.Vector3();
        this.placed.set(ship.id, abs);
      }
      abs.copy(this.scratch);
      if (this.camera) this.orientBroadside(model.group, this.ahead);
      const bracket = model.group.getObjectByName("select");
      if (bracket) bracket.visible = false;

      if (selected) {
        highlightAt = this.scratch.clone();
        highlightCoasting = coasting;
      }
    }

    for (const id of [...this.placed.keys()]) {
      if (!seen.has(id)) this.placed.delete(id);
    }

    const hoverId = this.pick();
    this.hoverId = hoverId;
    const hovered = hoverId ? this.models.get(hoverId) : undefined;
    if (hovered?.group.visible) {
      this.hoverMark.position.copy(hovered.group.position);
      this.hoverMark.position.y += hovered.group.scale.x * 0.55;
      this.hoverAbs.copy(this.hoverMark.position);
    }

    if (highlightAt) {
      this.shipCenter.copy(highlightAt);
      this.anchor.position.copy(highlightAt);
      const framed = opts.ships.find((ship) => ship.id === opts.highlight);
      const framedModel = framed ? this.models.get(framed.id) : undefined;
      const visible = Boolean(framedModel?.group.visible);
      if (visible && framedModel) this.anchor.position.y += framedModel.group.scale.x * 0.55;
      this.anchorAbs.copy(this.anchor.position);
      this.centerLive = visible;
      this.coastLive = visible && highlightCoasting;
      this.anchorLive = visible;
    } else {
      this.anchorLive = false;
      this.centerLive = false;
      this.coastLive = false;
    }
  }
}
