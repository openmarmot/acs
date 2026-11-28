import { describe, expect, it } from "vitest";
import { LUNA_COLOR, MARS_COLOR, TERRA_COLOR, colorDistance, nextCorpColor } from "../src/colors.js";

const CHROME = ["#7ee0ff", "#3ddc84", "#f0c14a", "#e15b4a", "#e6b15a"];

describe("corporation colors", () => {
  it("keeps the legacy governments on fixed, separated swatches", () => {
    expect(nextCorpColor("Terra Directorate", [])).toBe(TERRA_COLOR);
    expect(nextCorpColor("Luna Compact", [TERRA_COLOR])).toBe(LUNA_COLOR);
    expect(nextCorpColor("Mars Authority", [TERRA_COLOR, LUNA_COLOR])).toBe(MARS_COLOR);
    const legacy = [TERRA_COLOR, LUNA_COLOR, MARS_COLOR];
    expect(new Set(legacy).size).toBe(3);
    for (let i = 0; i < legacy.length; i++) {
      for (let j = i + 1; j < legacy.length; j++) expect(colorDistance(legacy[i]!, legacy[j]!)).toBeGreaterThan(80);
      for (const chrome of CHROME) expect(colorDistance(legacy[i]!, chrome)).toBeGreaterThan(50);
    }
  });

  it("assigns a unique color that avoids colors already in use", () => {
    const used = [TERRA_COLOR, LUNA_COLOR, MARS_COLOR];
    for (let i = 0; i < 36; i++) {
      const color = nextCorpColor(`Corp ${i}`, used);
      expect(color).toMatch(/^#[0-9a-f]{6}$/);
      expect(used).not.toContain(color);
      for (const chrome of CHROME) expect(colorDistance(color, chrome)).toBeGreaterThan(20);
      used.push(color);
    }
    expect(new Set(used).size).toBe(used.length);
    expect(nextCorpColor("Corp 0", [])).toBe(used[3]);
    expect(nextCorpColor("Corp 0", [TERRA_COLOR, LUNA_COLOR, MARS_COLOR])).toBe(used[3]);
    const partial = used.slice(0, 8);
    const next = nextCorpColor("Next", partial);
    expect(nextCorpColor("Next", [...partial].reverse())).toBe(next);
    expect(partial).not.toContain(next);
    for (let i = 3; i < 19; i++) {
      for (let j = i + 1; j < 19; j++) expect(colorDistance(used[i]!, used[j]!)).toBeGreaterThan(50);
    }
  });
});
