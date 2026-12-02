import { BODIES, getBody, position, type FlightArc, type Vec3, type ViewFocus } from "@acs/astro";
import * as THREE from "three";
import { Line2 } from "three/addons/lines/Line2.js";
import { LineGeometry } from "three/addons/lines/LineGeometry.js";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import { reticleFloorScale, shownBodyRadius, systemHullWorldLength } from "./screenScale";
import { displayColor, parkSlot } from "./shipShape";
import { createShipModel, disposeShipFactory } from "./shipMesh";
import { COAST_DRAW_RANGE, arcSampleInBounds, arcViewHelio, coastAhead, isCoasting, shipDrawHelio, trailInView } from "./transit";

/**
 * System view draws every hull at Earth's diameter in that view, with an
 * owner-colored reticle. The hull length does not grow when the camera zooms
 * out, so it shrinks on screen at the same rate as a planet. The reticle
 * scales with the hull, and its longer on-screen axis stays readable. A
 * planet or moon focus draws parked ships, and nearby ships already under
 * way, at a fixed fraction of the focused body.
 */

const SYSTEM_FOCUS: ViewFocus = { level: "system" };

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
  hit: THREE.Object3D;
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
  private readonly tuckCenter = new THREE.Vector3();
  private readonly reticleNose = new THREE.Vector3();
  private readonly reticleView = new THREE.Vector3();
  /** Corner-to-corner size of the unit reticle: length, then height. */
  private reticleSpanX = 1.44;
  private reticleSpanY = 0.68;

  constructor() {
    this.root.add(this.trails);
    this.root.add(this.modelsRoot);
    this.root.add(this.anchor);
    this.root.add(this.hoverMark);
    const attr = this.reticleGeo.getAttribute("position");
    let maxX = 0;
    let maxY = 0;
    for (let i = 0; i < attr.count; i++) {
      maxX = Math.max(maxX, Math.abs(attr.getX(i)));
      maxY = Math.max(maxY, Math.abs(attr.getY(i)));
    }
    this.reticleSpanX = maxX * 2;
    this.reticleSpanY = maxY * 2;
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
    focus: ViewFocus;
    highlight: string | null;
    t: number;
    viewWidth: number;
    viewHeight: number;
    cssHeight: number;
    camera: THREE.PerspectiveCamera;
    pointer: { x: number; y: number } | null;
    project: (helio: Vec3, time: number) => THREE.Vector3;
    hostRadius: (bodyId: string) => number;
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
    const focusId = "id" in opts.focus ? opts.focus.id : "";
    const trailSig = `${opts.focus.level}:${focusId}:${opts.highlight ?? ""}:${opts.ships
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
   * Extra scale on the reticle only. The hull mesh stays at `hull`.
   * The floor uses the ship's distance and how much its heading points at
   * the camera. A close view leaves the scale at 1 so the bracket grows
   * with the hull.
   */
  private reticleScale(hull: number): number {
    const camera = this.camera;
    if (!camera || !(hull > 0)) return 1;
    const distance = Math.max(camera.position.distanceTo(this.scratch), 0.05);
    this.reticleView.copy(camera.position).sub(this.scratch);
    if (this.reticleView.lengthSq() < 1e-8) return 1;
    this.reticleView.normalize();
    this.reticleNose.copy(this.ahead);
    if (this.reticleNose.lengthSq() < 1e-10) this.reticleNose.set(1, 0, 0);
    else this.reticleNose.normalize();
    const along = Math.min(1, Math.abs(this.reticleView.dot(this.reticleNose)));
    const sine = Math.sqrt(Math.max(0, 1 - along * along));
    return reticleFloorScale({
      hull,
      distance,
      fovDeg: camera.fov,
      cssHeight: this.cssHeight,
      spanX: this.reticleSpanX,
      spanY: this.reticleSpanY,
      sine,
    });
  }

  /**
   * Keep a system-view hull's center outside every planet disk.
   * Parking already clears the host. A moon ship can still land inside its
   * parent, because the moon's display position sits inside that disk.
   * The margin is 0.65 hull lengths past the surface, a little more than
   * half a hull, so the mesh does not cover the disk.
   */
  private tuckOffDisks(point: THREE.Vector3, hull: number, project: (helio: Vec3, time: number) => THREE.Vector3, t: number): void {
    for (let pass = 0; pass < 2; pass++) {
      for (const body of BODIES) {
        if (!body.systemView || body.id === "sun") continue;
        this.tuckCenter.copy(project(position(body.id, t), t));
        const limit = shownBodyRadius(body, SYSTEM_FOCUS) + hull * 0.65;
        const dx = point.x - this.tuckCenter.x;
        const dy = point.y - this.tuckCenter.y;
        const dz = point.z - this.tuckCenter.z;
        const dist = Math.hypot(dx, dy, dz);
        if (dist >= limit) continue;
        if (dist < 1e-8) {
          point.set(this.tuckCenter.x + limit, this.tuckCenter.y, this.tuckCenter.z);
          continue;
        }
        const scale = limit / dist;
        point.set(this.tuckCenter.x + dx * scale, this.tuckCenter.y + dy * scale, this.tuckCenter.z + dz * scale);
      }
    }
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
      const hit = new THREE.Object3D();
      hit.name = "hit";
      hit.userData.shipId = ship.id;
      built.group.add(hit);
      built.group.visible = false;
      this.modelsRoot.add(built.group);
      this.models.set(ship.id, { group: built.group, glow: built.glow, reticle, hit, className, ownerId: ship.ownerId, color });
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
    const steps = 56;
    for (const ship of opts.ships) {
      if (!isCoasting(ship, opts.t) || !ship.flight) continue;
      if (!trailInView(ship.flight, opts.focus)) continue;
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
        this.trails.add(line);
      }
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
      if (isCoasting(ship, opts.t)) continue;
      const list = peers.get(ship.bodyId);
      if (list) list.push(ship.id);
      else peers.set(ship.bodyId, [ship.id]);
    }

    let highlightAt: THREE.Vector3 | null = null;
    let highlightCoasting = false;
    const focus = opts.focus;
    const local = focus.level !== "system";
    const focusRadius = focus.level === "system" ? 0 : opts.hostRadius(focus.id);
    const systemHull = local ? 0 : systemHullWorldLength();

    for (const ship of opts.ships) {
      const model = this.models.get(ship.id);
      if (!model) continue;
      const coasting = isCoasting(ship, opts.t);
      let showModel = false;
      this.scratch.set(0, 0, 0);

      if (coasting && ship.flight) {
        const arc = ship.flight;
        const at = Math.min(Math.max(opts.t, arc.departAt), arc.arriveAt);
        this.scratch.copy(opts.project(shipDrawHelio(ship, at, opts.t), opts.t));
        const ahead = coastAhead(arc, at, focus);
        // scenePosition swaps ecliptic y/z into Three.js.
        this.ahead.set(ahead.x, ahead.z, ahead.y);
        if (!local || this.scratch.length() <= COAST_DRAW_RANGE) showModel = true;
        // A planet-frame coast collapses onto that planet in the system map.
        // Park the hull just outside the disk so the planet stays clickable.
        // The clearance is a fixed world length, so a zoom does not push the ship outward.
        if (showModel && !local && arc.frameId !== "sun") {
          const anchorShip = { state: "orbiting", bodyId: arc.frameId, flight: null };
          this.right.copy(opts.project(shipDrawHelio(anchorShip, opts.t, opts.t), opts.t));
          const frameRadius = shownBodyRadius(getBody(arc.frameId), SYSTEM_FOCUS);
          const clearance = frameRadius + systemHull * 1.75;
          this.nose.copy(this.scratch).sub(this.right);
          if (this.nose.length() < clearance) {
            const slot = parkSlot(ship.id, [ship.id]);
            this.scratch.copy(this.right);
            this.scratch.x += Math.cos(slot.angle) * clearance;
            this.scratch.z += Math.sin(slot.angle) * clearance;
            this.ahead.set(-Math.sin(slot.angle), 0, Math.cos(slot.angle));
          }
        }
      } else {
        this.scratch.copy(opts.project(shipDrawHelio(ship, opts.t, opts.t), opts.t));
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
          const hostR = shownBodyRadius(getBody(ship.bodyId), SYSTEM_FOCUS);
          const gap = hostR + systemHull * (0.85 + slot.lane * 0.5);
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

      if (showModel && !local) this.tuckOffDisks(this.scratch, systemHull, opts.project, opts.t);

      const selected = ship.id === opts.highlight;
      const systemGlyph = showModel && !local;
      model.group.visible = showModel;
      model.glow.visible = showModel && local && ship.flight != null;
      model.reticle.visible = systemGlyph;
      model.reticle.material = selected ? this.reticleCyan : this.reticleMaterial(displayColor(ship.ownerColor));
      if (showModel) {
        if (systemGlyph) {
          model.group.scale.setScalar(systemHull);
          const extra = this.reticleScale(systemHull);
          model.reticle.scale.setScalar(extra);
          model.hit.scale.setScalar(extra);
        } else if (coasting) {
          model.group.scale.setScalar(shipDisplayLength(Math.max(focusRadius, 1.25)) * 1.4);
          model.reticle.scale.setScalar(1);
          model.hit.scale.setScalar(1);
        } else {
          model.reticle.scale.setScalar(1);
          model.hit.scale.setScalar(1);
        }
        model.group.position.copy(this.scratch);
        if (systemGlyph && this.camera) this.orientBroadside(model.group, this.ahead);
        else this.orient(model.group, this.ahead);
      }
      const bracket = model.group.getObjectByName("select");
      if (bracket) bracket.visible = showModel && local && selected;

      if (selected) {
        highlightAt = this.scratch.clone();
        highlightCoasting = coasting;
      }
    }

    const hoverId = this.pick();
    this.hoverId = hoverId;
    const hovered = hoverId ? this.models.get(hoverId) : undefined;
    if (hovered?.group.visible) {
      this.hoverMark.position.copy(hovered.group.position);
      this.hoverMark.position.y += hovered.group.scale.x * 0.55;
    }

    if (highlightAt) {
      this.shipCenter.copy(highlightAt);
      this.anchor.position.copy(highlightAt);
      const framed = opts.ships.find((ship) => ship.id === opts.highlight);
      const framedModel = framed ? this.models.get(framed.id) : undefined;
      const visible = Boolean(framedModel?.group.visible);
      if (visible && framedModel) this.anchor.position.y += framedModel.group.scale.x * (local ? 0.7 : 0.55);
      // Parked hulls are framed only in a planet or moon focus. A coast is framed wherever it is drawn.
      this.centerLive = visible && (local || highlightCoasting);
      this.coastLive = visible && highlightCoasting;
      this.anchorLive = visible;
    } else {
      this.anchorLive = false;
      this.centerLive = false;
      this.coastLive = false;
    }
  }
}
