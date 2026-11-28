import assert from "node:assert/strict";
import { test } from "node:test";
import { corpColor, hullParams, parkSlot, roleForClass, variantKey } from "../src/shipShape.ts";

test("the same ship id and class always rebuild the same hull", () => {
  const first = hullParams("ship_alpha", "hauler");
  const second = hullParams("ship_alpha", "hauler");
  assert.deepEqual(first, second);
  assert.equal(variantKey(first), variantKey(second));
  assert.equal(first.role, "freighter");
  assert.ok(first.podCount >= 4 && first.podCount <= 8);
  assert.ok([0.72, 1, 1.28].includes(first.radiator));
  assert.ok([0.9, 1, 1.12].includes(first.bellFlare));
});

test("class selects the role, and an unknown class stays put", () => {
  assert.equal(roleForClass("Hauler"), "freighter");
  assert.equal(roleForClass("freighter"), "freighter");
  assert.equal(roleForClass("tanker"), "tanker");
  assert.equal(hullParams("ship_t", "tanker").role, "tanker");
  assert.equal(roleForClass("tug"), "utility");
  assert.equal(roleForClass("miner"), "utility");
  assert.equal(roleForClass("utility"), "utility");
  assert.equal(roleForClass(""), "freighter");
  assert.equal(roleForClass("mystery"), roleForClass("mystery"));
  const utility = hullParams("ship_u", "tug");
  assert.equal(utility.role, "utility");
  assert.ok(utility.tool === "grapple" || utility.tool === "drill");
  assert.ok(utility.tankCount === 0 && utility.podCount === 0);
  const tanker = hullParams("ship_k", "tanker");
  assert.ok(tanker.tankCount >= 4 && tanker.tankCount <= 7);
});

test("an unknown ship class warns once and still builds a real hull", () => {
  const warnings: string[] = [];
  const original = console.warn;
  console.warn = (...args: unknown[]) => {
    warnings.push(args.map(String).join(" "));
  };
  try {
    const role = roleForClass("skiff-not-a-class");
    assert.ok(role === "freighter" || role === "tanker" || role === "utility");
    assert.equal(hullParams("ship_skiff", "skiff-not-a-class").role, role);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0] ?? "", /skiff-not-a-class/);
    roleForClass("skiff-not-a-class");
    assert.equal(warnings.length, 1);
  } finally {
    console.warn = original;
  }
});

test("ships of one class are not all the same shape", () => {
  const seen = new Set<string>();
  for (let i = 0; i < 48; i++) seen.add(variantKey(hullParams(`ship_${i}`, "hauler")));
  assert.ok(seen.size > 1);
  const tools = new Set<string>();
  for (let i = 0; i < 48; i++) tools.add(hullParams(`tug_${i}`, "tug").tool);
  assert.equal(tools.size, 2);
});

test("corporation color is a stable hex derived from the id", () => {
  assert.equal(corpColor("corp_terra"), corpColor("corp_terra"));
  assert.match(corpColor("corp_terra"), /^#[0-9a-f]{6}$/);
  assert.notEqual(corpColor("corp_terra"), corpColor("corp_luna"));
  assert.notEqual(corpColor("corp_luna"), corpColor("corp_mars"));
});

test("park slots are stable and spread ships that share a body", () => {
  const peers = ["ship_b", "ship_a", "ship_c"];
  assert.deepEqual(parkSlot("ship_a", peers), parkSlot("ship_a", peers));
  const angles = peers.map((id) => parkSlot(id, peers).angle);
  const unique = new Set(angles.map((angle) => Math.round(angle * 1000)));
  assert.equal(unique.size, peers.length);
  for (const angle of angles) assert.ok(angle >= -Math.PI && angle < Math.PI * 2 + 0.5);
});
