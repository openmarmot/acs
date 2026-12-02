import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three";
import { HULL_FRAME_RADIUS } from "../src/shipPreviewMath.ts";
import { PROCEDURAL_CLASSES, hullParams, variantKey } from "../src/shipShape.ts";
import { cloneFramedHull, createShipModel, disposeShipFactory } from "../src/shipMesh.ts";

function framedRadius(hull: { structure: THREE.BufferGeometry; accent: THREE.BufferGeometry; glow: THREE.BufferGeometry }): number {
  const box = new THREE.Box3();
  for (const geo of [hull.structure, hull.accent, hull.glow]) {
    geo.computeBoundingBox();
    if (geo.boundingBox) box.union(geo.boundingBox);
  }
  const sphere = new THREE.Sphere();
  box.getBoundingSphere(sphere);
  return sphere.radius;
}

function footprint(geo: THREE.BufferGeometry): string {
  geo.computeBoundingBox();
  const size = geo.boundingBox?.getSize(new THREE.Vector3()) ?? new THREE.Vector3();
  return `${size.x.toFixed(3)}|${size.y.toFixed(3)}|${size.z.toFixed(3)}`;
}

test("every ship class builds a non-empty framed hull that fits the preview", () => {
  const prints = new Set<string>();
  const keys = new Set<string>();
  try {
    for (const shipClass of PROCEDURAL_CLASSES) {
      const params = hullParams(`mesh_${shipClass}`, shipClass);
      keys.add(variantKey(params));
      const hull = cloneFramedHull(`mesh_${shipClass}`, shipClass);
      for (const geo of [hull.structure, hull.accent, hull.glow]) {
        const position = geo.getAttribute("position");
        assert.ok(position && position.count > 0, `${shipClass} geometry is empty`);
        for (let i = 0; i < position.count; i++) {
          assert.ok(Number.isFinite(position.getX(i)) && Number.isFinite(position.getY(i)) && Number.isFinite(position.getZ(i)), shipClass);
        }
      }
      const radius = framedRadius(hull);
      assert.ok(radius > 0.2 && radius < HULL_FRAME_RADIUS, `${shipClass} framed radius ${radius}`);
      prints.add(footprint(hull.structure));
      const model = createShipModel(`scene_${shipClass}`, shipClass, "#2a9aaa");
      assert.ok(model.group.children.length > 0, shipClass);
      model.glow.visible = true;
      assert.equal(model.glow.visible, true);
      hull.structure.dispose();
      hull.accent.dispose();
      hull.glow.dispose();
    }
    assert.equal(keys.size, PROCEDURAL_CLASSES.length);
    assert.equal(prints.size, PROCEDURAL_CLASSES.length);
  } finally {
    disposeShipFactory();
  }
});
