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
  it("maps heliocentric kilometers without compression", () => {
    const at = (au: number) => norm(viewOffset({ x: au * AU_KM, y: 0, z: 0 }));
    expect(at(1)).toBeCloseTo(AU_KM, 3);
    expect(at(2)).toBeCloseTo(2 * AU_KM, 3);
    expect(at(0.25)).toBeCloseTo(0.25 * AU_KM, 3);
    let prev = 0;
    for (const au of [0.3, 1, 5.2, 9.5, 30, 39, 68.14, 97.61]) {
      const d = at(au);
      expect(d).toBeGreaterThan(prev);
      prev = d;
    }
  });

  it("keeps Eris's inclined aphelion at its true distance", () => {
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
    expect(Math.abs(shown - apAu * AU_KM) / (apAu * AU_KM)).toBeLessThan(1e-12);
    expect(peri).toBeGreaterThan(30 * AU_KM);
    expect(peri).toBeLessThan(shown);
    const tilted = viewOffset({ x: 0, y: 0, z: apAu * AU_KM });
    expect(norm(tilted)).toBeCloseTo(shown, 3);
    expect(Number.isFinite(tilted.z)).toBe(true);
  });

  it("uses catalog radii, with the Sun the largest body", () => {
    const earth = viewBodyRadius("earth");
    const jupiter = viewBodyRadius("jupiter");
    expect(earth).toBe(getBody("earth").radiusKm);
    expect(jupiter / earth).toBeCloseTo(getBody("jupiter").radiusKm / getBody("earth").radiusKm, 8);
    expect(viewBodyRadius("saturn") / earth).toBeCloseTo(getBody("saturn").radiusKm / getBody("earth").radiusKm, 8);
    expect(viewBodyRadius("ganymede") / viewBodyRadius("io")).toBeCloseTo(
      getBody("ganymede").radiusKm / getBody("io").radiusKm,
      8,
    );
    const sun = viewBodyRadius("sun");
    expect(sun).toBe(getBody("sun").radiusKm);
    for (const body of BODIES) {
      if (body.id === "sun") continue;
      expect(sun).toBeGreaterThan(viewBodyRadius(body.id));
    }
    expect(sun / jupiter).toBeGreaterThan(9);
  });

  it("keeps Mercury outside the Sun at perihelion", () => {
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
    expect(closest - sun - mercuryR).toBeGreaterThan(0.2 * AU_KM);
  });

  it("keeps Saturn's rings outside Saturn and clear of Jupiter", () => {
    const j = getBody("jupiter").orbit;
    const s = getBody("saturn").orbit;
    expect(j?.model).toBe("jpl");
    expect(s?.model).toBe("jpl");
    if (!j || j.model !== "jpl" || !s || s.model !== "jpl") return;
    const jAp = (j.el[0] ?? 0) * (1 + (j.el[1] ?? 0));
    const sPe = (s.el[0] ?? 0) * (1 - (s.el[1] ?? 0));
    const gap = (sPe - jAp) * AU_KM;
    const rings = viewRingRadii();
    expect(rings.inner).toBe(66_900);
    expect(rings.outer).toBe(136_780);
    expect(rings.inner).toBeGreaterThan(viewBodyRadius("saturn"));
    expect(gap).toBeGreaterThan(viewBodyRadius("jupiter") + rings.outer);
    expect(rings.inner / viewBodyRadius("saturn")).toBeCloseTo(66_900 / getBody("saturn").radiusKm, 5);
    expect(rings.outer / viewBodyRadius("saturn")).toBeCloseTo(136_780 / getBody("saturn").radiusKm, 5);
  });

  it("places the Moon and Earth-Moon L5 outside Earth at their real distance", () => {
    const t = 86_400 * 40;
    const earth = viewOffset(position("earth", t));
    const moon = viewOffset(position("moon", t));
    const separation = norm(sub(moon, earth));
    expect(separation).toBeGreaterThan(300_000);
    expect(separation).toBeLessThan(450_000);
    expect(separation).toBeGreaterThan(viewBodyRadius("earth") * 40);
    expect(viewBodyRadius("moon")).toBe(getBody("moon").radiusKm);
    expect(viewBodyRadius("moon") / viewBodyRadius("earth")).toBeCloseTo(
      getBody("moon").radiusKm / getBody("earth").radiusKm,
      6,
    );
    const station = viewOffset(position("earth_l5", t));
    const stationSep = norm(sub(station, earth));
    expect(stationSep).toBeGreaterThan(300_000);
    expect(stationSep).toBeLessThan(450_000);
    expect(viewBodyRadius("earth_l5")).toBe(getBody("earth_l5").radiusKm);
    const moonToStation = norm(sub(station, moon));
    expect(moonToStation).toBeGreaterThan(separation * 0.5);
  });
});
