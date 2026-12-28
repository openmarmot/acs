import { describe, expect, it } from "vitest";
import {
  AU_KM,
  bodyState,
  eccentricAnomaly,
  semiMajorAxisAu,
  sunDistanceAu,
  getBody,
  lambert,
  MU_SUN,
  circularVelocity,
  cross,
  dot,
  escapeDeltaV,
  norm,
  orbitalPeriodS,
  parkingRadiusKm,
  planRoutes,
  propagate,
  propellantForDeltaV,
  propellantForLoadedTank,
  radiusOnConic,
  relativeState,
  stateInFrame,
  sub,
} from "../src/index.js";

describe("kepler", () => {
  it("places Earth near perihelion distance and ~30 km/s at J2000", () => {
    const earth = bodyState("earth", 0);
    const rAu = norm(earth.r) / AU_KM;
    const speed = norm(earth.v);
    expect(rAu).toBeGreaterThan(0.97);
    expect(rAu).toBeLessThan(1.0);
    expect(speed).toBeGreaterThan(29.5);
    expect(speed).toBeLessThan(31);
    // Mean longitude is about 100 deg, so the position is in the second quadrant-ish of x/y.
    const lon = Math.atan2(earth.r.y, earth.r.x);
    expect(lon).toBeGreaterThan(Math.PI / 4);
    expect(lon).toBeLessThan(Math.PI * 0.8);
  });

  it("keeps Mars outside Earth and on a slower orbit at J2000", () => {
    const mars = bodyState("mars", 0);
    expect(norm(mars.r) / AU_KM).toBeGreaterThan(1.3);
    expect(norm(mars.r) / AU_KM).toBeLessThan(1.7);
    expect(norm(mars.v)).toBeGreaterThan(22);
    expect(norm(mars.v)).toBeLessThan(28);
  });

  it("puts the Moon on a geocentric orbit of lunar scale", () => {
    const rel = relativeState("moon", 0);
    const d = norm(rel.r);
    expect(d).toBeGreaterThan(350_000);
    expect(d).toBeLessThan(420_000);
    const earth = bodyState("earth", 0);
    const moon = bodyState("moon", 0);
    const sep = Math.hypot(moon.r.x - earth.r.x, moon.r.y - earth.r.y, moon.r.z - earth.r.z);
    expect(sep).toBeCloseTo(d, 3);
  });

  it("keeps every sun-orbiting body between periapsis and apoapsis", () => {
    for (const id of ["mercury", "venus", "jupiter", "saturn", "uranus", "neptune", "bennu", "eros", "didymos", "ceres", "vesta", "pallas", "psyche", "hektor", "chariklo", "pluto", "eris"]) {
      const st = bodyState(id, 0);
      expect(norm(st.r)).toBeGreaterThan(1e5);
      expect(Number.isFinite(st.v.x)).toBe(true);
    }
  });

  it("propagates a circular orbit a quarter period with the universal variable", () => {
    const r = AU_KM;
    const speed = Math.sqrt(MU_SUN / r);
    const r0 = { x: r, y: 0, z: 0 };
    const v0 = { x: 0, y: speed, z: 0 };
    const period = 2 * Math.PI * Math.sqrt((r * r * r) / MU_SUN);
    const q = propagate(r0, v0, period / 4, MU_SUN);
    expect(q.r.x).toBeCloseTo(0, -3);
    expect(q.r.y / AU_KM).toBeCloseTo(1, 2);
    expect(q.v.x).toBeCloseTo(-speed, 1);
    expect(Math.abs(q.v.y)).toBeLessThan(0.05);
  });
});

describe("heliocentric distance", () => {
  it("reports the Sun at 0 and Earth near 1 AU", () => {
    expect(sunDistanceAu("sun", 0)).toBe(0);
    expect(semiMajorAxisAu("sun", 0)).toBe(0);
    const earth = bodyState("earth", 0).r;
    expect(sunDistanceAu("earth", 0)).toBeCloseTo(Math.hypot(earth.x, earth.y, earth.z) / AU_KM, 10);
    expect(sunDistanceAu("earth", 0)).toBeGreaterThan(0.97);
    expect(sunDistanceAu("earth", 0)).toBeLessThan(1.02);
    expect(semiMajorAxisAu("earth", 0)).toBeCloseTo(1, 2);
  });

  it("uses the parent's semi-major axis for moons and the orbit's axis for outer bodies", () => {
    expect(Math.abs(sunDistanceAu("moon", 0) - sunDistanceAu("earth", 0))).toBeLessThan(0.01);
    expect(semiMajorAxisAu("moon", 0)).toBeCloseTo(semiMajorAxisAu("earth", 0), 8);
    expect(semiMajorAxisAu("moon", 0)).toBeGreaterThan(0.5);
    expect(semiMajorAxisAu("io", 0)).toBeCloseTo(semiMajorAxisAu("jupiter", 0), 8);
    expect(semiMajorAxisAu("bennu", 0)).toBeCloseTo(1.128923, 5);
    expect(semiMajorAxisAu("eros", 0)).toBeCloseTo(1.458339, 5);
    expect(semiMajorAxisAu("didymos", 0)).toBeCloseTo(1.642078, 5);
    expect(semiMajorAxisAu("dimorphos", 0)).toBeCloseTo(semiMajorAxisAu("didymos", 0), 8);
    expect(sunDistanceAu("bennu", 0)).toBeGreaterThan(0.89);
    expect(sunDistanceAu("bennu", 0)).toBeLessThan(1.37);
    expect(sunDistanceAu("eros", 0)).toBeGreaterThan(1.13);
    expect(sunDistanceAu("eros", 0)).toBeLessThan(1.79);
    expect(sunDistanceAu("didymos", 0)).toBeGreaterThan(1.01);
    expect(sunDistanceAu("didymos", 0)).toBeLessThan(2.28);
    expect(Math.abs(sunDistanceAu("dimorphos", 0) - sunDistanceAu("didymos", 0))).toBeLessThan(0.001);
    expect(semiMajorAxisAu("hektor", 0)).toBeCloseTo(5.209383, 5);
    expect(sunDistanceAu("hektor", 0)).toBeGreaterThan(5.08);
    expect(sunDistanceAu("hektor", 0)).toBeLessThan(5.34);
    expect(semiMajorAxisAu("chariklo", 0)).toBeCloseTo(15.75156, 5);
    expect(sunDistanceAu("chariklo", 0)).toBeGreaterThan(13.05);
    expect(sunDistanceAu("chariklo", 0)).toBeLessThan(13.6);
    expect(semiMajorAxisAu("ceres", 0)).toBeCloseTo(2.7658, 4);
    expect(semiMajorAxisAu("pluto", 0)).toBeCloseTo(39.482, 3);
    expect(semiMajorAxisAu("eris", 0)).toBeCloseTo(68.13986865, 5);
    expect(sunDistanceAu("eris", 0)).toBeGreaterThan(96.5);
    expect(sunDistanceAu("eris", 0)).toBeLessThan(97.8);
    expect(semiMajorAxisAu("jupiter", 0)).toBeGreaterThan(5);
    expect(semiMajorAxisAu("jupiter", 0)).toBeLessThan(5.5);
    expect(semiMajorAxisAu("neptune", 0)).toBeGreaterThan(29);
    expect(semiMajorAxisAu("neptune", 0)).toBeLessThan(31);
    const neptune = bodyState("neptune", 0).r;
    expect(sunDistanceAu("neptune", 0)).toBeCloseTo(Math.hypot(neptune.x, neptune.y, neptune.z) / AU_KM, 10);
    expect(sunDistanceAu("neptune", 0)).toBeGreaterThan(29);
    expect(sunDistanceAu("neptune", 0)).toBeLessThan(31);
  });
});

describe("lambert", () => {
  it("matches Curtis example 5.2", () => {
    const r1 = { x: 5000, y: 10000, z: 2100 };
    const r2 = { x: -14600, y: 2500, z: 7000 };
    const sol = lambert(r1, r2, 3600, 398600, true);
    expect(sol).not.toBeNull();
    expect(sol!.v1.x).toBeCloseTo(-5.9925, 2);
    expect(sol!.v1.y).toBeCloseTo(1.9254, 2);
    expect(sol!.v1.z).toBeCloseTo(3.2456, 2);
    expect(sol!.v2.x).toBeCloseTo(-3.3125, 2);
    expect(sol!.v2.y).toBeCloseTo(-4.1966, 2);
    expect(sol!.v2.z).toBeCloseTo(-0.3853, 2);
  });

  it("recovers a circular quarter-orbit velocity", () => {
    const r = AU_KM;
    const speed = Math.sqrt(MU_SUN / r);
    const dt = (Math.PI / 2) * Math.sqrt((r * r * r) / MU_SUN);
    const sol = lambert({ x: r, y: 0, z: 0 }, { x: 0, y: r, z: 0 }, dt, MU_SUN, true);
    expect(sol).not.toBeNull();
    expect(sol!.v1.y).toBeCloseTo(speed, 0);
    expect(Math.abs(sol!.v1.x)).toBeLessThan(0.2);
  });
});

describe("propellantForLoadedTank", () => {
  it("treats leftover tank propellant as payload", () => {
    const dry = 40;
    const dv = 4.2;
    const isp = 900;
    const ve = isp * 9.80665e-3;
    const exact = propellantForDeltaV(dry, dv, isp);
    const loaded = propellantForLoadedTank(dry, exact.propellantTons, dv, isp);
    expect(loaded.feasible).toBe(true);
    expect(loaded.propellantTons).toBeCloseTo(exact.propellantTons, 6);
    expect(loaded.tankAfter).toBeCloseTo(0, 6);
    expect(loaded.shortfall).toBe(0);

    for (const extra of [1, 10, 100]) {
      const tank = exact.propellantTons + extra;
      const fuel = propellantForLoadedTank(dry, tank, dv, isp);
      expect(fuel.feasible).toBe(true);
      expect(fuel.propellantTons).toBeGreaterThan(exact.propellantTons);
      expect(fuel.propellantTons).toBeLessThanOrEqual(tank + 1e-9);
      const wet = dry + tank;
      const achieved = ve * Math.log(wet / (wet - fuel.propellantTons));
      expect(achieved).toBeCloseTo(dv, 6);
    }

    const short = propellantForLoadedTank(dry, exact.propellantTons / 2, dv, isp);
    expect(short.feasible).toBe(false);
    expect(short.propellantTons).toBeCloseTo(exact.propellantTons, 6);
    expect(short.shortfall).toBeCloseTo(exact.propellantTons / 2, 6);
    expect(short.tankAfter).toBe(0);
  });
});

describe("planRoutes", () => {
  it("returns an Earth-Mars transfer in the chemical/NTR band", () => {
    const options = planRoutes("earth", "mars", 0);
    expect(options.length).toBeGreaterThan(0);
    const min = options.find((o) => o.kind === "min_delta_v")!;
    expect(min.deltaV).toBeGreaterThan(3);
    expect(min.deltaV).toBeLessThan(15);
    expect(min.points.length).toBeGreaterThan(8);
    expect(min.arriveAt).toBeGreaterThan(min.departAt);
    expect(min.propellantPerTonneDry).toBeGreaterThan(0);
    const fuel = propellantForDeltaV(40, min.deltaV, 900);
    expect(fuel.propellantTons).toBeCloseTo(min.propellantPerTonneDry * 40, 4);
    const fast = options.find((o) => o.kind === "faster");
    if (fast) expect(fast.tofSeconds).toBeLessThanOrEqual(min.tofSeconds + 1);
  });

  it("returns an Earth-Moon transfer a hauler can fly", () => {
    const options = planRoutes("earth", "moon", 0);
    const min = options[0]!;
    expect(min.deltaV).toBeGreaterThan(0.5);
    expect(min.deltaV).toBeLessThan(8);
    expect(min.frameId).toBe("earth");
    expect(min.points[0]!.x).toBeTypeOf("number");
  });

  it("plans a moon-to-moon transfer inside the Jovian system", () => {
    const options = planRoutes("io", "europa", 0);
    expect(options[0]!.frameId).toBe("jupiter");
    expect(options[0]!.deltaV).toBeLessThan(20);
  });

  it("plans transfers to Didymos, Dimorphos, and between the binary pair", () => {
    const pairs: Array<[string, string, string]> = [
      ["earth", "didymos", "sun"],
      ["didymos", "earth", "sun"],
      ["earth", "dimorphos", "sun"],
      ["dimorphos", "earth", "sun"],
      ["didymos", "dimorphos", "didymos"],
      ["dimorphos", "didymos", "didymos"],
    ];
    for (const [from, to, frame] of pairs) {
      const options = planRoutes(from, to, 0);
      expect(options.length).toBeGreaterThan(0);
      expect(options[0]!.frameId).toBe(frame);
      for (const option of options) {
        expect(Number.isFinite(option.deltaV)).toBe(true);
        expect(option.deltaV).toBeGreaterThan(0);
        expect(option.deltaV).toBeLessThan(80);
        expect(option.arriveAt).toBeGreaterThan(option.departAt);
      }
    }
  });
});

/**
 * Faster Earth→Moon ellipse quoted 10 days before 2026-01-20.
 * Universal-variable Newton jumped past one revolution on this conic and
 * returned positions of 10^15 km in a band of the coast.
 */
const HIGH_E = {
  mu: 398_600.435507,
  tof: 2.1014844480212087 * 86_400,
  r0: { x: 4550.797932809654, y: -4877.048210896732, z: -82.94530320861455 },
  v0: { x: 7.850224356488465, y: 7.51879498056897, z: -0.9675116240461141 },
};

describe("high-eccentricity transfer propagation", () => {
  it("solves Kepler's equation near periapsis at e = 0.993", () => {
    const e = 0.993;
    const M = 0.0558;
    const E = eccentricAnomaly(M, e);
    expect(Math.abs(E - e * Math.sin(E) - M)).toBeLessThan(1e-12);
  });

  it("keeps every sample of the diverging Earth-Moon ellipse on the conic", () => {
    let maxR = 0;
    for (let i = 0; i <= 2000; i++) {
      const dt = (HIGH_E.tof * i) / 2000;
      const state = propagate(HIGH_E.r0, HIGH_E.v0, dt, HIGH_E.mu);
      const rm = norm(state.r);
      maxR = Math.max(maxR, rm);
      expect(radiusOnConic(rm, HIGH_E.r0, HIGH_E.v0, HIGH_E.mu)).toBe(true);
      expect(Number.isFinite(state.v.x)).toBe(true);
    }
    // The old failure at ~23.7 h was ~10^18 km. The coast itself ends near the Moon.
    expect(maxR).toBeLessThan(2e6);
    expect(maxR).toBeGreaterThan(3e5);
    const pocket = propagate(HIGH_E.r0, HIGH_E.v0, 23.7 * 3600, HIGH_E.mu);
    expect(norm(pocket.r)).toBeGreaterThan(1.5e5);
    expect(norm(pocket.r)).toBeLessThan(4e5);
  });

  it("matches a subdivided step through the old divergent pocket", () => {
    const steps = 80;
    let stepped = { r: HIGH_E.r0, v: HIGH_E.v0 };
    for (let i = 0; i < steps; i++) stepped = propagate(stepped.r, stepped.v, HIGH_E.tof / steps, HIGH_E.mu);
    const direct = propagate(HIGH_E.r0, HIGH_E.v0, HIGH_E.tof, HIGH_E.mu);
    expect(norm(sub(stepped.r, direct.r))).toBeLessThan(1);
    expect(norm(sub(stepped.v, direct.v))).toBeLessThan(1e-6);
  });

  it("round-trips a negative time step", () => {
    const forward = propagate(HIGH_E.r0, HIGH_E.v0, 6 * 3600, HIGH_E.mu);
    const back = propagate(forward.r, forward.v, -6 * 3600, HIGH_E.mu);
    expect(norm(sub(back.r, HIGH_E.r0))).toBeLessThan(1e-2);
    expect(norm(sub(back.v, HIGH_E.v0))).toBeLessThan(1e-8);
  });

  it("rejects a spike radius and still reaches the Moon on the fast hyperbola", () => {
    expect(radiusOnConic(1e15, HIGH_E.r0, HIGH_E.v0, HIGH_E.mu)).toBe(false);
    expect(radiusOnConic(norm(HIGH_E.r0) / 2, HIGH_E.r0, HIGH_E.v0, HIGH_E.mu)).toBe(false);

    const depart = (Date.UTC(2026, 0, 20, 0, 57, 16) - Date.UTC(2000, 0, 1, 12, 0, 0)) / 1000;
    const opt = planRoutes("earth", "moon", depart).find((option) => option.kind === "faster");
    expect(opt).toBeDefined();
    expect(opt!.frameId).toBe("earth");
    expect(opt!.mu).toBeCloseTo(getBody("earth").mu, 6);
    const r0 = { x: opt!.r0[0], y: opt!.r0[1], z: opt!.r0[2] };
    const v0 = { x: opt!.v0[0], y: opt!.v0[1], z: opt!.v0[2] };
    const got = propagate(r0, v0, opt!.arriveAt - opt!.departAt, opt!.mu).r;
    const moon = stateInFrame("moon", opt!.arriveAt, "earth").r;
    expect(norm(sub(got, moon))).toBeLessThan(1);
    for (let i = 0; i <= 56; i++) {
      const dt = ((opt!.arriveAt - opt!.departAt) * i) / 56;
      const rm = norm(propagate(r0, v0, dt, opt!.mu).r);
      expect(radiusOnConic(rm, r0, v0, opt!.mu)).toBe(true);
    }
  });
});

describe("Earth-Moon L5", () => {
  function separationDeg(a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }): number {
    const c = dot(a, b) / (norm(a) * norm(b));
    return (Math.acos(Math.min(1, Math.max(-1, c))) * 180) / Math.PI;
  }

  it("locks a massless station 60° behind the Moon and keeps transfers finite", () => {
    const station = getBody("earth_l5");
    const moon = getBody("moon");
    expect(station.kind).toBe("station");
    expect(station.name).toBe("Earth-Moon L5");
    expect(station.parentId).toBe("earth");
    expect(station.systemView).toBe(false);
    expect(station.mu).toBe(0);
    expect(station.radiusKm).toBe(4);
    expect(station.orbit?.model).toBe("fixed");
    expect(moon.orbit?.model).toBe("fixed");
    if (station.orbit?.model !== "fixed" || moon.orbit?.model !== "fixed") return;
    expect(station.orbit.mu).toBe(moon.orbit.mu);
    expect(station.orbit.aKm).toBe(moon.orbit.aKm);
    expect(station.orbit.e).toBe(moon.orbit.e);
    expect(station.orbit.iDeg).toBe(moon.orbit.iDeg);
    expect(station.orbit.omDeg).toBe(moon.orbit.omDeg);
    expect(station.orbit.wDeg).toBe(moon.orbit.wDeg);
    expect(station.orbit.MDeg).toBeCloseTo(moon.orbit.MDeg - 60, 8);
    expect(escapeDeltaV("earth_l5")).toBe(0);
    expect(escapeDeltaV("earth_l5")).toBeLessThan(escapeDeltaV("moon"));
    expect(escapeDeltaV("moon")).toBeLessThan(escapeDeltaV("earth"));
    expect(Number.isFinite(parkingRadiusKm("earth_l5"))).toBe(true);
    expect(parkingRadiusKm("earth_l5")).toBeGreaterThan(0);

    const parked = circularVelocity({ x: 20, y: 0, z: 0 }, 0, { x: 0, y: 0, z: 1 });
    expect(parked).toEqual({ x: 0, y: 0, z: 0 });
    const coast = propagate({ x: 1000, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, 30, 0);
    expect(coast.r).toEqual({ x: 1000, y: 0, z: 0 });
    expect(coast.v).toEqual({ x: 0, y: 1, z: 0 });

    for (const t of [0, 12 * 86400, 40 * 86400]) {
      const moonRel = relativeState("moon", t);
      const l5Rel = relativeState("earth_l5", t);
      expect(norm(l5Rel.r)).toBeGreaterThan(350_000);
      expect(norm(l5Rel.r)).toBeLessThan(420_000);
      const sep = separationDeg(moonRel.r, l5Rel.r);
      expect(sep).toBeGreaterThan(50);
      expect(sep).toBeLessThan(70);
      const ahead = cross(l5Rel.r, moonRel.r);
      const spin = cross(l5Rel.r, l5Rel.v);
      expect(dot(ahead, spin)).toBeGreaterThan(0);
    }

    for (const other of ["earth", "moon", "mars", "bennu", "ceres"]) {
      for (const [from, to] of [
        ["earth_l5", other],
        [other, "earth_l5"],
      ] as const) {
        const options = planRoutes(from, to, 0);
        expect(options.length).toBeGreaterThan(0);
        for (const option of options) {
          expect(Number.isFinite(option.deltaV)).toBe(true);
          expect(Number.isFinite(option.deltaVDepart)).toBe(true);
          expect(Number.isFinite(option.deltaVArrive)).toBe(true);
          expect(option.deltaV).toBeGreaterThan(0);
          expect(option.deltaV).toBeLessThan(80);
        }
      }
    }
  });
});

describe("Didymos binary", () => {
  it("places Dimorphos on a compact post-DART orbit around Didymos", () => {
    const didymos = getBody("didymos");
    const dimorphos = getBody("dimorphos");
    expect(didymos.kind).toBe("asteroid");
    expect(didymos.parentId).toBe("sun");
    expect(didymos.systemView).toBe(true);
    expect(didymos.radiusKm).toBeCloseTo(0.39, 5);
    expect(didymos.mu).toBeCloseTo(3.54e-8, 12);
    expect(dimorphos.kind).toBe("moon");
    expect(dimorphos.parentId).toBe("didymos");
    expect(dimorphos.systemView).toBe(false);
    expect(dimorphos.radiusKm).toBeCloseTo(0.078, 5);
    expect(dimorphos.mu).toBeCloseTo(2.9e-10, 14);
    expect(dimorphos.orbit?.model).toBe("fixed");
    if (dimorphos.orbit?.model !== "fixed") return;
    expect(dimorphos.orbit.aKm).toBeCloseTo(1.15, 5);
    expect(dimorphos.orbit.mu).toBeCloseTo(didymos.mu, 12);

    const rel = relativeState("dimorphos", 0);
    const sep = norm(rel.r);
    expect(sep).toBeGreaterThan(1.1);
    expect(sep).toBeLessThan(1.2);
    const periodH = orbitalPeriodS("dimorphos") / 3600;
    expect(periodH).toBeGreaterThan(11.2);
    expect(periodH).toBeLessThan(11.6);

    expect(parkingRadiusKm("didymos")).toBeLessThan(sep);
    expect(parkingRadiusKm("dimorphos")).toBeLessThan(sep - didymos.radiusKm);
    expect(parkingRadiusKm("bennu")).toBeCloseTo(getBody("bennu").radiusKm + 15, 8);
    expect(parkingRadiusKm("phobos")).toBeCloseTo(getBody("phobos").radiusKm + 15, 8);
  });
});
