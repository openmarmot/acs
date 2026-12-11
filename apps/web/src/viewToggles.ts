/** Orbit lines and name labels in the 3D view. Both start on. */

export const ORBITS_STORAGE_KEY = "acs.view.orbits";
export const LABELS_STORAGE_KEY = "acs.view.labels";

const ON = "on";
const OFF = "off";

export interface ViewPrefStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** Missing, empty, or unreadable means shown. Only `"off"` hides the overlay. */
export function readViewShown(store: ViewPrefStore | null, key: string): boolean {
  if (!store) return true;
  try {
    return store.getItem(key) !== OFF;
  } catch {
    return true;
  }
}

export function writeViewShown(store: ViewPrefStore | null, key: string, shown: boolean): void {
  if (!store) return;
  try {
    store.setItem(key, shown ? ON : OFF);
  } catch {
    /* a private or broken store still toggles for this visit */
  }
}
