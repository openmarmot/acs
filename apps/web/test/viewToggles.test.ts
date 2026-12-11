import assert from "node:assert/strict";
import { test } from "node:test";
import {
  LABELS_STORAGE_KEY,
  ORBITS_STORAGE_KEY,
  readViewShown,
  writeViewShown,
  type ViewPrefStore,
} from "../src/viewToggles.ts";

function memory(): ViewPrefStore & { values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    values,
    getItem(key) {
      return values.has(key) ? (values.get(key) ?? null) : null;
    },
    setItem(key, value) {
      values.set(key, value);
    },
  };
}

test("orbit lines and name labels start shown when nothing is stored", () => {
  const store = memory();
  assert.equal(readViewShown(store, ORBITS_STORAGE_KEY), true);
  assert.equal(readViewShown(store, LABELS_STORAGE_KEY), true);
  assert.equal(readViewShown(null, ORBITS_STORAGE_KEY), true);
  store.setItem(ORBITS_STORAGE_KEY, "");
  store.setItem(LABELS_STORAGE_KEY, "on");
  assert.equal(readViewShown(store, ORBITS_STORAGE_KEY), true);
  assert.equal(readViewShown(store, LABELS_STORAGE_KEY), true);
  store.setItem(ORBITS_STORAGE_KEY, "nope");
  assert.equal(readViewShown(store, ORBITS_STORAGE_KEY), true);
});

test("each overlay is stored on its own and only off hides it", () => {
  const store = memory();
  writeViewShown(store, ORBITS_STORAGE_KEY, false);
  writeViewShown(store, LABELS_STORAGE_KEY, true);
  assert.equal(store.values.get(ORBITS_STORAGE_KEY), "off");
  assert.equal(store.values.get(LABELS_STORAGE_KEY), "on");
  assert.equal(readViewShown(store, ORBITS_STORAGE_KEY), false);
  assert.equal(readViewShown(store, LABELS_STORAGE_KEY), true);
  writeViewShown(store, ORBITS_STORAGE_KEY, true);
  writeViewShown(store, LABELS_STORAGE_KEY, false);
  assert.equal(readViewShown(store, ORBITS_STORAGE_KEY), true);
  assert.equal(readViewShown(store, LABELS_STORAGE_KEY), false);
});

test("a store that throws stays on the default and does not surface the error", () => {
  const broken: ViewPrefStore = {
    getItem() {
      throw new Error("blocked");
    },
    setItem() {
      throw new Error("blocked");
    },
  };
  assert.equal(readViewShown(broken, ORBITS_STORAGE_KEY), true);
  assert.equal(readViewShown(broken, LABELS_STORAGE_KEY), true);
  assert.doesNotThrow(() => writeViewShown(broken, ORBITS_STORAGE_KEY, false));
  assert.doesNotThrow(() => writeViewShown(null, LABELS_STORAGE_KEY, false));
});
