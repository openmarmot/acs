import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BODIES, BODY_DESCRIPTIONS, GROKIPEDIA_URLS, descriptionFor, getBody, grokipediaUrlFor } from "../src/index.js";

function sentenceCount(text: string): number {
  return text.split(/[.!?](?=\s|$)/).filter((part) => part.trim() !== "").length;
}

describe("body descriptions", () => {
  it("gives every catalog body one concise, unique note and no extras", () => {
    const ids = BODIES.map((body) => body.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(Object.keys(BODY_DESCRIPTIONS).sort()).toEqual([...ids].sort());
    const seen = new Set<string>();
    for (const id of ids) {
      const text = getBody(id).description;
      expect(text).toBe(descriptionFor(id));
      expect(text).toBe(BODY_DESCRIPTIONS[id as keyof typeof BODY_DESCRIPTIONS]);
      expect(text.trim()).toBe(text);
      expect(text.length).toBeGreaterThanOrEqual(80);
      expect(text.length).toBeLessThanOrEqual(320);
      const sentences = sentenceCount(text);
      expect(sentences).toBeGreaterThanOrEqual(1);
      expect(sentences).toBeLessThanOrEqual(2);
      expect(text).not.toMatch(/\[\d+\]/);
      expect(seen.has(text)).toBe(false);
      seen.add(text);
    }
  });

  it("points every body at its Grokipedia article and no other page", () => {
    const credits = readFileSync(new URL("../../../CREDITS.md", import.meta.url), "utf8");
    const ids = BODIES.map((body) => body.id);
    expect(Object.keys(GROKIPEDIA_URLS).sort()).toEqual([...ids].sort());
    const seen = new Set<string>();
    for (const id of ids) {
      const url = getBody(id).grokipediaUrl;
      expect(url).toBe(grokipediaUrlFor(id));
      expect(url).toBe(GROKIPEDIA_URLS[id as keyof typeof GROKIPEDIA_URLS]);
      expect(url).toMatch(/^https:\/\/grokipedia\.com\/page\/[A-Za-z0-9_()]+$/);
      expect(credits).toContain(url);
      expect(seen.has(url)).toBe(false);
      seen.add(url);
    }
  });

  it("refuses an unknown body", () => {
    expect(() => descriptionFor("nibiru")).toThrow(/No educational description/);
    expect(() => grokipediaUrlFor("nibiru")).toThrow(/No Grokipedia article/);
  });
});
