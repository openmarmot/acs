export const COMMODITIES = [
  "water_ice",
  "metal_ore",
  "rare_minerals",
  "organics",
  "helium_3",
  "propellant",
  "refined_metals",
  "life_support",
  "machinery_parts",
  "electronics",
  "biotech",
  "luxury_goods",
] as const;

export type Commodity = (typeof COMMODITIES)[number];

export const FEE = 0.01;
export const STARTING_CREDITS = 100_000;
/** Inclusive cap for optional `startingCredits` when a corporation is founded. */
export const MAX_STARTING_CREDITS = 10_000_000;

/** Credits per tonne the local exchange uses as the starting mid on every body. */
export const REFERENCE_PRICES: Record<Commodity, number> = {
  water_ice: 80,
  metal_ore: 60,
  rare_minerals: 200,
  organics: 90,
  helium_3: 500,
  propellant: 170,
  refined_metals: 200,
  life_support: 300,
  machinery_parts: 450,
  electronics: 700,
  biotech: 1200,
  luxury_goods: 2500,
};

/** Display name for market-maker orders. Not a corporation. */
export const LOCAL_EXCHANGE_NAME = "Local Exchange";
/** Ask is 1 + this fraction of the local mid. The scarcity bid starts at 1 - this fraction. */
export const EXCHANGE_SPREAD = 0.1;
/** Scarcity bid while the purse is at or below the mint cap. */
export const EXCHANGE_BID_FACTOR = 1 - EXCHANGE_SPREAD;
export const EXCHANGE_ASK_FACTOR = 1 + EXCHANGE_SPREAD;
/** Scarcity bid once the purse is at least twice the mint cap. */
export const EXCHANGE_RICH_BID_FACTOR = 1;
/** Share of the credits above the mint cap set aside for bids on goods already at target. */
export const EXCHANGE_SURPLUS_BID_SHARE = 0.5;
/** Price of those surplus bids. It stays below the scarcity bid. */
export const EXCHANGE_SURPLUS_BID_FACTOR = 0.85;
/** A surplus bid stops so local stock does not pass this multiple of target. */
export const EXCHANGE_SURPLUS_STOCK_CAP = 2;
/** targetMid stays inside this multiple of the reference price. */
export const EXCHANGE_CLAMP_MIN = 0.25;
export const EXCHANGE_CLAMP_MAX = 4;
/** Fraction of the gap between mid and targetMid closed once per sim day. */
export const EXCHANGE_DAILY_DRIFT = 0.15;
/**
 * Credits minted into a body's local exchange purse per effective worker per game-day.
 * Effective workers are WORKERS[kind] * condition on active facilities. Ship crews are not included.
 * City residents mint separately, at EXCHANGE_MINT_PER_RESIDENT_DAY, and share this cap.
 */
export const EXCHANGE_MINT_PER_WORKER_DAY = 15;
/**
 * Credits minted per game-day for one unit of city resident-capacity times condition.
 * The mint base is capacity * condition, not the rounded headcount. It shares the worker cap.
 */
export const EXCHANGE_MINT_PER_RESIDENT_DAY = 5;
/** Purse cap for that mint, in credits per unit of site cap. Fees and payroll can still pass it. */
export const EXCHANGE_MINT_PURSE_CAP_PER_SITE = 10_000;

/**
 * Worker and city-resident mint for one economy step. Zero when the body has no site cap,
 * both bases are empty, or the purse is already at mintPurseCapPerSite * siteCap.
 * residentMintBase is the sum of capacity * condition over active cities. The result is not rounded.
 * Non-mint inflows are not applied here.
 */
export function exchangeMintCredits(
  effectiveWorkers: number,
  days: number,
  purse: number,
  siteCap: number,
  residentMintBase = 0,
): number {
  if (!(siteCap > 0) || !(days > 0)) return 0;
  const workers = Math.max(0, effectiveWorkers);
  const residents = Math.max(0, residentMintBase);
  const wanted = (workers * EXCHANGE_MINT_PER_WORKER_DAY + residents * EXCHANGE_MINT_PER_RESIDENT_DAY) * days;
  if (!(wanted > 0)) return 0;
  const mintCap = EXCHANGE_MINT_PURSE_CAP_PER_SITE * siteCap;
  if (!(purse < mintCap)) return 0;
  return Math.min(wanted, mintCap - purse);
}
/** targetStock never falls below this, so a small site cap does not collapse the target. */
export const EXCHANGE_TARGET_FLOOR = 5;
/** Tonnes of target stock at site cap 10. Other caps scale by siteCap / 10. */
export const EXCHANGE_BASE_TARGET: Record<Commodity, number> = {
  water_ice: 100,
  metal_ore: 100,
  organics: 80,
  propellant: 100,
  refined_metals: 50,
  life_support: 50,
  machinery_parts: 50,
  rare_minerals: 20,
  helium_3: 15,
  electronics: 20,
  biotech: 15,
  luxury_goods: 8,
};

/**
 * Bodies whose local exchanges are stocked at seed and refilled by the import trickle.
 * Depot bodies are a separate list. Every other body starts at 0 and is not refilled.
 */
export const EXCHANGE_OPENING_BODIES = ["earth", "mars", "moon"] as const;
/** Opening stock and the import trickle skip these commodities. */
export const EXCHANGE_OPENING_EXCLUDED = ["luxury_goods"] as const;
/**
 * Bodies that stock and trickle only EXCHANGE_DEPOT_COMMODITIES.
 * Earth-Moon L5 is the cislunar transit hub: it has no deposits, so ships buy the basics here.
 */
export const EXCHANGE_DEPOT_BODIES = ["earth_l5"] as const;
/** Commodities a depot seeds at targetStock and trickles while listed stock is under half of target. */
export const EXCHANGE_DEPOT_COMMODITIES = ["propellant", "life_support", "machinery_parts"] as const;
/**
 * Fraction of live targetStock added once per sim day while stock listed for sale
 * is below EXCHANGE_IMPORT_LINE of that target. Listed stock is the exchange's own
 * pile plus open corporation sell orders. The tonnes are off-world imports. The purse is not paid.
 */
export const EXCHANGE_IMPORT_FRACTION = 0.01;
/** Depot trickle. Same listed-stock line as the opening-body import, twice the fraction. About 1.7 t/day of propellant at an L5 target near 83 t. */
export const EXCHANGE_IMPORT_FRACTION_DEPOT = 0.02;
/** Import runs only while listed stock is under this fraction of targetStock. */
export const EXCHANGE_IMPORT_LINE = 0.5;

export function isOpeningExchangeBody(bodyId: string): boolean {
  return (EXCHANGE_OPENING_BODIES as readonly string[]).includes(bodyId);
}

/** True when this body is a depot. Flight quotes can report the same flag. */
export function isDepotBody(bodyId: string): boolean {
  return (EXCHANGE_DEPOT_BODIES as readonly string[]).includes(bodyId);
}

export function isDepotCommodity(commodity: string): boolean {
  return (EXCHANGE_DEPOT_COMMODITIES as readonly string[]).includes(commodity);
}

/** True for commodities that receive opening stock and the import trickle. */
export function exchangeStocksCommodity(commodity: string): boolean {
  return !(EXCHANGE_OPENING_EXCLUDED as readonly string[]).includes(commodity);
}

export function exchangeBodyIds(): string[] {
  return Object.keys(SITE_CAPS)
    .filter((id) => (SITE_CAPS[id]?.sites ?? 0) > 0)
    .sort();
}

/**
 * Tonnes the scarcity curve aims at.
 * The floor is applied to the site-cap base, then taste and the event's target multiplier scale that result.
 * Taste 1 and no event leave the historical target unchanged.
 */
export function exchangeTargetStock(siteCap: number, commodity: Commodity, taste = 1, eventTarget = 1): number {
  const base = Math.max(EXCHANGE_TARGET_FLOOR, EXCHANGE_BASE_TARGET[commodity] * (siteCap / 10));
  const personality = taste > 0 ? taste : 1;
  const event = eventTarget > 0 ? eventTarget : 1;
  return base * personality * event;
}

/** Smooth scarcity curve. localStock below 1 is treated as 1 so an empty body does not divide by zero. */
export function exchangeTargetMid(reference: number, targetStock: number, localStock: number): number {
  const ratio = Math.sqrt(targetStock / Math.max(localStock, 1));
  const clamped = Math.min(EXCHANGE_CLAMP_MAX, Math.max(EXCHANGE_CLAMP_MIN, ratio));
  return clamped * reference;
}

/** Mint cap for one body: mintPurseCapPerSite times its site cap. Zero when the body has no sites. */
export function exchangePurseCap(siteCap: number): number {
  if (!(siteCap > 0)) return 0;
  return EXCHANGE_MINT_PURSE_CAP_PER_SITE * siteCap;
}

/**
 * Scarcity bid factor for one purse.
 * At or below the mint cap it is EXCHANGE_BID_FACTOR.
 * It rises linearly to EXCHANGE_RICH_BID_FACTOR as the excess goes from 0 to 1 times the cap.
 */
export function exchangeWealthBidFactor(purseCredits: number, siteCap: number): number {
  const purseCap = exchangePurseCap(siteCap);
  if (!(purseCap > 0)) return EXCHANGE_BID_FACTOR;
  const excess = Math.max(0, purseCredits - purseCap);
  const span = Math.min(1, Math.max(0, excess / purseCap));
  return EXCHANGE_BID_FACTOR + (EXCHANGE_RICH_BID_FACTOR - EXCHANGE_BID_FACTOR) * span;
}

export function exchangeBidPrice(mid: number, factor = EXCHANGE_BID_FACTOR): number {
  return mid * factor;
}

export function exchangeSurplusBidPrice(mid: number): number {
  return mid * EXCHANGE_SURPLUS_BID_FACTOR;
}

export function exchangeAskPrice(mid: number): number {
  return mid * EXCHANGE_ASK_FACTOR;
}

export function driftExchangeMid(mid: number, target: number): number {
  return mid + EXCHANGE_DAILY_DRIFT * (target - mid);
}

/**
 * Fraction of an exchange's own stock destroyed once per sim day, before taste and events.
 * Credits are not moved. This is the unnamed local population, not a corporation and not the purse mint.
 * At taste 1 and no event the half-life is about 70 days. A shortage doubles consumption and cuts that to about 35 days.
 */
export const EXCHANGE_CONSUME_FRACTION = 0.01;
/** Tonnes added to that daily draw so a pile smaller than the fraction still clears. Never consumes more than the stock. */
export const EXCHANGE_CONSUME_FLOOR = 0.1;
/** Half-width of the multiplicative jitter applied to each mid after the daily drift, before the reference clamp. */
export const EXCHANGE_DAILY_NOISE = 0.03;
/** Inclusive lower end of a body's log-uniform taste. Taste 1 leaves the base target and the base consumption unchanged. */
export const EXCHANGE_TASTE_MIN = 0.6;
/** Exclusive upper end of a body's log-uniform taste. Rolls land in [tasteMin, tasteMax). */
export const EXCHANGE_TASTE_MAX = 1.6;
/** Chance per sim day that an idle body starts one demand event. Checked only while that body has no active event. */
export const EXCHANGE_EVENT_DAILY_CHANCE = 1 / 60;
export const EXCHANGE_EVENT_MIN_DAYS = 25;
export const EXCHANGE_EVENT_MAX_DAYS = 35;
/** Shortage multiplies that commodity's consumption and its target stock for the event's duration. */
export const EXCHANGE_SHORTAGE_CONSUMPTION = 2;
export const EXCHANGE_SHORTAGE_TARGET = 1.5;
/** Glut multiplies that commodity's consumption and its target stock for the event's duration. */
export const EXCHANGE_GLUT_CONSUMPTION = 0.25;
export const EXCHANGE_GLUT_TARGET = 0.6;

export type DemandKind = "shortage" | "glut";

/** Mulberry32. `state` is a uint32. `next` returns a float in [0, 1). A seed of 0 is remixed so the stream still moves. */
export class SeededRng {
  state: number;

  constructor(seed: number) {
    const mixed = (Math.imul(seed >>> 0, 0x6d2b79f5) + 1) >>> 0;
    this.state = mixed === 0 ? 0x6d2b79f5 : mixed;
  }

  static fromState(state: number): SeededRng {
    const rng = new SeededRng(1);
    const next = state >>> 0;
    rng.state = next === 0 ? 0x6d2b79f5 : next;
    return rng;
  }

  next(): number {
    let t = (this.state = (this.state + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
}

/** Log-uniform taste in [EXCHANGE_TASTE_MIN, EXCHANGE_TASTE_MAX). `unit` is in [0, 1). Rounded to 6 decimals so a stored row matches a replay. */
export function rollCommodityTaste(unit: number): number {
  const u = Math.min(1, Math.max(0, unit));
  const lo = Math.log(EXCHANGE_TASTE_MIN);
  const hi = Math.log(EXCHANGE_TASTE_MAX);
  return Math.round(Math.exp(lo + u * (hi - lo)) * 1e6) / 1e6;
}

export function demandEventMultipliers(kind: DemandKind | null): { consumption: number; target: number } {
  if (kind === "shortage") return { consumption: EXCHANGE_SHORTAGE_CONSUMPTION, target: EXCHANGE_SHORTAGE_TARGET };
  if (kind === "glut") return { consumption: EXCHANGE_GLUT_CONSUMPTION, target: EXCHANGE_GLUT_TARGET };
  return { consumption: 1, target: 1 };
}

/**
 * Tonnes destroyed from one commodity pile on one sim day.
 * `stock * consumeFraction * taste * eventConsumption + consumeFloor`, capped at the stock.
 * A non-positive stock destroys nothing, so the floor does not invent tonnes.
 */
export function exchangeDailyConsumption(stock: number, taste: number, eventConsumption = 1): number {
  if (!(stock > 0)) return 0;
  const personality = taste > 0 ? taste : 1;
  const event = eventConsumption > 0 ? eventConsumption : 1;
  const wanted = stock * EXCHANGE_CONSUME_FRACTION * personality * event + EXCHANGE_CONSUME_FLOOR;
  return Math.min(stock, wanted);
}

/** Multiplicative factor in [1 - dailyNoise, 1 + dailyNoise). `unit` is in [0, 1). */
export function exchangeNoiseFactor(unit: number): number {
  const u = Math.min(1, Math.max(0, unit));
  return 1 + (u * 2 - 1) * EXCHANGE_DAILY_NOISE;
}

export function clampExchangeMid(reference: number, mid: number): number {
  return Math.min(reference * EXCHANGE_CLAMP_MAX, Math.max(reference * EXCHANGE_CLAMP_MIN, mid));
}
export const GRACE_S = 5 * 86400;
/**
 * Speed of a brand-new universe. A clock row already stored in the database
 * is loaded as-is, so an existing world keeps the speed it was saved with.
 */
export const DEFAULT_SPEED = 240;
/** Open offers expire this many sim-seconds after they are sent, unless the sender sets expiresAt. */
export const DEFAULT_OFFER_TTL_S = 5 * 86400;
/**
 * Upper bound on an offer's lifetime, measured from the sim time it is sent.
 * Two Julian years, so an offer can outlast an interplanetary transfer.
 */
export const MAX_OFFER_TTL_S = 2 * 365.25 * 86400;
/** Both parties are told once when an open offer is this close to expiring. */
export const OFFER_EXPIRING_SOON_S = 86400;
/**
 * Days added to ceil(tripDays) before a freight deadline is legal.
 * The two months cover buying, loading, refueling, and waiting for a launch.
 */
export const CONTRACT_DEADLINE_BUFFER_DAYS = 60;
/** How many days past the minimum deadline a freight poster may set. */
export const CONTRACT_DEADLINE_MAX_EXTRA_DAYS = 365;

/** Inclusive deadline window for a transfer of `tripDays`, using the slowest standard route. */
export function contractDeadlineBounds(tripDays: number): { minDeadlineDays: number; maxDeadlineDays: number } {
  const minDeadlineDays = Math.ceil(tripDays) + CONTRACT_DEADLINE_BUFFER_DAYS;
  return { minDeadlineDays, maxDeadlineDays: minDeadlineDays + CONTRACT_DEADLINE_MAX_EXTRA_DAYS };
}

/** Rejection text. The "about" figure is ceil(tripDays), which is what the window is built from. */
export function contractDeadlineMessage(fromName: string, toName: string, tripDays: number): string {
  const { minDeadlineDays, maxDeadlineDays } = contractDeadlineBounds(tripDays);
  const about = Math.ceil(tripDays);
  return `${fromName}→${toName} is about ${about} days by the slowest route; deadlineDays must be ${minDeadlineDays}–${maxDeadlineDays}.`;
}
/** Facility condition never falls below this. Output scales with condition. */
export const CONDITION_FLOOR = 0.25;
/**
 * Maintenance gate at which decay stops and recovery starts.
 * Below this, condition decays by CONDITION_DROP_PER_DAY * (1 - gate) and does not recover.
 * At this value condition holds. At 1, recovery is the full daily rate.
 * Cities use this same gate: life support and routine machinery parts.
 * Biotech and electronics do not move city condition.
 */
export const CONDITION_REPAIR_THRESHOLD = 0.5;
/**
 * Condition lost per game-day when maintenance fulfillment is 0.
 * Maintenance fulfillment is the minimum of life_support and routine machinery_parts fulfillment.
 * Below CONDITION_REPAIR_THRESHOLD the loss is scaled by (1 - fulfillment). At or above it there is no decay.
 */
export const CONDITION_DROP_PER_DAY = 0.1;
/**
 * Condition recovered per game-day when maintenance fulfillment is 1 and the extra repair draw is fully met.
 * Between CONDITION_REPAIR_THRESHOLD and 1 the rate is this times (fulfillment - threshold) / (1 - threshold),
 * then times the fraction of the repair draw that landed. The city luxury bonus multiplies this rate.
 */
export const CONDITION_RECOVER_PER_DAY = 0.02;
/**
 * Extra machinery_parts one active facility draws per game-day while it is below condition 1
 * and maintenance fulfillment is 1. The draw scales by maintenanceRepairPace.
 * A facility already at 1 draws none. At the repair threshold the draw is 0.
 */
export const FACILITY_REPAIR_PARTS_PER_DAY = 0.2;
/**
 * Starting condition of facilities placed for the three legacy corporations.
 * A facility built later starts at 1.
 */
export const LEGACY_FACILITY_CONDITION: Record<string, number> = {
  "Terra Directorate": 0.45,
  "Luna Compact": 0.5,
  "Mars Authority": 0.5,
};

/** Tonnes of life support one person consumes per game-day. */
export const LIFE_PER_PERSON_DAY = 0.002;
/** Tonnes of electronics one worker or crew member consumes per game-day. City residents use ELECTRONICS_PER_RESIDENT_DAY. */
export const ELEC_PER_PERSON_DAY = 0.00008;
/** Tonnes of electronics one city resident consumes per game-day. Workers and crews keep ELEC_PER_PERSON_DAY. */
export const ELECTRONICS_PER_RESIDENT_DAY = 0.0001;
/** Tonnes of biotech one person consumes per game-day. Not drawn by ships in transit. */
export const BIOTECH_PER_PERSON_DAY = 0.00004;
/**
 * Tonnes of luxury_goods one effective city resident consumes per game-day.
 * Drawn from the owner's stock on that body. A shortage does not lower condition.
 */
export const LUXURY_PER_RESIDENT_DAY = 0.0002;
/**
 * Extra fraction of CONDITION_RECOVER_PER_DAY a repairing city gains at luxury fulfillment 1.
 * The rate is CONDITION_RECOVER_PER_DAY * (1 + this * fulfillment). Fulfillment 0 leaves it unchanged.
 */
export const LUXURY_RECOVERY_BONUS = 0.5;
/**
 * Extra fraction of the resident mint at luxury fulfillment 1.
 * The resident portion is multiplied by (1 + this * fulfillment) and still shares the purse cap.
 */
export const LUXURY_MINT_BONUS = 0.25;

function clampUnit(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.min(1, value);
}

/**
 * Fraction of the full repair rate at this maintenance gate, in [0, 1].
 * 0 below CONDITION_REPAIR_THRESHOLD and at the threshold. 1 at full maintenance.
 * Linear in between: (gate - threshold) / (1 - threshold).
 * A gate within 1e-6 of 1 counts as full, so a fulfillment ratio that only
 * missed full because of tons() rounding repairs at today's full rate.
 * The same fraction scales the repair-parts draw.
 */
export function maintenanceRepairPace(gate: number): number {
  if (!Number.isFinite(gate)) return 0;
  const clamped = Math.min(1, Math.max(0, gate));
  if (clamped >= 1 - 1e-6) return 1;
  if (clamped < CONDITION_REPAIR_THRESHOLD) return 0;
  return (clamped - CONDITION_REPAIR_THRESHOLD) / (1 - CONDITION_REPAIR_THRESHOLD);
}

/** Luxury drawn divided by luxury need, in [0, 1]. A need of 0 is fulfillment 0, so the bonuses stay off. */
export function luxuryFulfillment(drawn: number, need: number): number {
  if (!(need > 0) || !(drawn > 0)) return 0;
  return clampUnit(drawn / need);
}

/** Condition a repairing city recovers per game-day, before the repair-parts fraction. */
export function cityRecoveryPerDay(fulfillment: number): number {
  return CONDITION_RECOVER_PER_DAY * (1 + LUXURY_RECOVERY_BONUS * clampUnit(fulfillment));
}

/** Scale on one city's resident mint base from luxury fulfillment, applied after city amenity. Fulfillment 0 is 1. */
export function residentMintScale(fulfillment: number): number {
  return 1 + LUXURY_MINT_BONUS * clampUnit(fulfillment);
}

/**
 * Floor of the city amenity scale. Amenity 0 leaves this fraction of the resident mint.
 * Amenity 1 leaves the mint base unchanged: amenityMin + (1 - amenityMin) * 1 = 1.
 */
export const CITY_AMENITY_MIN = 0.25;

/**
 * Scale on a city's resident mint base from city amenity, before the luxury bonus.
 * cityAmenity is min(biotech fulfillment, electronics fulfillment), in [0, 1].
 * The scale is CITY_AMENITY_MIN + (1 - CITY_AMENITY_MIN) * cityAmenity.
 */
export function cityAmenityScale(amenity: number): number {
  return CITY_AMENITY_MIN + (1 - CITY_AMENITY_MIN) * clampUnit(amenity);
}

/**
 * Credits a city pays its owner per effective resident per game-day, before amenity and the purse scale.
 * The amenity factor is cityAmenityScale: CITY_AMENITY_MIN + (1 - CITY_AMENITY_MIN) * amenity.
 */
export const CITY_TAX_PER_RESIDENT_DAY = 2;

/**
 * Fraction of the body's mint cap. At or above this purse level, city tax is paid in full.
 * Below it, the tax scales in a straight line to 0 at an empty purse.
 */
export const CITY_TAX_PURSE_FLOOR = 0.25;

/**
 * Fraction of the nominal city tax the purse funds.
 * 1 at or above CITY_TAX_PURSE_FLOOR times the mint cap. 0 when the purse or the cap is empty.
 * A purse at 10% of the cap scales the tax to 0.10 / CITY_TAX_PURSE_FLOOR.
 */
export function cityTaxPurseScale(purseCredits: number, mintCap: number): number {
  if (!(mintCap > 0)) return 0;
  const purse = Math.max(0, purseCredits);
  if (!(purse > 0)) return 0;
  const floor = CITY_TAX_PURSE_FLOOR * mintCap;
  if (!(floor > 0)) return 0;
  if (purse >= floor) return 1;
  return purse / floor;
}

/**
 * City tax per game-day before the purse scale.
 * Residents times CITY_TAX_PER_RESIDENT_DAY times cityAmenityScale(amenity).
 * Amenity 0 leaves CITY_AMENITY_MIN of the full rate. Amenity 1 leaves the full rate.
 */
export function cityTaxPerDay(residents: number, amenity: number): number {
  const head = Math.max(0, residents);
  if (!(head > 0)) return 0;
  return CITY_TAX_PER_RESIDENT_DAY * head * cityAmenityScale(amenity);
}

/** Residents a city houses at condition 1. Effective residents are round(capacity * condition). */
export const CITY_RESIDENT_CAPACITY = 1000;
/**
 * Fraction of payroll waived for facility workers covered by same-corp city residents on the same body.
 * Covered workers are min(local facility workers, effective residents). Crews pay the full rate.
 * Residents are not billed. Half pay: a covered worker is billed at 1 - this fraction.
 */
export const LABOR_POOL_PAYROLL_RELIEF = 0.5;

/** Effective residents of one city. Capacity times condition, rounded to an integer. Inactive cities are not passed in. */
export function cityResidentCount(capacity: number, condition: number): number {
  if (!(capacity > 0) || !(condition > 0)) return 0;
  return Math.round(capacity * condition);
}

/** Facility workers whose payroll a city's residents cover on that body. */
export function laborPoolCoveredWorkers(facilityWorkers: number, residents: number): number {
  return Math.min(Math.max(0, facilityWorkers), Math.max(0, residents));
}

/**
 * Headcount a payroll bill uses. `people` is facility workers and crews, not residents.
 * Covered local workers are billed at (1 - LABOR_POOL_PAYROLL_RELIEF) by subtracting that fraction
 * from the headcount. Residents stay on the census and are not part of this bill.
 */
export function payrollBillPeople(people: number, facilityWorkers: number, residents: number): number {
  const waived = laborPoolCoveredWorkers(facilityWorkers, residents) * LABOR_POOL_PAYROLL_RELIEF;
  return Math.max(0, people - waived);
}

/**
 * Facility output lost when electronics fulfillment is 0.
 * The cut scales with (1 - fulfillment). It does not change condition.
 */
export const ELEC_OUTPUT_PENALTY = 0.1;
/** Facility output lost when biotech fulfillment is 0. Same shape as the electronics penalty. */
export const BIOTECH_OUTPUT_PENALTY = 0.05;
export const OUTPUT_EFFICIENCY_MIN = 0.85;
export const OUTPUT_EFFICIENCY_MAX = 1;
/**
 * Lowest combined condition × population-efficiency factor for mine and transform output.
 * Richness, inputs, and storage still apply outside this. A factor above 1 is kept.
 * Distinct from CONDITION_FLOOR. The city resident mint does not use it.
 */
export const OUTPUT_FLOOR = 0.25;
/** Credits per person per game-day before the population scale. */
export const BASE_PAYROLL_PER_PERSON_DAY = 2;
/** Population at which the per-person rate has doubled. */
export const PAYROLL_SCALE_POP = 5000;
/**
 * Cities placed for the three legacy corporations, at that corporation's legacy facility condition.
 * A corporation founded later starts with none. Effective residents are round(capacity * condition).
 */
export const SEEDED_CITIES: ReadonlyArray<{ corp: string; bodyId: string; name: string }> = [
  { corp: "Terra Directorate", bodyId: "earth", name: "Quito Hab" },
  { corp: "Terra Directorate", bodyId: "earth", name: "Kourou Commons" },
  { corp: "Terra Directorate", bodyId: "earth", name: "Amazon Wards" },
  { corp: "Terra Directorate", bodyId: "earth", name: "Escondida Barracks" },
  { corp: "Terra Directorate", bodyId: "earth", name: "Cayenne Hab" },
  { corp: "Terra Directorate", bodyId: "earth", name: "Baikonur Wards" },
  { corp: "Luna Compact", bodyId: "moon", name: "Shackleton Hab" },
  { corp: "Mars Authority", bodyId: "mars", name: "Hellas Domes" },
  { corp: "Mars Authority", bodyId: "mars", name: "Valles Wards" },
];

/**
 * Home-body plants that close a production gap without a wipe.
 * Earth stays at 18 sites and is filled. Mars (13) and the Moon (12) each keep one open bay.
 * Condition is that corporation's legacy facility condition.
 * Earth still has no rare-mineral mine, and the Moon still has no organics extractor.
 */
export const SEEDED_HOME_PLANTS: ReadonlyArray<{
  corp: string;
  bodyId: string;
  kind: string;
  name: string;
  capacity: number;
}> = [
  { corp: "Mars Authority", bodyId: "mars", kind: "extractor_organics", name: "Valles Biomass", capacity: 8 },
  { corp: "Luna Compact", bodyId: "moon", kind: "factory_parts", name: "Shackleton Machine Works", capacity: 4 },
  { corp: "Terra Directorate", bodyId: "earth", kind: "factory_luxury", name: "Quito Atelier", capacity: 1.2 },
];

/** Stored persona length after trimming. Empty is allowed and means no persona. */
export const BACKSTORY_MAX = 2000;

/**
 * Persona text for the three legacy corporations. A corporation founded later
 * starts with an empty backstory unless the founder sends one.
 */
export const LEGACY_BACKSTORIES: Readonly<Record<string, string>> = {
  "Terra Directorate":
    "Terra Directorate is the corporate receiver of Old Earth—the bloated, prestigious conglomerate that absorbed the last sovereign ministries after the nation-states went insolvent. It still sits on deep cash reserves, Kourou Yard, and Earth's biosphere (`organics`), but its metal pits are picked over, its plants are aging, and about 2,700 residents in six worn cities burn through payroll, `life_support`, and `biotech` every single day. It plays like an imperious but quietly desperate old-money titan: it protects its cash runway, sells off dead-weight assets (like mothballed orbital drydocks) before upkeep bleeds it dry, imports cheap off-world ore and water, and leverages its high-tech factories (`machinery_parts`, `electronics`, `biotech`) and Earth's market gravity to keep upstarts paying tribute.",
  "Luna Compact":
    "Luna Compact is a tight-lipped cis-lunar cartel of vault-keepers, fuel brokers, and regolith barons who privatized the Moon while Earth was arguing over treaties. Its home body is packed with worn plants: a greenhouse, a small electronics line, and a biotech lab that imports `organics`, plus the propellant works and the Moon's scarce `rare_minerals` and `helium_3`. It has no interest in grand ideology—only spreads and storage rents at Shackleton Vault. It plays like a ruthless Swiss bank in vacuum: it stays lean on cash, never overextends on speculative deep-space vanity runs, corners cis-lunar fuel and warehousing, buys `life_support` when the greenhouse falls short, and treats every newcomer as either a paying tenant or a distressed asset waiting to be bought at a discount.",
  "Mars Authority":
    "Mars Authority is the syndicalist-corporate frontier machine that turned the red planet's domes, ice mines, and Mariner Yard into the gateway to the Belt. Its infrastructure is dusty and worn and the 1,000 residents in its two cities keep its greenhouses running near capacity, but it has cheap `water_ice`, `propellant`, and a fierce chip on its shoulder about Earth's old-world decay. It plays like an ambitious industrial pioneer: it repairs and expands its Martian base fast, undercuts Terra on `life_support` and cis-Martian shipping, pushes early claims into the Near-Earth Asteroids and Main Belt (`Ceres`, `Vesta`, `Psyche`) before the inner-system bankers lock them up, and backs bold long-haul expansion whenever its fuel margins allow.",
};

/**
 * Second-person personas written by the first backstory seed. Startup replaces
 * these exact strings and leaves a cleared or rewritten persona alone.
 */
export const RETIRED_LEGACY_BACKSTORIES: Readonly<Record<string, string>> = {
  "Terra Directorate":
    "You are the corporate receiver of Old Earth—the bloated, prestigious conglomerate that absorbed the last sovereign ministries after the nation-states went insolvent. You still sit on deep cash reserves, Kourou Yard, and Earth's biosphere (`organics`), but your metal pits are picked over, your plants are aging, and thousands of inherited residents burn through payroll, `life_support`, and `biotech` every single day. Play like an imperious but quietly desperate old-money titan: protect your cash runway, sell off dead-weight assets (like mothballed orbital drydocks) before upkeep bleeds you dry, import cheap off-world ore and water, and leverage your high-tech factories (`machinery_parts`, `electronics`, `biotech`) and Earth's market gravity to keep upstarts paying tribute.",
  "Luna Compact":
    "You are a tight-lipped cis-lunar cartel of vault-keepers, fuel brokers, and regolith barons who privatized the Moon while Earth was arguing over treaties. You have no `life_support` plants of your own and no interest in grand ideology—only spreads, storage rents at Shackleton Vault, propellant monopolies, and the Moon's scarce `rare_minerals` and `helium_3`. Play like a ruthless Swiss bank in vacuum: stay lean, never overextend on speculative deep-space vanity runs, corner cis-lunar fuel and warehousing, buy `life_support` cheaply from whoever is desperate for cash, and treat every newcomer as either a paying tenant or a distressed asset waiting to be bought at a discount.",
  "Mars Authority":
    "You are the syndicalist-corporate frontier machine that turned the red planet's domes, ice mines, and Mariner Yard into the gateway to the Belt. Your infrastructure is dusty and worn and your 1,800 residents keep your greenhouses running near capacity, but you have cheap `water_ice`, `propellant`, and a fierce chip on your shoulder about Earth's old-world decay. Play like an ambitious industrial pioneer: repair and expand your Martian base fast, undercut Terra on `life_support` and cis-Martian shipping, push early claims into the Near-Earth Asteroids and Main Belt (`Ceres`, `Vesta`, `Psyche`) before the inner-system bankers lock them up, and back bold long-haul expansion whenever your fuel margins allow.",
};

/** Output multiplier from electronics and biotech fulfillment. Clamped to 0.85–1. Combined with condition in outputFactor. */
export function outputEfficiency(electronicsFulfillment: number, biotechFulfillment: number): number {
  const electronics = Math.min(1, Math.max(0, electronicsFulfillment));
  const biotech = Math.min(1, Math.max(0, biotechFulfillment));
  const raw = 1 - ELEC_OUTPUT_PENALTY * (1 - electronics) - BIOTECH_OUTPUT_PENALTY * (1 - biotech);
  return Math.min(OUTPUT_EFFICIENCY_MAX, Math.max(OUTPUT_EFFICIENCY_MIN, raw));
}

/** condition × efficiency, not below OUTPUT_FLOOR. Does not cap a factor above 1. */
export function outputFactor(condition: number, efficiency: number): number {
  return Math.max(OUTPUT_FLOOR, condition * efficiency);
}

/**
 * Credits per person per game-day. The argument is facility-worker headcount.
 * Residents and crews do not change the rate. Crews are still billed at it.
 * The worker bill scales super-linearly.
 */
export function payrollPerPersonDay(totalPopulation: number): number {
  const population = Math.max(0, totalPopulation);
  return BASE_PAYROLL_PER_PERSON_DAY * (1 + population / PAYROLL_SCALE_POP);
}

/** Machinery-parts upkeep per facility per game-day, scaled by condition later. */
export const PARTS_PER_FACILITY_DAY = 0.04;
/** Routine machinery-parts upkeep per in-transit ship per game-day, drawn from the hold. */
export const PARTS_PER_SHIP_DAY = 0.02;
/**
 * Machinery parts one docked or orbiting ship draws per game-day, before facilities and cities.
 * Taken from the ship's hold first, then the owner's storage at that body.
 */
export const SHIP_DOCKED_PARTS_PER_DAY = 0.02;
/** Ship condition never falls below this. A worn hull can still depart. */
export const SHIP_CONDITION_FLOOR = 0.25;
/**
 * Isp retained at condition 0.
 * The factor is this plus (1 - this) times condition: 1 at a fresh hull, 0.925 at 0.5, 0.8875 at the floor.
 */
export const SHIP_ISP_CONDITION_BASE = 0.85;
/**
 * Acceleration and coast rate retained at condition 0.
 * The factor is this plus (1 - this) times condition: 1 at a fresh hull, 0.9 at 0.5, 0.85 at the floor.
 */
export const SHIP_ACCEL_CONDITION_BASE = 0.8;
/**
 * Condition lost per game-day when ship upkeep fulfillment is 0.
 * An orbiting ship's fulfillment is the minimum of its own life_support draw and its docked machinery_parts draw.
 * Below CONDITION_REPAIR_THRESHOLD that loss is scaled by (1 - fulfillment). At or above it there is no decay.
 * In transit the same daily rate scales the unmet fraction of the hold's life_support and routine machinery_parts,
 * and that leg does not use the repair threshold.
 * An unsupplied docked hull goes from 1 to the floor in 150 days.
 */
export const SHIP_CONDITION_DROP_PER_DAY = 0.005;
/** Natural mechanical wear per game-day while a ship is in transit, before spare parts offset it. */
export const SHIP_TRANSIT_WEAR_PER_DAY = 0.001;
/**
 * Condition recovered per game-day at a port when upkeep fulfillment is 1 and the repair draw is fully met.
 * Between CONDITION_REPAIR_THRESHOLD and 1 the rate is this times maintenanceRepairPace.
 * An active shipyard on that body, any owner, doubles this rate. The pace scales the doubled rate too.
 */
export const SHIP_RECOVER_PER_DAY = 0.05;
/**
 * Tonnes of machinery_parts that cancel 1.0 of transit wear or restore 1.0 of condition in port.
 * Port draws and the in-transit hold draw both use this rate. The shipyard factor does not change it:
 * a yard doubles the daily recovery and the daily parts draw together.
 */
export const SHIP_REPAIR_PARTS_PER_CONDITION = 1.5;
/**
 * Extra machinery_parts one orbiting ship draws per game-day while it is below condition 1
 * and upkeep fulfillment is 1. The draw scales by maintenanceRepairPace.
 * A ship already at 1 draws none. At the repair threshold the draw is 0.
 * An active shipyard on that body doubles the draw, matching the doubled recovery rate.
 * SHIP_REPAIR_PARTS_PER_CONDITION * SHIP_RECOVER_PER_DAY, so 1.5 t restores 1.0 condition.
 */
export const SHIP_REPAIR_PARTS_PER_DAY = SHIP_REPAIR_PARTS_PER_CONDITION * SHIP_RECOVER_PER_DAY;
/** Active shipyard on the body's port: recovery and repair-parts draw both multiply by this. */
export const SHIPYARD_REPAIR_FACTOR = 2;
/**
 * Starting condition of ships placed for the three legacy corporations.
 * A ship built later starts at 1.
 */
export const LEGACY_SHIP_CONDITION: Record<string, number> = {
  "Terra Directorate": 0.5,
  "Luna Compact": 0.55,
  "Mars Authority": 0.55,
};

/**
 * Short-hop hulls placed with the legacy fleet.
 * Each is a hopper with a full tank, not listed for sale, at that corporation's legacy ship condition.
 * Mars Authority is absent: it has no short-hop neighbor.
 */
export const SEEDED_HOPPERS: ReadonlyArray<{ corp: string; bodyId: string; name: string }> = [
  { corp: "Terra Directorate", bodyId: "earth", name: "Kourou Hopper" },
  { corp: "Luna Compact", bodyId: "moon", name: "Shackleton Hopper" },
];

/** Condition clamped to the ship floor and to 1. */
export function clampShipCondition(condition: number): number {
  if (!Number.isFinite(condition)) return SHIP_CONDITION_FLOOR;
  return Math.min(1, Math.max(SHIP_CONDITION_FLOOR, condition));
}

/** 1 at condition 1, 0.925 at 0.5, 0.8875 at the floor. */
export function ispConditionFactor(condition: number): number {
  const c = clampShipCondition(condition);
  return SHIP_ISP_CONDITION_BASE + (1 - SHIP_ISP_CONDITION_BASE) * c;
}

/** 1 at condition 1, 0.9 at 0.5, 0.85 at the floor. */
export function accelConditionFactor(condition: number): number {
  const c = clampShipCondition(condition);
  return SHIP_ACCEL_CONDITION_BASE + (1 - SHIP_ACCEL_CONDITION_BASE) * c;
}

/** Nameplate Isp scaled by condition. Fuel burns use this. */
export function effectiveIsp(isp: number, condition: number): number {
  return isp * ispConditionFactor(condition);
}

/** Class acceleration scaled by condition. Transit time uses this against the class rating. */
export function effectiveAccel(accel: number, condition: number): number {
  return accel * accelConditionFactor(condition);
}

/**
 * Fraction of the fresh-ship coast speed. 1 at condition 1.
 * Time of flight is the Lambert coast divided by this rate.
 */
export function shipCoastRate(condition: number): number {
  return accelConditionFactor(condition);
}

export interface TransitArrivalProjection {
  /** Condition at the end of the coast if spare machinery_parts offset transit wear. */
  withParts: number;
  /** The same coast with no wear offset. Routine shortfalls still apply. */
  withoutParts: number;
}

/**
 * Project hull condition after `days` in transit.
 *
 * Spare machinery_parts are tonnes above the routine machinery_parts the coast still needs.
 * `withParts` spends that spare at SHIP_REPAIR_PARTS_PER_CONDITION per 1.0 of transit wear,
 * and only while routine life_support and machinery_parts both last. `withoutParts` leaves
 * the wear in place. Neither figure rises above the starting condition, which is the
 * departure value when the projection is made at launch. A stretch where life_support or
 * routine machinery_parts runs out takes the upkeep drop for that stretch.
 */
export function projectTransitArrival(input: {
  condition: number;
  days: number;
  crew: number;
  lifeSupportTons: number;
  machineryPartsTons: number;
}): TransitArrivalProjection {
  const start = clampShipCondition(input.condition);
  const days = input.days > 0 && Number.isFinite(input.days) ? input.days : 0;
  if (!(days > 0)) return { withParts: start, withoutParts: start };
  const lifeRate = Math.max(0, input.crew) * LIFE_PER_PERSON_DAY;
  const lifeTons = Math.max(0, input.lifeSupportTons);
  const lifeDays = lifeRate > 0 ? lifeTons / lifeRate : Number.POSITIVE_INFINITY;
  const parts = Math.max(0, input.machineryPartsTons);
  const routineNeed = PARTS_PER_SHIP_DAY * days;
  const spare = Math.max(0, parts - routineNeed);
  const routineDays = PARTS_PER_SHIP_DAY > 0 ? parts / PARTS_PER_SHIP_DAY : Number.POSITIVE_INFINITY;
  const metDays = Math.min(days, lifeDays, routineDays);
  const repairPerDay = SHIP_TRANSIT_WEAR_PER_DAY * SHIP_REPAIR_PARTS_PER_CONDITION;
  const repairDays = repairPerDay > 0 ? Math.min(metDays, spare / repairPerDay) : 0;
  const drop = SHIP_CONDITION_DROP_PER_DAY * (days - metDays);
  const finish = (wearDays: number) =>
    Math.min(start, Math.max(SHIP_CONDITION_FLOOR, start - SHIP_TRANSIT_WEAR_PER_DAY * wearDays - drop));
  return {
    withParts: finish(days - repairDays),
    withoutParts: finish(days),
  };
}

export const WORKERS: Record<string, number> = {
  mine_water: 36,
  mine_metal: 40,
  mine_rare: 28,
  extractor_organics: 30,
  harvester_helium_3: 32,
  refinery_propellant: 24,
  refinery_metals: 30,
  factory_life_support: 40,
  factory_parts: 44,
  factory_electronics: 48,
  factory_biotech: 46,
  factory_luxury: 40,
  shipyard: 70,
  /** Operating staff. Residents are the population and are not workers, so a city adds none. */
  city: 0,
};

/** Richness multiplies mine capacity. Missing or 0 means the deposit is not there. */
export const DEPOSITS: Record<string, Partial<Record<Commodity, number>>> = {
  mercury: { metal_ore: 0.8, rare_minerals: 0.35 },
  venus: { metal_ore: 0.25, organics: 0.7 },
  earth: { metal_ore: 0.2, water_ice: 0.15, organics: 0.9 },
  moon: { metal_ore: 0.45, rare_minerals: 0.3, water_ice: 0.2, helium_3: 0.15 },
  mars: { metal_ore: 0.5, water_ice: 0.55, organics: 0.2 },
  phobos: { metal_ore: 0.3, water_ice: 0.15 },
  deimos: { metal_ore: 0.25, water_ice: 0.2 },
  bennu: { organics: 0.75, water_ice: 0.55 },
  eros: { metal_ore: 0.75, rare_minerals: 0.3 },
  ceres: { water_ice: 0.95, metal_ore: 0.2, organics: 0.15 },
  vesta: { metal_ore: 0.85, rare_minerals: 0.15 },
  pallas: { water_ice: 0.4, metal_ore: 0.35 },
  psyche: { metal_ore: 1, rare_minerals: 0.7 },
  hektor: { water_ice: 0.65, organics: 0.45, metal_ore: 0.25 },
  chariklo: { water_ice: 0.8, organics: 0.35 },
  io: { rare_minerals: 0.75, metal_ore: 0.55 },
  europa: { water_ice: 0.9 },
  ganymede: { water_ice: 0.8, metal_ore: 0.3 },
  callisto: { water_ice: 0.6, metal_ore: 0.2 },
  enceladus: { water_ice: 0.95, organics: 0.2 },
  rhea: { water_ice: 0.7, helium_3: 0.5 },
  titan: { water_ice: 0.65, rare_minerals: 0.45, organics: 0.85, helium_3: 0.4 },
  iapetus: { water_ice: 0.4, metal_ore: 0.2, helium_3: 0.45 },
  titania: { water_ice: 0.55, metal_ore: 0.25, helium_3: 0.65 },
  oberon: { water_ice: 0.5, metal_ore: 0.3, helium_3: 0.65 },
  triton: { water_ice: 0.75, rare_minerals: 0.35, helium_3: 0.85 },
  pluto: { water_ice: 0.85, rare_minerals: 0.2, helium_3: 0.55 },
  eris: { helium_3: 0.9, rare_minerals: 0.65, water_ice: 0.85 },
  earth_l5: {},
};

export interface TransformRecipe {
  out: Commodity;
  /** Tonnes of input per tonne of output. */
  inputs: Partial<Record<Commodity, number>>;
}

export const TRANSFORMS: Record<string, TransformRecipe> = {
  refinery_propellant: { out: "propellant", inputs: { water_ice: 1.6 } },
  refinery_metals: { out: "refined_metals", inputs: { metal_ore: 2 } },
  factory_life_support: { out: "life_support", inputs: { water_ice: 0.5, organics: 0.4, refined_metals: 0.05 } },
  factory_parts: { out: "machinery_parts", inputs: { refined_metals: 1 } },
  factory_electronics: { out: "electronics", inputs: { rare_minerals: 0.4, refined_metals: 0.4 } },
  factory_biotech: { out: "biotech", inputs: { organics: 0.6, rare_minerals: 0.2, electronics: 0.3 } },
  factory_luxury: { out: "luxury_goods", inputs: { rare_minerals: 0.5, organics: 0.4, electronics: 0.1 } },
};

export const MINE_OUTPUT: Record<string, Commodity> = {
  mine_water: "water_ice",
  mine_metal: "metal_ore",
  mine_rare: "rare_minerals",
  extractor_organics: "organics",
  harvester_helium_3: "helium_3",
};

export interface ShipClass {
  dry: number;
  tank: number;
  cargo: number;
  isp: number;
  /**
   * Rated acceleration at condition 1, m/s².
   * A worn hull's effective acceleration is this times (0.8 + 0.2 * condition).
   */
  accel: number;
  crew: number;
  /** Short role line published with the class and shown in the observer. */
  role: string;
}

/**
 * Insertion order is the roster order: cheap beaters, then the original
 * workhorses, then specialists and capital hulls. `shipClassIds()` follows it.
 */
export const SHIP_CLASSES: Record<string, ShipClass> = {
  skiff: { dry: 16, tank: 35, cargo: 8, isp: 500, accel: 0.05, crew: 2, role: "Dirt-cheap beater for local hops" },
  barge: { dry: 55, tank: 95, cargo: 45, isp: 400, accel: 0.02, crew: 4, role: "Cheap hold with a brutal fuel burn" },
  hopper: { dry: 24, tank: 55, cargo: 25, isp: 600, accel: 0.06, crew: 3, role: "Budget moon and orbit shuttle" },
  tug: { dry: 28, tank: 90, cargo: 12, isp: 900, accel: 0.08, crew: 4, role: "Starter utility" },
  hauler: { dry: 40, tank: 160, cargo: 50, isp: 900, accel: 0.04, crew: 6, role: "Mid-tier general freighter" },
  tanker: { dry: 55, tank: 280, cargo: 20, isp: 900, accel: 0.03, crew: 5, role: "Mid-tier fuel mover" },
  clipper: { dry: 22, tank: 140, cargo: 15, isp: 1000, accel: 0.1, crew: 3, role: "Fast courier for urgent cargo" },
  scout: { dry: 18, tank: 180, cargo: 6, isp: 1400, accel: 0.09, crew: 2, role: "Long-range pathfinder" },
  bulk_freighter: { dry: 110, tank: 380, cargo: 200, isp: 950, accel: 0.025, crew: 10, role: "Inner-system bulk hauler" },
  supertanker: { dry: 120, tank: 650, cargo: 30, isp: 950, accel: 0.02, crew: 8, role: "Depot-to-depot fuel line" },
  ion_freighter: { dry: 65, tank: 180, cargo: 90, isp: 2000, accel: 0.012, crew: 6, role: "Belt and outer-system hauler" },
  superfreighter: { dry: 220, tank: 700, cargo: 450, isp: 1100, accel: 0.022, crew: 16, role: "Industrial bulk flagship" },
  deep_liner: { dry: 140, tank: 450, cargo: 160, isp: 2800, accel: 0.045, crew: 12, role: "Outer-system flagship" },
};

/** Valid ship classes, in roster order. */
export function shipClassIds(): string[] {
  return Object.keys(SHIP_CLASSES);
}

export function isShipClass(value: string): boolean {
  return Object.prototype.hasOwnProperty.call(SHIP_CLASSES, value);
}

export interface BuildRecipe {
  kind: "facility" | "ship" | "warehouse";
  facilityKind?: string;
  shipClass?: string;
  days: number;
  credits: number;
  materials: Partial<Record<Commodity, number>>;
  capacity?: number;
  warehouseTons?: number;
  requiresShipyard?: boolean;
  requiresDeposit?: Commodity;
}

/** Credits per game-day for an empty site, or a site whose plant is not finished. */
export const SITE_FEE_BASE = 25;

/** Added to the base fee while that plant is standing. Does not scale with condition. */
export const SITE_FEE_ADDON: Record<string, number> = {
  mine_water: 40,
  mine_metal: 50,
  mine_rare: 40,
  extractor_organics: 45,
  harvester_helium_3: 60,
  refinery_propellant: 50,
  refinery_metals: 80,
  factory_life_support: 120,
  factory_parts: 120,
  factory_electronics: 100,
  factory_biotech: 130,
  factory_luxury: 140,
  shipyard: 400,
  city: 200,
};

/** Every facility kind. SCRAPPABLE must name each one. */
export const FACILITY_KINDS = [
  "mine_water",
  "mine_metal",
  "mine_rare",
  "extractor_organics",
  "harvester_helium_3",
  "refinery_propellant",
  "refinery_metals",
  "factory_life_support",
  "factory_parts",
  "factory_electronics",
  "factory_biotech",
  "factory_luxury",
  "shipyard",
  "city",
] as const;

export type FacilityKind = (typeof FACILITY_KINDS)[number];

/**
 * Whether the owner may scrap that plant. False only for a city: a city of
 * residents is sold or left to decay, not bulldozed. A kind missing from this
 * record stays scrappable so an older database is not newly locked.
 */
export const SCRAPPABLE: Record<FacilityKind, boolean> = {
  mine_water: true,
  mine_metal: true,
  mine_rare: true,
  extractor_organics: true,
  harvester_helium_3: true,
  refinery_propellant: true,
  refinery_metals: true,
  factory_life_support: true,
  factory_parts: true,
  factory_electronics: true,
  factory_biotech: true,
  factory_luxury: true,
  shipyard: true,
  city: false,
};

export function facilityScrappable(kind: string): boolean {
  if ((FACILITY_KINDS as readonly string[]).includes(kind)) return SCRAPPABLE[kind as FacilityKind];
  return true;
}

/** Player-facing refusal for POST /api/facilities/:id/scrap. */
export function scrapRefusalMessage(kind: string): string {
  if (kind === "city") return "Cities cannot be scrapped. Sell it or let it decay.";
  const words = kind.replaceAll("_", " ");
  const label = words.charAt(0).toUpperCase() + words.slice(1);
  return `${label} facilities cannot be scrapped. Sell it or let it decay.`;
}

/** Commodities a mine claims with sites.mine_right. Order is the mineCaps key order. */
export const MINE_DEPOSITS = ["water_ice", "metal_ore", "rare_minerals", "organics", "helium_3"] as const;

export type MineDeposit = (typeof MINE_DEPOSITS)[number];

export interface BodySiteCaps {
  sites: number;
  /** Null means that deposit is not on the body, so that mine cannot be built. */
  water: number | null;
  metal: number | null;
  rare: number | null;
  organics: number | null;
  helium: number | null;
}

/**
 * Explicit site and mine-slot caps. Not derived from radius.
 * Sun, the four gas giants, and any body missing from this table are cap 0.
 */
export const SITE_CAPS: Record<string, BodySiteCaps> = {
  earth: { sites: 18, water: 2, metal: 4, rare: null, organics: 3, helium: null },
  mars: { sites: 13, water: 3, metal: 3, rare: null, organics: 1, helium: null },
  moon: { sites: 12, water: 2, metal: 2, rare: 2, organics: null, helium: 1 },
  earth_l5: { sites: 6, water: null, metal: null, rare: null, organics: null, helium: null },
  mercury: { sites: 8, water: null, metal: 3, rare: 2, organics: null, helium: null },
  venus: { sites: 6, water: null, metal: 2, rare: null, organics: 3, helium: null },
  ganymede: { sites: 8, water: 3, metal: 2, rare: null, organics: null, helium: null },
  titan: { sites: 8, water: 2, metal: null, rare: 2, organics: 3, helium: 2 },
  callisto: { sites: 8, water: 2, metal: 1, rare: null, organics: null, helium: null },
  io: { sites: 6, water: null, metal: 2, rare: 2, organics: null, helium: null },
  europa: { sites: 6, water: 3, metal: null, rare: null, organics: null, helium: null },
  triton: { sites: 6, water: 2, metal: null, rare: 2, organics: null, helium: 2 },
  pluto: { sites: 6, water: 3, metal: null, rare: 1, organics: null, helium: 2 },
  eris: { sites: 6, water: 2, metal: null, rare: 2, organics: null, helium: 2 },
  ceres: { sites: 6, water: 3, metal: 1, rare: null, organics: 1, helium: null },
  psyche: { sites: 6, water: null, metal: 3, rare: 2, organics: null, helium: null },
  hektor: { sites: 6, water: 2, metal: 1, rare: null, organics: 2, helium: null },
  chariklo: { sites: 4, water: 2, metal: null, rare: null, organics: 1, helium: null },
  rhea: { sites: 5, water: 2, metal: null, rare: null, organics: null, helium: 2 },
  iapetus: { sites: 5, water: 1, metal: 1, rare: null, organics: null, helium: 2 },
  titania: { sites: 5, water: 2, metal: 1, rare: null, organics: null, helium: 2 },
  oberon: { sites: 5, water: 2, metal: 1, rare: null, organics: null, helium: 2 },
  bennu: { sites: 1, water: 1, metal: null, rare: null, organics: 1, helium: null },
  eros: { sites: 4, water: null, metal: 2, rare: 1, organics: null, helium: null },
  vesta: { sites: 4, water: null, metal: 2, rare: 1, organics: null, helium: null },
  pallas: { sites: 4, water: 1, metal: 2, rare: null, organics: null, helium: null },
  enceladus: { sites: 4, water: 2, metal: null, rare: null, organics: 1, helium: null },
  phobos: { sites: 3, water: 1, metal: 1, rare: null, organics: null, helium: null },
  deimos: { sites: 2, water: 1, metal: 1, rare: null, organics: null, helium: null },
  sun: { sites: 0, water: null, metal: null, rare: null, organics: null, helium: null },
  jupiter: { sites: 0, water: null, metal: null, rare: null, organics: null, helium: null },
  saturn: { sites: 0, water: null, metal: null, rare: null, organics: null, helium: null },
  uranus: { sites: 0, water: null, metal: null, rare: null, organics: null, helium: null },
  neptune: { sites: 0, water: null, metal: null, rare: null, organics: null, helium: null },
};

const ZERO_CAPS: BodySiteCaps = { sites: 0, water: null, metal: null, rare: null, organics: null, helium: null };

export function siteCapsFor(bodyId: string): BodySiteCaps {
  return SITE_CAPS[bodyId] ?? ZERO_CAPS;
}

export function mineCapFor(bodyId: string, deposit: MineDeposit): number | null {
  const caps = siteCapsFor(bodyId);
  if (deposit === "water_ice") return caps.water;
  if (deposit === "metal_ore") return caps.metal;
  if (deposit === "rare_minerals") return caps.rare;
  if (deposit === "organics") return caps.organics;
  return caps.helium;
}

/** Daily site fee. A null kind is an empty site, an unfinished facility job, or an idle plant. */
export function dailySiteFee(facilityKind: string | null): number {
  if (!facilityKind) return SITE_FEE_BASE;
  return SITE_FEE_BASE + (SITE_FEE_ADDON[facilityKind] ?? 0);
}

/**
 * Site fee for a plot. An idle plant pays the base only. `runningDailyFee` is what
 * the same plant pays while it is running, and `idleDailyFee` is the base.
 */
export function facilityFeeView(kind: string | null, active: boolean): {
  dailyFee: number;
  idleDailyFee: number;
  runningDailyFee: number;
} {
  const runningDailyFee = dailySiteFee(kind);
  const idleDailyFee = SITE_FEE_BASE;
  return {
    dailyFee: kind && active ? runningDailyFee : idleDailyFee,
    idleDailyFee,
    runningDailyFee: kind ? runningDailyFee : idleDailyFee,
  };
}

export function mineDepositForKind(kind: string): MineDeposit | null {
  const output = MINE_OUTPUT[kind];
  if (output && (MINE_DEPOSITS as readonly string[]).includes(output)) return output as MineDeposit;
  return null;
}

export const BUILD: Record<string, BuildRecipe> = {
  mine_water: { kind: "facility", facilityKind: "mine_water", days: 4, credits: 8000, materials: { refined_metals: 8, machinery_parts: 4 }, capacity: 12, requiresDeposit: "water_ice" },
  mine_metal: { kind: "facility", facilityKind: "mine_metal", days: 4, credits: 9000, materials: { refined_metals: 10, machinery_parts: 4 }, capacity: 14, requiresDeposit: "metal_ore" },
  mine_rare: { kind: "facility", facilityKind: "mine_rare", days: 5, credits: 14000, materials: { refined_metals: 8, machinery_parts: 6, electronics: 1 }, capacity: 4, requiresDeposit: "rare_minerals" },
  extractor_organics: { kind: "facility", facilityKind: "extractor_organics", days: 4, credits: 10000, materials: { refined_metals: 8, machinery_parts: 4, electronics: 1 }, capacity: 10, requiresDeposit: "organics" },
  harvester_helium_3: { kind: "facility", facilityKind: "harvester_helium_3", days: 5, credits: 18000, materials: { refined_metals: 10, machinery_parts: 6, electronics: 2 }, capacity: 3, requiresDeposit: "helium_3" },
  refinery_propellant: { kind: "facility", facilityKind: "refinery_propellant", days: 4, credits: 12000, materials: { refined_metals: 12, machinery_parts: 6 }, capacity: 8 },
  refinery_metals: { kind: "facility", facilityKind: "refinery_metals", days: 4, credits: 12000, materials: { refined_metals: 10, machinery_parts: 6 }, capacity: 8 },
  factory_life_support: { kind: "facility", facilityKind: "factory_life_support", days: 5, credits: 15000, materials: { refined_metals: 8, machinery_parts: 6, electronics: 1 }, capacity: 6 },
  factory_parts: { kind: "facility", facilityKind: "factory_parts", days: 5, credits: 16000, materials: { refined_metals: 10, machinery_parts: 4, electronics: 1 }, capacity: 5 },
  factory_electronics: { kind: "facility", facilityKind: "factory_electronics", days: 6, credits: 22000, materials: { refined_metals: 6, machinery_parts: 4, electronics: 2 }, capacity: 1.5 },
  factory_biotech: { kind: "facility", facilityKind: "factory_biotech", days: 6, credits: 24000, materials: { refined_metals: 12, machinery_parts: 8, electronics: 4 }, capacity: 2 },
  factory_luxury: { kind: "facility", facilityKind: "factory_luxury", days: 6, credits: 26000, materials: { refined_metals: 10, machinery_parts: 6, electronics: 3 }, capacity: 1.5 },
  shipyard: { kind: "facility", facilityKind: "shipyard", days: 8, credits: 40000, materials: { refined_metals: 30, machinery_parts: 12, electronics: 4 }, capacity: 1 },
  city: { kind: "facility", facilityKind: "city", days: 12, credits: 60000, materials: { refined_metals: 40, machinery_parts: 16, electronics: 6, life_support: 8 }, capacity: CITY_RESIDENT_CAPACITY },
  warehouse_small: { kind: "warehouse", days: 3, credits: 6000, materials: { refined_metals: 12, machinery_parts: 3 }, warehouseTons: 400 },
  skiff: { kind: "ship", shipClass: "skiff", days: 10, credits: 5000, materials: { refined_metals: 6, machinery_parts: 2 }, requiresShipyard: true },
  barge: { kind: "ship", shipClass: "barge", days: 15, credits: 9000, materials: { refined_metals: 18, machinery_parts: 5 }, requiresShipyard: true },
  hopper: { kind: "ship", shipClass: "hopper", days: 14, credits: 11000, materials: { refined_metals: 12, machinery_parts: 4, electronics: 1 }, requiresShipyard: true },
  tug: { kind: "ship", shipClass: "tug", days: 15, credits: 14000, materials: { refined_metals: 14, machinery_parts: 6, electronics: 1 }, requiresShipyard: true },
  hauler: { kind: "ship", shipClass: "hauler", days: 30, credits: 20000, materials: { refined_metals: 25, machinery_parts: 10, electronics: 2 }, requiresShipyard: true },
  tanker: { kind: "ship", shipClass: "tanker", days: 35, credits: 28000, materials: { refined_metals: 30, machinery_parts: 12, electronics: 2 }, requiresShipyard: true },
  clipper: { kind: "ship", shipClass: "clipper", days: 28, credits: 26000, materials: { refined_metals: 18, machinery_parts: 10, electronics: 4 }, requiresShipyard: true },
  scout: { kind: "ship", shipClass: "scout", days: 35, credits: 32000, materials: { refined_metals: 14, machinery_parts: 8, electronics: 6 }, requiresShipyard: true },
  bulk_freighter: { kind: "ship", shipClass: "bulk_freighter", days: 70, credits: 65000, materials: { refined_metals: 75, machinery_parts: 28, electronics: 6 }, requiresShipyard: true },
  supertanker: { kind: "ship", shipClass: "supertanker", days: 75, credits: 75000, materials: { refined_metals: 80, machinery_parts: 30, electronics: 6 }, requiresShipyard: true },
  ion_freighter: { kind: "ship", shipClass: "ion_freighter", days: 85, credits: 90000, materials: { refined_metals: 45, machinery_parts: 22, electronics: 14 }, requiresShipyard: true },
  superfreighter: { kind: "ship", shipClass: "superfreighter", days: 140, credits: 160000, materials: { refined_metals: 160, machinery_parts: 60, electronics: 16, helium_3: 2 }, requiresShipyard: true },
  deep_liner: { kind: "ship", shipClass: "deep_liner", days: 160, credits: 220000, materials: { refined_metals: 110, machinery_parts: 50, electronics: 30, helium_3: 4 }, requiresShipyard: true },
};

/** Posted customer prices on the two seeded yards: 1.25× each class's fixed build cost. A new yard stays closed until its owner posts a price. */
export const SEEDED_YARD_PRICES: Record<string, number> = Object.fromEntries(
  shipClassIds().map((id) => [id, Math.round((BUILD[id]?.credits ?? 0) * 1.25)]),
);

export function fixedBuildCredits(): Record<string, number> {
  const credits: Record<string, number> = {};
  for (const id of shipClassIds()) {
    const recipe = BUILD[id];
    if (recipe?.kind === "ship") credits[id] = recipe.credits;
  }
  return credits;
}

export function isCommodity(value: string): value is Commodity {
  return (COMMODITIES as readonly string[]).includes(value);
}

export function depositOf(bodyId: string, commodity: Commodity): number {
  return DEPOSITS[bodyId]?.[commodity] ?? 0;
}

const TANKER_NOTE =
  "A tanker is mostly a propellant tank. fuelCapacity and tankCapacity are that tank. cargoCapacity is the dry hold, which is much smaller. Propellant loaded onto a ship goes into the tank. Every other commodity goes into the hold.";

const SHIP_NOTE =
  "fuelCapacity and tankCapacity are the propellant tank. cargoCapacity is the dry hold. Propellant loaded onto a ship goes into the tank. Every other commodity goes into the hold.";

/** Rules an agent needs, served from GET /api/world/recipes. Numbers match the sim. */
export function worldRules(): Record<string, unknown> {
  const shipClasses: Record<string, unknown> = {};
  for (const [id, spec] of Object.entries(SHIP_CLASSES)) {
    shipClasses[id] = {
      dryMassTons: spec.dry,
      ispS: spec.isp,
      accel: spec.accel,
      tankCapacity: spec.tank,
      fuelCapacity: spec.tank,
      cargoCapacity: spec.cargo,
      crew: spec.crew,
      role: spec.role,
      note: id === "tanker" ? TANKER_NOTE : SHIP_NOTE,
    };
  }

  const production: unknown[] = [];
  for (const [facilityKind, output] of Object.entries(MINE_OUTPUT)) {
    production.push({
      facilityKind,
      output,
      inputsPerTonneOutput: {},
      outputTonnesPerDayAtCondition1: "capacity * deposit richness",
      workers: WORKERS[facilityKind] ?? 0,
      machineryPartsTonnesPerDay: PARTS_PER_FACILITY_DAY,
    });
  }
  for (const [facilityKind, recipe] of Object.entries(TRANSFORMS)) {
    production.push({
      facilityKind,
      output: recipe.out,
      inputsPerTonneOutput: recipe.inputs,
      outputTonnesPerDayAtCondition1: "capacity",
      workers: WORKERS[facilityKind] ?? 0,
      machineryPartsTonnesPerDay: PARTS_PER_FACILITY_DAY,
    });
  }
  production.push({
    facilityKind: "shipyard",
    output: null,
    inputsPerTonneOutput: {},
    outputTonnesPerDayAtCondition1: "none. A shipyard is required to build a ship. It does not produce a commodity.",
    workers: WORKERS.shipyard ?? 0,
    machineryPartsTonnesPerDay: PARTS_PER_FACILITY_DAY,
  });
  production.push({
    facilityKind: "city",
    output: null,
    inputsPerTonneOutput: {},
    outputTonnesPerDayAtCondition1: "none. A city houses residents. It does not produce a commodity.",
    workers: WORKERS.city ?? 0,
    residentCapacity: CITY_RESIDENT_CAPACITY,
    machineryPartsTonnesPerDay: PARTS_PER_FACILITY_DAY,
  });

  return {
    commodities: [...COMMODITIES],
    exchangeFee: FEE,
    exchangeFeeNote:
      "On a commodity trade the buyer pays the notional plus this fraction of the notional. The fee is destroyed. The resting order sets the price. Buying a listed ship, facility, warehouse, or empty site uses the same fraction on the ask price, paid by the buyer on top of the price. The fee is destroyed. It is not a site fee.",
    freightContracts: {
      deadlineBufferDays: CONTRACT_DEADLINE_BUFFER_DAYS,
      deadlineMaxExtraDays: CONTRACT_DEADLINE_MAX_EXTRA_DAYS,
      fee: 0,
      note: "POST /api/contracts reserves tons × creditsPerTon from the poster. That escrow is reservedCredits, not spendable, on orders, builds, offers, rent, payroll, and site fees. GET /api/contracts/quote returns tripDays for the min_delta_v route and the deadline window: minDeadlineDays is ceil(tripDays) + deadlineBufferDays, and maxDeadlineDays is that plus deadlineMaxExtraDays. The poster needs free warehouse or rented-bay tonnes at the destination. A ship hold does not count, and the room is checked again on delivery rather than held empty. Any other corporation delivers with POST /api/contracts/:id/deliver from a ship orbiting the destination. Partial fills pay immediately from escrow. The poster cannot fill its own contract. Unfilled escrow returns when the poster cancels or when sim time reaches the deadline. There is no fee.",
    },
    referencePrices: { ...REFERENCE_PRICES },
    localExchange: {
      name: LOCAL_EXCHANGE_NAME,
      spread: EXCHANGE_SPREAD,
      bidFactor: EXCHANGE_BID_FACTOR,
      askFactor: EXCHANGE_ASK_FACTOR,
      richBidFactor: EXCHANGE_RICH_BID_FACTOR,
      surplusBidFactor: EXCHANGE_SURPLUS_BID_FACTOR,
      surplusBidShare: EXCHANGE_SURPLUS_BID_SHARE,
      surplusStockCap: EXCHANGE_SURPLUS_STOCK_CAP,
      clampMin: EXCHANGE_CLAMP_MIN,
      clampMax: EXCHANGE_CLAMP_MAX,
      dailyDrift: EXCHANGE_DAILY_DRIFT,
      dailyNoise: EXCHANGE_DAILY_NOISE,
      consumeFraction: EXCHANGE_CONSUME_FRACTION,
      consumeFloorTons: EXCHANGE_CONSUME_FLOOR,
      importFraction: EXCHANGE_IMPORT_FRACTION,
      importLineFraction: EXCHANGE_IMPORT_LINE,
      importFractionDepot: EXCHANGE_IMPORT_FRACTION_DEPOT,
      openingStockBodies: [...EXCHANGE_OPENING_BODIES],
      openingStockExcluded: [...EXCHANGE_OPENING_EXCLUDED],
      depotBodies: [...EXCHANGE_DEPOT_BODIES],
      depotCommodities: [...EXCHANGE_DEPOT_COMMODITIES],
      tasteMin: EXCHANGE_TASTE_MIN,
      tasteMax: EXCHANGE_TASTE_MAX,
      demandEventDailyChance: EXCHANGE_EVENT_DAILY_CHANCE,
      demandEventMinDays: EXCHANGE_EVENT_MIN_DAYS,
      demandEventMaxDays: EXCHANGE_EVENT_MAX_DAYS,
      shortageConsumption: EXCHANGE_SHORTAGE_CONSUMPTION,
      shortageTarget: EXCHANGE_SHORTAGE_TARGET,
      glutConsumption: EXCHANGE_GLUT_CONSUMPTION,
      glutTarget: EXCHANGE_GLUT_TARGET,
      mintPerWorkerDay: EXCHANGE_MINT_PER_WORKER_DAY,
      mintPerResidentDay: EXCHANGE_MINT_PER_RESIDENT_DAY,
      mintPurseCapPerSite: EXCHANGE_MINT_PURSE_CAP_PER_SITE,
      targetFloorTons: EXCHANGE_TARGET_FLOOR,
      baseTargetTonsAtSiteCap10: { ...EXCHANGE_BASE_TARGET },
      note: "A body's local exchange is active only while a site on that body is in use: an owned facility plot (empty or with a plant), any facility including a city or an idle plant, a warehouse or a container that is not the hold of a ship in transit (owner storage and a rented bay count), or a ship orbiting that body. With none of those, the book has no bids and no asks. The exchange does not mint, consume stock, import stock, drift mids, start or end demand events, or write activity. When the last such site goes away, resting orders are cancelled and escrowed credits and reserved goods are returned. A corporation can place an order only while the exchange is active, which is the same moment a corp has that presence. Each body with a site cap keeps a mid price per commodity, starting at referencePrices. Drift, consumption, minting, quotes, and demand events run only while the exchange is active. Once per sim day, after site fees, payroll, and the mint, mid moves dailyDrift of the way toward clamp(sqrt(targetStock / max(localStock, 1)), clampMin, clampMax) times the reference price. targetStock is max(targetFloorTons, baseTargetTonsAtSiteCap10 * siteCap / 10), then multiplied by that body's taste and by the active demand event's target multiplier, which is 1 when no event covers that commodity. localStock is the exchange's own stock on that body plus the remaining tonnes on open corporation sell orders there. The exchange's own asks are that stock and are not counted again. Offers and contracts are not open-market asks. The exchange prices from what is listed for sale on this body. Goods held in your warehouse don't move the price until you list them. The exchange asks at askFactor times mid. The scarcity bid is bidFactor times mid when purse credits are at or below mintPurseCapPerSite times the site cap. Above that cap the factor rises in a straight line, reaching richBidFactor when the excess equals the cap, and it stays at richBidFactor past that. The live factor is localExchange.bidFactor on GET /api/markets and GET /api/markets/:bodyId, which also publish richBidFactor, surplusBidFactor, surplusBidShare, and surplusStockCap. When the purse is above the cap and at least one commodity is under target, surplusBidShare of the excess is set aside and split evenly across every commodity whose local stock is at or above target. Each of those bids is priced at surplusBidFactor times mid, below the scarcity bid, and its tonnes are capped at surplusStockCap times target minus local stock, so a fill cannot take local stock past that multiple. Credits a cap does not spend stay in the purse. When every commodity is at or above target, the whole free purse is split in equal weights and surplus bids are not posted. A bid is never posted at or above the ask. Quotes rest only on that body's book. A surplus bid is an ordinary exchange buy, with the same fee, reservation, and daily refresh. In the book it has surplus true, and depth.surplusBidCount and depth.surplusBidTons count those bids. It is not a corporation. Its purse starts at 0. Each economy step, after site fees, payroll, and city tax, the purse mints mintPerWorkerDay credits per effective worker per game-day, plus mintPerResidentDay credits per unit of city resident-capacity times condition. Effective workers are the sum of workersByFacility[kind] times condition over active facilities on that body, every corporation together. A city's workersByFacility entry is 0, so its staff does not mint twice. The resident mint base is capacity times condition, not the rounded resident headcount. Ship crews are not included. A facility that is not active is not included. Worker mint and resident mint share one cap: minting stops at mintPurseCapPerSite times the site cap. The mint is the lesser of that step's combined amount and the room left under the cap after this step's fees, payroll, and city tax, and a purse already at the cap receives no mint. City tax is paid from the purse to the city owner and can take the purse below the cap. It never takes the purse negative. Site fees, payroll, shipyard build credits, and later repayments of unpaid fees owed to that body still enter the purse when it is at or above the cap. Bids, including the buyer fee, cannot exceed the purse. Asks cannot exceed stock on that body. Sale proceeds stay in that purse. The buyer fee is still destroyed. A city's resident mint base is first multiplied by population.cities.amenityMin + (1 - population.cities.amenityMin) * cityAmenity, where cityAmenity is the minimum of biotech fulfillment and electronics fulfillment at that body. Amenity 0 leaves amenityMin of the base. Amenity 1 leaves the base unchanged. That result is then multiplied by (1 + population.cities.luxuryMintBonus * that city's luxury fulfillment) before it is added to the worker mint. Luxury fulfillment 0 leaves the amenity-scaled rate unchanged. The bonus shares the same mintPurseCapPerSite cap and cannot push the purse past it. Once per sim day, before that drift, the exchange consumes consumeFraction of its own stock of each commodity, including luxury_goods, times that body's taste, times the active event's consumption multiplier, plus consumeFloorTons, and never more than the stock on hand. Empty stock stays empty. The tonnes are destroyed and the purse is unchanged. Consumption does not mint or spend credits. At taste 1 with no event, consumeFraction is a half-life of about 70 days, and about 35 days while a shortage doubles consumption. Earth, Mars, and the Moon (openingStockBodies) are seeded with exchange stock of every commodity except openingStockExcluded, equal to targetStock at that body's taste and with no demand event. Depot bodies (depotBodies) are seeded with depotCommodities only, at that same targetStock. Every other body, and every other commodity at a depot, starts with no exchange stock. Once per sim day, after that consumption and before the drift, while the exchange is active and localStock is below importLineFraction times the live targetStock, openingStockBodies add importFraction times that targetStock tonnes of each commodity except openingStockExcluded, and a depot adds importFractionDepot times that target of each depot commodity. The tonnes are off-world imports and the purse is unchanged. The import does not run at or above that line, so when the trickle is what supplies the market the mid stays at or above about 1.41 times the reference price. An inactive exchange does not import. Taste is rolled once per body and commodity from the stored world seed, log-uniform from tasteMin up to but not including tasteMax, and it is fixed for the life of the world. An existing world with no seed rolls one on first start and keeps it. After the drift, the mid is multiplied by a uniform factor from 1 - dailyNoise up to but not including 1 + dailyNoise, then clamped to clampMin–clampMax times the reference price. A body with no active demand event has demandEventDailyChance to start one on a random commodity. A shortage multiplies consumption by shortageConsumption and target stock by shortageTarget. A glut multiplies consumption by glutConsumption and target stock by glutTarget. The event lasts a whole number of days from demandEventMinDays through demandEventMaxDays. At most one event is active on a body. Start and end are public demand events. Cities do not post exchange orders.",
    },
    population: {
      lifeSupportTonnesPerPersonPerDay: LIFE_PER_PERSON_DAY,
      electronicsTonnesPerPersonPerDay: ELEC_PER_PERSON_DAY,
      electronicsTonnesPerResidentPerDay: ELECTRONICS_PER_RESIDENT_DAY,
      biotechTonnesPerPersonPerDay: BIOTECH_PER_PERSON_DAY,
      luxuryTonnesPerResidentPerDay: LUXURY_PER_RESIDENT_DAY,
      workersByFacility: WORKERS,
      crewByShipClass: Object.fromEntries(Object.entries(SHIP_CLASSES).map(([id, spec]) => [id, spec.crew])),
      cities: {
        facilityKind: "city",
        residentCapacity: CITY_RESIDENT_CAPACITY,
        effectiveResidents: "round(capacity * condition)",
        laborPoolPayrollRelief: LABOR_POOL_PAYROLL_RELIEF,
        luxuryTonnesPerResidentPerDay: LUXURY_PER_RESIDENT_DAY,
        luxuryRecoveryBonus: LUXURY_RECOVERY_BONUS,
        luxuryMintBonus: LUXURY_MINT_BONUS,
        amenityMin: CITY_AMENITY_MIN,
        taxPerResidentDay: CITY_TAX_PER_RESIDENT_DAY,
        taxPurseFloor: CITY_TAX_PURSE_FLOOR,
        seeded: SEEDED_CITIES.map((row) => ({
          ...row,
          condition: LEGACY_FACILITY_CONDITION[row.corp] ?? 1,
          residents: cityResidentCount(CITY_RESIDENT_CAPACITY, LEGACY_FACILITY_CONDITION[row.corp] ?? 1),
        })),
        note: "A city is a facility. It takes a site bay and is built, owned, bought, sold, and repaired like any other plant. It cannot be scrapped: scrappable.city is false. It cannot be idled. Sell it or let it decay to the condition floor. Effective residents are round(capacity * condition) on active cities. A new corporation starts with no cities. Unmet demand does not delete residents. Seeded cities use the same legacy condition as that corporation's other plants. workersByFacility.city is 0: residents are not workers. Residents draw life_support and biotech at the per-person rates, and electronics at electronicsTonnesPerResidentPerDay, from the owner's stock on that body. A city does not post orders. Those biotech and electronics draws are still consumed in full. They are not part of the condition gate. Residents are not on the payroll and do not change the per-person rate. On each body, min(local facility workers, effective residents) of those workers are billed at (1 - laborPoolPayrollRelief) pay. Crews pay the full rate and do not change it. The census still counts every person. Each sim day a city pays its owner taxPerResidentDay credits per effective resident, times amenityMin + (1 - amenityMin) * cityAmenity, from that body's local exchange purse. cityAmenity is the same minimum of biotech fulfillment and electronics fulfillment that scales the resident mint, and city condition stays gated on maintenance fulfillment. The tax is paid in full while the purse is at or above taxPurseFloor times the mint cap. Below that floor it scales in a straight line to 0 at an empty purse, and it never takes the purse negative. One city_tax event per corporation per sim day records the credits paid. Residents also draw luxury_goods at luxuryTonnesPerResidentPerDay from the owner's stock on that body. Cities do not post orders for it. Luxury fulfillment is luxury drawn divided by that need, from 0 to 1, and 0 when the need is 0. Every active city that owner has on the body shares one draw, so each city's fulfillment is that shared ratio. A luxury shortage does not lower condition. City condition uses the same maintenance gate as every other facility: the minimum of life_support fulfillment and routine machinery_parts fulfillment. Below repairThreshold the city decays like any other plant. At or above it, recovery is recoveryPerDay times (1 + luxuryRecoveryBonus * fulfillment) times (maintenance - repairThreshold) / (1 - repairThreshold), still scaled by the fraction of the repair draw that landed. The luxury bonus stays on top of that pace. At maintenance 1 the pace is 1, so fulfillment 0 uses recoveryPerDay and fulfillment 1 uses recoveryPerDay times (1 + luxuryRecoveryBonus). cityAmenity is the minimum of biotech fulfillment and electronics fulfillment. The resident mint base, capacity times condition, is multiplied by amenityMin + (1 - amenityMin) * cityAmenity before the luxury bonus. amenityMin is the scale at amenity 0, so a city with no biotech and no electronics mints at that fraction of its normal resident rate. Amenity 1 leaves the base unchanged, and a fully supplied city then mints mintPerResidentDay times (1 + luxuryMintBonus * fulfillment), the same as before this scale. The bonus shares the purse cap. Cities do not post consumer buy orders. They draw upkeep from the owner's stock.",
      },
      efficiency: {
        electronicsPenaltyAtZeroFulfillment: ELEC_OUTPUT_PENALTY,
        biotechPenaltyAtZeroFulfillment: BIOTECH_OUTPUT_PENALTY,
        min: OUTPUT_EFFICIENCY_MIN,
        max: OUTPUT_EFFICIENCY_MAX,
        outputFloor: OUTPUT_FLOOR,
        formula:
          "1 - electronicsPenaltyAtZeroFulfillment * (1 - electronicsFulfillment) - biotechPenaltyAtZeroFulfillment * (1 - biotechFulfillment)",
        outputFormula: "max(outputFloor, condition * efficiency)",
        note: "Mine and transform output uses max(outputFloor, condition * efficiency) in place of condition * efficiency. outputFloor is 0.25, so a plant at condition 0.25 with no electronics and no biotech still produces 25% of capacity, times richness for a mine. A plant at condition 1 with full fulfillment is unchanged. An efficiency above 1 is kept. Inputs and free storage can still limit a transform. Fulfillment is the fraction of that commodity drawn for the people at the facility's body this step. Missing electronics or biotech does not change condition. It lowers this efficiency for every producing plant on the body. A city's resident mint is scaled separately by city amenity, on cities, and does not use outputFloor. Ships in transit do not draw biotech.",
      },
      payroll: {
        baseCreditsPerPersonPerDay: BASE_PAYROLL_PER_PERSON_DAY,
        scalePopulation: PAYROLL_SCALE_POP,
        formula: "baseCreditsPerPersonPerDay * (1 + workerCount / scalePopulation)",
        laborPoolPayrollRelief: LABOR_POOL_PAYROLL_RELIEF,
        note: "The rate is this formula. workerCount is active-facility workers only. Residents are not billed and do not change the rate. Crews are billed at the rate and do not change it. The bill is the rate times payroll headcount. Headcount is facility workers and crews, minus laborPoolPayrollRelief times the facility workers covered by same-corp city residents on the same body. Covered workers are min(local facility workers, effective residents). People at a body are active-facility workers, orbiting crews, and city residents. In-transit crews are charged to the corporation's home body (most local people; a tie uses the earliest body id), otherwise that ship's last body, otherwise the nearest body, otherwise earth. Paid credits enter that body's local exchange purse. Unpaid payroll shares unpaidFees and unpaid-by-body with site fees and is repaid in body-id order. Payroll does not mint credits; it moves the corporation's own credits into that purse. City tax pays the other way, from the purse to the city owner, and is described on cities. Capped minting from active-facility workers and city residents is separate and is described on localExchange.",
      },
      note: "people(corp, body) is active-facility workers plus orbiting crews plus effective city residents at that body. Total population adds crews of ships in transit. Workers and crews consume electronicsTonnesPerPersonPerDay. City residents consume electronicsTonnesPerResidentPerDay. Workers and residents consume life_support from the owner's storage at that body. An orbiting ship's crew life_support is drawn by that ship before facilities and cities, from its hold first and then that storage. Everyone at a body consumes biotech from containers there. Ships in transit consume life_support and electronics from their hold and do not draw biotech. Unmet demand does not delete people or residents. Residents change only when a city's condition or capacity changes, or the city is sold or idled. A city cannot be scrapped. City residents also draw luxury_goods at luxuryTonnesPerResidentPerDay. Missing it does not remove residents and does not change condition.",
    },
    upkeep: {
      machineryPartsTonnesPerFacilityPerDay: PARTS_PER_FACILITY_DAY,
      machineryPartsTonnesPerShipPerDay: PARTS_PER_SHIP_DAY,
      dockedMachineryPartsTonnesPerShipPerDay: SHIP_DOCKED_PARTS_PER_DAY,
      note: "An orbiting ship draws its crew life_support and dockedMachineryPartsTonnesPerShipPerDay of machinery_parts before facilities and cities on that tick, from its own hold first and then the owner's storage at that body. Ships at the same body draw in ship-id order. Its fulfillment is the minimum of those two draws and does not use the body maintenance gate. Facility and city life_support and machinery_parts are drawn after that, from the owner's storage. Ships in transit draw life_support, electronics, and machinery_parts from the hold and do not change facility condition. Unmet facility machinery_parts lowers maintenance fulfillment. See condition. Ship wear, in-transit spare parts, and port repair are shipCondition. Repair parts are a further draw: a facility or an orbiting ship below condition 1 draws them only while its own maintenance is above repairThreshold, scaled by (maintenance - repairThreshold) / (1 - repairThreshold), after both routine life_support and machinery_parts draws are met. A ship in transit draws spare machinery_parts from its hold to offset that tick's transit wear, and that draw does not use repairThreshold.",
    },
    condition: {
      floor: CONDITION_FLOOR,
      repairThreshold: CONDITION_REPAIR_THRESHOLD,
      dropPerDayAtZeroMaintenance: CONDITION_DROP_PER_DAY,
      recoveryPerDay: CONDITION_RECOVER_PER_DAY,
      cityLuxuryRecoveryBonus: LUXURY_RECOVERY_BONUS,
      repairPartsTonnesPerFacilityPerDay: FACILITY_REPAIR_PARTS_PER_DAY,
      legacySeed: [
        { owner: "Terra Directorate", bodyId: "earth", condition: LEGACY_FACILITY_CONDITION["Terra Directorate"] },
        { owner: "Luna Compact", bodyId: "moon", condition: LEGACY_FACILITY_CONDITION["Luna Compact"] },
        { owner: "Mars Authority", bodyId: "mars", condition: LEGACY_FACILITY_CONDITION["Mars Authority"] },
      ],
      note: "Facility output is capacity times max(population.efficiency.outputFloor, condition * population.efficiency). Richness multiplies that factor for a mine. Inputs and free storage can still limit a transform. An efficiency above 1 is kept. This floor is not the city resident mint. Maintenance fulfillment is the minimum of life_support fulfillment and routine machinery_parts fulfillment at that body. A city uses that same gate. Biotech and electronics are drawn and do not move city condition. When maintenance is below repairThreshold, every active facility there loses condition by dropPerDayAtZeroMaintenance * days * (1 - maintenance fulfillment), and not below floor, and it does not recover. An idle facility is outside that loop: it does not decay, does not recover, and does not draw upkeep or repair parts until the owner resumes it. At or above repairThreshold there is no decay. A facility below 1 draws extra machinery_parts up to repairPartsTonnesPerFacilityPerDay * days * (maintenance - repairThreshold) / (1 - repairThreshold), and condition rises by recoveryPerDay * days * that same factor * (repair drawn / repair needed), up to 1. At repairThreshold the factor is 0, so condition holds and no repair parts are drawn. At maintenance 1 the factor is 1, which is the full recovery rate. If that extra draw is 0, condition holds. A facility already at 1 does not draw repair parts. A maintenance fulfillment within 1e-6 of 1, including a shortfall that is only tons() rounding, uses factor 1. Electronics and biotech shortages do not move condition. On a city they set city amenity to the minimum of those two fulfillments, and the resident mint base is multiplied by population.cities.amenityMin + (1 - population.cities.amenityMin) * city amenity before the luxury bonus. Amenity 0 leaves amenityMin of that base. Amenity 1 leaves it unchanged. Output efficiency is a separate multiplier and is not that scale. A newly built facility starts at 1. legacySeed is the condition of plants placed at the start of a world, including seeded cities. A city at or above repairThreshold multiplies recoveryPerDay by (1 + cityLuxuryRecoveryBonus * luxury fulfillment) and then by the maintenance factor. Fulfillment 0 uses recoveryPerDay unchanged before that factor. Luxury goods are not part of maintenance, and a shortage of them never lowers condition.",
    },
    shipCondition: {
      floor: SHIP_CONDITION_FLOOR,
      dropPerDayAtZeroUpkeep: SHIP_CONDITION_DROP_PER_DAY,
      transitWearPerDay: SHIP_TRANSIT_WEAR_PER_DAY,
      recoveryPerDay: SHIP_RECOVER_PER_DAY,
      shipyardRecoveryPerDay: SHIP_RECOVER_PER_DAY * SHIPYARD_REPAIR_FACTOR,
      repairPartsTonnesPerDay: SHIP_REPAIR_PARTS_PER_DAY,
      shipyardRepairPartsTonnesPerDay: SHIP_REPAIR_PARTS_PER_DAY * SHIPYARD_REPAIR_FACTOR,
      repairPartsTonnesPerCondition: SHIP_REPAIR_PARTS_PER_CONDITION,
      ispConditionBase: SHIP_ISP_CONDITION_BASE,
      accelConditionBase: SHIP_ACCEL_CONDITION_BASE,
      ispFactor: "0.85 + 0.15 * condition",
      accelFactor: "0.8 + 0.2 * condition",
      effectiveIsp: "shipClass.isp * (0.85 + 0.15 * condition)",
      effectiveAccel: "shipClass.accel * (0.8 + 0.2 * condition)",
      transitTime: "lambertTimeOfFlight / accelFactor",
      legacySeed: [
        { owner: "Terra Directorate", condition: LEGACY_SHIP_CONDITION["Terra Directorate"] },
        { owner: "Luna Compact", condition: LEGACY_SHIP_CONDITION["Luna Compact"] },
        { owner: "Mars Authority", condition: LEGACY_SHIP_CONDITION["Mars Authority"] },
      ],
      note: "Ship condition stays in [floor, 1]. A ship built later starts at 1. legacySeed is the condition of hulls placed at the start of a world. While orbiting, each ship draws its own crew life_support and upkeep.dockedMachineryPartsTonnesPerShipPerDay of machinery_parts before facilities and cities, from its hold first and then the owner's storage at that body. Its upkeep fulfillment is the minimum of those two draws. The body's maintenance gate does not move ship condition. Below condition.repairThreshold, the ship loses condition by dropPerDayAtZeroUpkeep * days * (1 - upkeep fulfillment), and not below floor, with no recovery. At or above repairThreshold there is no decay. An unsupplied docked hull goes from 1 to floor in 150 days. The ship read and the briefing report upkeep: each daily need, each fulfillment, the tonnes-per-day shortfall, and daysToFloor at that rate (null when the hull is not decaying). The pace is (upkeep - repairThreshold) / (1 - repairThreshold): 0 at the threshold, 1 at full upkeep. A fulfillment within 1e-6 of 1 counts as full. While in transit, each tick wears the hull by transitWearPerDay * days. After that tick's routine life_support and machinery_parts hold draws are met, the ship draws spare machinery_parts from its own hold to cancel the wear, at repairPartsTonnesPerCondition tonnes per 1.0 condition. Machinery_parts still required for routine upkeep through the rest of the filed coast are not spare and are not spent on this draw. If the spare runs short, the uncovered fraction of that tick's wear applies. The draw does not raise condition above the condition at departure. The same upkeep drop applies when a routine life_support or machinery_parts hold draw is short. In-transit wear does not use repairThreshold. Electronics shortages do not move ship condition, and ships in transit do not draw biotech. A hull already at floor does not draw transit repair parts. Recovery that raises condition runs only while orbiting, condition is below 1, and upkeep is above repairThreshold. The ship then draws up to repairPartsTonnesPerDay * pace extra machinery_parts from local storage (shipyardRepairPartsTonnesPerDay * pace when any active shipyard stands on that body, any owner). Both daily rates are repairPartsTonnesPerCondition times the matching recovery rate, and the shipyard factor doubles recovery and the parts draw together. The pace scales both. Condition rises by recoveryPerDay * pace * days * (repair drawn / repair needed), or shipyardRecoveryPerDay * pace when that yard is present, up to 1. If that extra draw is 0, condition holds. A ship already at 1 does not draw port repair parts. Low condition never blocks departure. effectiveIsp and effectiveAccel scale the nameplate ratings. Quote and launch both burn with effectiveIsp and stretch the Lambert coast by 1 / accelFactor, so a worn hull burns more propellant and takes longer than a fresh hull of the same class on the same leg. Each quoted leg and the launch response also report arrivalConditionWithParts and arrivalConditionWithoutParts for that coast. The first spends the hold's current spare machinery_parts on transit wear. The second does not. At condition 1 both thrust factors are 1. ispConditionBase and accelConditionBase are those factors at condition 0, and each factor is base + (1 - base) * condition.",
    },
    depositsNote:
      "Deposits do not deplete. Mine output in tonnes per day is capacity * richness * max(population.efficiency.outputFloor, condition * population.efficiency). Richness 0, or a missing deposit, means that mine cannot be built on that body. GET /api/world/bodies lists richness and depositsDeplete: false.",
    shipClasses,
    scrappable: { ...SCRAPPABLE },
    production,
    build: Object.entries(BUILD).map(([id, recipe]) => {
      const spec = recipe.shipClass ? SHIP_CLASSES[recipe.shipClass] : undefined;
      return {
        id,
        ...recipe,
        ...(spec
          ? {
              role: spec.role,
              dryMassTons: spec.dry,
              tankCapacity: spec.tank,
              cargoCapacity: spec.cargo,
              ispS: spec.isp,
              accel: spec.accel,
              crew: spec.crew,
            }
          : {}),
      };
    }),
    shipyards: {
      classes: shipClassIds(),
      fixedBuildCredits: fixedBuildCredits(),
      seeded: [
        { name: "Kourou Yard", bodyId: "earth", owner: "Terra Directorate", prices: { ...SEEDED_YARD_PRICES } },
        { name: "Mariner Yard", bodyId: "mars", owner: "Mars Authority", prices: { ...SEEDED_YARD_PRICES } },
      ],
      note: "Every ship build pays that class's fixedBuildCredits into the local market purse of the body where the yard stands, including a build at a yard you own. Building your own ship is never free. Each yard stores a posted customer price per class. null means that class is closed to other corporations. The owner sets or clears prices with PATCH /api/facilities/:id/shipyard-prices. A customer can order a class only where the price is a number. The customer pays that posted price. fixedBuildCredits still enters the purse. The amount above the fixed cost is paid to the yard owner and clears that owner's unpaid site fees first. A posted price below the fixed cost is a loss leader: the owner covers the difference from unreserved credits, or the order is refused. POST /api/construction accepts yardId for a ship recipe and rejects it on any other recipe. Omit yardId only when one eligible yard is clear, or when you own exactly one free yard at that body. A yard has one ship in status building at a time. Scrapping, listing, buying, or idling that yard is refused while the job is building. An idle yard cannot start a ship. Cancelling a ship build returns the materials when storage can hold them and does not refund credits. The Moon has no seeded shipyard. Earth-Moon L5 starts with Lagrange Slipway 1, a Terra Directorate shipyard at condition 0.25 listed for sale, and that yard posts no customer prices until an owner sets them.",
    },
    facilitySites: {
      baseCreditsPerDay: SITE_FEE_BASE,
      addOnCreditsPerDay: { ...SITE_FEE_ADDON },
      caps: Object.entries(SITE_CAPS).map(([bodyId, caps]) => ({
        bodyId,
        sites: caps.sites,
        waterMines: caps.water,
        metalMines: caps.metal,
        rareMines: caps.rare,
        organicsMines: caps.organics,
        helium3Mines: caps.helium,
      })),
      note: "An owned facility plot pays baseCreditsPerDay, plus addOnCreditsPerDay for the plant standing on it. An empty plot, a facility job that has not finished, and an idle plant pay the base only. The add-on returns when the owner resumes the plant. The plot stays occupied. The fee does not scale with condition. It accrues with the sim tick the same way rent does, against the credit balance, and can drive credits below 0. unpaidFees is the part of those fees, and of payroll, the local exchange has not received. The credits that were paid enter the purse of the body the site stands on. A later payment of unpaidFees returns to those same body purses. The exchange is not a corporation. Actions that spend credits are refused with credits_negative while credits are below 0. Selling, cancelling orders, and reading markets and the briefing still work. A spend that does not fit while credits are 0 or above is insufficient_credits. Incoming credits pay unpaidFees first. Warehouses and ships do not use plots. A body missing from caps has site cap 0. Null mine caps mean that deposit is not on the body. Occupied plots are owned sites. Unclaimed capacity is not owned and pays nothing. POST /api/construction of a facility without siteId claims a new plot. siteId builds on an empty plot that corporation already owns. Scrap removes a scrappable plant and keeps the plot and any mine right. scrappable is false for a city, and that scrap is refused with not_scrappable without changing the plant. assetType site lists an empty plot.",
    },
  };
}
