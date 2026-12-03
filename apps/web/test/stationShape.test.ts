import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three";
import { ACTIVE_STATION, createStation, type StationConcept } from "../src/stationShape.ts";

function sizeOf(concept: StationConcept): THREE.Vector3 {
  const station = createStation(concept);
  return new THREE.Box3().setFromObject(station).getSize(new THREE.Vector3());
}

test("each station concept fits a unit sphere and has its own silhouette", () => {
  assert.equal(ACTIVE_STATION, "drydock");
  const torus = sizeOf("torus");
  const drydock = sizeOf("drydock");
  const spindle = sizeOf("spindle");
  for (const size of [torus, drydock, spindle]) {
    const radius = size.length() / 2;
    assert.ok(radius < 1.05, radius);
    assert.ok(radius > 0.45, radius);
  }
  assert.ok(torus.x > torus.y * 1.6, `torus ${torus.x} ${torus.y}`);
  assert.ok(Math.abs(torus.x - torus.z) / torus.x < 0.25);
  assert.ok(drydock.x > drydock.y * 1.5, `drydock ${drydock.x} ${drydock.y} ${drydock.z}`);
  assert.ok(drydock.x > drydock.z * 1.3, `drydock wings ${drydock.x} ${drydock.z}`);
  assert.ok(spindle.y > spindle.x * 1.15, `spindle ${spindle.x} ${spindle.y}`);
  assert.ok(createStation("torus").children.length > 8);
  assert.ok(createStation("drydock").children.length > 8);
  assert.ok(createStation("spindle").children.length > 8);
});
