import {
  add,
  arcCoastSeconds,
  arcPosition,
  arcVelocity,
  bodyState,
  displayTangent,
  getBody,
  norm,
  position,
  propagate,
  radiusOnConic,
  sub,
  type FlightArc,
  type Vec3,
  type ViewFocus,
} from "@acs/astro";
import { framesLocally } from "./solarSystem.ts";

export interface ShipFix {
  state: string;
  bodyId: string;
  flight: FlightArc | null;
}

export interface ShipPlacement {
  focus: ViewFocus;
  /** Body the side panel should describe. `sun` in the system view. */
  selectedId: string;
  /**
   * Heliocentric kilometers at `t`. This is the point the hull is drawn from,
   * so framing and the mesh cannot disagree.
   */
  helioKm: Vec3;
  /** True when the ship is on its arc and the camera should follow it. */
  coasting: boolean;
}

/**
 * A ship is on its arc only while the server says `in_transit` and sim time
 * has reached departure. A filed flight with `departAt` still ahead keeps
 * `state` orbiting and stays on the body.
 */
export function isCoasting(ship: ShipFix, t: number): boolean {
  if (ship.state !== "in_transit" || !ship.flight) return false;
  return t + 1e-6 >= ship.flight.departAt;
}

/**
 * Heliocentric point to feed `viewOffset` for a sample at `at`, drawn in a
 * view frozen at `viewTime`.
 *
 * A sun-frame arc is already heliocentric. A planet-frame arc is stored
 * relative to that planet: adding the planet's position at the sample time
 * (what `arcPosition` does) and then subtracting the planet's position at
 * `viewTime` drags the trail along the planet's orbit. Pinning the sample to
 * the frame body at `viewTime` keeps a Moon–Earth coast on the Earth map.
 * When `at` and `viewTime` match, this is `arcPosition`.
 */
function tuple(p: [number, number, number]): Vec3 {
  return { x: p[0], y: p[1], z: p[2] };
}

function sampleAt(arc: FlightArc, at: number): number {
  return Math.min(Math.max(at, arc.departAt), arc.arriveAt);
}

export function arcViewHelio(arc: FlightArc, at: number, viewTime: number): Vec3 {
  const atSample = sampleAt(arc, at);
  const helio = arcPosition(arc, atSample);
  if (arc.frameId === "sun") return helio;
  const then = bodyState(arc.frameId, atSample).r;
  const now = bodyState(arc.frameId, viewTime).r;
  return add(now, sub(helio, then));
}

/** Frame-relative state on the arc. This is what the conic bounds apply to. */
function arcRelative(arc: FlightArc, at: number): Vec3 {
  const atSample = sampleAt(arc, at);
  return propagate(tuple(arc.r0), tuple(arc.v0), arcCoastSeconds(arc, atSample), arc.mu).r;
}

/**
 * A trail vertex is kept only while it sits on the solved conic.
 * A diverged Kepler step is 10^12 km or more and would be a ray off the screen.
 */
export function arcSampleInBounds(arc: FlightArc, at: number): boolean {
  return radiusOnConic(norm(arcRelative(arc, at)), tuple(arc.r0), tuple(arc.v0), arc.mu);
}

/**
 * Ecliptic display-space tangent at `t`.
 * The nose follows `arcVelocity` through the same radial map as the trail,
 * so a bad finite-difference chord cannot yaw the hull.
 */
export function coastAhead(arc: FlightArc, t: number): Vec3 {
  const at = sampleAt(arc, t);
  return displayTangent(arcViewHelio(arc, at, at), arcVelocity(arc, at));
}

/** Where to draw the hull. Parked ships, including future departures, use the body. */
export function shipDrawHelio(ship: ShipFix, t: number, viewTime = t): Vec3 {
  if (isCoasting(ship, t) && ship.flight) return arcViewHelio(ship.flight, t, viewTime);
  try {
    return position(ship.bodyId, viewTime);
  } catch {
    return { x: 0, y: 0, z: 0 };
  }
}

function focusOnBody(bodyId: string): { focus: ViewFocus; selectedId: string } {
  try {
    const body = getBody(bodyId);
    if (body.kind === "star") return { focus: { level: "system" }, selectedId: "sun" };
    if (framesLocally(body.kind)) return { focus: { level: "moon", id: bodyId }, selectedId: bodyId };
    return { focus: { level: "planet", id: bodyId }, selectedId: bodyId };
  } catch {
    return { focus: { level: "system" }, selectedId: "sun" };
  }
}

/**
 * Camera target for a chosen ship.
 * Orbiting (and waiting to depart) selects the body the ship is at.
 * An in-transit ship selects the arc's frame: the Sun for a heliocentric
 * transfer, and that planet or moon for a local one. The panel follows that
 * selection. The scene stays on the solar map and flies the camera to the hull.
 * The square-root scale crushes a Moon–Earth coast onto Earth's disk, and the
 * hull is parked just outside that disk.
 */
export function placeShip(ship: ShipFix, t: number): ShipPlacement {
  if (!isCoasting(ship, t) || !ship.flight) {
    const parked = focusOnBody(ship.bodyId);
    return { ...parked, helioKm: shipDrawHelio(ship, t, t), coasting: false };
  }
  const frameId = ship.flight.frameId || "sun";
  const framed = frameId === "sun" ? { focus: { level: "system" } as ViewFocus, selectedId: "sun" } : focusOnBody(frameId);
  return { ...framed, helioKm: shipDrawHelio(ship, t, t), coasting: true };
}
