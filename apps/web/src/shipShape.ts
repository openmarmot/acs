/**
 * Deterministic hull proportions. The same ship id and class always rebuild
 * the same shape. Corporation color comes from the server.
 */

export type ShipRole =
  | "freighter"
  | "tanker"
  | "utility"
  | "skiff"
  | "barge"
  | "hopper"
  | "clipper"
  | "scout"
  | "bulk_freighter"
  | "supertanker"
  | "ion_freighter"
  | "superfreighter"
  | "deep_liner";

/** Classes the server can build. Hauler, tanker, and tug keep their original hull roles. */
export const PROCEDURAL_CLASSES = [
  "skiff",
  "barge",
  "hopper",
  "tug",
  "hauler",
  "tanker",
  "clipper",
  "scout",
  "bulk_freighter",
  "supertanker",
  "ion_freighter",
  "superfreighter",
  "deep_liner",
] as const;

export interface HullParams {
  role: ShipRole;
  /** Cargo pods on a freighter. Ignored by the other roles. */
  podCount: number;
  /** Spherical tanks on a tanker. Ignored by the other roles. */
  tankCount: number;
  /** Radiator span, relative to the class baseline. */
  radiator: number;
  /** Utility ships carry either a grapple or a drill. */
  tool: "grapple" | "drill";
  spineSegments: number;
  /** Nozzle exit width, relative to the class baseline. */
  bellFlare: number;
}

const RADIATORS = [0.72, 1, 1.28] as const;
const FLARES = [0.9, 1, 1.12] as const;

/** FNV-1a, 32-bit. Stable across reloads and platforms. */
export function hashString(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(rng: () => number, values: readonly T[]): T {
  const index = Math.min(values.length - 1, Math.floor(rng() * values.length));
  return values[index]!;
}

const warnedClasses = new Set<string>();

const NAMED_ROLES: Record<string, ShipRole> = {
  tanker: "tanker",
  tug: "utility",
  miner: "utility",
  utility: "utility",
  hauler: "freighter",
  freighter: "freighter",
  skiff: "skiff",
  barge: "barge",
  hopper: "hopper",
  clipper: "clipper",
  scout: "scout",
  bulk_freighter: "bulk_freighter",
  supertanker: "supertanker",
  ion_freighter: "ion_freighter",
  superfreighter: "superfreighter",
  deep_liner: "deep_liner",
};

/**
 * Map a server class onto a hull. An unknown class still gets a real hull
 * (stable for that name) and warns once, instead of a placeholder square.
 * Hauler, tanker, and tug keep the roles their existing meshes were built for.
 */
export function roleForClass(shipClass: string | undefined): ShipRole {
  const key = (shipClass ?? "").trim().toLowerCase();
  if (key === "") return "freighter";
  const named = NAMED_ROLES[key];
  if (named) return named;
  if (!warnedClasses.has(key)) {
    warnedClasses.add(key);
    console.warn(`Unknown ship class "${shipClass}". Drawing a generated hull instead of a placeholder.`);
  }
  const roles: readonly ShipRole[] = ["freighter", "tanker", "utility"];
  return roles[hashString(key) % roles.length]!;
}

export function hullParams(shipId: string, shipClass: string | undefined): HullParams {
  const role = roleForClass(shipClass);
  const rng = mulberry32(hashString(`${shipId}|${role}`));
  const radiator = pick(rng, RADIATORS);
  const bellFlare = pick(rng, FLARES);
  if (role === "tanker") {
    return {
      role,
      podCount: 0,
      tankCount: pick(rng, [4, 5, 6, 7]),
      radiator,
      tool: "grapple",
      spineSegments: pick(rng, [4, 5]),
      bellFlare,
    };
  }
  if (role === "utility") {
    return {
      role,
      podCount: 0,
      tankCount: 0,
      radiator,
      tool: rng() < 0.5 ? "grapple" : "drill",
      spineSegments: pick(rng, [3, 4]),
      bellFlare,
    };
  }
  if (role === "freighter") {
    return {
      role: "freighter",
      podCount: pick(rng, [4, 5, 6, 7, 8]),
      tankCount: 0,
      radiator,
      tool: "grapple",
      spineSegments: pick(rng, [5, 6, 7]),
      bellFlare,
    };
  }
  return {
    role,
    podCount: 0,
    tankCount: 0,
    radiator,
    tool: "grapple",
    spineSegments: 3,
    bellFlare,
  };
}

/** Geometry cache key. Fields that do not change the mesh are left out. */
export function variantKey(params: HullParams): string {
  if (params.role === "tanker") return `tanker|${params.tankCount}|${params.radiator}|${params.spineSegments}|${params.bellFlare}`;
  if (params.role === "utility") return `utility|${params.tool}|${params.radiator}|${params.spineSegments}|${params.bellFlare}`;
  if (params.role === "freighter") return `freighter|${params.podCount}|${params.radiator}|${params.spineSegments}|${params.bellFlare}`;
  return `${params.role}|${params.radiator}|${params.bellFlare}`;
}

/**
 * Where a parked ship sits around its body. Peers are spread evenly, with a
 * small per-id jitter and a radial lane so two hulls do not occupy one point.
 */
export function parkSlot(shipId: string, peerIds: readonly string[]): { angle: number; lane: number } {
  const peers = [...peerIds].sort();
  const index = Math.max(0, peers.indexOf(shipId));
  const turn = (Math.PI * 2) / Math.max(peers.length, 1);
  const jitter = ((hashString(`${shipId}|park`) % 1000) / 1000 - 0.5) * turn * 0.35;
  return {
    angle: index * turn + jitter,
    lane: hashString(`${shipId}|lane`) % 3,
  };
}

/**
 * Drawn length of each role, in meters.
 * The mesh is built unit-length and the scene scales it by this. Lengths are
 * spacecraft sizes: a skiff is a boat, a deep liner is a few hundred meters.
 * They are not enlarged to a planet's diameter.
 */
const HULL_LENGTH_M: Record<ShipRole, number> = {
  skiff: 22,
  hopper: 28,
  scout: 42,
  utility: 48,
  clipper: 72,
  barge: 90,
  freighter: 130,
  tanker: 155,
  ion_freighter: 190,
  bulk_freighter: 240,
  supertanker: 280,
  superfreighter: 360,
  deep_liner: 450,
};

/** Real hull length in kilometers for the class the server sent. */
export function hullLengthKm(shipClass: string | undefined): number {
  return HULL_LENGTH_M[roleForClass(shipClass)] / 1000;
}

/** Use a stored corporation color. Anything else becomes a neutral swatch. */
export function displayColor(color: string | null | undefined): string {
  if (color && /^#[0-9a-fA-F]{6}$/.test(color)) return color.toLowerCase();
  return "#9aa6b2";
}
