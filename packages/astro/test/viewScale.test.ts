import { describe, expect, it } from "vitest";
import {
  AU_KM,
  BODIES,
  getBody,
  norm,
  orbitalPeriodS,
  position,
  sub,
  viewBodyRadius,
  viewOffset,
  viewRingRadii,
} from "../src/index.js";

describe("view scale", () => {
  it("compresses heliocentric distance with a square root and keeps it monotonic", () => {
    const at = (au: number) => norm(viewOffset({ x: au * AU_KM, y: 0, z: 0 }));
    expect(at(1)).toBeCloseTo(16, 8);
    expect(at(4)).toBeCloseTo(32, 8);
    expect(at(0.25)).toBeCloseTo(8, 8);
    let prev = 0;
    for (const au of [0.3, 1, 5.2, 9.5, 30, 39, 68.14, 97.61]) {
      const d = at(au);
      expect(d).toBeGreaterThan(prev);
      prev = d;
    }
  });

  it("keeps Eris's inclined aphelion on the compressed system scale", () => {
    const orbit = getBody("eris").orbit;
    expect(orbit?.model).toBe("fixed");
    if (!orbit || orbit.model !== "fixed") return;
    expect(orbit.e).toBeGreaterThan(0.4);
    expect(orbit.iDeg).toBeGreaterThan(40);
    const apAu = (orbit.aKm / AU_KM) * (1 + orbit.e);
    const periAu = (orbit.aKm / AU_KM) * (1 - orbit.e);
    expect(apAu).toBeGreaterThan(90);
    expect(apAu).toBeLessThan(110);
    const shown = norm(viewOffset({ x: apAu * AU_KM, y: 0, z: 0 }));
    const peri = norm(viewOffset({ x: periAu * AU_KM, y: 0, z: 0 }));
    expect(shown).toBeGreaterThan(16 * Math.sqrt(30));
    expect(shown).toBeCloseTo(16 * Math.sqrt(apAu), 6);
    expect(shown).toBeLessThan(180);
    expect(peri).toBeGreaterThan(16 * Math.sqrt(30));
    expect(peri).toBeLessThan(shown);
    const tilted = viewOffset({ x: 0, y: 0, z: apAu * AU_KM });
    expect(norm(tilted)).toBeCloseTo(shown, 6);
    expect(Number.isFinite(tilted.z)).toBe(true);
  });

  it("keeps real radius ratios and draws the Sun largest", () => {
    const earth = viewBodyRadius("earth");
    const jupiter = viewBodyRadius("jupiter");
    expect(jupiter / earth).toBeCloseTo(getBody("jupiter").radiusKm / getBody("earth").radiusKm, 8);
    expect(viewBodyRadius("saturn") / earth).toBeCloseTo(getBody("saturn").radiusKm / getBody("earth").radiusKm, 8);
    expect(viewBodyRadius("ganymede") / viewBodyRadius("io")).toBeCloseTo(
      getBody("ganymede").radiusKm / getBody("io").radiusKm,
      8,
    );
    const sun = viewBodyRadius("sun");
    for (const body of BODIES) {
      if (body.id === "sun") continue;
      expect(sun).toBeGreaterThan(viewBodyRadius(body.id));
    }
    expect(sun / jupiter).toBeGreaterThan(1.7);
  });

  it("keeps Mercury outside the Sun even at perihelion", () => {
    const sun = viewBodyRadius("sun");
    const mercuryR = viewBodyRadius("mercury");
    const period = orbitalPeriodS("mercury");
    let closest = Number.POSITIVE_INFINITY;
    for (let i = 0; i < 24; i++) {
      const t = (period * i) / 24;
      const dist = norm(viewOffset(position("mercury", t)));
      closest = Math.min(closest, dist);
      expect(dist).toBeGreaterThan(sun + mercuryR);
    }
    expect(closest - sun - mercuryR).toBeGreaterThan(sun * 0.3);
  });

  it("keeps Saturn's rings from meeting Jupiter when the orbits are closest", () => {
    const j = getBody("jupiter").orbit;
    const s = getBody("saturn").orbit;
    expect(j?.model).toBe("jpl");
    expect(s?.model).toBe("jpl");
    if (!j || j.model !== "jpl" || !s || s.model !== "jpl") return;
    const jAp = (j.el[0] ?? 0) * (1 + (j.el[1] ?? 0));
    const sPe = (s.el[0] ?? 0) * (1 - (s.el[1] ?? 0));
    const gap = 16 * Math.sqrt(sPe) - 16 * Math.sqrt(jAp);
    const rings = viewRingRadii();
    expect(gap).toBeGreaterThan(viewBodyRadius("jupiter") + rings.outer);
    expect(rings.inner / viewBodyRadius("saturn")).toBeCloseTo(66_900 / getBody("saturn").radiusKm, 5);
    expect(rings.outer / viewBodyRadius("saturn")).toBeCloseTo(136_780 / getBody("saturn").radiusKm, 5);
  });

  it("places the Moon inside Earth's exaggerated disk, at the true radius ratio", () => {
    const t = 86_400 * 40;
    const earth = viewOffset(position("earth", t));
    const moon = viewOffset(position("moon", t));
    const separation = norm(sub(moon, earth));
    expect(separation).toBeGreaterThan(0);
    expect(separation).toBeLessThan(viewBodyRadius("earth"));
    expect(viewBodyRadius("moon") / viewBodyRadius("earth")).toBeCloseTo(
      getBody("moon").radiusKm / getBody("earth").radiusKm,
      6,
    );
    expect(viewBodyRadius("moon")).toBeLessThan(1);
    const station = viewOffset(position("earth_l5", t));
    expect(norm(sub(station, earth))).toBeLessThan(viewBodyRadius("earth"));
    expect(viewBodyRadius("earth_l5")).toBeLessThan(0.01);
  });
});
