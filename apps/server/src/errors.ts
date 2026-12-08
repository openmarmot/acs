import { createHash, randomBytes } from "node:crypto";

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export function nid(prefix: string): string {
  // 8 bytes. A 275-day run posts far more than 2^16 orders, and 4 bytes collide.
  return `${prefix}_${randomBytes(8).toString("hex")}`;
}

export function newToken(): string {
  return `acs_${randomBytes(24).toString("hex")}`;
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function tons(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}

export interface QuantumMove {
  /** Quantized amount to move now. Never negative, and never above `available`. */
  take: number;
  /**
   * Portion of `want` that counts as met. Equals `want` when the stock covers it,
   * including a shortfall that is only the 1e-6 rounding of `tons()`.
   */
  covered: number;
  /** Remainder to pass in on the next step. */
  pending: number;
}

/**
 * Split one step's tonnes or credits into a micro-unit `tons()` can store and a
 * remainder that carries forward.
 *
 * A live tick is about 96 game-seconds. Upkeep for a small crew is a few millionths
 * of a tonne, and `tons()` either shrinks that or rounds it to zero. Summing the
 * rounded draws then misses a real fraction of the daily rate, and a fulfillment
 * ratio built from the rounded draw falls short of full maintenance. The remainder
 * keeps the long-run total within half a micro-unit of the unrounded sum.
 *
 * `available` limits what can actually be removed. Pass `Infinity` for credits and
 * other amounts that are not drawn from a finite pile. Stock below one micro-unit
 * cannot be removed, and it does not become a debt that grows every step.
 */
export function settleQuantum(pending: number, want: number, available: number): QuantumMove {
  const prev = Number.isFinite(pending) ? pending : 0;
  const need = want > 0 && Number.isFinite(want) ? want : 0;
  const unlimited = available === Number.POSITIVE_INFINITY;
  const avail = unlimited ? Number.POSITIVE_INFINITY : available > 0 && Number.isFinite(available) ? available : 0;
  let covered = 0;
  let ledger = 0;
  if (need > 0 && (unlimited || avail > 0)) {
    if (unlimited || avail + 1e-12 >= need) {
      covered = need;
      ledger = need;
    } else {
      const quantum = tons(need);
      // The pile covers every micro-unit `tons()` would have asked for.
      if (quantum > 0 && avail + 1e-12 >= quantum) {
        covered = need;
        ledger = avail;
      } else {
        covered = Math.min(avail, need);
        ledger = covered;
      }
    }
  }
  const sum = prev + ledger;
  if (!Number.isFinite(sum)) return { take: 0, covered: 0, pending: 0 };
  let take = tons(sum);
  if (!(take > 0)) take = 0;
  if (!unlimited && take > avail + 1e-15) {
    // Floor, so a rounded-up quantum is not larger than the pile.
    take = Math.floor((avail + 1e-12) * 1e6) / 1e6;
    if (!(take > 0)) take = 0;
  }
  // A pile smaller than one micro-unit can never pay. Leave the old remainder
  // alone instead of booking this step's want on top of it forever.
  if (!(take > 0) && !unlimited && avail < 1e-6) {
    return { take: 0, covered: 0, pending: prev };
  }
  const next = sum - take;
  return { take, covered, pending: Math.abs(next) <= 1e-15 ? 0 : next };
}

/**
 * Fraction of `need` that landed, in [0, 1].
 * A shortfall of at most one micro-unit is rounding. An empty draw is a miss
 * even when `need` itself is below one micro-unit, so a bare tolerance of
 * `got >= need - 1e-6` is not used on its own.
 */
export function quantumFraction(need: number, got: number): number {
  if (!(need > 1e-12)) return 1;
  if (!(got > 0)) return 0;
  if (got + 1e-12 >= need) return 1;
  if (need - got <= 1e-6 + 1e-15) return 1;
  return Math.min(1, got / need);
}

export function num(value: unknown, label: string): number {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
  if (!Number.isFinite(n)) {
    throw new ApiError(400, "bad_number", `${label} must be a finite number. Received ${JSON.stringify(value)}.`);
  }
  return n;
}

export function pos(value: unknown, label: string): number {
  const n = num(value, label);
  if (n <= 0) {
    throw new ApiError(400, "bad_number", `${label} must be greater than 0. Received ${n}.`);
  }
  return n;
}

export function str(value: unknown, label: string): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new ApiError(400, "bad_string", `${label} must be a non-empty string.`);
  }
  return value.trim();
}
