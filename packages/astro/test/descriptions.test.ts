import { describe, expect, it } from "vitest";
import { BODIES, BODY_DESCRIPTIONS, descriptionFor, getBody } from "../src/index.js";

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

  it("refuses an unknown body", () => {
    expect(() => descriptionFor("nibiru")).toThrow(/No educational description/);
  });
});
