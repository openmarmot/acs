import { G0_KM_S2, REFERENCE_ISP_S } from "./constants.js";
import { add, clamp, cross, dot, norm, normalize, scale, type Vec3, wrapPi } from "./math.js";

export interface KeplerElements {
  /** Gravitational parameter of the central body, km^3/s^2. */
  mu: number;
  /** Semi-major axis, km. Positive for ellipses. */
  a: number;
  e: number;
  /** Inclination, rad. */
  i: number;
  /** Longitude of the ascending node, rad. */
  om: number;
  /** Argument of periapsis, rad. */
  w: number;
  /** Mean anomaly at `epoch`, rad. */
  M0: number;
  /** Epoch, seconds (same clock as the query time). */
  epoch: number;
}

/**
 * Solve Kepler's equation M = E - e sin E for the eccentric anomaly.
 * Stable for the eccentricities used in this catalogue (e < 0.85).
 */
export function eccentricAnomaly(M: number, e: number): number {
  const m = wrapPi(M);
  let E = e < 0.8 ? m : Math.PI;
  for (let k = 0; k < 30; k++) {
    const f = E - e * Math.sin(E) - m;
    const fp = 1 - e * Math.cos(E);
    const d = f / fp;
    E -= d;
    if (Math.abs(d) < 1e-12) break;
  }
  return E;
}

/**
 * Mean motion, rad/s.
 * Zero when mu or the semi-major axis cannot form an ellipse, so a massless
 * body never produces NaN from a divide by zero.
 */
export function meanMotion(mu: number, a: number): number {
  if (!(mu > 0) || !(a > 0)) return 0;
  const n = Math.sqrt(mu / (a * a * a));
  return Number.isFinite(n) ? n : 0;
}

/** Elliptic position and velocity in the central body's equatorial/ecliptic frame. */
export function keplerState(el: KeplerElements, t: number): { r: Vec3; v: Vec3 } {
  const n = meanMotion(el.mu, el.a);
  const M = el.M0 + n * (t - el.epoch);
  return stateFromMeanAnomaly(el, M, n);
}

export function stateFromMeanAnomaly(
  el: Pick<KeplerElements, "a" | "e" | "i" | "om" | "w" | "mu">,
  M: number,
  n: number,
): { r: Vec3; v: Vec3 } {
  const E = eccentricAnomaly(M, el.e);
  const cosE = Math.cos(E);
  const sinE = Math.sin(E);
  const xp = el.a * (cosE - el.e);
  const yp = el.a * Math.sqrt(1 - el.e * el.e) * sinE;
  const edot = n / (1 - el.e * cosE);
  const vxp = -el.a * sinE * edot;
  const vyp = el.a * Math.sqrt(1 - el.e * el.e) * cosE * edot;
  return rotatePerifocal(xp, yp, vxp, vyp, el.om, el.i, el.w);
}

/** Perifocal (x toward periapsis, z along h) to ecliptic / parent equatorial. */
export function rotatePerifocal(
  xp: number,
  yp: number,
  vxp: number,
  vyp: number,
  om: number,
  inc: number,
  w: number,
): { r: Vec3; v: Vec3 } {
  const co = Math.cos(w);
  const so = Math.sin(w);
  const ci = Math.cos(inc);
  const si = Math.sin(inc);
  const cO = Math.cos(om);
  const sO = Math.sin(om);
  const r11 = cO * co - sO * so * ci;
  const r12 = -cO * so - sO * co * ci;
  const r21 = sO * co + cO * so * ci;
  const r22 = -sO * so + cO * co * ci;
  const r31 = so * si;
  const r32 = co * si;
  return {
    r: { x: r11 * xp + r12 * yp, y: r21 * xp + r22 * yp, z: r31 * xp + r32 * yp },
    v: { x: r11 * vxp + r12 * vyp, y: r21 * vxp + r22 * vyp, z: r31 * vxp + r32 * vyp },
  };
}

/** Stumpff C(z). Series near zero avoids cancellation. */
export function stumpffC(z: number): number {
  if (z > 1e-6) return (1 - Math.cos(Math.sqrt(z))) / z;
  if (z < -1e-6) return (Math.cosh(Math.sqrt(-z)) - 1) / -z;
  return 1 / 2 - z / 24 + (z * z) / 720 - (z * z * z) / 40320;
}

export function stumpffS(z: number): number {
  if (z > 1e-6) {
    const s = Math.sqrt(z);
    return (s - Math.sin(s)) / (s * s * s);
  }
  if (z < -1e-6) {
    const s = Math.sqrt(-z);
    return (Math.sinh(s) - s) / (s * s * s);
  }
  return 1 / 6 - z / 120 + (z * z) / 5040 - (z * z * z) / 362880;
}

const TAU = Math.PI * 2;

/** Open conics have no apoapsis. A transfer in this catalogue stays well inside this multiple of periapsis. */
const OPEN_RADIUS_FACTOR = 1e4;

interface OrbitSlice {
  alpha: number;
  e: number;
  periapsisKm: number;
  apoapsisKm: number | null;
}

export interface ConicRadii {
  periapsisKm: number;
  /** Null for parabolas and hyperbolas. */
  apoapsisKm: number | null;
}

function finiteState(r: Vec3, v: Vec3): boolean {
  return [r.x, r.y, r.z, v.x, v.y, v.z].every((n) => Number.isFinite(n));
}

function orbitSlice(r0: Vec3, v0: Vec3, mu: number): OrbitSlice | null {
  const r0m = norm(r0);
  if (!(r0m > 0) || !(mu > 0)) return null;
  const v0m = norm(v0);
  const alpha = 2 / r0m - (v0m * v0m) / mu;
  const h = cross(r0, v0);
  const h2 = dot(h, h);
  const energy = (v0m * v0m) / 2 - mu / r0m;
  const e = Math.sqrt(Math.max(0, 1 + (2 * energy * h2) / (mu * mu)));
  if (alpha > 1e-8) {
    const a = 1 / alpha;
    return { alpha, e, periapsisKm: a * (1 - e), apoapsisKm: a * (1 + e) };
  }
  if (alpha < -1e-8) {
    const semi = -1 / alpha;
    return { alpha, e, periapsisKm: semi * Math.max(0, e - 1), apoapsisKm: null };
  }
  return { alpha, e, periapsisKm: h2 / (2 * mu), apoapsisKm: null };
}

/** Periapsis and, for an ellipse, apoapsis of the conic through `r0`, `v0`. */
export function conicRadiusBounds(r0: Vec3, v0: Vec3, mu: number): ConicRadii | null {
  const slice = orbitSlice(r0, v0, mu);
  if (!slice) return null;
  return { periapsisKm: slice.periapsisKm, apoapsisKm: slice.apoapsisKm };
}

/**
 * True when `radiusKm` lies on that conic.
 * Ellipses must sit between periapsis and apoapsis. Open conics reject the
 * 10^15 km samples a diverged universal-variable step used to emit.
 */
export function radiusOnConic(radiusKm: number, r0: Vec3, v0: Vec3, mu: number): boolean {
  const slice = orbitSlice(r0, v0, mu);
  if (!slice || !Number.isFinite(radiusKm)) return false;
  const floorPad = Math.max(1, slice.periapsisKm * 1e-4);
  if (radiusKm < slice.periapsisKm - floorPad) return false;
  if (slice.apoapsisKm == null) {
    const scaleRef = Math.max(slice.periapsisKm, norm(r0), 1);
    return radiusKm <= scaleRef * OPEN_RADIUS_FACTOR;
  }
  const capPad = Math.max(1, slice.apoapsisKm * 1e-4);
  return radiusKm <= slice.apoapsisKm + capPad;
}

/** Eccentric anomaly for an unwrapped mean anomaly, so a negative `dt` stays on the same branch. */
function unwrappedEccentric(meanAnomaly: number, e: number): number {
  const turns = Math.floor(meanAnomaly / TAU);
  return eccentricAnomaly(meanAnomaly, e) + turns * TAU;
}

/**
 * Elliptical step via Kepler's equation and the Lagrange coefficients.
 * The universal-variable Newton step starts at `sqrt(a) * ΔM`. On a fast
 * Earth–Moon ellipse (`e ≈ 0.993`) `ΔE` is much larger, and the first
 * correction jumps past one revolution (`chi = 2π√a`), where the time
 * equation is singular. The iteration then runs away to 10^15 km.
 */
function propagateEllipse(r0: Vec3, v0: Vec3, dt: number, mu: number): { r: Vec3; v: Vec3 } | null {
  const slice = orbitSlice(r0, v0, mu);
  if (!slice || slice.apoapsisKm == null || !(slice.e < 1)) return null;
  const a = 1 / slice.alpha;
  const r0m = norm(r0);
  const n = Math.sqrt(mu / (a * a * a));
  const e = slice.e;
  let dE: number;
  if (e < 1e-8) {
    dE = n * dt;
  } else {
    const sqrtMua = Math.sqrt(mu * a);
    const sinE = clamp(dot(r0, v0) / (e * sqrtMua), -1, 1);
    const cosE = clamp((1 - r0m / a) / e, -1, 1);
    const E0 = wrapPi(Math.atan2(sinE, cosE));
    const M0 = E0 - e * Math.sin(E0);
    dE = unwrappedEccentric(M0 + n * dt, e) - E0;
  }
  const cosd = Math.cos(dE);
  const sind = Math.sin(dE);
  const f = 1 - (a / r0m) * (1 - cosd);
  const g = dt - Math.sqrt((a * a * a) / mu) * (dE - sind);
  const r = add(scale(r0, f), scale(v0, g));
  const rm = norm(r);
  if (!(rm > 0)) return null;
  const fdot = (-sind * Math.sqrt(mu * a)) / (rm * r0m);
  const gdot = 1 - (a / rm) * (1 - cosd);
  const v = add(scale(r0, fdot), scale(v0, gdot));
  if (!finiteState(r, v) || !radiusOnConic(rm, r0, v0, mu)) return null;
  return { r, v };
}

/** Parabolas and hyperbolas. A step that does not converge is rejected. */
function propagateUniversal(r0: Vec3, v0: Vec3, dt: number, mu: number): { r: Vec3; v: Vec3 } | null {
  const r0m = norm(r0);
  const v0m = norm(v0);
  if (!(r0m > 0)) return null;
  const vr0 = dot(r0, v0) / r0m;
  const alpha = 2 / r0m - (v0m * v0m) / mu;
  const sqrtMu = Math.sqrt(mu);

  let chi: number;
  if (alpha > 1e-8) {
    chi = sqrtMu * dt * alpha;
  } else if (alpha < -1e-8) {
    const a = 1 / alpha;
    const sign = dt >= 0 ? 1 : -1;
    const num = -2 * mu * alpha * dt;
    const den = dot(r0, v0) + sign * Math.sqrt(-mu * a) * (1 - r0m * alpha);
    chi = Math.abs(den) > 1e-8 && num / den > 0 ? sign * Math.sqrt(-a) * Math.log(num / den) : sqrtMu * dt / r0m;
  } else {
    chi = sqrtMu * dt / r0m;
  }
  if (!Number.isFinite(chi) || chi === 0) chi = sqrtMu * dt / r0m;

  let residual = Number.POSITIVE_INFINITY;
  for (let k = 0; k < 60; k++) {
    const z = alpha * chi * chi;
    const C = stumpffC(z);
    const S = stumpffS(z);
    if (!Number.isFinite(C) || !Number.isFinite(S)) return null;
    const F =
      (r0m * vr0) / sqrtMu * chi * chi * C +
      (1 - alpha * r0m) * chi * chi * chi * S +
      r0m * chi -
      sqrtMu * dt;
    const dF =
      (r0m * vr0) / sqrtMu * chi * (1 - alpha * chi * chi * S) +
      (1 - alpha * r0m) * chi * chi * C +
      r0m;
    residual = F;
    if (!Number.isFinite(F) || !Number.isFinite(dF) || Math.abs(dF) < 1e-14) break;
    const dChi = F / dF;
    if (!Number.isFinite(dChi)) return null;
    chi -= dChi;
    if (Math.abs(dChi) < 1e-10) break;
  }

  // A healthy transfer residual is ~10^-5 km. A diverged step is 10^20.
  if (!Number.isFinite(residual) || Math.abs(residual) > 1 || !Number.isFinite(chi)) return null;

  const z = alpha * chi * chi;
  const C = stumpffC(z);
  const S = stumpffS(z);
  const f = 1 - (chi * chi) / r0m * C;
  const g = dt - (chi * chi * chi) / sqrtMu * S;
  const r = add(scale(r0, f), scale(v0, g));
  const rm = norm(r);
  if (!(rm > 0) || !radiusOnConic(rm, r0, v0, mu)) return null;
  const fdot = (sqrtMu / (rm * r0m)) * chi * (z * S - 1);
  const gdot = 1 - (chi * chi) / rm * C;
  const vel = add(scale(r0, fdot), scale(v0, gdot));
  if (!finiteState(r, vel)) return null;
  return { r, v: vel };
}

function propagateResolved(r0: Vec3, v0: Vec3, dt: number, mu: number, depth: number): { r: Vec3; v: Vec3 } {
  const alpha = 2 / norm(r0) - (norm(v0) * norm(v0)) / mu;
  if (alpha > 1e-8) {
    const elliptic = propagateEllipse(r0, v0, dt, mu);
    if (elliptic) return elliptic;
  }
  const universal = propagateUniversal(r0, v0, dt, mu);
  if (universal) return universal;
  if (depth >= 8) return { r: { ...r0 }, v: { ...v0 } };
  const mid = propagateResolved(r0, v0, dt / 2, mu, depth + 1);
  return propagateResolved(mid.r, mid.v, dt / 2, mu, depth + 1);
}

/**
 * Kepler propagation for transfer arcs. Ellipses use the classical equation.
 * Parabolas and hyperbolas use universal variables, and a step that fails its
 * residual or leaves the conic is split until it converges. `dt` is seconds.
 */
export function propagate(r0: Vec3, v0: Vec3, dt: number, mu: number): { r: Vec3; v: Vec3 } {
  if (!finiteState(r0, v0) || !(mu > 0) || !(norm(r0) > 0)) return { r: { ...r0 }, v: { ...v0 } };
  if (Math.abs(dt) < 1e-6) return { r: { ...r0 }, v: { ...v0 } };
  return propagateResolved(r0, v0, dt, mu, 0);
}

export function propellantForDeltaV(
  dryMassTons: number,
  deltaVKmS: number,
  ispS = REFERENCE_ISP_S,
): { propellantTons: number; massRatio: number; propellantFractionOfWet: number; exhaustVelocityKmS: number } {
  const ve = ispS * G0_KM_S2;
  if (deltaVKmS <= 0) {
    return { propellantTons: 0, massRatio: 1, propellantFractionOfWet: 0, exhaustVelocityKmS: ve };
  }
  const massRatio = Math.exp(deltaVKmS / ve);
  const propellantTons = dryMassTons * (massRatio - 1);
  return {
    propellantTons,
    massRatio,
    propellantFractionOfWet: 1 - 1 / massRatio,
    exhaustVelocityKmS: ve,
  };
}

/**
 * Propellant burned when the tank is already loaded.
 * Wet mass is dry mass (hull + cargo) plus every tonne in the tank. Leftover
 * propellant after the burn is payload, so a fuller tank costs more than an
 * exact load. `propellantTons` is that wet-mass burn when the tank can make
 * the delta-v, and the exact-load minimum otherwise.
 */
export function propellantForLoadedTank(
  dryMassTons: number,
  tankTons: number,
  deltaVKmS: number,
  ispS = REFERENCE_ISP_S,
): { propellantTons: number; tankAfter: number; shortfall: number; feasible: boolean; minimumTons: number } {
  const exact = propellantForDeltaV(dryMassTons, deltaVKmS, ispS);
  const minimumTons = exact.propellantTons;
  const loaded = Math.max(0, tankTons);
  if (deltaVKmS <= 0) {
    return { propellantTons: 0, tankAfter: loaded, shortfall: 0, feasible: true, minimumTons: 0 };
  }
  if (loaded + 1e-9 < minimumTons) {
    return {
      propellantTons: minimumTons,
      tankAfter: 0,
      shortfall: Math.max(0, minimumTons - loaded),
      feasible: false,
      minimumTons,
    };
  }
  const propellantTons = (dryMassTons + loaded) * exact.propellantFractionOfWet;
  return {
    propellantTons,
    tankAfter: loaded - propellantTons,
    shortfall: 0,
    feasible: true,
    minimumTons,
  };
}

/** Circular-orbit velocity at position `r`, prograde about hint angular-momentum direction. */
export function circularVelocity(r: Vec3, mu: number, hHint: Vec3): Vec3 {
  const rn = norm(r);
  if (!(rn > 0) || !(mu > 0)) return { x: 0, y: 0, z: 0 };
  const rhat = scale(r, 1 / rn);
  let h = norm(hHint) < 1e-9 ? { x: 0, y: 0, z: 1 } : hHint;
  let tangential = cross(normalize(h), rhat);
  if (norm(tangential) < 1e-8) {
    tangential = cross({ x: 0, y: 0, z: 1 }, rhat);
    if (norm(tangential) < 1e-8) tangential = cross({ x: 0, y: 1, z: 0 }, rhat);
  }
  const speed = Math.sqrt(mu / rn);
  if (!Number.isFinite(speed)) return { x: 0, y: 0, z: 0 };
  return scale(normalize(tangential), speed);
}
