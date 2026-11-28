import {
  BODIES,
  childBodies,
  getBody,
  orbitalPeriodS,
  position,
  viewBodyRadius,
  viewOffset,
  viewRingRadii,
  type BodyDef,
  type Vec3,
  type ViewFocus,
} from "@acs/astro";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { ShipField } from "./shipField";
import { CAMERA_MAX_DISTANCE, createStarfield, disposeStarfield } from "./stars";
import { createBodies, disposeBodies, setRingRadii, spinBody, type BodyNode } from "./surfaces";

export type Focus = ViewFocus;

export interface ShipView {
  id: string;
  name: string;
  class: string;
  ownerId: string;
  ownerColor?: string;
  state: string;
  bodyId: string;
  flight: {
    fromBodyId: string;
    toBodyId: string;
    departAt: number;
    arriveAt: number;
    frameId: string;
    mu: number;
    r0: [number, number, number];
    v0: [number, number, number];
  } | null;
}

export interface SceneHooks {
  getSimTime: () => number;
  getFocus: () => Focus;
  getShips: () => ShipView[];
  getHighlight: () => string | null;
  /** Bumped when the user chooses a ship or a body, so the camera frames again. */
  getFrameRequest: () => number;
  getCallout: () => { bodyId: string; name: string } | null;
  onPick: (id: string) => void;
  onPickShip: (id: string) => void;
}

function toThree(v: Vec3): THREE.Vector3 {
  return new THREE.Vector3(v.x, v.z, v.y);
}

export function scenePosition(helio: Vec3, t: number, focus: Focus): THREE.Vector3 {
  return toThree(viewOffset(helio, t, focus));
}

/** Keep dwarf planets and asteroids from disappearing in the system overview, still smaller than Mercury. */
function shownRadius(body: BodyDef, focus: Focus, distance: number, height: number): number {
  const real = viewBodyRadius(body.id, focus);
  if (focus.level !== "system" || (body.kind !== "dwarf" && body.kind !== "asteroid")) return real;
  const cap = viewBodyRadius("mercury", focus) * 0.75;
  const fov = (50 * Math.PI) / 180;
  const diameter = (3.2 / Math.max(height, 1)) * Math.max(distance, 1) * 2 * Math.tan(fov / 2);
  return Math.max(real, Math.min(cap, diameter / 2));
}

function line(points: THREE.Vector3[], color: string, opacity: number): THREE.Line {
  const geometry = new THREE.BufferGeometry().setFromPoints(points);
  const material = new THREE.LineBasicMaterial({ color, transparent: true, opacity });
  return new THREE.Line(geometry, material);
}

function visibleBody(body: BodyDef, focus: Focus): boolean {
  if (focus.level === "system") return body.systemView;
  if (focus.level === "planet") return body.id === focus.id || body.parentId === focus.id;
  const parentId = getBody(focus.id).parentId;
  return body.id === focus.id || body.id === parentId || body.parentId === parentId;
}

export function mountScene(canvas: HTMLCanvasElement, labelRoot: HTMLElement, hooks: SceneHooks): () => void {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setClearColor(0x07080c, 1);
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, 1, 0.08, 80_000);
  camera.position.set(0, 48, 110);

  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.target.set(0, 0, 0);
  controls.minDistance = 0.35;
  controls.maxDistance = CAMERA_MAX_DISTANCE;

  scene.add(new THREE.AmbientLight(0xc5ced8, 0.11));
  scene.add(new THREE.HemisphereLight(0x1a2433, 0x07080c, 0.03));
  const sunLight = new THREE.PointLight(0xfff4e0, 9, 0, 0);
  scene.add(sunLight);

  const stars = createStarfield();
  scene.add(stars);

  const nodes = createBodies(renderer);
  const byId = new Map<string, BodyNode>();
  const pickables: THREE.Object3D[] = [];
  for (const node of nodes) {
    scene.add(node.pivot);
    byId.set(node.id, node);
    pickables.push(node.mesh);
  }

  const dynamic = new THREE.Group();
  scene.add(dynamic);

  const shipField = new ShipField();
  scene.add(shipField.root);

  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  let downX = 0;
  let downY = 0;
  let pointerNdc: { x: number; y: number } | null = null;
  const onDown = (event: PointerEvent) => {
    downX = event.clientX;
    downY = event.clientY;
  };
  const ndcFrom = (event: PointerEvent) => {
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((event.clientX - rect.left) / rect.width) * 2 - 1,
      y: -((event.clientY - rect.top) / rect.height) * 2 + 1,
    };
  };
  const onUp = (event: PointerEvent) => {
    if (Math.hypot(event.clientX - downX, event.clientY - downY) > 5) return;
    const ndc = ndcFrom(event);
    pointerNdc = ndc;
    pointer.x = ndc.x;
    pointer.y = ndc.y;
    raycaster.setFromCamera(pointer, camera);
    const hit = raycaster.intersectObjects(pickables, false)[0];
    const bodyId = hit?.object.userData.bodyId as string | undefined;
    const shipId = shipField.pick(ndc);
    if (shipId && bodyId && hit?.object) {
      const shipPx = shipField.pointerDistance(shipId, ndc);
      hit.object.getWorldPosition(world);
      const projected = world.clone().project(camera);
      const width = canvas.clientWidth || 1;
      const height = canvas.clientHeight || 1;
      const bodyPx = Math.hypot((projected.x - ndc.x) * width * 0.5, (projected.y - ndc.y) * height * 0.5);
      if (shipPx == null || bodyPx + 8 < shipPx) {
        hooks.onPick(bodyId);
        return;
      }
    }
    if (shipId) {
      hooks.onPickShip(shipId);
      return;
    }
    if (bodyId) hooks.onPick(bodyId);
  };
  const onMove = (event: PointerEvent) => {
    pointerNdc = ndcFrom(event);
  };
  const onLeave = () => {
    pointerNdc = null;
  };
  canvas.addEventListener("pointerdown", onDown);
  canvas.addEventListener("pointerup", onUp);
  canvas.addEventListener("pointermove", onMove);
  canvas.addEventListener("pointerleave", onLeave);

  let focusKey = "";
  let cameraFrame = "";
  let follow = new THREE.Vector3(0, 48, 110);
  let userDrag = false;
  let trackCoast = false;
  let coastReleased = false;
  const radial = new THREE.Vector3();
  const side = new THREE.Vector3();
  const upAxis = new THREE.Vector3(0, 1, 0);
  controls.addEventListener("start", () => {
    userDrag = true;
    if (trackCoast) coastReleased = true;
    trackCoast = false;
  });
  controls.addEventListener("end", () => {
    userDrag = false;
    follow.copy(camera.position).sub(controls.target);
  });

  const resize = () => {
    const width = canvas.clientWidth || 1;
    const height = canvas.clientHeight || 1;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  resize();

  let frame = 0;

  const clearDynamic = () => {
    for (const child of [...dynamic.children]) {
      dynamic.remove(child);
      const mesh = child as THREE.Line;
      mesh.geometry?.dispose();
      const material = mesh.material;
      if (Array.isArray(material)) material.forEach((item) => item.dispose());
      else material?.dispose();
    }
  };

  const sampleCount = (focus: Focus, kind: "system" | "heliocentric" | "moon") => {
    if (kind === "system") return 160;
    if (kind === "heliocentric") return focus.level === "system" ? 160 : 96;
    return 72;
  };

  const rebuildDynamics = (t: number, focus: Focus) => {
    clearDynamic();
    if (focus.level === "system") {
      for (const body of BODIES) {
        if (!body.systemView || body.id === "sun") continue;
        const period = Math.min(orbitalPeriodS(body.id), 400 * 86400 * 365);
        const count = sampleCount(focus, "system");
        const points: THREE.Vector3[] = [];
        for (let i = 0; i <= count; i++) points.push(scenePosition(position(body.id, t + (period * i) / count), t, focus));
        dynamic.add(line(points, body.color, 0.35));
      }
    } else {
      const centerId = focus.level === "planet" ? focus.id : getBody(focus.id).parentId ?? focus.id;
      const period = Math.min(orbitalPeriodS(centerId), 400 * 86400 * 365);
      const orbitPts: THREE.Vector3[] = [];
      const count = sampleCount(focus, "heliocentric");
      for (let i = 0; i <= count; i++) orbitPts.push(scenePosition(position(centerId, t + (period * i) / count), t, focus));
      dynamic.add(line(orbitPts, getBody(centerId).color, 0.28));
      for (const moon of childBodies(centerId)) {
        const moonPeriod = orbitalPeriodS(moon.id);
        const pts: THREE.Vector3[] = [];
        const moonCount = sampleCount(focus, "moon");
        const parentNow = position(centerId, t);
        for (let i = 0; i <= moonCount; i++) {
          const at = t + (moonPeriod * i) / moonCount;
          const moonAt = position(moon.id, at);
          const parentAt = position(centerId, at);
          pts.push(
            scenePosition(
              {
                x: parentNow.x + moonAt.x - parentAt.x,
                y: parentNow.y + moonAt.y - parentAt.y,
                z: parentNow.z + moonAt.z - parentAt.z,
              },
              t,
              focus,
            ),
          );
        }
        dynamic.add(line(pts, moon.color, focus.level === "moon" && moon.id !== focus.id ? 0.25 : 0.7));
      }
    }
  };

  const world = new THREE.Vector3();
  const tick = () => {
    frame = requestAnimationFrame(tick);
    const t = hooks.getSimTime();
    const focus = hooks.getFocus();
    const ships = hooks.getShips();
    const key = `${focus.level}:${"id" in focus ? focus.id : ""}`;
    const keyChanged = key !== focusKey;
    if (keyChanged) focusKey = key;
    if (keyChanged || focus.level !== "system") rebuildDynamics(t, focus);

    const height = canvas.clientHeight || 1;
    for (const node of nodes) {
      const body = getBody(node.id);
      const visible = visibleBody(body, focus);
      node.pivot.visible = visible;
      if (!visible) continue;
      node.pivot.position.copy(scenePosition(position(body.id, t), t, focus));
      const distance = Math.max(camera.position.distanceTo(node.pivot.position), 0.5);
      const shown = shownRadius(body, focus, distance, height);
      node.shown = shown;
      node.mesh.scale.setScalar(Math.max(shown, 1e-4));
      node.pickRadius = focus.level === "system" ? 0.72 : focus.level === "planet" ? 0.42 : 0.5;
      spinBody(node, t);
    }
    const saturn = byId.get("saturn");
    const rings = viewRingRadii(focus);
    if (saturn && rings) setRingRadii(saturn, rings.inner, rings.outer);

    const sunAt = scenePosition({ x: 0, y: 0, z: 0 }, t, focus);
    if (sunAt.lengthSq() < 1e-8) sunLight.position.set(0, 0, 0);
    else {
      const reach = Math.min(Math.max(sunAt.length(), 80), 5000);
      sunLight.position.copy(sunAt).multiplyScalar(reach / sunAt.length());
    }

    const highlight = hooks.getHighlight();
    shipField.update({
      ships,
      focus,
      highlight,
      t,
      viewWidth: (canvas.clientWidth || 1) * renderer.getPixelRatio(),
      viewHeight: (canvas.clientHeight || 1) * renderer.getPixelRatio(),
      cssHeight: canvas.clientHeight || 1,
      camera,
      pointer: pointerNdc,
      project: (helio, time) => scenePosition(helio, time, focus),
      hostRadius: (id) => byId.get(id)?.shown ?? viewBodyRadius(id, focus),
    });
    const coasting = shipField.framingCoast();
    const shipCenter = shipField.framedCenter();
    const parkedCenter = !coasting && focus.level !== "system" ? shipCenter : null;
    const aimAt = (look: THREE.Vector3, distance: number, profile: boolean) => {
      controls.target.copy(look);
      radial.copy(look);
      if (radial.lengthSq() < 1e-8) radial.set(0.25, 0.15, 1);
      else radial.normalize();
      if (profile) {
        // Sit beside the planet-to-ship line and a bit above it, so the planet
        // lands on the left of the hull (the card covers the right).
        radial.y = 0;
        if (radial.lengthSq() < 1e-8) radial.set(0, 0, 1);
        else radial.normalize();
        side.crossVectors(radial, upAxis);
        if (side.lengthSq() < 1e-8) side.set(1, 0, 0);
        else side.normalize();
        follow.copy(side).multiplyScalar(distance * 0.78);
        follow.addScaledVector(upAxis, distance * 0.48);
        follow.addScaledVector(radial, distance * 0.22);
      } else {
        follow.copy(radial).multiplyScalar(distance);
        follow.y += distance * 0.22;
      }
      camera.position.copy(controls.target).add(follow);
    };
    const cameraKey = `${key}:${highlight ?? ""}:${hooks.getFrameRequest()}:${coasting ? "coast" : parkedCenter ? "hull" : "body"}`;
    if (cameraKey !== cameraFrame && !userDrag) {
      cameraFrame = cameraKey;
      coastReleased = false;
      if (coasting && shipCenter) {
        trackCoast = true;
        const span = Math.max(shipCenter.length(), 6);
        // Far enough that the planet sits in the open view beside the hull, not under a dock.
        const dist = focus.level === "system" ? 16 : Math.min(110, Math.max(36, span * 3.3));
        aimAt(shipCenter, dist, focus.level !== "system");
      } else if (parkedCenter) {
        trackCoast = false;
        const look = parkedCenter.clone();
        const away = look.clone();
        if (away.lengthSq() < 1e-6) away.set(0.35, 0.15, 1);
        else away.normalize();
        controls.target.copy(look);
        follow.copy(away.multiplyScalar(6.4));
        follow.y += 1.8;
        camera.position.copy(controls.target).add(follow);
      } else if (focus.level === "system") {
        trackCoast = false;
        controls.target.set(0, 0, 0);
        follow.set(0, 48, 110);
        camera.position.copy(controls.target).add(follow);
      } else if (focus.level === "moon") {
        trackCoast = false;
        const look = scenePosition(position(focus.id, t), t, focus);
        const parentId = getBody(focus.id).parentId ?? focus.id;
        const parent = scenePosition(position(parentId, t), t, focus);
        const away = look.clone().sub(parent);
        if (away.lengthSq() < 1e-8) away.set(0, 0.2, 1);
        else away.normalize();
        controls.target.copy(look);
        follow.copy(away.multiplyScalar(7.2));
        follow.y += 1.6;
        camera.position.copy(controls.target).add(follow);
      } else {
        trackCoast = false;
        const look = scenePosition(position(focus.id, t), t, focus);
        controls.target.copy(look);
        follow.set(0, 24, 64);
        camera.position.copy(controls.target).add(follow);
      }
    }
    if (!userDrag && trackCoast && shipCenter) {
      const look = shipCenter.clone();
      const delta = look.sub(controls.target);
      controls.target.copy(shipCenter);
      camera.position.add(delta);
    } else if (!userDrag && !coastReleased && focus.level !== "system") {
      const look = parkedCenter ? parkedCenter.clone() : scenePosition(position(focus.id, t), t, focus);
      const delta = look.clone().sub(controls.target);
      controls.target.copy(look);
      camera.position.add(delta);
    }
    if (pointerNdc) {
      const hoverId = shipField.hovered();
      if (hoverId) {
        pointer.x = pointerNdc.x;
        pointer.y = pointerNdc.y;
        raycaster.setFromCamera(pointer, camera);
        const bodyHit = raycaster.intersectObjects(pickables, false)[0];
        const nearBody = bodyHit?.object.userData.bodyId as string | undefined;
        if (nearBody && bodyHit?.object) {
          const shipPx = shipField.pointerDistance(hoverId, pointerNdc);
          bodyHit.object.getWorldPosition(world);
          const projected = world.clone().project(camera);
          const width = canvas.clientWidth || 1;
          const height = canvas.clientHeight || 1;
          const bodyPx = Math.hypot((projected.x - pointerNdc.x) * width * 0.5, (projected.y - pointerNdc.y) * height * 0.5);
          if (shipPx == null || bodyPx + 8 < shipPx) shipField.suppressHover();
        }
      }
    }
    canvas.style.cursor = shipField.hovered() ? "pointer" : "";
    controls.update();
    const width = canvas.clientWidth || 1;
    const nextIds = new Set<string>();
    for (const node of nodes) {
      if (!node.pivot.visible) continue;
      node.pivot.getWorldPosition(world);
      const projected = world.clone().project(camera);
      if (projected.z > 1) continue;
      nextIds.add(node.id);
      let span = labelRoot.querySelector<HTMLSpanElement>(`[data-id="${node.id}"]`);
      if (!span) {
        span = document.createElement("span");
        span.dataset.id = node.id;
        span.textContent = getBody(node.id).name;
        labelRoot.appendChild(span);
      }
      span.style.left = `${(projected.x * 0.5 + 0.5) * width}px`;
      span.style.top = `${(-projected.y * 0.5 + 0.5) * height}px`;
    }
    for (const span of [...labelRoot.querySelectorAll<HTMLSpanElement>("span")]) {
      if (span.dataset.ship || span.dataset.asset) continue;
      if (!span.dataset.id || !nextIds.has(span.dataset.id)) span.remove();
    }
    const callout = hooks.getCallout();
    const focusedId = focus.level === "system" ? null : focus.id;
    const calloutNode = callout && focusedId === callout.bodyId ? byId.get(callout.bodyId) : undefined;
    let assetLabel = labelRoot.querySelector<HTMLSpanElement>('[data-asset="selected"]');
    if (!callout || !calloutNode?.pivot.visible) {
      assetLabel?.remove();
    } else {
      calloutNode.pivot.getWorldPosition(world);
      const projected = world.clone().project(camera);
      if (projected.z > 1) {
        assetLabel?.remove();
      } else {
        if (!assetLabel) {
          assetLabel = document.createElement("span");
          assetLabel.dataset.asset = "selected";
          labelRoot.appendChild(assetLabel);
        }
        assetLabel.textContent = callout.name;
        assetLabel.style.left = `${(projected.x * 0.5 + 0.5) * width}px`;
        assetLabel.style.top = `${(-projected.y * 0.5 + 0.5) * height}px`;
      }
    }
    const highlighted = highlight ? ships.find((ship) => ship.id === highlight) : undefined;
    const hoveredId = shipField.hovered();
    const hovered = hoveredId && hoveredId !== highlight ? ships.find((ship) => ship.id === hoveredId) : undefined;
    const placeShipLabel = (role: "selected" | "hover", ship: { name: string } | undefined, anchor: THREE.Object3D | null) => {
      const selector = `[data-ship="${role}"]`;
      let shipLabel = labelRoot.querySelector<HTMLSpanElement>(selector);
      if (!ship || !anchor) {
        shipLabel?.remove();
        return;
      }
      anchor.getWorldPosition(world);
      const projected = world.clone().project(camera);
      if (projected.z > 1) {
        shipLabel?.remove();
        return;
      }
      if (!shipLabel) {
        shipLabel = document.createElement("span");
        shipLabel.dataset.ship = role;
        labelRoot.appendChild(shipLabel);
      }
      shipLabel.dataset.view = focus.level;
      shipLabel.textContent = ship.name;
      shipLabel.style.left = `${(projected.x * 0.5 + 0.5) * width}px`;
      shipLabel.style.top = `${(-projected.y * 0.5 + 0.5) * height}px`;
    };
    placeShipLabel("selected", highlighted, shipField.highlightedAnchor());
    placeShipLabel("hover", hovered, shipField.hoverAnchor());
    renderer.render(scene, camera);
  };
  tick();

  return () => {
    cancelAnimationFrame(frame);
    observer.disconnect();
    canvas.removeEventListener("pointerdown", onDown);
    canvas.removeEventListener("pointerup", onUp);
    canvas.removeEventListener("pointermove", onMove);
    canvas.removeEventListener("pointerleave", onLeave);
    controls.dispose();
    clearDynamic();
    shipField.dispose();
    scene.remove(shipField.root);
    disposeBodies(nodes);
    disposeStarfield(stars);
    renderer.dispose();
  };
}
