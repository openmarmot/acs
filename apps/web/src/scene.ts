import {
  BODIES,
  childBodies,
  getBody,
  orbitalPeriodS,
  position,
  viewOffset,
  viewRingRadii,
  type Vec3,
  type ViewFocus,
} from "@acs/astro";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { Line2 } from "three/addons/lines/Line2.js";
import { LineGeometry } from "three/addons/lines/LineGeometry.js";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import {
  FOCUS_ANIMATION_MS,
  MIN_MARKER_PX,
  OVERVIEW_MIN_DISTANCE,
  childLabelOpacity,
  enclosedOrbitRadius,
  focusFrameDistance,
  focusMinDistance,
  markerAlpha,
  pickRadiusFor,
  shipFrameDistance,
  shipMinDistance,
  smoothstep,
  subtractOrigin,
  worldClipPlanes,
  type Sphere,
} from "./focusCamera";
import { hullLengthKm } from "./shipShape";
import { pixelsForWorldLength, shownBodyRadius, SYSTEM_VIEW_CAMERA, SYSTEM_VIEW_FOV_DEG, worldLengthForPixels } from "./screenScale";
import { ShipField } from "./shipField";
import { CAMERA_FAR, CAMERA_MAX_DISTANCE, CAMERA_NEAR, STAR_SHELL_FAR, STAR_SHELL_NEAR, anchorStarfield, createStarfield, disposeStarfield } from "./stars";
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
    coastRate?: number;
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

/** Display position on the one solar map. `t` is already baked into `helio`. */
export function scenePosition(helio: Vec3): THREE.Vector3 {
  return toThree(viewOffset(helio));
}

/** Current center-to-center separation of the farthest child, in kilometers. */
function childSpanKm(id: string, t: number): number {
  const origin = position(id, t);
  let span = 0;
  for (const child of childBodies(id)) {
    const place = position(child.id, t);
    const sep = Math.hypot(place.x - origin.x, place.y - origin.y, place.z - origin.z);
    if (sep > span) span = sep;
  }
  return span;
}

function markerDot(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas 2d unavailable");
  const grd = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  grd.addColorStop(0, "rgba(255,255,255,1)");
  grd.addColorStop(0.42, "rgba(255,255,255,0.92)");
  grd.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = grd;
  ctx.fillRect(0, 0, 64, 64);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function selectionRing(): THREE.Line {
  const points: THREE.Vector3[] = [];
  const segments = 72;
  for (let i = 0; i <= segments; i++) {
    const angle = (i / segments) * Math.PI * 2;
    points.push(new THREE.Vector3(Math.cos(angle), Math.sin(angle), 0));
  }
  const material = new THREE.LineBasicMaterial({
    color: 0xf0d7a4,
    transparent: true,
    opacity: 0.92,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });
  const ring = new THREE.Line(new THREE.BufferGeometry().setFromPoints(points), material);
  ring.frustumCulled = false;
  ring.renderOrder = 6;
  ring.raycast = () => undefined;
  return ring;
}

export function mountScene(canvas: HTMLCanvasElement, labelRoot: HTMLElement, hooks: SceneHooks): () => void {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: false,
    logarithmicDepthBuffer: true,
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setClearColor(0x07080c, 1);
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(SYSTEM_VIEW_FOV_DEG, 1, CAMERA_NEAR, CAMERA_FAR);
  const overviewOffset = new THREE.Vector3(SYSTEM_VIEW_CAMERA.x, SYSTEM_VIEW_CAMERA.y, SYSTEM_VIEW_CAMERA.z);
  const overviewDir = overviewOffset.clone().normalize();
  camera.position.copy(overviewOffset);

  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.target.set(0, 0, 0);
  controls.minDistance = OVERVIEW_MIN_DISTANCE;
  controls.maxDistance = CAMERA_MAX_DISTANCE;

  scene.add(new THREE.AmbientLight(0xc5ced8, 0.11));
  scene.add(new THREE.HemisphereLight(0x1a2433, 0x07080c, 0.03));
  const sunLight = new THREE.PointLight(0xfff4e0, 9, 0, 0);
  scene.add(sunLight);

  // The sky is its own pass so the star shell can use a clip range that
  // brackets the shell, while the solar system uses a tighter one.
  const starScene = new THREE.Scene();
  const stars = createStarfield();
  starScene.add(stars);
  renderer.autoClear = false;

  const nodes = createBodies(renderer);
  const byId = new Map<string, BodyNode>();
  const pickables: THREE.Object3D[] = [];
  const dot = markerDot();
  const markers = new Map<string, THREE.Sprite>();
  const world = new THREE.Vector3();
  const parentWorld = new THREE.Vector3();
  for (const node of nodes) {
    scene.add(node.pivot);
    byId.set(node.id, node);
    pickables.push(node.mesh);
    const body = getBody(node.id);
    const material = new THREE.SpriteMaterial({
      map: dot,
      color: body.color,
      transparent: true,
      depthWrite: false,
      depthTest: false,
      sizeAttenuation: true,
      toneMapped: false,
    });
    const sprite = new THREE.Sprite(material);
    sprite.visible = false;
    sprite.frustumCulled = false;
    sprite.renderOrder = 5;
    sprite.raycast = () => undefined;
    sprite.userData.bodyId = body.id;
    node.pivot.add(sprite);
    markers.set(body.id, sprite);
  }

  const ring = selectionRing();
  scene.add(ring);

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
  const markerAt = (ndc: { x: number; y: number }): { id: string; px: number } | null => {
    const width = canvas.clientWidth || 1;
    const height = canvas.clientHeight || 1;
    const limit = MIN_MARKER_PX * 0.75 + 6;
    let best: { id: string; px: number } | null = null;
    for (const [id, sprite] of markers) {
      if (!sprite.visible) continue;
      sprite.getWorldPosition(world);
      const projected = world.clone().project(camera);
      if (projected.z > 1) continue;
      const px = Math.hypot((projected.x - ndc.x) * width * 0.5, (projected.y - ndc.y) * height * 0.5);
      if (px <= limit && (!best || px < best.px)) best = { id, px };
    }
    return best;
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
    const marker = markerAt(ndc);
    const width = canvas.clientWidth || 1;
    const height = canvas.clientHeight || 1;
    let bodyPx: number | null = null;
    if (bodyId && hit?.object) {
      hit.object.getWorldPosition(world);
      const projected = world.clone().project(camera);
      bodyPx = Math.hypot((projected.x - ndc.x) * width * 0.5, (projected.y - ndc.y) * height * 0.5);
    }
    const shipPx = shipId ? shipField.pointerDistance(shipId, ndc) : null;
    const choices: Array<{ id: string; px: number; ship: boolean }> = [];
    if (shipId && shipPx != null) choices.push({ id: shipId, px: shipPx, ship: true });
    if (marker) choices.push({ id: marker.id, px: marker.px, ship: false });
    if (bodyId && bodyPx != null) choices.push({ id: bodyId, px: bodyPx, ship: false });
    choices.sort((a, b) => a.px - b.px);
    const best = choices[0];
    if (!best) return;
    if (best.ship) hooks.onPickShip(best.id);
    else hooks.onPick(best.id);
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
  let follow = overviewOffset.clone();
  let userDrag = false;
  let trackCoast = false;
  let coastReleased = false;
  let pendingFrame = false;
  let anim: { fromTarget: THREE.Vector3; fromFollow: THREE.Vector3; started: number } | null = null;
  const goalTarget = new THREE.Vector3();
  const goalFollow = new THREE.Vector3();
  controls.addEventListener("start", () => {
    userDrag = true;
    if (trackCoast) coastReleased = true;
    trackCoast = false;
    anim = null;
  });
  controls.addEventListener("end", () => {
    userDrag = false;
    follow.copy(camera.position).sub(controls.target);
    if (pendingFrame) {
      pendingFrame = false;
      anim = {
        fromTarget: controls.target.clone(),
        fromFollow: follow.clone(),
        started: performance.now(),
      };
    }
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

  const orbitShift: number[] = [];
  const uploadOrbits = (origin: THREE.Vector3) => {
    const pixelWidth = (canvas.clientWidth || 1) * renderer.getPixelRatio();
    const pixelHeight = (canvas.clientHeight || 1) * renderer.getPixelRatio();
    for (const child of dynamic.children) {
      const line = child as Line2;
      const absolute = line.userData.abs as Float64Array | undefined;
      if (!absolute) continue;
      subtractOrigin(absolute, origin, orbitShift);
      (line.geometry as LineGeometry).setPositions(orbitShift);
      (line.material as LineMaterial).resolution.set(pixelWidth, pixelHeight);
    }
  };

  const rebuildOrbits = (t: number) => {
    clearDynamic();
    for (const body of BODIES) {
      if (body.id === "sun") continue;
      // Pluto's year is about 248 Julian years. Eris's is about 563. A shorter
      // cap leaves the outer polyline open.
      const period = Math.min(orbitalPeriodS(body.id), 650 * 86400 * 365);
      const count = 160;
      const absolute = new Float64Array((count + 1) * 3);
      for (let i = 0; i <= count; i++) {
        const point = scenePosition(position(body.id, t + (period * i) / count));
        absolute[i * 3] = point.x;
        absolute[i * 3 + 1] = point.y;
        absolute[i * 3 + 2] = point.z;
      }
      const geometry = new LineGeometry();
      const material = new LineMaterial({
        color: body.color,
        linewidth: 1.25,
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
        worldUnits: false,
      });
      const orbit = new Line2(geometry, material);
      orbit.frustumCulled = false;
      orbit.userData.abs = absolute;
      dynamic.add(orbit);
    }
  };

  const occluders: Sphere[] = [];

  const tick = () => {
    frame = requestAnimationFrame(tick);
    const t = hooks.getSimTime();
    const focus = hooks.getFocus();
    const ships = hooks.getShips();
    const key = `${focus.level}:${"id" in focus ? focus.id : ""}`;
    const keyChanged = key !== focusKey;
    if (keyChanged) {
      focusKey = key;
      rebuildOrbits(t);
    }

    const height = canvas.clientHeight || 1;
    const width = canvas.clientWidth || 1;
    for (const node of nodes) {
      const body = getBody(node.id);
      node.pivot.position.copy(scenePosition(position(body.id, t)));
      const shown = shownBodyRadius(body);
      node.shown = shown;
      node.mesh.scale.setScalar(Math.max(shown, 1e-4));
      spinBody(node, t);
    }
    const saturn = byId.get("saturn");
    const rings = viewRingRadii();
    if (saturn) setRingRadii(saturn, rings.inner, rings.outer);
    sunLight.position.set(0, 0, 0);

    const highlight = hooks.getHighlight();
    shipField.update({
      ships,
      highlight,
      t,
      viewWidth: width * renderer.getPixelRatio(),
      viewHeight: height * renderer.getPixelRatio(),
      cssHeight: height,
      camera,
      pointer: pointerNdc,
      project: (helio) => scenePosition(helio),
    });
    const coasting = shipField.framingCoast();
    const shipCenter = shipField.framedCenter();
    const focusId = "id" in focus ? focus.id : null;
    const framingShip = Boolean(highlight && shipCenter);

    occluders.length = 0;
    const exceptId = framingShip ? null : focusId;
    for (const node of nodes) {
      if (node.id === exceptId) continue;
      if (!(node.shown > 0.05)) continue;
      occluders.push({ x: node.pivot.position.x, y: node.pivot.position.y, z: node.pivot.position.z, radius: node.shown });
    }

    let minDistance = OVERVIEW_MIN_DISTANCE;
    if (framingShip && shipCenter) {
      goalTarget.copy(shipCenter);
      const enclosed = enclosedOrbitRadius(goalTarget, occluders);
      const hull = hullLengthKm(ships.find((ship) => ship.id === highlight)?.class);
      goalFollow.copy(overviewDir).multiplyScalar(shipFrameDistance(hull));
      minDistance = shipMinDistance(hull, enclosed);
    } else if (focusId) {
      goalTarget.copy(scenePosition(position(focusId, t)));
      const shown = byId.get(focusId)?.shown ?? 0;
      const enclosed = enclosedOrbitRadius(goalTarget, occluders);
      goalFollow.copy(overviewDir).multiplyScalar(focusFrameDistance(shown, childSpanKm(focusId, t)));
      minDistance = focusMinDistance(shown, enclosed);
    } else {
      goalTarget.set(0, 0, 0);
      goalFollow.copy(overviewOffset);
    }
    if (minDistance > goalFollow.length()) goalFollow.copy(overviewDir).multiplyScalar(minDistance * 1.05);

    controls.minDistance = minDistance;
    controls.maxDistance = CAMERA_MAX_DISTANCE;

    const cameraKey = `${key}:${highlight ?? ""}:${hooks.getFrameRequest()}`;
    if (cameraFrame === "" && !focusId && !framingShip) {
      cameraFrame = cameraKey;
    } else if (cameraKey !== cameraFrame) {
      cameraFrame = cameraKey;
      coastReleased = false;
      trackCoast = Boolean(framingShip && coasting);
      if (userDrag) pendingFrame = true;
      else {
        anim = {
          fromTarget: controls.target.clone(),
          fromFollow: camera.position.clone().sub(controls.target),
          started: performance.now(),
        };
      }
    }

    if (anim && !userDrag) {
      const u = smoothstep((performance.now() - anim.started) / FOCUS_ANIMATION_MS);
      controls.target.lerpVectors(anim.fromTarget, goalTarget, u);
      follow.lerpVectors(anim.fromFollow, goalFollow, u);
      camera.position.copy(controls.target).add(follow);
      if (u >= 1) anim = null;
    } else if (!userDrag && trackCoast && shipCenter) {
      const delta = shipCenter.clone().sub(controls.target);
      controls.target.copy(shipCenter);
      camera.position.add(delta);
    } else if (!userDrag && !coastReleased && (focusId || framingShip)) {
      const look = framingShip && shipCenter ? shipCenter : goalTarget;
      const delta = look.clone().sub(controls.target);
      controls.target.copy(look);
      camera.position.add(delta);
    }
    controls.update();
    // The body moved during the frame, and the camera just caught up. Size the
    // hull against that distance, or a fast clock makes the glyph enormous.
    shipField.update({
      ships,
      highlight,
      t,
      viewWidth: width * renderer.getPixelRatio(),
      viewHeight: height * renderer.getPixelRatio(),
      cssHeight: height,
      camera,
      pointer: pointerNdc,
      project: (helio) => scenePosition(helio),
    });

    // Positions stay in heliocentric kilometers until the render below, which
    // subtracts the camera in float64. The logarithmic depth buffer covers the
    // near/far ratio from a hull to the outer system.
    let surfaceGap = Infinity;
    for (const node of nodes) {
      const gap = camera.position.distanceTo(node.pivot.position) - node.shown;
      if (gap < surfaceGap) surfaceGap = gap;
    }
    for (const node of nodes) {
      node.pivot.visible = true;
      const distance = Math.max(camera.position.distanceTo(node.pivot.position), 1e-3);
      node.pickRadius = pickRadiusFor(node.shown, distance, height);
      const marker = markers.get(node.id);
      if (!marker) continue;
      const truePx = pixelsForWorldLength(node.shown * 2, distance, camera.fov, height);
      const alpha = markerAlpha(truePx);
      const mat = marker.material as THREE.SpriteMaterial;
      mat.opacity = alpha;
      marker.visible = alpha > 0.04;
      if (!marker.visible) continue;
      const diameter = worldLengthForPixels(distance, camera.fov, height, MIN_MARKER_PX);
      marker.scale.set(diameter, diameter, 1);
      node.pickRadius = Math.max(node.pickRadius, diameter * 0.55);
    }

    const ringId = highlight ? null : focusId;
    const ringNode = ringId ? byId.get(ringId) : undefined;
    if (!ringNode?.pivot.visible) {
      ring.visible = false;
    } else {
      ringNode.pivot.getWorldPosition(world);
      const marker = markers.get(ringNode.id);
      const markerRadius = marker?.visible ? marker.scale.x * 0.62 : 0;
      ring.position.copy(world);
      const ringDist = Math.max(camera.position.distanceTo(world), 1e-3);
      const ringFloor = worldLengthForPixels(ringDist, camera.fov, height, MIN_MARKER_PX) * 0.7;
      ring.scale.setScalar(Math.max(ringNode.shown * 1.55, markerRadius, ringFloor));
      ring.lookAt(camera.position);
      ring.visible = true;
    }

    if (pointerNdc) {
      const hoverId = shipField.hovered();
      if (hoverId) {
        const shipPx = shipField.pointerDistance(hoverId, pointerNdc);
        const marker = markerAt(pointerNdc);
        if (marker && (shipPx == null || marker.px + 8 < shipPx)) shipField.suppressHover();
        pointer.x = pointerNdc.x;
        pointer.y = pointerNdc.y;
        raycaster.setFromCamera(pointer, camera);
        const bodyHit = raycaster.intersectObjects(pickables, false)[0];
        const nearBody = bodyHit?.object.userData.bodyId as string | undefined;
        if (nearBody && bodyHit?.object && shipField.hovered()) {
          bodyHit.object.getWorldPosition(world);
          const projected = world.clone().project(camera);
          const bodyPx = Math.hypot((projected.x - pointerNdc.x) * width * 0.5, (projected.y - pointerNdc.y) * height * 0.5);
          const hoverPx = shipField.pointerDistance(hoverId, pointerNdc);
          if (hoverPx == null || bodyPx + 8 < hoverPx) shipField.suppressHover();
        }
      }
    }
    canvas.style.cursor = shipField.hovered() ? "pointer" : "";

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
        labelRoot.appendChild(span);
      }
      const labeled = getBody(node.id);
      span.dataset.kind = labeled.kind;
      if (node.id === focusId && !highlight) span.dataset.selected = "true";
      else delete span.dataset.selected;
      span.textContent = labeled.name;
      const left = (projected.x * 0.5 + 0.5) * width;
      const top = (-projected.y * 0.5 + 0.5) * height;
      span.style.opacity = "1";
      if (labeled.parentId && node.id !== focusId) {
        const parent = byId.get(labeled.parentId);
        if (parent) {
          parent.pivot.getWorldPosition(parentWorld);
          const parentProjected = parentWorld.clone().project(camera);
          if (parentProjected.z <= 1) {
            const parentDistance = Math.max(camera.position.distanceTo(parentWorld), 1e-3);
            const parentDiameter = pixelsForWorldLength(parent.shown * 2, parentDistance, camera.fov, height);
            const parentMarker = markers.get(parent.id);
            const parentSpan = Math.max(parentDiameter, parentMarker?.visible ? MIN_MARKER_PX : 0);
            const parentX = (parentProjected.x * 0.5 + 0.5) * width;
            const parentY = (-parentProjected.y * 0.5 + 0.5) * height;
            span.style.opacity = childLabelOpacity(Math.hypot(left - parentX, top - parentY), parentSpan).toFixed(3);
          }
        }
      }
      span.style.left = `${left}px`;
      span.style.top = `${top}px`;
    }
    for (const span of [...labelRoot.querySelectorAll<HTMLSpanElement>("span")]) {
      if (span.dataset.ship || span.dataset.asset) continue;
      if (!span.dataset.id || !nextIds.has(span.dataset.id)) span.remove();
    }
    const callout = hooks.getCallout();
    const calloutNode = callout && focusId === callout.bodyId ? byId.get(callout.bodyId) : undefined;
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
      shipLabel.dataset.view = "system";
      shipLabel.textContent = ship.name;
      shipLabel.style.left = `${(projected.x * 0.5 + 0.5) * width}px`;
      shipLabel.style.top = `${(-projected.y * 0.5 + 0.5) * height}px`;
    };
    placeShipLabel("selected", highlighted, shipField.highlightedAnchor());
    placeShipLabel("hover", hovered, shipField.hoverAnchor());

    const clip = worldClipPlanes(
      camera.position.distanceTo(controls.target),
      Number.isFinite(surfaceGap) ? surfaceGap : 1,
    );
    // Subtract the camera in float64, then draw. Restoring afterwards keeps
    // OrbitControls and picking on heliocentric kilometers.
    const origin = camera.position.clone();
    const savedTarget = controls.target.clone();
    for (const node of nodes) node.pivot.position.sub(origin);
    sunLight.position.sub(origin);
    ring.position.sub(origin);
    shipField.beginRelative(origin);
    uploadOrbits(origin);
    camera.position.set(0, 0, 0);
    controls.target.sub(origin);
    camera.updateMatrixWorld(true);
    anchorStarfield(stars, camera.position);
    renderer.clear();
    camera.near = STAR_SHELL_NEAR;
    camera.far = STAR_SHELL_FAR;
    camera.updateProjectionMatrix();
    renderer.render(starScene, camera);
    camera.near = clip.near;
    camera.far = clip.far;
    camera.updateProjectionMatrix();
    renderer.clearDepth();
    renderer.render(scene, camera);
    camera.position.copy(origin);
    controls.target.copy(savedTarget);
    camera.updateMatrixWorld(true);
    for (const node of nodes) node.pivot.position.add(origin);
    sunLight.position.add(origin);
    ring.position.add(origin);
    shipField.endRelative();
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
    for (const sprite of markers.values()) sprite.material.dispose();
    dot.dispose();
    ring.geometry.dispose();
    (ring.material as THREE.Material).dispose();
    disposeBodies(nodes);
    disposeStarfield(stars);
    renderer.dispose();
  };
}
