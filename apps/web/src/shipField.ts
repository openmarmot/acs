import { arcPosition, position, type FlightArc, type Vec3, type ViewFocus } from "@acs/astro";
import * as THREE from "three";
import { Line2 } from "three/addons/lines/Line2.js";
import { LineGeometry } from "three/addons/lines/LineGeometry.js";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import { corpColor, parkSlot } from "./shipShape";
import { createShipModel, disposeShipFactory } from "./shipMesh";

/**
 * System view draws each ship as a screen-space icon in its owner's color,
 * with a faint trail while it is in transit. A planet or moon focus draws
 * parked ships, and nearby ships that are already under way, as shared
 * procedural hulls.
 */

export interface FieldShip {
  id: string;
  class?: string;
  ownerId: string;
  state: string;
  bodyId: string;
  flight: (FlightArc & { fromBodyId: string; toBodyId: string }) | null;
}

const ICON_SIZE = 52;
const HIGHLIGHT_SIZE = 78;
const LOCAL_RANGE = 46;
const HIGHLIGHT = "#7ee0ff";

/** Hull length in display units. Exaggerated, and the same fraction of the body it orbits. */
function shipDisplayLength(hostRadius: number): number {
  return Math.max(1.25, hostRadius * 0.8);
}

function shipIconTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Could not draw the ship icon.");
  ctx.clearRect(0, 0, 128, 128);
  ctx.save();
  ctx.translate(64, 64);
  ctx.scale(2, 2);
  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  ctx.moveTo(0, -26);
  ctx.lineTo(9, -8);
  ctx.lineTo(7, 6);
  ctx.lineTo(16, 14);
  ctx.lineTo(6, 12);
  ctx.lineTo(5, 22);
  ctx.lineTo(0, 16);
  ctx.lineTo(-5, 22);
  ctx.lineTo(-6, 12);
  ctx.lineTo(-16, 14);
  ctx.lineTo(-7, 6);
  ctx.lineTo(-9, -8);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  return texture;
}

interface ModelRecord {
  group: THREE.Group;
  glow: THREE.Mesh;
  className: string;
  ownerId: string;
}

export class ShipField {
  readonly root = new THREE.Group();
  private readonly modelsRoot = new THREE.Group();
  private readonly trails = new THREE.Group();
  private readonly models = new Map<string, ModelRecord>();
  private readonly iconTexture = shipIconTexture();
  private readonly iconGeo = new THREE.BufferGeometry();
  private readonly highlightGeo = new THREE.BufferGeometry();
  private readonly iconMat: THREE.PointsMaterial;
  private readonly highlightMat: THREE.PointsMaterial;
  private readonly icons: THREE.Points;
  private readonly highlightIcon: THREE.Points;
  private readonly anchor = new THREE.Object3D();
  private readonly shipCenter = new THREE.Vector3();
  private readonly resolution = new THREE.Vector2(1, 1);
  private anchorLive = false;
  private centerLive = false;
  private iconCapacity = 0;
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

    this.iconMat = new THREE.PointsMaterial({
      color: 0xffffff,
      size: ICON_SIZE,
      sizeAttenuation: false,
      map: this.iconTexture,
      alphaTest: 0.4,
      vertexColors: true,
      depthWrite: true,
    });
    this.highlightMat = new THREE.PointsMaterial({
      color: HIGHLIGHT,
      size: HIGHLIGHT_SIZE,
      sizeAttenuation: false,
      map: this.iconTexture,
      alphaTest: 0.4,
      depthWrite: true,
    });
    this.ensureIconCapacity(64);
    this.icons = new THREE.Points(this.iconGeo, this.iconMat);
    this.icons.frustumCulled = false;
    this.highlightGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(3), 3));
    this.highlightIcon = new THREE.Points(this.highlightGeo, this.highlightMat);
    this.highlightIcon.frustumCulled = false;
    this.highlightIcon.visible = false;
    this.root.add(this.icons);
    this.root.add(this.highlightIcon);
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
    project: (helio: Vec3, time: number) => THREE.Vector3;
    hostRadius: (bodyId: string) => number;
  }): void {
    this.resolution.set(Math.max(opts.viewWidth, 1), Math.max(opts.viewHeight, 1));
    for (const child of this.trails.children) {
      const material = (child as Line2).material as LineMaterial;
      material.resolution.copy(this.resolution);
    }
    const modelSig = opts.ships.map((ship) => `${ship.id}:${ship.class ?? ""}:${ship.ownerId}`).join("|");
    if (modelSig !== this.modelSig) {
      this.rebuildModels(opts.ships);
      this.modelSig = modelSig;
    }
    const trailSig = `${opts.focus.level}:${opts.highlight ?? ""}:${opts.ships
      .filter((ship) => ship.state === "in_transit" && ship.flight)
      .map((ship) => `${ship.id}:${ship.ownerId}:${ship.flight?.departAt}:${ship.flight?.arriveAt}`)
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
    this.iconGeo.dispose();
    this.highlightGeo.dispose();
    this.iconMat.dispose();
    this.highlightMat.dispose();
    this.iconTexture.dispose();
    disposeShipFactory();
  }

  private ensureIconCapacity(count: number): void {
    if (this.iconCapacity >= count) return;
    const next = Math.max(count, 64);
    this.iconCapacity = next;
    this.iconGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(next * 3), 3));
    this.iconGeo.setAttribute("color", new THREE.BufferAttribute(new Float32Array(next * 3), 3));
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
      const existing = this.models.get(ship.id);
      if (existing && existing.className === className && existing.ownerId === ship.ownerId) continue;
      if (existing) existing.group.removeFromParent();
      const built = createShipModel(ship.id, ship.class, corpColor(ship.ownerId));
      built.group.visible = false;
      this.modelsRoot.add(built.group);
      this.models.set(ship.id, { group: built.group, glow: built.glow, className, ownerId: ship.ownerId });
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
      for (const point of points) flat.push(point.x, point.y, point.z);
      const geo = new LineGeometry();
      geo.setPositions(flat);
      const color = new THREE.Color(selected ? HIGHLIGHT : corpColor(ship.ownerId));
      if (!selected) color.lerp(new THREE.Color("#ffffff"), 0.28);
      const mat = new LineMaterial({
        color,
        linewidth: selected ? 4 : 2.75,
        transparent: true,
        opacity: selected ? 0.9 : 0.7,
        depthWrite: false,
        worldUnits: false,
      });
      mat.resolution.copy(this.resolution);
      const line = new Line2(geo, mat);
      line.frustumCulled = false;
      this.trails.add(line);
    }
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

    this.ensureIconCapacity(opts.ships.length);
    const positions = this.iconGeo.getAttribute("position") as THREE.BufferAttribute;
    const colors = this.iconGeo.getAttribute("color") as THREE.BufferAttribute;
    const tint = new THREE.Color();
    let icons = 0;
    let highlightAt: THREE.Vector3 | null = null;
    let highlightIcon = false;
    const focus = opts.focus;
    const local = focus.level !== "system";
    const focusRadius = focus.level === "system" ? 0 : opts.hostRadius(focus.id);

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
        if (local && this.scratch.length() <= LOCAL_RANGE) showModel = true;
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
          const gap = radius + 0.42 + slot.lane * 0.3;
          this.scratch.x += Math.cos(slot.angle) * gap;
          this.scratch.z += Math.sin(slot.angle) * gap;
        } else {
          model.group.visible = false;
          model.glow.visible = false;
          continue;
        }
        this.ahead.set(-Math.sin(slot.angle), 0, Math.cos(slot.angle));
      }

      model.group.visible = showModel;
      model.glow.visible = showModel && ship.flight != null;
      if (showModel) {
        if (underway) model.group.scale.setScalar(shipDisplayLength(Math.max(focusRadius, 1.25)));
        model.group.position.copy(this.scratch);
        this.orient(model.group, this.ahead);
      }
      const bracket = model.group.getObjectByName("select");
      if (bracket) bracket.visible = showModel && ship.id === opts.highlight;

      const selected = ship.id === opts.highlight;
      if (selected) highlightAt = this.scratch.clone();
      if (showModel || local) continue;

      if (selected) {
        highlightIcon = true;
        continue;
      }
      positions.setXYZ(icons, this.scratch.x, this.scratch.y, this.scratch.z);
      tint.set(corpColor(ship.ownerId));
      colors.setXYZ(icons, tint.r, tint.g, tint.b);
      icons += 1;
    }

    this.iconGeo.setDrawRange(0, icons);
    positions.needsUpdate = true;
    colors.needsUpdate = true;
    this.icons.visible = icons > 0;

    if (highlightIcon && highlightAt) {
      const attr = this.highlightGeo.getAttribute("position") as THREE.BufferAttribute;
      attr.setXYZ(0, highlightAt.x, highlightAt.y, highlightAt.z);
      attr.needsUpdate = true;
      this.highlightIcon.visible = true;
    } else {
      this.highlightIcon.visible = false;
    }

    if (highlightAt) {
      this.shipCenter.copy(highlightAt);
      this.anchor.position.copy(highlightAt);
      const framed = opts.ships.find((ship) => ship.id === opts.highlight);
      const framedModel = framed ? this.models.get(framed.id) : undefined;
      if (framedModel?.group.visible) this.anchor.position.y += framedModel.group.scale.x * 0.7;
      this.centerLive = Boolean(framedModel?.group.visible);
      this.anchorLive = true;
    } else {
      this.anchorLive = false;
      this.centerLive = false;
    }
  }
}
