import { arcPosition, position, type FlightArc, type Vec3, type ViewFocus } from "@acs/astro";
import * as THREE from "three";
import { Line2 } from "three/addons/lines/Line2.js";
import { LineGeometry } from "three/addons/lines/LineGeometry.js";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import { displayColor, parkSlot } from "./shipShape";
import { createShipModel, disposeShipFactory } from "./shipMesh";

/**
 * System view draws each ship's real hull at a fixed pixel size, with a
 * hairline owner-colored reticle. A planet or moon focus draws parked ships,
 * and nearby ships already under way, at the exaggerated display scale.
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

/** Hull length on screen in the system view. It does not change with zoom. */
const SYSTEM_HULL_PX = 38;
const LOCAL_RANGE = 46;
const HIGHLIGHT = "#7ee0ff";
const HOVER_PX = 18;

/** Hull length in display units. Exaggerated, and the same fraction of the body it orbits. */
function shipDisplayLength(hostRadius: number): number {
  return Math.max(1.25, hostRadius * 0.8);
}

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
  className: string;
  ownerId: string;
  color: string;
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
  private hoverId: string | null = null;
  private camera: THREE.PerspectiveCamera | null = null;
  private cssWidth = 1;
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

  constructor() {
    this.root.add(this.trails);
    this.root.add(this.modelsRoot);
    this.root.add(this.anchor);
    this.root.add(this.hoverMark);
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

  update(opts: {
    ships: FieldShip[];
    focus: ViewFocus;
    highlight: string | null;
    t: number;
    viewWidth: number;
    viewHeight: number;
    cssWidth: number;
    cssHeight: number;
    camera: THREE.PerspectiveCamera;
    pointer: { x: number; y: number } | null;
    project: (helio: Vec3, time: number) => THREE.Vector3;
    hostRadius: (bodyId: string) => number;
  }): void {
    this.camera = opts.camera;
    this.cssWidth = Math.max(opts.cssWidth, 1);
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
    const trailSig = `${opts.focus.level}:${opts.highlight ?? ""}:${opts.ships
      .filter((ship) => ship.state === "in_transit" && ship.flight)
      .map((ship) => `${ship.id}:${displayColor(ship.ownerColor)}:${ship.flight?.departAt}:${ship.flight?.arriveAt}`)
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

  /** World-unit scale that keeps a unit-length hull at `cssPixels` on screen. */
  private pixelsToWorld(at: THREE.Vector3, cssPixels: number): number {
    const camera = this.camera;
    if (!camera) return cssPixels * 0.01;
    const distance = Math.max(camera.position.distanceTo(at), 0.05);
    const vFov = (camera.fov * Math.PI) / 180;
    const visible = 2 * Math.tan(vFov / 2) * distance;
    return (visible * cssPixels) / this.cssHeight;
  }

  private rebuildModels(ships: FieldShip[]): void {
    const live = new Set(ships.map((ship) => ship.id));
    for (const [id, model] of this.models) {
      if (live.has(id)) continue;
      model.group.removeFromParent();
      this.models.delete(id);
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
      const reticle = new THREE.LineSegments(this.reticleGeo, this.reticleMaterial(color));
      reticle.name = "reticle";
      reticle.visible = false;
      reticle.frustumCulled = false;
      built.group.add(reticle);
      built.group.visible = false;
      this.modelsRoot.add(built.group);
      this.models.set(ship.id, { group: built.group, glow: built.glow, reticle, className, ownerId: ship.ownerId, color });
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
    focus: ViewFocus;
    highlight: string | null;
    t: number;
    project: (helio: Vec3, time: number) => THREE.Vector3;
  }): void {
    this.clearTrails();
    if (opts.focus.level !== "system") return;
    const steps = 56;
    for (const ship of opts.ships) {
      if (ship.state !== "in_transit" || !ship.flight) continue;
      const arc = ship.flight;
      const span = Math.max(arc.arriveAt - arc.departAt, 1);
      const points: THREE.Vector3[] = [];
      for (let i = 0; i <= steps; i++) {
        const at = arc.departAt + (span * i) / steps;
        points.push(opts.project(arcPosition(arc, at), opts.t));
      }
      const selected = ship.id === opts.highlight;
      const flat: number[] = [];
      const colors: number[] = [];
      const base = new THREE.Color(selected ? HIGHLIGHT : displayColor(ship.ownerColor));
      for (let i = 0; i < points.length; i++) {
        const point = points[i]!;
        flat.push(point.x, point.y, point.z);
        const u = i / Math.max(points.length - 1, 1);
        // Gone at the departure point, a hairline by the time the arc reaches its destination.
        const gain = 0.12 + 0.88 * u;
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
      this.trails.add(line);
    }
  }

  /** Present the flank (length and height) to the camera, so a 30px hull still reads. */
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
    focus: ViewFocus;
    highlight: string | null;
    t: number;
    project: (helio: Vec3, time: number) => THREE.Vector3;
    hostRadius: (bodyId: string) => number;
  }): void {
    const peers = new Map<string, string[]>();
    for (const ship of opts.ships) {
      if (ship.state === "in_transit") continue;
      const list = peers.get(ship.bodyId);
      if (list) list.push(ship.id);
      else peers.set(ship.bodyId, [ship.id]);
    }

    let highlightAt: THREE.Vector3 | null = null;
    const focus = opts.focus;
    const local = focus.level !== "system";
    const focusRadius = focus.level === "system" ? 0 : opts.hostRadius(focus.id);
    const ndc = new THREE.Vector3();
    let hoverId: string | null = null;
    let hoverD2 = HOVER_PX * HOVER_PX;

    for (const ship of opts.ships) {
      const model = this.models.get(ship.id);
      if (!model) continue;
      const underway = ship.state === "in_transit" && ship.flight != null;
      let showModel = false;
      this.scratch.set(0, 0, 0);

      if (underway && ship.flight) {
        const arc = ship.flight;
        const at = Math.min(Math.max(opts.t, arc.departAt), arc.arriveAt);
        this.scratch.copy(opts.project(arcPosition(arc, at), opts.t));
        const span = Math.max(arc.arriveAt - arc.departAt, 1);
        const aheadAt = Math.min(arc.arriveAt, at + span * 0.004);
        this.ahead.copy(opts.project(arcPosition(arc, aheadAt), opts.t)).sub(this.scratch);
        if (!local || this.scratch.length() <= LOCAL_RANGE) showModel = true;
      } else {
        this.scratch.copy(opts.project(position(ship.bodyId, opts.t), opts.t));
        const slot = parkSlot(ship.id, peers.get(ship.bodyId) ?? [ship.id]);
        const radius = opts.hostRadius(ship.bodyId);
        if (focus.level !== "system" && ship.bodyId === focus.id) {
          const length = shipDisplayLength(radius);
          const gap = radius + length * (0.64 + slot.lane * 0.18);
          this.scratch.x += Math.cos(slot.angle) * gap;
          this.scratch.z += Math.sin(slot.angle) * gap;
          model.group.scale.setScalar(length);
          showModel = true;
        } else if (!local) {
          const glyph = this.pixelsToWorld(this.scratch, SYSTEM_HULL_PX);
          const gap = radius + glyph * (0.85 + slot.lane * 0.5);
          this.scratch.x += Math.cos(slot.angle) * gap;
          this.scratch.z += Math.sin(slot.angle) * gap;
          showModel = true;
        } else {
          model.group.visible = false;
          model.glow.visible = false;
          continue;
        }
        this.ahead.set(-Math.sin(slot.angle), 0, Math.cos(slot.angle));
      }

      const selected = ship.id === opts.highlight;
      const systemGlyph = showModel && !local;
      model.group.visible = showModel;
      model.glow.visible = showModel && local && ship.flight != null;
      model.reticle.visible = systemGlyph;
      model.reticle.material = selected ? this.reticleCyan : this.reticleMaterial(displayColor(ship.ownerColor));
      if (showModel) {
        if (systemGlyph) model.group.scale.setScalar(this.pixelsToWorld(this.scratch, SYSTEM_HULL_PX));
        else if (underway) model.group.scale.setScalar(shipDisplayLength(Math.max(focusRadius, 1.25)));
        model.group.position.copy(this.scratch);
        if (systemGlyph && this.camera) this.orientBroadside(model.group, this.ahead);
        else this.orient(model.group, this.ahead);
      }
      const bracket = model.group.getObjectByName("select");
      if (bracket) bracket.visible = showModel && local && selected;

      if (selected) highlightAt = this.scratch.clone();
      if (systemGlyph && this.pointer && this.camera) {
        ndc.copy(this.scratch).project(this.camera);
        if (ndc.z <= 1) {
          const sx = (ndc.x * 0.5 + 0.5) * this.cssWidth;
          const sy = (-ndc.y * 0.5 + 0.5) * this.cssHeight;
          const px = (this.pointer.x * 0.5 + 0.5) * this.cssWidth;
          const py = (-this.pointer.y * 0.5 + 0.5) * this.cssHeight;
          const d2 = (sx - px) ** 2 + (sy - py) ** 2;
          if (d2 <= hoverD2) {
            hoverD2 = d2;
            hoverId = ship.id;
            this.hoverMark.position.copy(this.scratch);
          }
        }
      }
    }

    this.hoverId = hoverId;

    if (highlightAt) {
      this.shipCenter.copy(highlightAt);
      this.anchor.position.copy(highlightAt);
      const framed = opts.ships.find((ship) => ship.id === opts.highlight);
      const framedModel = framed ? this.models.get(framed.id) : undefined;
      if (framedModel?.group.visible && local) this.anchor.position.y += framedModel.group.scale.x * 0.7;
      this.centerLive = Boolean(framedModel?.group.visible && local);
      this.anchorLive = true;
    } else {
      this.anchorLive = false;
      this.centerLive = false;
    }
  }
}
