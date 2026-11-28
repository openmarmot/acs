/**
 * Corporation accent colors. The three legacy governments are fixed.
 * Everyone else takes the next free swatch from a fixed palette, then a
 * golden-ratio hue if that palette is used up. Assigned colors are stored
 * on the corporation so a restart does not reshuffle them.
 */

export const TERRA_COLOR = "#2a9aaa";
export const LUNA_COLOR = "#d5e2ee";
export const MARS_COLOR = "#a84b2c";

/** Observer chrome that a corporation swatch should not imitate. */
const RESERVED_CHROME = ["#7ee0ff", "#3ddc84", "#f0c14a", "#e15b4a", "#e6b15a"];

export const LEGACY_COLORS: Readonly<Record<string, string>> = {
  "Terra Directorate": TERRA_COLOR,
  "Luna Compact": LUNA_COLOR,
  "Mars Authority": MARS_COLOR,
};

/**
 * Farthest-point colors on a dark background, kept away from the legacy
 * swatches and from the selection highlight and activity dots.
 */
const PALETTE = [
  "#a82ee5",
  "#2e2ee5",
  "#90e52e",
  "#d373a6",
  "#7373d3",
  "#2ee52e",
  "#2ee5d9",
  "#a6d373",
  "#e52e90",
  "#e15ceb",
  "#73d3b3",
  "#2e77e5",
  "#5dc74d",
  "#5ca8eb",
  "#663cd7",
  "#b373d3",
];

const GOLDEN_HUE = 137.50776405003785;

export function isHexColor(value: string | null | undefined): value is string {
  return !!value && /^#[0-9a-f]{6}$/i.test(value);
}

function normalizeHex(value: string): string | null {
  const match = /^#([0-9a-f]{6})$/i.exec(value.trim());
  return match ? `#${match[1]!.toLowerCase()}` : null;
}

function rgb(hex: string): [number, number, number] | null {
  const normalized = normalizeHex(hex);
  if (!normalized) return null;
  return [
    Number.parseInt(normalized.slice(1, 3), 16),
    Number.parseInt(normalized.slice(3, 5), 16),
    Number.parseInt(normalized.slice(5, 7), 16),
  ];
}

export function colorDistance(a: string, b: string): number {
  const left = rgb(a);
  const right = rgb(b);
  if (!left || !right) return Number.POSITIVE_INFINITY;
  return Math.hypot(left[0] - right[0], left[1] - right[1], left[2] - right[2]);
}

function hslToHex(hue: number, saturation: number, lightness: number): string {
  const sat = saturation / 100;
  const lig = lightness / 100;
  const chroma = (1 - Math.abs(2 * lig - 1)) * sat;
  const hp = hue / 60;
  const x = chroma * (1 - Math.abs((hp % 2) - 1));
  let r = 0;
  let g = 0;
  let b = 0;
  if (hp < 1) [r, g, b] = [chroma, x, 0];
  else if (hp < 2) [r, g, b] = [x, chroma, 0];
  else if (hp < 3) [r, g, b] = [0, chroma, x];
  else if (hp < 4) [r, g, b] = [0, x, chroma];
  else if (hp < 5) [r, g, b] = [x, 0, chroma];
  else [r, g, b] = [chroma, 0, x];
  const match = lig - chroma / 2;
  const channel = (value: number) =>
    Math.max(0, Math.min(255, Math.round((value + match) * 255)))
      .toString(16)
      .padStart(2, "0");
  return `#${channel(r)}${channel(g)}${channel(b)}`;
}

function spreadColor(index: number): string {
  const hue = (index * GOLDEN_HUE) % 360;
  const saturation = 58 + (index % 5) * 4;
  const lightness = 54 + (index % 4) * 4;
  return hslToHex(hue, saturation, lightness);
}

function blockedColors(used: Iterable<string>): string[] {
  const seen = new Set<string>();
  const add = (value: string | null | undefined) => {
    if (!value) return;
    const hex = normalizeHex(value);
    seen.add(hex ?? value.trim().toLowerCase());
  };
  for (const color of Object.values(LEGACY_COLORS)) add(color);
  for (const color of RESERVED_CHROME) add(color);
  for (const color of used) add(color);
  return [...seen];
}

function farEnough(color: string, blocked: readonly string[], minDistance: number): boolean {
  for (const other of blocked) {
    if (other === color) return false;
    if (minDistance > 0 && colorDistance(color, other) < minDistance) return false;
  }
  return true;
}

/**
 * Color for a corporation that does not have one yet.
 * `used` is every color already stored. Legacy names ignore `used` and keep
 * their fixed swatch. Other names skip colors already taken and colors that
 * sit on top of the observer's own highlights.
 */
export function nextCorpColor(name: string, used: Iterable<string>): string {
  const fixed = LEGACY_COLORS[name];
  if (fixed) return fixed;
  const blocked = blockedColors(used);
  for (const color of PALETTE) {
    if (farEnough(color, blocked, 52)) return color;
  }
  for (const minDistance of [48, 36, 24]) {
    for (let index = 0; index < 4000; index++) {
      const color = spreadColor(index);
      if (farEnough(color, blocked, minDistance)) return color;
    }
  }
  for (let index = 0; index < 4000; index++) {
    const color = spreadColor(index);
    if (farEnough(color, blocked, 0)) return color;
  }
  return spreadColor(blocked.length);
}
