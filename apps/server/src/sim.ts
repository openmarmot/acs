import {
  BODIES,
  DEFAULT_EPOCH_S,
  arcPosition,
  bodyState,
  type FlightArc,
  norm,
  planRoutes,
  propellantForDeltaV,
  propellantForLoadedTank,
  semiMajorAxisAu,
  simTimeToIso,
  sub,
  sunDistanceAu,
  tryBody,
  type RouteOption,
} from "@acs/astro";
import { randomInt } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import {
  BUILD,
  COMMODITIES,
  CONDITION_DROP_PER_DAY,
  CONDITION_FLOOR,
  CONDITION_RECOVER_PER_DAY,
  CONDITION_REPAIR_THRESHOLD,
  FACILITY_REPAIR_PARTS_PER_DAY,
  BACKSTORY_MAX,
  LEGACY_BACKSTORIES,
  RETIRED_LEGACY_BACKSTORIES,
  LEGACY_FACILITY_CONDITION,
  LEGACY_SHIP_CONDITION,
  DEFAULT_OFFER_TTL_S,
  DEFAULT_SPEED,
  DEPOSITS,
  BIOTECH_PER_PERSON_DAY,
  CITY_RESIDENT_CAPACITY,
  ELEC_PER_PERSON_DAY,
  ELECTRONICS_PER_RESIDENT_DAY,
  LUXURY_PER_RESIDENT_DAY,
  EXCHANGE_EVENT_DAILY_CHANCE,
  EXCHANGE_EVENT_MAX_DAYS,
  EXCHANGE_EVENT_MIN_DAYS,
  SeededRng,
  clampExchangeMid,
  demandEventMultipliers,
  exchangeDailyConsumption,
  exchangeMintCredits,
  exchangeNoiseFactor,
  rollCommodityTaste,
  type DemandKind,
  CONTRACT_DEADLINE_BUFFER_DAYS,
  CONTRACT_DEADLINE_MAX_EXTRA_DAYS,
  FEE,
  GRACE_S,
  contractDeadlineBounds,
  contractDeadlineMessage,
  LIFE_PER_PERSON_DAY,
  LOCAL_EXCHANGE_NAME,
  MAX_OFFER_TTL_S,
  MINE_DEPOSITS,
  MINE_OUTPUT,
  OFFER_EXPIRING_SOON_S,
  EXCHANGE_DEPOT_BODIES,
  EXCHANGE_DEPOT_COMMODITIES,
  EXCHANGE_IMPORT_FRACTION,
  EXCHANGE_IMPORT_FRACTION_DEPOT,
  EXCHANGE_IMPORT_LINE,
  EXCHANGE_OPENING_BODIES,
  PARTS_PER_FACILITY_DAY,
  PARTS_PER_SHIP_DAY,
  SHIP_DOCKED_PARTS_PER_DAY,
  SHIP_CONDITION_DROP_PER_DAY,
  SHIP_CONDITION_FLOOR,
  SHIP_RECOVER_PER_DAY,
  SHIP_REPAIR_PARTS_PER_CONDITION,
  SHIP_TRANSIT_WEAR_PER_DAY,
  SHIPYARD_REPAIR_FACTOR,
  REFERENCE_PRICES,
  SEEDED_CITIES,
  SEEDED_HOME_PLANTS,
  SEEDED_HOPPERS,
  SEEDED_YARD_PRICES,
  SHIP_CLASSES,
  isShipClass,
  shipClassIds,
  MAX_STARTING_CREDITS,
  STARTING_CREDITS,
  TRANSFORMS,
  WORKERS,
  SITE_FEE_ADDON,
  STANDING_MIN_ORDER_TONS,
  dailySiteFee,
  facilityFeeView,
  depositOf,
  facilityScrappable,
  scrapRefusalMessage,
  driftExchangeMid,
  clampShipCondition,
  effectiveAccel,
  effectiveIsp,
  cityAmenityScale,
  cityResidentCount,
  cityEffectiveResidents,
  cityHousing,
  cityTaxPerDay,
  cityTaxPurseScale,
  cityRecoveryPerDay,
  luxuryFulfillment,
  maintenanceRepairPace,
  residentMintScale,
  laborPoolCoveredWorkers,
  clampCulture,
  cultureExpansionComponent,
  culturePayrollScale,
  cultureStep,
  cultureStrandedPenalty,
  cultureTarget,
  cultureUpkeepComponent,
  CULTURE_CITY_WEIGHT,
  CULTURE_DEFAULT,
  CULTURE_EXPANSION_CONDITION,
  CULTURE_LOW,
  CULTURE_LOW_CLEAR,
  CULTURE_MIGRATION_CAP_FRACTION,
  CULTURE_MIGRATION_DEADBAND,
  CULTURE_MIGRATION_FLOOR_FRACTION,
  newCityResidents,
  OUTPUT_FLOOR,
  outputEfficiency,
  outputFactor,
  payrollBillPeople,
  payrollPerPersonDay,
  shipCoastRate,
  projectTransitArrival,
  EXCHANGE_RICH_BID_FACTOR,
  EXCHANGE_SURPLUS_BID_FACTOR,
  EXCHANGE_SURPLUS_BID_SHARE,
  EXCHANGE_SURPLUS_STOCK_CAP,
  exchangeAskPrice,
  exchangeBidPrice,
  exchangeBodyIds,
  exchangePurseCap,
  exchangeSurplusBidPrice,
  exchangeWealthBidFactor,
  exchangeStocksCommodity,
  exchangeTargetMid,
  exchangeTargetStock,
  isDepotBody,
  isDepotCommodity,
  isOpeningExchangeBody,
  isCommodity,
  mineCapFor,
  mineDepositForKind,
  siteCapsFor,
  type Commodity,
  type MineDeposit,
} from "./content.js";
import { ACTIVITY_WRITE_INTERVAL_MS } from "./activity.js";

/** Set after opening stock is applied, so an existing world is topped up once and not on every boot. */
const OPENING_EXCHANGE_STOCK_META = "exchange_opening_stock";
/** Set after depot stock is applied, so an existing world is topped up once and not on every boot. */
const DEPOT_EXCHANGE_STOCK_META = "exchange_depot_stock";
/** Set after the home-body plants are considered, so an existing world gains each missing plant once. */
const HOME_BODY_PLANTS_META = "home_body_plants";
import { LEGACY_COLORS, isHexColor, nextCorpColor } from "./colors.js";
import { all, get, openDatabase, run } from "./db.js";
import { ApiError, hashToken, newToken, nid, num, pos, quantumFraction, settleQuantum, str, tons } from "./errors.js";

interface Corp {
  id: string;
  name: string;
  token_hash: string;
  token: string | null;
  credits: number;
  reserved_credits: number;
  unpaid_fees: number;
  legacy: number;
  created_sim_time: number;
  last_active_ms: number | null;
  color: string | null;
  backstory: string;
  culture: number;
  home_body_id: string | null;
}

interface Container {
  id: string;
  kind: string;
  body_id: string;
  owner_corp_id: string;
  capacity_tons: number;
  warehouse_id: string | null;
  lease_id: string | null;
  ship_id: string | null;
}

interface Lot {
  id: string;
  container_id: string;
  commodity: string;
  tons: number;
  reserved_tons: number;
}

interface Ship {
  id: string;
  owner_corp_id: string;
  name: string;
  class: string;
  state: string;
  body_id: string;
  dry_mass_tons: number;
  isp_s: number;
  tank_tons: number;
  tank_capacity: number;
  cargo_capacity: number;
  crew: number;
  ask_price: number | null;
  flight_json: string | null;
  condition: number;
  created_sim_time: number;
}

interface Facility {
  id: string;
  body_id: string;
  owner_corp_id: string;
  kind: string;
  name: string;
  capacity: number;
  active: number;
  idle_since: number | null;
  ask_price: number | null;
  condition: number;
  created_sim_time: number;
  price_hauler: number | null;
  price_tanker: number | null;
  price_tug: number | null;
  prices_json: string | null;
  residents: number | null;
}

interface Warehouse {
  id: string;
  body_id: string;
  owner_corp_id: string;
  name: string;
  capacity_tons: number;
  listed_tons: number;
  listed_rate: number | null;
  ask_price: number | null;
  created_sim_time: number;
}

interface Order {
  id: string;
  body_id: string;
  corp_id: string | null;
  commodity: string;
  side: string;
  qty_remaining: number;
  price: number;
  status: string;
  standing_id: string | null;
  created_sim_time: number;
  exchange: number;
}

interface Lease {
  id: string;
  warehouse_id: string;
  tenant_corp_id: string;
  tons: number;
  rate_per_ton_day: number;
  accrued_unpaid: number;
  unpaid_since: number | null;
  status: string;
  created_sim_time: number;
}

export interface GoodLine {
  commodity: string;
  tons: number;
}

export interface FlightPlan {
  toBodyId: string;
  fromBodyId: string;
  departAt: number;
  arriveAt: number;
  deltaV: number;
  deltaVDepart: number;
  deltaVArrive: number;
  burnedTons: number;
  frameId: string;
  mu: number;
  r0: [number, number, number];
  v0: [number, number, number];
  preference: string;
  propellantPerTonneDry: number;
  /** Fraction of the ballistic coast speed. 1 is a fresh hull. */
  coastRate?: number;
  /** Hull condition when the flight was filed. In-transit repair does not rise above it. */
  conditionAtDeparture?: number;
}

interface ObserverFlight {
  fromBodyId: string;
  toBodyId: string;
  kind: string;
  deltaV: number;
  deltaVDepart: number;
  deltaVArrive: number;
  propellantBurn: number;
  tankAfter: number;
  shortfall: number;
  feasible: boolean;
  departAt: number;
  arriveAt: number;
  departIso: string;
  arriveIso: string;
  tofSeconds: number;
}

interface ShipUpkeepView {
  lifeSupportTonnesPerDay: number;
  machineryPartsTonnesPerDay: number;
  lifeSupportFulfillment: number;
  machineryPartsFulfillment: number;
  /** min(lifeSupportFulfillment, machineryPartsFulfillment). The hull's own gate. */
  fulfillment: number;
  shortfall: {
    lifeSupportTonnesPerDay: number;
    machineryPartsTonnesPerDay: number;
  };
  /** Null when the current rate is not moving the hull toward the floor. 0 at the floor. */
  daysToFloor: number | null;
}

interface ObserverShip {
  id: string;
  name: string;
  class: string;
  ownerId: string;
  ownerName: string;
  state: string;
  status: "orbiting" | "departing" | "in_transit";
  bodyId: string;
  dryMassTons: number;
  ispS: number;
  tank: number;
  tankTons: number;
  tankCapacity: number;
  fuelCapacity: number;
  cargoCapacity: number;
  cargo: Record<string, number>;
  condition: number;
  role: string | null;
  askPrice: number | null;
  forSale: { askPrice: number } | null;
  flight: ObserverFlight | null;
  upkeep: ShipUpkeepView;
}

interface CorpLocation {
  key: string;
  kind: "body" | "in_transit";
  bodyId: string | null;
  name: string;
  facilities: Array<{
    id: string;
    name: string;
    kind: string;
    condition: number;
    active: boolean;
    idleSinceDay: number | null;
    dailyFee: number;
    idleDailyFee: number;
    runningDailyFee: number;
    askPrice: number | null;
    capacity: number;
    nominalTonnesPerDay: number | null;
    output: string | null;
    residents?: number;
  }>;
  warehouses: Array<{
    id: string;
    name: string;
    capacity: number;
    listedTons: number;
    listedRate: number | null;
    askPrice: number | null;
    inventory: Record<string, number>;
  }>;
  bays: Array<{
    id: string;
    warehouseId: string;
    warehouseName: string;
    landlordName: string;
    tons: number;
    rate: number;
    unpaid: number;
    inventory: Record<string, number>;
  }>;
  ships: ObserverShip[];
  inventory: Record<string, number>;
  residents: number;
  people: number;
}

type Listener = () => void;

function describeReceived(value: unknown): string {
  if (typeof value === "number" && !Number.isFinite(value)) return String(value);
  return JSON.stringify(value);
}

/** Missing means the default purse. Anything else must be a finite whole number in range. */
function startingCreditsAmount(value: unknown): number {
  if (value === undefined) return STARTING_CREDITS;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > MAX_STARTING_CREDITS) {
    throw new ApiError(
      400,
      "bad_starting_credits",
      `startingCredits must be a whole number from 0 to ${MAX_STARTING_CREDITS}. Omit it to start with ${STARTING_CREDITS}. Received ${describeReceived(value)}.`,
    );
  }
  return value;
}

function cleanBackstory(value: unknown): string {
  if (typeof value !== "string") {
    throw new ApiError(
      400,
      "bad_backstory",
      "backstory must be a string. Omit it when founding a corporation to leave the persona blank. An empty string clears it.",
    );
  }
  const text = value.trim();
  if (text.length > BACKSTORY_MAX) {
    throw new ApiError(400, "bad_backstory", `backstory must be at most ${BACKSTORY_MAX} characters. This one is ${text.length}.`);
  }
  return text;
}

/**
 * Condition changes below this are float noise. A real wear or repair step,
 * even at a fraction of a game-second, is written. The old 1e-6 cutoff dropped
 * partial repairs on a live tick and, because the next step starts from the
 * stored value, those losses never accumulated.
 */
const CONDITION_EPSILON = 1e-12;

/** Credits a new buy or offer must leave untouched: this many days of site fees and payroll. */
export const FEE_RUNWAY_DAYS = 3;
/** A coalesced event gets a new id at most this often. */
export const ALERT_REFRESH_DAYS = 1;
/** Inserts of one event_key or type for one corp on one sim day. Further hits only bump count. */
export const EVENT_TYPE_CAP_PER_DAY = 50;
/** Fills below this notional, or below TRADE_EVENT_MIN_TONS, roll into trade_digest. */
export const TRADE_EVENT_MIN_NOTIONAL = 50;
export const TRADE_EVENT_MIN_TONS = 0.05;

type Severity = "error" | "warning" | "info";

const SEVERITY_BY_TYPE: Record<string, Severity> = {
  credits_negative: "error",
  ship_stranded: "error",
  credit_squeeze: "warning",
  standing_paused: "warning",
  ship_condition_floor: "warning",
  facility_condition_floor: "warning",
  maintenance_shortfall: "warning",
  transit_upkeep_short: "warning",
  reservation_starving_plant: "warning",
  output_lost: "warning",
  action_rejected: "warning",
  alert: "warning",
  shortage: "warning",
  site_fee: "warning",
  payroll: "warning",
  culture_low: "warning",
  order_cancelled: "warning",
  offer_cancelled: "warning",
  seizure: "warning",
};

const REJECTION_CODES = new Set(["insufficient_propellant", "insufficient_credits", "credits_negative", "one_way_flight"]);

/**
 * Actions assertCanSpend refuses while credits are below 0, and actions that
 * stay open. Briefing `blockedActions` / `allowedActions` are this table, so
 * the error and the briefing cannot list different gates.
 */
export const SPEND_ACTION_TABLE = {
  buy: "blocked",
  build: "blocked",
  buy_asset: "blocked",
  credit_offer: "blocked",
  post_contract: "blocked",
  sell: "allowed",
  cancel_order: "allowed",
  cancel_launch: "allowed",
  read_markets: "allowed",
  read_briefing: "allowed",
} as const;

export type SpendAction = keyof typeof SPEND_ACTION_TABLE;
export type BlockedSpendAction = {
  [K in SpendAction]: (typeof SPEND_ACTION_TABLE)[K] extends "blocked" ? K : never;
}[SpendAction];

export function spendActions(gate: "blocked" | "allowed"): SpendAction[] {
  return (Object.keys(SPEND_ACTION_TABLE) as SpendAction[]).filter((action) => SPEND_ACTION_TABLE[action] === gate);
}

/** Credits below 0, with the same tolerance the rest of the ledger uses. Exactly 0 is not blocked. */
export function creditsAreNegative(credits: number): boolean {
  return credits < -1e-9;
}

export function neededToUnblock(credits: number): number {
  return tons(Math.max(0, -credits));
}

/** One sentence for every negative-credit refusal and for the credits_negative event. */
export function creditsNegativeMessage(credits: number): string {
  return `Can't spend: credits are ${credits}. Buys, builds, asset purchases, credit offers, and new contracts are paused until credits are above 0. Selling, cancelling orders, and all market and briefing reads still work.`;
}

/** Player-facing tonnes. Same rounding as `tons()`, without trailing zeros. */
export function formatTonnes(n: number): string {
  const rounded = tons(n);
  if (Number.isInteger(rounded)) return String(rounded);
  return rounded.toFixed(6).replace(/0+$/, "").replace(/\.$/, "");
}

export function insufficientPropellantMessage(args: {
  kind: string;
  fromName: string;
  toName: string;
  propellantBurn: number;
  deltaV: number;
  hullTons: number;
  cargoTons: number;
  effectiveIspS: number;
  condition: number;
  classIsp: number;
  returnLeg: number;
  tankTons: number;
  tankCapacity: number;
  shortfall: number;
  shipId: string;
}): string {
  return `The ${args.kind} route from ${args.fromName} to ${args.toName} needs ${args.propellantBurn.toFixed(2)} t of tank propellant for ${args.deltaV.toFixed(2)} km/s (hull ${args.hullTons} t + cargo ${args.cargoTons.toFixed(2)} t, effective Isp ${args.effectiveIspS.toFixed(0)} s at condition ${(args.condition * 100).toFixed(0)}%, class Isp ${args.classIsp} s). This leg burns ${args.propellantBurn.toFixed(2)} t. Fuel you carry beyond that is extra mass, but you'll need ${args.returnLeg.toFixed(2)} t to return; see \`returnLeg\`. The tank has ${args.tankTons.toFixed(2)} t of ${args.tankCapacity} t, short ${formatTonnes(args.shortfall)} t. Load propellant or unload cargo, or POST again with preference "faster" or "min_delta_v". GET /api/ships/${args.shipId}/quote quotes this without burning.`;
}

export function oneWayFlightMessage(
  toName: string,
  outlook: {
    tankAfterArrival: number;
    returnLeg: number;
    destinationFuel: {
      exchangeActive: boolean;
      exchangeStock: number;
      corpAsks: number;
      refineries: number;
      depot: boolean;
    };
  },
): string {
  const fuel = outlook.destinationFuel;
  const arrive = outlook.tankAfterArrival.toFixed(2);
  const need = outlook.returnLeg.toFixed(2);
  const sale = fuel.exchangeActive
    ? `The ${toName} exchange has ${fuel.exchangeStock.toFixed(2)} t for sale`
    : `${toName} has no active exchange, so its ${fuel.exchangeStock.toFixed(2)} t of exchange stock is not for sale`;
  const corps = fuel.corpAsks > 1e-9 ? `, and corporations list ${fuel.corpAsks.toFixed(2)} t` : "";
  const plants =
    fuel.refineries > 0
      ? ` ${fuel.refineries} propellant ${fuel.refineries === 1 ? "refinery is" : "refineries are"} there.`
      : " No propellant refinery is there.";
  const depot = fuel.depot ? ` ${toName} is a depot.` : "";
  return `You'd arrive with ${arrive} t and need ${need} t to return. ${sale}${corps}.${plants}${depot} Pass "acceptOneWay": true to launch this one-way flight, or load more propellant or pick a nearer body.`;
}

export function outputLostMessage(
  name: string,
  body: string,
  tonsLost: number,
  commodity: string,
  reason: "no_storage" | "storage_full",
): string {
  const where = reason === "storage_full" ? "storage is full" : "no storage";
  return `${name} at ${body} lost ${tonsLost} t of ${commodity} today: ${where}. Build a warehouse, rent a bay, or idle the facility.`;
}

export function creditBlockDetails(
  credits: number,
  reservedCredits: number,
): { credits: number; reservedCredits: number; neededToUnblock: number } {
  return { credits, reservedCredits, neededToUnblock: neededToUnblock(credits) };
}

const EVENT_SQL =
  "id, sim_time, type, message, payload_json AS payload, public, participants_json, event_key, count, first_seen, last_seen, severity, open";

/** Corp id fields on player-facing payloads. The readable name is the same key with Id replaced by Name. */
const CORP_ID_KEYS = new Set([
  "fromCorpId",
  "toCorpId",
  "buyerId",
  "sellerId",
  "tenantId",
  "landlordId",
  "posterCorpId",
  "carrierCorpId",
  "corpId",
  "ownerCorpId",
  "payeeCorpId",
]);

/** Body id fields on player-facing payloads. bodyId becomes bodyName, fromBodyId becomes fromBodyName. */
const BODY_ID_KEYS = new Set(["bodyId", "fromBodyId", "toBodyId", "shipBodyId"]);

interface EventSql {
  id: number;
  sim_time: number;
  type: string;
  message: string;
  payload: string;
  public: number;
  participants_json: string;
  event_key?: string | null;
  count?: number | null;
  first_seen?: number | null;
  last_seen?: number | null;
  severity?: string | null;
  open?: number | null;
}

interface EventRow {
  id: number;
  sim_time: number;
  type: string;
  corp_id: string | null;
  message: string;
  payload_json: string;
  count: number;
  first_seen: number | null;
  last_seen: number | null;
  event_key: string | null;
  open: number;
}

interface TradeTape {
  id: number;
  simTime: number;
  iso: string;
  message: string;
  bodyId: string | null;
  commodity: string | null;
  tons: number | null;
  price: number | null;
  notional: number | null;
  fee: number | null;
  buyerId: string | null;
  sellerId: string | null;
  buyerName: string | null;
  sellerName: string | null;
  bodyName: string | null;
}

interface FeedAlert {
  severity: Severity;
  type: string;
  key: string | null;
  message: string;
  count: number;
  firstSeen: number | null;
  lastSeen: number | null;
  bodyId?: string | null;
  bodyName?: string | null;
  fromBodyId?: string | null;
  fromBodyName?: string | null;
  toBodyId?: string | null;
  toBodyName?: string | null;
  shipBodyId?: string | null;
  shipBodyName?: string | null;
  fromCorpId?: string | null;
  fromCorpName?: string | null;
  toCorpId?: string | null;
  toCorpName?: string | null;
  buyerId?: string | null;
  buyerName?: string | null;
  sellerId?: string | null;
  sellerName?: string | null;
  tenantId?: string | null;
  tenantName?: string | null;
  landlordId?: string | null;
  landlordName?: string | null;
  posterCorpId?: string | null;
  posterCorpName?: string | null;
  carrierCorpId?: string | null;
  carrierCorpName?: string | null;
  corpId?: string | null;
  corpName?: string | null;
  ownerCorpId?: string | null;
  ownerCorpName?: string | null;
  payeeCorpId?: string | null;
  payeeCorpName?: string | null;
}

export class Simulation {
  readonly db: DatabaseSync;
  simTime: number;
  speed: number;
  paused: boolean;
  lastWall: number;
  readonly nowMs: () => number;
  readonly listeners = new Set<Listener>();
  private depth = 0;
  /** dailyBurn for the current simTime, so a tick does not recompute payroll per order. */
  private burnCacheTime = Number.NaN;
  private burnCache = new Map<string, number>();
  /** min_delta_v for a sim day, so stranded checks do not resolve Lambert every tick. */
  private routeDeltaV = new Map<string, number | null>();
  /** Hull, plant-floor, and stranded checks run once per sim day. */
  private hullStateDay = Number.NaN;
  /** Inactive bodies that already have no resting orders, so later ticks skip the scan. */
  private inactiveQuiet = new Set<string>();
  /** siteInUse answers reused for the current economy step. */
  private siteUseCache: Map<string, boolean> | null = null;
  /** Shortage, maintenance, and output-lost keys observed on this economy step, so the rest can resolve. */
  private stepIssueKeys = new Set<string>();
  /** Wall time of the last last-active write, so a fast poll does not hit SQLite every call. */
  private activityWriteAt = new Map<string, number>();
  /**
   * Life support and machinery parts counted as drawn by ships since this process started.
   * Includes docked upkeep, port repair, and in-transit hold draws. Not stored.
   */
  shipLifeSupportConsumed = 0;
  shipMachineryPartsConsumed = 0;
  /** Fills recorded by the matcher so the order that caused them can quote the fee. */
  private pendingFills: TradeFill[] = [];
  /** First history check of this process. Later ticks only compare the sim day. */
  private historySeen = false;
  /** Used only when a world has no stored seed yet. A stored seed is never replaced. */
  private readonly worldSeedHint: number | undefined;
  /**
   * Unrounded remainder of per-step tonnes and credits. `tons()` stores 1e-6,
   * which is coarser than a live tick's upkeep, mint, or rent. The remainder
   * is process memory: a restart drops at most half a micro-unit per stream.
   */
  private quantum = new Map<string, number>();
  /**
   * Bodies whose local exchange was already operating. A body that becomes
   * used gets its first quotes immediately. One that was already used waits
   * for the daily refresh. Process memory: a restart treats current sites as
   * already open.
   */
  private exchangeWasOpen = new Set<string>();

  constructor(dbPath: string, nowMs: () => number = Date.now, worldSeed?: number) {
    this.db = openDatabase(dbPath);
    this.nowMs = nowMs;
    const clock = get<{ sim_time: number; speed: number; paused: number }>(this.db, "SELECT * FROM clock WHERE id = 1");
    if (!clock) {
      this.simTime = DEFAULT_EPOCH_S;
      this.speed = DEFAULT_SPEED;
      this.paused = false;
      run(this.db, "INSERT INTO clock (id, sim_time, speed, paused) VALUES (1, ?, ?, 0)", this.simTime, this.speed);
    } else {
      this.simTime = clock.sim_time;
      this.speed = clock.speed;
      this.paused = clock.paused === 1;
    }
    this.lastWall = this.nowMs();
    this.worldSeedHint = worldSeed != null && Number.isInteger(worldSeed) && worldSeed > 0 ? worldSeed : undefined;
    const seeded = get<{ value: string }>(this.db, "SELECT value FROM meta WHERE key = 'seeded'");
    if (!seeded) this.tx(() => this.seed());
    this.tx(() => {
      this.retireCityDemandOrders();
      const rolled = this.ensureExchangePersonality();
      // Existing worlds gain the new opening stock once. The book is reposted only
      // when tonnes were added, so a later restart does not refill a played market.
      const granted = this.ensureOpeningExchangeStock();
      const depotGranted = this.ensureDepotExchangeStock();
      // Existing worlds gain any of the three home-body plants that are still missing,
      // once, and only while that body has a free bay and a free mine slot.
      this.ensureHomeBodyPlants();
      if ((rolled || granted || depotGranted) && this.metaValue("exchange_quoted_at")) {
        this.retireExchangeQuotes();
        this.postExchangeQuotes();
      }
      // Existing worlds keep their rows. Orders left on a body with no site in
      // use are cancelled here and the escrow is returned, so a database does
      // not need a reset.
      this.settleInactiveExchanges();
      this.rememberOpenExchanges();
    });
    this.backfillTokens();
    this.backfillColors();
    this.backfillLegacyBackstories();
    this.tx(() => this.sampleHistory());
  }

  close(): void {
    this.persistClock();
    this.db.close();
  }

  onChange(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    for (const fn of this.listeners) fn();
  }

  tx<T>(fn: () => T): T {
    if (this.depth > 0) return fn();
    this.db.exec("BEGIN IMMEDIATE");
    this.depth++;
    try {
      const result = fn();
      this.db.exec("COMMIT");
      this.depth--;
      return result;
    } catch (error) {
      this.depth--;
      try {
        this.db.exec("ROLLBACK");
      } catch {
        /* already rolled back */
      }
      throw error;
    }
  }

  private savepoint<T>(name: string, fn: () => T): T {
    this.db.exec(`SAVEPOINT ${name}`);
    try {
      const result = fn();
      this.db.exec(`RELEASE ${name}`);
      return result;
    } catch (error) {
      this.db.exec(`ROLLBACK TO ${name}`);
      this.db.exec(`RELEASE ${name}`);
      throw error;
    }
  }

  mutate<T>(fn: () => T): T {
    const result = this.tx(fn);
    this.emit();
    return result;
  }

  /** Wall-clock tick. Downtime is not applied: lastWall is reset on startup. */
  tick(): void {
    const wall = this.nowMs();
    if (!this.paused) {
      let dt = ((wall - this.lastWall) / 1000) * this.speed;
      if (dt > 30 * 86400) dt = 30 * 86400;
      if (dt > 1e-6) this.advance(dt);
    }
    this.lastWall = wall;
    this.persistClock();
    this.emit();
  }

  advance(dt: number): void {
    if (dt <= 0) return;
    let left = dt;
    while (left > 1e-6) {
      const step = Math.min(left, 6 * 3600);
      this.tx(() => {
        this.simTime += step;
        this.persistClock();
        this.departShips();
        this.arriveShips();
        this.expireOffers();
        this.expireContracts();
        this.finishConstruction();
        this.economy(step);
        this.syncStanding();
        this.matchAll();
        this.sampleHistory();
      });
      left -= step;
    }
    this.emit();
  }

  private persistClock(): void {
    run(
      this.db,
      "UPDATE clock SET sim_time = ?, speed = ?, paused = ? WHERE id = 1",
      this.simTime,
      this.speed,
      this.paused ? 1 : 0,
    );
  }

  setClock(input: { speed?: number; paused?: boolean }): { simTime: number; speed: number; paused: boolean; iso: string } {
    return this.mutate(() => {
      if (input.speed !== undefined) {
        if (!Number.isFinite(input.speed) || input.speed < 0 || input.speed > 1_000_000) {
          throw new ApiError(400, "bad_speed", "speed must be a number from 0 to 1000000. Examples: 1 (real-time), 240 (default for a new world), 60, 10000.");
        }
        this.speed = input.speed;
      }
      if (input.paused !== undefined) this.paused = input.paused;
      this.lastWall = this.nowMs();
      this.persistClock();
      this.log("clock", `Sim clock ${this.paused ? "paused" : "running"} at ${this.speed}x.`, { public: true });
      return this.clockView();
    });
  }

  clockView(): { simTime: number; speed: number; paused: boolean; iso: string } {
    return { simTime: this.simTime, speed: this.speed, paused: this.paused, iso: simTimeToIso(this.simTime) };
  }

  // --- identity ----------------------------------------------------------------

  registerCorp(
    nameRaw: string,
    backstoryRaw?: unknown,
    startingCreditsRaw?: unknown,
  ): { corporation: { id: string; name: string; credits: number; color: string; backstory: string }; token: string } {
    const name = str(nameRaw, "name");
    if (!/^[A-Za-z0-9][A-Za-z0-9 .'\-]{1,38}$/.test(name)) {
      throw new ApiError(
        400,
        "bad_name",
        "Corporation name must be 2–39 characters and start with a letter or number (letters, numbers, spaces, apostrophes, dots, hyphens).",
      );
    }
    const credits = startingCreditsAmount(startingCreditsRaw);
    return this.mutate(() => {
      const existing = get(this.db, "SELECT id FROM corporations WHERE name = ?", name);
      if (existing) {
        throw new ApiError(409, "name_taken", `A corporation named "${name}" already exists. Pick a different name.`);
      }
      const id = nid("corp");
      const token = newToken();
      const color = this.assignColor(name);
      const backstory = backstoryRaw === undefined ? "" : cleanBackstory(backstoryRaw);
      run(
        this.db,
        "INSERT INTO corporations (id, name, token_hash, token, credits, reserved_credits, legacy, created_sim_time, last_active_ms, color, backstory, culture, home_body_id) VALUES (?, ?, ?, ?, ?, 0, 0, ?, NULL, ?, ?, ?, NULL)",
        id,
        name,
        hashToken(token),
        token,
        credits,
        this.simTime,
        color,
        backstory,
        CULTURE_DEFAULT,
      );
      this.log("corp_founded", `${name} was founded.`, { corpId: id, public: true, payload: { id, name } });
      return { corporation: { id, name, credits, color, backstory }, token };
    });
  }

  corpByToken(token: string, opts?: { activity?: boolean }): Corp {
    const presented = token.trim();
    const byPlain = presented ? get<Corp>(this.db, "SELECT * FROM corporations WHERE token = ?", presented) : undefined;
    const row = byPlain ?? (presented ? get<Corp>(this.db, "SELECT * FROM corporations WHERE token_hash = ?", hashToken(presented)) : undefined);
    if (!row) {
      throw new ApiError(
        401,
        "unauthorized",
        "That bearer token does not match a corporation. Register with POST /api/corporations and save the token, or copy one from the observer's Connect AI button.",
      );
    }
    if (opts?.activity !== false) this.noteActivity(row);
    return row;
  }

  /**
   * Remember that this corporation's token was just used. Writes are throttled
   * so a tight poll loop does not update SQLite on every request. The timestamp
   * is wall-clock milliseconds, not sim time.
   */
  private noteActivity(row: Corp): void {
    const now = this.nowMs();
    const written = this.activityWriteAt.get(row.id);
    if (written !== undefined && now - written >= 0 && now - written < ACTIVITY_WRITE_INTERVAL_MS) return;
    if (row.last_active_ms != null) {
      const age = now - Number(row.last_active_ms);
      if (age >= 0 && age < ACTIVITY_WRITE_INTERVAL_MS) {
        this.activityWriteAt.set(row.id, Number(row.last_active_ms));
        return;
      }
    }
    run(this.db, "UPDATE corporations SET last_active_ms = ? WHERE id = ?", now, row.id);
    this.activityWriteAt.set(row.id, now);
  }

  /** Stored bearer token for the observer. Unauthenticated on purpose: home LAN. */
  corpToken(corpId: string): { id: string; name: string; token: string } {
    const corp = this.requireCorp(corpId);
    if (!corp.token) {
      throw new ApiError(500, "token_unavailable", `No stored token for ${corp.name}. Restart the server so it can store one.`);
    }
    return { id: corp.id, name: corp.name, token: corp.token };
  }

  /** Replace the persona. An empty string clears it. The caller is this corporation. */
  setBackstory(corpId: string, raw: unknown): { id: string; name: string; backstory: string } {
    const backstory = cleanBackstory(raw);
    return this.mutate(() => {
      const corp = this.requireCorp(corpId);
      run(this.db, "UPDATE corporations SET backstory = ? WHERE id = ?", backstory, corp.id);
      return { id: corp.id, name: corp.name, backstory };
    });
  }

  private backfillTokens(): void {
    const missing = all<{ id: string }>(this.db, "SELECT id FROM corporations WHERE token IS NULL");
    if (missing.length === 0) return;
    this.tx(() => {
      for (const row of missing) {
        run(this.db, "UPDATE corporations SET token = ? WHERE id = ? AND token IS NULL", newToken(), row.id);
      }
    });
  }

  /**
   * The backstory column is new. The first time a world opens without this
   * marker, copy the three legacy personas onto those corporations when the
   * text is still blank. A later edit, including clearing the text, stays.
   * The earlier second-person seed is replaced wherever that exact text remains.
   */
  private backfillLegacyBackstories(): void {
    const ready = get<{ value: string }>(this.db, "SELECT value FROM meta WHERE key = 'legacy_backstory'");
    this.tx(() => {
      for (const [name, text] of Object.entries(LEGACY_BACKSTORIES)) {
        if (!ready) {
          run(this.db, "UPDATE corporations SET backstory = ? WHERE name = ? AND legacy = 1 AND backstory = ''", text, name);
        }
        const retired = RETIRED_LEGACY_BACKSTORIES[name];
        if (retired) {
          run(this.db, "UPDATE corporations SET backstory = ? WHERE name = ? AND legacy = 1 AND backstory = ?", text, name, retired);
        }
      }
      if (!ready) run(this.db, "INSERT INTO meta (key, value) VALUES ('legacy_backstory', '1')");
    });
  }

  /** Fill colors that predate the column. Existing colors stay where they are. */
  private backfillColors(): void {
    const rows = all<{ id: string; name: string; color: string | null; created_sim_time: number }>(
      this.db,
      "SELECT id, name, color, created_sim_time FROM corporations ORDER BY created_sim_time ASC, id ASC",
    );
    const missing = rows.filter((row) => !isHexColor(row.color));
    if (missing.length === 0) return;
    missing.sort((a, b) => {
      const legacy = (LEGACY_COLORS[a.name] ? 0 : 1) - (LEGACY_COLORS[b.name] ? 0 : 1);
      if (legacy !== 0) return legacy;
      return a.created_sim_time - b.created_sim_time || a.id.localeCompare(b.id);
    });
    this.tx(() => {
      for (const row of missing) {
        const color = this.assignColor(row.name);
        run(this.db, "UPDATE corporations SET color = ? WHERE id = ? AND (color IS NULL OR color = '')", color, row.id);
      }
    });
  }

  private usedColors(): string[] {
    return all<{ color: string | null }>(this.db, "SELECT color FROM corporations")
      .map((row) => row.color)
      .filter((color): color is string => isHexColor(color));
  }

  private assignColor(name: string): string {
    return nextCorpColor(name, this.usedColors());
  }

  private storedColor(corp: Corp): string {
    if (isHexColor(corp.color)) return corp.color.toLowerCase();
    return nextCorpColor(corp.name, this.usedColors());
  }

  requireCorp(id: string): Corp {
    const row = get<Corp>(this.db, "SELECT * FROM corporations WHERE id = ?", id);
    if (!row) throw new ApiError(404, "not_found", `No corporation ${id}.`);
    return row;
  }

  // --- storage -----------------------------------------------------------------

  private groundContainers(corpId: string, bodyId: string): Container[] {
    const rows = all<Container>(this.db, "SELECT * FROM containers WHERE owner_corp_id = ? AND body_id = ?", corpId, bodyId);
    return rows.filter((c) => this.containerOnSite(c));
  }

  /** A filed flight takes the hold off the site, even while departAt is still ahead. */
  private containerOnSite(container: Container): boolean {
    if (container.kind !== "hold" || !container.ship_id) return true;
    const ship = get<Ship>(this.db, "SELECT * FROM ships WHERE id = ?", container.ship_id);
    return !!ship && ship.state === "orbiting" && !ship.flight_json;
  }

  private storedTons(containerId: string): number {
    const row = get<{ s: number }>(this.db, "SELECT COALESCE(SUM(tons), 0) AS s FROM lots WHERE container_id = ?", containerId);
    return row?.s ?? 0;
  }

  private freeIn(container: Container): number {
    return Math.max(0, container.capacity_tons - this.storedTons(container.id));
  }

  /**
   * Propellant room is the warehouse, rented bays, and tanks on ships orbiting here with no filed flight.
   * Every other commodity uses those containers' holds instead of the tanks.
   * With no commodity, the total is warehouse + bay + parked holds (the briefing figure).
   */
  freeStorage(corpId: string, bodyId: string, commodity?: string): number {
    if (commodity === "propellant") return this.groundFree(corpId, bodyId) + this.parkedTankFree(corpId, bodyId);
    return this.groundContainers(corpId, bodyId).reduce((sum, c) => sum + this.freeIn(c), 0);
  }

  private parkedShips(corpId: string, bodyId: string): Ship[] {
    return all<Ship>(
      this.db,
      "SELECT * FROM ships WHERE owner_corp_id = ? AND body_id = ? AND state = 'orbiting' AND flight_json IS NULL",
      corpId,
      bodyId,
    );
  }

  private groundFree(corpId: string, bodyId: string): number {
    let sum = 0;
    for (const container of this.groundContainers(corpId, bodyId)) {
      if (container.kind === "hold") continue;
      sum += this.freeIn(container);
    }
    return sum;
  }

  private parkedTankFree(corpId: string, bodyId: string, excludeShipId?: string): number {
    let sum = 0;
    for (const ship of this.parkedShips(corpId, bodyId)) {
      if (excludeShipId && ship.id === excludeShipId) continue;
      sum += Math.max(0, ship.tank_capacity - ship.tank_tons);
    }
    return sum;
  }

  private unreservedTons(containerId: string, commodity: string): number {
    const lot = get<Lot>(this.db, "SELECT * FROM lots WHERE container_id = ? AND commodity = ?", containerId, commodity);
    if (!lot) return 0;
    return Math.max(0, lot.tons - lot.reserved_tons);
  }

  /**
   * Whether incoming goods fit after outgoing goods leave.
   * Propellant takes warehouse, then bay, then a parked tank. Other goods take warehouse, then bay, then a parked hold.
   * Ground room is shared. Outgoing tonnes free the container they actually sit in.
   */
  private deliveryRoom(
    corpId: string,
    bodyId: string,
    incoming: GoodLine[],
    outgoing: GoodLine[],
  ): { incoming: number; placed: number } {
    const pools = { ground: this.groundFree(corpId, bodyId), hold: 0, tank: this.parkedTankFree(corpId, bodyId) };
    const remaining = new Map<string, number>();
    for (const container of this.groundContainers(corpId, bodyId)) {
      if (container.kind === "hold") pools.hold += this.freeIn(container);
      for (const lot of all<Lot>(this.db, "SELECT * FROM lots WHERE container_id = ?", container.id)) {
        remaining.set(`${container.id}|${lot.commodity}`, Math.max(0, lot.tons - lot.reserved_tons));
      }
    }
    for (const line of outgoing) {
      let need = line.tons;
      for (const container of this.groundContainers(corpId, bodyId)) {
        if (need <= 1e-9) break;
        const key = `${container.id}|${line.commodity}`;
        const have = remaining.get(key) ?? 0;
        const part = Math.min(have, need);
        if (part <= 0) continue;
        remaining.set(key, have - part);
        if (container.kind === "hold") pools.hold += part;
        else pools.ground += part;
        need -= part;
      }
    }
    let placed = 0;
    for (const line of incoming) placed += this.placeInPools(pools, line.commodity, line.tons);
    const incomingTons = incoming.reduce((sum, line) => sum + line.tons, 0);
    return { incoming: tons(incomingTons), placed: tons(placed) };
  }

  private placeInPools(pools: { ground: number; hold: number; tank: number }, commodity: string, qty: number): number {
    if (commodity === "propellant") {
      const ground = Math.min(pools.ground, qty);
      pools.ground -= ground;
      const tank = Math.min(pools.tank, qty - ground);
      pools.tank -= tank;
      return ground + tank;
    }
    const ground = Math.min(pools.ground, qty);
    pools.ground -= ground;
    const hold = Math.min(pools.hold, qty - ground);
    pools.hold -= hold;
    return ground + hold;
  }

  private available(corpId: string, bodyId: string, commodity: string, excludeShipId?: string): number {
    let sum = 0;
    for (const c of this.groundContainers(corpId, bodyId)) {
      if (excludeShipId && c.ship_id === excludeShipId) continue;
      const lot = get<Lot>(this.db, "SELECT * FROM lots WHERE container_id = ? AND commodity = ?", c.id, commodity);
      if (lot) sum += Math.max(0, lot.tons - lot.reserved_tons);
    }
    return sum;
  }

  private inventoryMap(corpId: string, bodyId: string): Record<string, number> {
    const map: Record<string, number> = {};
    for (const c of this.groundContainers(corpId, bodyId)) {
      for (const lot of all<Lot>(this.db, "SELECT * FROM lots WHERE container_id = ?", c.id)) {
        map[lot.commodity] = tons((map[lot.commodity] ?? 0) + lot.tons);
      }
    }
    return this.zeroFill(map);
  }

  private addCommodity(containerId: string, commodity: string, amount: number): void {
    const qty = tons(amount);
    if (qty <= 0) return;
    const lot = get<Lot>(this.db, "SELECT * FROM lots WHERE container_id = ? AND commodity = ?", containerId, commodity);
    if (lot) run(this.db, "UPDATE lots SET tons = ? WHERE id = ?", tons(lot.tons + qty), lot.id);
    else run(this.db, "INSERT INTO lots (id, container_id, commodity, tons, reserved_tons) VALUES (?, ?, ?, ?, 0)", nid("lot"), containerId, commodity, qty);
  }

  private takeAvailable(containerId: string, commodity: string, want: number): number {
    const lot = get<Lot>(this.db, "SELECT * FROM lots WHERE container_id = ? AND commodity = ?", containerId, commodity);
    if (!lot) return 0;
    const got = tons(Math.min(Math.max(0, lot.tons - lot.reserved_tons), want));
    if (got <= 0) return 0;
    const left = tons(lot.tons - got);
    if (left <= 1e-9) run(this.db, "DELETE FROM lots WHERE id = ?", lot.id);
    else run(this.db, "UPDATE lots SET tons = ? WHERE id = ?", left, lot.id);
    this.reclaimSeizedBay(containerId);
    return got;
  }

  private draw(corpId: string, bodyId: string, commodity: string, want: number, excludeShipId?: string): number {
    let need = want;
    let got = 0;
    for (const c of this.groundContainers(corpId, bodyId)) {
      if (need <= 1e-9) break;
      if (excludeShipId && c.ship_id === excludeShipId) continue;
      const part = this.takeAvailable(c.id, commodity, need);
      got += part;
      need -= part;
    }
    return tons(got);
  }

  private drawHold(shipId: string, commodity: string, want: number): number {
    const hold = get<Container>(this.db, "SELECT * FROM containers WHERE ship_id = ? AND kind = 'hold'", shipId);
    if (!hold) return 0;
    return this.takeAvailable(hold.id, commodity, want);
  }

  private writeQuantum(key: string, pending: number): void {
    if (Math.abs(pending) <= 1e-15) this.quantum.delete(key);
    else this.quantum.set(key, pending);
  }

  /** Book `want` against the remainder stream and return what to move now. */
  private meteredWant(key: string, want: number, available: number): { take: number; covered: number } {
    const moved = settleQuantum(this.quantum.get(key) ?? 0, want, available);
    this.writeQuantum(key, moved.pending);
    return { take: moved.take, covered: moved.covered };
  }

  /** Credits, mint, rent, and production: no finite pile, so only the quantum is deferred. */
  private meteredAmount(key: string, amount: number): number {
    return this.meteredWant(key, amount, Number.POSITIVE_INFINITY).take;
  }

  private restoreQuantum(key: string, amount: number): void {
    if (!(amount > 1e-15)) return;
    this.writeQuantum(key, (this.quantum.get(key) ?? 0) + amount);
  }

  /**
   * Draw `want` from stock. The returned amount is the economic draw (what
   * fulfillment uses). The tonnes removed are the quantized part, and the rest
   * stays on the remainder stream until it reaches a micro-unit.
   */
  private drawMetered(key: string, want: number, available: number, pull: (qty: number) => number): number {
    const plan = this.meteredWant(key, want, available);
    if (!(plan.take > 0)) return plan.covered;
    const got = pull(plan.take);
    const miss = plan.take - got;
    if (miss > 1e-12) {
      this.restoreQuantum(key, miss);
      return Math.max(0, plan.covered - miss);
    }
    return plan.covered;
  }

  /** One corp's upkeep draw at a body. The key carries the sub-quantum remainder. */
  private drawUpkeep(corpId: string, bodyId: string, commodity: string, want: number): number {
    if (!(want > 0)) return 0;
    return this.drawMetered(`upkeep:${corpId}:${bodyId}:${commodity}`, want, this.available(corpId, bodyId, commodity), (qty) =>
      this.draw(corpId, bodyId, commodity, qty),
    );
  }

  /**
   * Warehouse, then bay, then the commodity's ship space.
   * Propellant uses parked tanks and never a dry hold. Other commodities use parked holds.
   * groundOnly stops after the bay, which is how a propellant refinery is capped.
   */
  private storeOutput(
    corpId: string,
    bodyId: string,
    commodity: string,
    amount: number,
    opts?: { excludeShipId?: string; groundOnly?: boolean },
  ): number {
    const containers = this.containersByStorageOrder(corpId, bodyId).filter((container) => {
      if (opts?.excludeShipId && container.ship_id === opts.excludeShipId) return false;
      if ((commodity === "propellant" || opts?.groundOnly) && container.kind === "hold") return false;
      return true;
    });
    let left = amount;
    left -= this.storeInto(containers, commodity, left);
    if (commodity === "propellant" && !opts?.groundOnly && left > 1e-9) {
      left -= this.storeInTanks(corpId, bodyId, left, opts?.excludeShipId);
    }
    return tons(Math.max(0, amount - left));
  }

  /** Same destinations as storeOutput, skipping the ship being unloaded. */
  private storeOutsideHold(corpId: string, ship: Ship, commodity: string, amount: number): number {
    return this.storeOutput(corpId, ship.body_id, commodity, amount, { excludeShipId: ship.id });
  }

  private storeInTanks(corpId: string, bodyId: string, amount: number, excludeShipId?: string): number {
    let left = amount;
    const ships = this.parkedShips(corpId, bodyId)
      .filter((ship) => ship.id !== excludeShipId)
      .sort((a, b) => a.id.localeCompare(b.id));
    for (const ship of ships) {
      if (left <= 1e-9) break;
      const room = Math.max(0, ship.tank_capacity - ship.tank_tons);
      const put = Math.min(room, left);
      if (put <= 1e-9) continue;
      run(this.db, "UPDATE ships SET tank_tons = ? WHERE id = ?", tons(ship.tank_tons + put), ship.id);
      left -= put;
    }
    return tons(amount - left);
  }

  private containersByStorageOrder(corpId: string, bodyId: string): Container[] {
    return [...this.groundContainers(corpId, bodyId)].sort((a, b) => this.kindRank(a.kind) - this.kindRank(b.kind));
  }

  private storeInto(containers: Container[], commodity: string, amount: number): number {
    let left = amount;
    for (const container of containers) {
      if (left <= 1e-9) break;
      const room = this.freeIn(container);
      const put = Math.min(room, left);
      if (put > 1e-9) {
        this.addCommodity(container.id, commodity, put);
        left -= put;
      }
    }
    return tons(amount - left);
  }

  private kindRank(kind: string): number {
    if (kind === "warehouse_owner") return 0;
    if (kind === "bay") return 1;
    return 2;
  }

  private holdMass(shipId: string): number {
    const hold = get<Container>(this.db, "SELECT * FROM containers WHERE ship_id = ? AND kind = 'hold'", shipId);
    if (!hold) return 0;
    return this.storedTons(hold.id);
  }

  private reserveLots(corpId: string, bodyId: string, commodity: string, amount: number, ref: { orderId?: string; offerId?: string }): void {
    let need = amount;
    for (const c of this.groundContainers(corpId, bodyId)) {
      if (need <= 1e-9) break;
      const lot = get<Lot>(this.db, "SELECT * FROM lots WHERE container_id = ? AND commodity = ?", c.id, commodity);
      if (!lot) continue;
      const free = Math.max(0, lot.tons - lot.reserved_tons);
      const take = tons(Math.min(free, need));
      if (take <= 0) continue;
      run(this.db, "UPDATE lots SET reserved_tons = ? WHERE id = ?", tons(lot.reserved_tons + take), lot.id);
      run(
        this.db,
        "INSERT INTO reservations (id, order_id, offer_id, lot_id, corp_id, tons, credits, commodity) VALUES (?, ?, ?, ?, ?, ?, 0, ?)",
        nid("res"),
        ref.orderId ?? null,
        ref.offerId ?? null,
        lot.id,
        corpId,
        take,
        commodity,
      );
      need -= take;
    }
    if (need > 1e-4) {
      throw new ApiError(
        400,
        "insufficient_goods",
        `Need ${tons(amount)} t of ${commodity} at ${this.bodyName(bodyId)} but only ${tons(amount - need)} t is unreserved. Buy or unload more, or lower the quantity.`,
        { commodity, bodyId, needed: amount, available: tons(amount - need) },
      );
    }
  }

  private isExchange(order: { exchange?: number; corp_id: string | null }): boolean {
    return order.exchange === 1 || order.corp_id == null;
  }

  private releaseOrderReservations(order: Order): void {
    if (this.isExchange(order)) {
      if (order.side === "buy") this.releasePurseReserve(order.body_id, order.qty_remaining * order.price * (1 + FEE));
      else this.releaseStockReserve(order.body_id, order.commodity, order.qty_remaining);
      return;
    }
    const rows = all<{ id: string; lot_id: string; tons: number; credits: number }>(
      this.db,
      "SELECT * FROM reservations WHERE order_id = ?",
      order.id,
    );
    for (const res of rows) {
      if (res.lot_id) {
        const lot = get<Lot>(this.db, "SELECT * FROM lots WHERE id = ?", res.lot_id);
        if (lot) {
          const next = Math.max(0, tons(lot.reserved_tons - res.tons));
          run(this.db, "UPDATE lots SET reserved_tons = ? WHERE id = ?", next, lot.id);
        }
      }
      run(this.db, "DELETE FROM reservations WHERE id = ?", res.id);
    }
    if (order.side === "buy" && order.corp_id) {
      const corp = this.requireCorp(order.corp_id);
      const release = order.qty_remaining * order.price * (1 + FEE);
      run(this.db, "UPDATE corporations SET reserved_credits = ? WHERE id = ?", Math.max(0, tons(corp.reserved_credits - release)), corp.id);
    }
  }

  // --- market ------------------------------------------------------------------

  placeOrder(
    corpId: string,
    input: { bodyId: string; commodity: string; side: string; quantity: number; price: number; standingId?: string },
  ): {
    id: string;
    filled: number;
    resting: number;
    feeRate: number;
    notional: number;
    fee: number;
    buyerPaid: number;
    sellerReceived: number;
    fills: Array<{ tons: number; price: number; notional: number; fee: number }>;
  } {
    const bodyId = this.body(input.bodyId);
    this.assertExchangeOpen(bodyId);
    const commodity = this.commodity(input.commodity);
    const side = input.side;
    if (side !== "buy" && side !== "sell") {
      throw new ApiError(400, "bad_side", 'side must be "buy" or "sell".');
    }
    const quantity = pos(input.quantity, "quantity");
    const price = pos(input.price, "price");
    const corp = this.requireCorp(corpId);
    if (side === "buy") {
      const space = this.freeStorage(corpId, bodyId, commodity);
      if (space + 1e-6 < quantity) {
        const where =
          commodity === "propellant"
            ? "Propellant storage is your warehouse, a rented bay, or a tank on a ship orbiting there with no filed flight."
            : "Rent a bay (POST /api/leases) or unload a ship before placing the buy.";
        throw new ApiError(
          400,
          "insufficient_storage",
          `Buying ${quantity} t needs free storage at ${this.bodyName(bodyId)}, and you have ${tons(space)} t free. ${where}`,
          { freeTons: tons(space), quantity, bodyId },
        );
      }
      const reserve = quantity * price * (1 + FEE);
      this.assertCanSpend(corp, reserve, "buy");
      const freeCredits = corp.credits - corp.reserved_credits;
      if (freeCredits + 1e-6 < reserve) {
        throw new ApiError(
          400,
          "insufficient_credits",
          `This buy reserves ${reserve.toFixed(2)} credits (${quantity} t at ${price} plus the ${(FEE * 100).toFixed(1)}% exchange fee). You have ${freeCredits.toFixed(2)} credits free of ${corp.credits.toFixed(2)} (${corp.reserved_credits.toFixed(2)} already reserved). Lower the price or quantity, or cancel other bids.`,
          { needed: reserve, freeCredits, credits: corp.credits },
        );
      }
      this.assertReserveRoom(corp, reserve, `This buy reserves ${reserve.toFixed(2)} cr.`);
      run(this.db, "UPDATE corporations SET reserved_credits = ? WHERE id = ?", tons(corp.reserved_credits + reserve), corp.id);
    } else {
      const have = this.available(corpId, bodyId, commodity);
      if (have + 1e-6 < quantity) {
        throw new ApiError(
          400,
          "insufficient_goods",
          `You have ${tons(have)} t of unreserved ${commodity} at ${this.bodyName(bodyId)}, not ${quantity} t. Produce it, buy it, or unload it from a ship at ${this.bodyName(bodyId)} first.`,
          { have: tons(have), quantity, commodity, bodyId },
        );
      }
    }
    const id = nid("ord");
    run(
      this.db,
      "INSERT INTO orders (id, body_id, corp_id, commodity, side, qty_remaining, price, status, standing_id, created_sim_time) VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)",
      id,
      bodyId,
      corpId,
      commodity,
      side,
      quantity,
      price,
      input.standingId ?? null,
      this.simTime,
    );
    if (side === "sell") this.reserveLots(corpId, bodyId, commodity, quantity, { orderId: id });
    const before = quantity;
    const mark = this.pendingFills.length;
    this.matchCommodity(bodyId, commodity);
    const mine = this.pendingFills.slice(mark).filter((fill) => fill.buyId === id || fill.sellId === id);
    const after = get<Order>(this.db, "SELECT * FROM orders WHERE id = ?", id);
    const filled = tons(before - (after?.status === "open" ? after.qty_remaining : 0));
    const notional = tons(mine.reduce((sum, fill) => sum + fill.notional, 0));
    const fee = tons(mine.reduce((sum, fill) => sum + fill.fee, 0));
    this.pendingFills.splice(mark);
    return {
      id,
      filled,
      resting: tons(after?.status === "open" ? after.qty_remaining : 0),
      feeRate: FEE,
      notional,
      fee,
      buyerPaid: side === "buy" ? tons(notional + fee) : 0,
      sellerReceived: side === "sell" ? notional : 0,
      fills: mine.map((fill) => ({ tons: fill.tons, price: fill.price, notional: fill.notional, fee: fill.fee })),
    };
  }

  cancelOrder(corpId: string, orderId: string): void {
    const order = get<Order>(this.db, "SELECT * FROM orders WHERE id = ?", orderId);
    if (!order || order.status !== "open") {
      throw new ApiError(404, "not_found", `No open order ${orderId}. List your open orders in GET /api/me/briefing under orders.`);
    }
    if (order.corp_id !== corpId) throw new ApiError(403, "not_owner", "You can only cancel your own orders.");
    this.releaseOrderReservations(order);
    run(this.db, "UPDATE orders SET status = 'cancelled', qty_remaining = 0 WHERE id = ?", order.id);
  }

  private matchAll(): void {
    const bodies = new Set<string>();
    for (const row of all<{ body_id: string }>(this.db, "SELECT DISTINCT body_id FROM orders WHERE status = 'open'")) bodies.add(row.body_id);
    for (const row of all<{ body_id: string }>(this.db, "SELECT DISTINCT body_id FROM space_bids WHERE status = 'open'")) bodies.add(row.body_id);
    for (const row of all<{ body_id: string }>(this.db, "SELECT DISTINCT body_id FROM warehouses WHERE listed_tons > 0")) bodies.add(row.body_id);
    for (const bodyId of bodies) {
      for (const commodity of COMMODITIES) this.matchCommodity(bodyId, commodity);
      this.matchSpace(bodyId);
    }
    this.pendingFills = [];
  }

  private matchCommodity(bodyId: string, commodity: string): void {
    for (let guard = 0; guard < 200; guard++) {
      const buy = get<Order>(
        this.db,
        "SELECT * FROM orders WHERE body_id = ? AND commodity = ? AND side = 'buy' AND status = 'open' AND qty_remaining > 1e-8 ORDER BY price DESC, created_sim_time ASC LIMIT 1",
        bodyId,
        commodity,
      );
      const sell = get<Order>(
        this.db,
        "SELECT * FROM orders WHERE body_id = ? AND commodity = ? AND side = 'sell' AND status = 'open' AND qty_remaining > 1e-8 ORDER BY price ASC, created_sim_time ASC LIMIT 1",
        bodyId,
        commodity,
      );
      if (!buy || !sell || buy.price + 1e-9 < sell.price) return;
      const buyExchange = this.isExchange(buy);
      const sellExchange = this.isExchange(sell);
      if (buyExchange && sellExchange) {
        const newer = buy.created_sim_time >= sell.created_sim_time ? buy : sell;
        this.forceCancel(newer, "Cancelled a local-exchange quote that crossed another local-exchange quote.");
        continue;
      }
      if (!buyExchange && !sellExchange && buy.corp_id === sell.corp_id) {
        this.forceCancel(sell, "Cancelled a self-crossing sell so the book cannot trade with itself.");
        continue;
      }
      let space = Number.POSITIVE_INFINITY;
      if (!buyExchange) {
        space = this.freeStorage(buy.corp_id!, bodyId, commodity);
        if (space <= 1e-6) {
          this.forceCancel(buy, `Buy cancelled: no free storage left at ${this.bodyName(bodyId)} to receive ${commodity}.`);
          continue;
        }
      }
      const price = buy.created_sim_time <= sell.created_sim_time ? buy.price : sell.price;
      let qty = Math.min(buy.qty_remaining, sell.qty_remaining, space);
      if (buyExchange) {
        const purse = this.readPurse(bodyId);
        const unit = price * (1 + FEE);
        const affordable = unit > 1e-12 ? purse.credits / unit : 0;
        qty = Math.min(qty, affordable);
        if (qty <= 1e-8) {
          this.forceCancel(buy, "Buy cancelled: the local exchange purse cannot cover the price and the buyer fee.");
          continue;
        }
      }
      const touched = new Set<string>();
      let taken = 0;
      if (sellExchange) {
        const stock = this.readStock(bodyId, commodity);
        taken = tons(Math.min(qty, stock.tons, stock.reserved_tons));
        if (taken <= 1e-8) {
          this.forceCancel(sell, "Sell cancelled: the local exchange no longer holds that commodity.");
          continue;
        }
      } else {
        const reservations = all<{ id: string; lot_id: string; tons: number }>(
          this.db,
          "SELECT * FROM reservations WHERE order_id = ? AND tons > 1e-9 ORDER BY id",
          sell.id,
        );
        let left = qty;
        for (const res of reservations) {
          if (left <= 1e-9) break;
          const lot = get<Lot>(this.db, "SELECT * FROM lots WHERE id = ?", res.lot_id);
          if (!lot) {
            run(this.db, "DELETE FROM reservations WHERE id = ?", res.id);
            continue;
          }
          touched.add(lot.container_id);
          const part = tons(Math.min(left, res.tons, lot.tons, lot.reserved_tons));
          if (part <= 0) continue;
          const nextTons = tons(lot.tons - part);
          const nextRes = tons(lot.reserved_tons - part);
          if (nextTons <= 1e-9) run(this.db, "DELETE FROM lots WHERE id = ?", lot.id);
          else run(this.db, "UPDATE lots SET tons = ?, reserved_tons = ? WHERE id = ?", nextTons, Math.max(0, nextRes), lot.id);
          const resLeft = tons(res.tons - part);
          if (resLeft <= 1e-9) run(this.db, "DELETE FROM reservations WHERE id = ?", res.id);
          else run(this.db, "UPDATE reservations SET tons = ? WHERE id = ?", resLeft, res.id);
          taken += part;
          left -= part;
        }
        if (taken <= 1e-8) {
          this.forceCancel(sell, "Sell cancelled: the escrowed cargo was no longer in the container.");
          continue;
        }
      }
      let moved = taken;
      if (!buyExchange) {
        const stored = this.storeOutput(buy.corp_id!, bodyId, commodity, taken);
        if (stored + 1e-6 < taken) {
          const back = tons(taken - stored);
          if (!sellExchange && sell.corp_id) this.storeOutput(sell.corp_id, bodyId, commodity, back);
          moved = stored;
        }
      }
      if (moved <= 1e-8) {
        this.forceCancel(buy, `Buy cancelled: no free storage left at ${this.bodyName(bodyId)} to receive ${commodity}.`);
        continue;
      }
      if (sellExchange) this.addBodyStock(bodyId, commodity, -moved, -moved);
      if (buyExchange) this.addBodyStock(bodyId, commodity, moved, 0);
      const notional = tons(moved * price);
      const fee = tons(notional * FEE);
      const buyerPaid = tons(notional + fee);
      const buyer = buyExchange ? null : this.requireCorp(buy.corp_id!);
      const seller = sellExchange ? null : this.requireCorp(sell.corp_id!);
      if (buyExchange) {
        this.spendPurse(bodyId, buyerPaid, moved * buy.price * (1 + FEE));
      } else if (buyer) {
        const release = moved * buy.price * (1 + FEE);
        this.debitCredits(buyer.id, buyerPaid);
        run(
          this.db,
          "UPDATE corporations SET reserved_credits = ? WHERE id = ?",
          Math.max(0, tons(buyer.reserved_credits - release)),
          buyer.id,
        );
      }
      if (sellExchange) this.addPurse(bodyId, notional);
      else if (seller) this.receiveCredits(seller.id, notional);
      this.shrinkOrder(buy, moved);
      this.shrinkOrder(sell, moved);
      for (const containerId of touched) this.reclaimSeizedBay(containerId);
      const buyerName = buyer?.name ?? LOCAL_EXCHANGE_NAME;
      const sellerName = seller?.name ?? LOCAL_EXCHANGE_NAME;
      const payload = {
        bodyId,
        commodity,
        tons: tons(moved),
        price,
        notional,
        fee,
        feeRate: FEE,
        buyerId: buyer?.id ?? null,
        sellerId: seller?.id ?? null,
        buyerName,
        sellerName,
        marketMakerBuy: buyExchange,
        marketMakerSell: sellExchange,
        buyOrderId: buy.id,
        sellOrderId: sell.id,
        buyerPaid,
        sellerReceived: notional,
      };
      this.pendingFills.push({ buyId: buy.id, sellId: sell.id, tons: tons(moved), price, notional, fee });
      const message = `${buyerName} bought ${tons(moved)} t of ${commodity} from ${sellerName} at ${this.bodyName(bodyId)}. Buyer paid ${buyerPaid} cr (${notional} cr plus ${fee} cr fee). Seller received ${notional} cr.`;
      this.recordFill(message, payload, buyer?.id ?? null, seller?.id ?? null);
    }
  }

  private shrinkOrder(order: Order, filled: number): void {
    const left = tons(order.qty_remaining - filled);
    if (left <= 1e-6) {
      if (order.side === "buy") {
        const leftover = left > 0 ? left : 0;
        const release = Math.max(0, leftover) * order.price * (1 + FEE);
        if (release > 0) {
          if (this.isExchange(order)) this.releasePurseReserve(order.body_id, release);
          else if (order.corp_id) {
            const corp = this.requireCorp(order.corp_id);
            run(this.db, "UPDATE corporations SET reserved_credits = ? WHERE id = ?", Math.max(0, tons(corp.reserved_credits - release)), corp.id);
          }
        }
      }
      run(this.db, "UPDATE orders SET qty_remaining = 0, status = 'filled' WHERE id = ?", order.id);
      if (order.side === "sell") this.releaseOrderReservations({ ...order, qty_remaining: 0, side: "sell" });
    } else {
      run(this.db, "UPDATE orders SET qty_remaining = ? WHERE id = ?", left, order.id);
    }
  }

  private forceCancel(order: Order, message: string, opts?: { silent?: boolean }): void {
    const fresh = get<Order>(this.db, "SELECT * FROM orders WHERE id = ?", order.id);
    if (!fresh || fresh.status !== "open") return;
    this.releaseOrderReservations(fresh);
    run(this.db, "UPDATE orders SET status = 'cancelled', qty_remaining = 0 WHERE id = ?", fresh.id);
    if (opts?.silent) return;
    this.log("order_cancelled", message, { corpId: fresh.corp_id, public: false });
  }

  placeStanding(corpId: string, input: { bodyId: string; commodity: string; side: string; targetTons: number; limitPrice: number; batchTons: number }): { id: string } {
    const bodyId = this.body(input.bodyId);
    this.assertExchangeOpen(bodyId);
    const commodity = this.commodity(input.commodity);
    if (input.side !== "buy" && input.side !== "sell") throw new ApiError(400, "bad_side", 'side must be "buy" or "sell".');
    const target = pos(input.targetTons, "targetTons");
    const limit = pos(input.limitPrice, "limitPrice");
    const batch = pos(input.batchTons, "batchTons");
    const id = nid("std");
    run(
      this.db,
      "INSERT INTO standing_orders (id, corp_id, body_id, commodity, side, target_tons, limit_price, batch_tons, active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)",
      id,
      corpId,
      bodyId,
      commodity,
      input.side,
      target,
      limit,
      batch,
    );
    this.syncStanding();
    this.matchAll();
    return { id };
  }

  cancelStanding(corpId: string, id: string): void {
    const row = get<{ id: string; corp_id: string }>(this.db, "SELECT * FROM standing_orders WHERE id = ?", id);
    if (!row) throw new ApiError(404, "not_found", `No standing order ${id}.`);
    if (row.corp_id !== corpId) throw new ApiError(403, "not_owner", "You can only cancel your own standing orders.");
    run(this.db, "UPDATE standing_orders SET active = 0 WHERE id = ?", id);
    const open = all<Order>(this.db, "SELECT * FROM orders WHERE standing_id = ? AND status = 'open'", id);
    for (const order of open) this.forceCancel(order, "Cancelled because the standing order was removed.");
  }

  private syncStanding(): void {
    const rows = all<{
      id: string;
      corp_id: string;
      body_id: string;
      commodity: string;
      side: string;
      target_tons: number;
      limit_price: number;
      batch_tons: number;
    }>(this.db, "SELECT * FROM standing_orders WHERE active = 1");
    const buyCorps = new Set<string>();
    const paused = new Set<string>();
    for (const row of rows) {
      const open = get<Order>(this.db, "SELECT * FROM orders WHERE standing_id = ? AND status = 'open'", row.id);
      if (open) continue;
      if (row.side === "buy") {
        buyCorps.add(row.corp_id);
        const negative = creditsAreNegative(this.requireCorp(row.corp_id).credits);
        if (this.belowRunway(row.corp_id)) paused.add(row.corp_id);
        // Negative credits are reported on the standing order. Do not log a rejection every tick.
        if (negative || paused.has(row.corp_id)) continue;
      }
      const have = this.available(row.corp_id, row.body_id, row.commodity);
      try {
        this.savepoint("standing", () => {
          const minQty = Math.min(row.batch_tons, STANDING_MIN_ORDER_TONS);
          if (row.side === "buy" && have < row.target_tons - 1e-6) {
            const qty = Math.min(row.batch_tons, row.target_tons - have);
            if (qty + 1e-12 >= minQty) this.placeOrder(row.corp_id, { bodyId: row.body_id, commodity: row.commodity, side: "buy", quantity: qty, price: row.limit_price, standingId: row.id });
          } else if (row.side === "sell" && have > row.target_tons + 1e-6) {
            const qty = Math.min(row.batch_tons, have - row.target_tons);
            if (qty + 1e-12 >= minQty) this.placeOrder(row.corp_id, { bodyId: row.body_id, commodity: row.commodity, side: "sell", quantity: qty, price: row.limit_price, standingId: row.id });
          }
        });
      } catch (error) {
        if (error instanceof ApiError && REJECTION_CODES.has(error.code)) {
          this.recordActionRejected(row.corp_id, `standing-${row.side}`, error.code, error.message);
        }
        /* unmet standing orders wait for storage, credits, or stock */
      }
    }
    for (const corpId of buyCorps) this.syncStandingPause(corpId, paused.has(corpId));
  }

  // --- warehouses --------------------------------------------------------------

  listWarehouse(corpId: string, warehouseId: string, tonsToList: number, rate: number): void {
    const wh = this.warehouse(warehouseId);
    if (wh.owner_corp_id !== corpId) throw new ApiError(403, "not_owner", "Only the warehouse owner can list spare capacity.");
    const qty = Number(tonsToList);
    if (!Number.isFinite(qty) || qty < 0) throw new ApiError(400, "bad_number", "tons must be 0 or more. Use 0 to delist.");
    if (qty === 0) {
      run(this.db, "UPDATE warehouses SET listed_tons = 0, listed_rate = NULL WHERE id = ?", wh.id);
      return;
    }
    const price = pos(rate, "rate");
    const space = this.warehouseSpace(wh);
    const free = space.free;
    if (qty > free + 1e-4) {
      const held = space.seized > 1e-6 ? `, ${tons(space.seized)} t still occupied by reserved cargo from a seized bay` : "";
      throw new ApiError(
        400,
        "insufficient_space",
        `Only ${tons(Math.max(0, free))} t of ${wh.name} is free to list (${wh.capacity_tons} t total, ${tons(space.leased)} t leased, ${tons(space.ownerStored)} t of your own cargo${held}). Lower tons or move cargo out.`,
        { free: tons(Math.max(0, free)) },
      );
    }
    run(this.db, "UPDATE warehouses SET listed_tons = ?, listed_rate = ? WHERE id = ?", qty, price, wh.id);
    this.matchSpace(wh.body_id);
  }

  placeSpaceBid(corpId: string, bodyIdRaw: string, tonsWanted: number, maxRate: number): { id: string } {
    const bodyId = this.body(bodyIdRaw);
    const qty = pos(tonsWanted, "tons");
    const rate = pos(maxRate, "maxRate");
    const id = nid("sbid");
    run(
      this.db,
      "INSERT INTO space_bids (id, corp_id, body_id, tons, max_rate, status, created_sim_time) VALUES (?, ?, ?, ?, ?, 'open', ?)",
      id,
      corpId,
      bodyId,
      qty,
      rate,
      this.simTime,
    );
    this.matchSpace(bodyId);
    return { id };
  }

  takeLease(corpId: string, warehouseId: string, amount: number): { leaseId: string } {
    const wh = this.warehouse(warehouseId);
    const qty = pos(amount, "tons");
    if (wh.listed_rate == null || wh.listed_tons <= 0) {
      throw new ApiError(400, "not_listed", `${wh.name} at ${this.bodyName(wh.body_id)} is not listing space. Check GET /api/markets/${wh.body_id} space.asks.`);
    }
    if (qty > wh.listed_tons + 1e-6) {
      throw new ApiError(
        400,
        "insufficient_space",
        `${wh.name} lists ${tons(wh.listed_tons)} t at ${wh.listed_rate} cr per ton per game-day. Ask for that much or less.`,
        { listed: wh.listed_tons, rate: wh.listed_rate },
      );
    }
    const leaseId = this.createLease(corpId, wh, qty, wh.listed_rate);
    return { leaseId };
  }

  private createLease(tenantId: string, wh: Warehouse, amount: number, rate: number): string {
    if (wh.owner_corp_id === tenantId) {
      throw new ApiError(400, "own_warehouse", "You own that warehouse, so you already control its free space. List it if you want someone else to rent it.");
    }
    const free = this.warehouseSpace(wh).free;
    if (amount > free + 1e-4) {
      throw new ApiError(400, "insufficient_space", `Only ${tons(Math.max(0, free))} t can be leased in ${wh.name} right now.`);
    }
    const id = nid("lease");
    run(
      this.db,
      "INSERT INTO leases (id, warehouse_id, tenant_corp_id, tons, rate_per_ton_day, accrued_unpaid, unpaid_since, status, created_sim_time) VALUES (?, ?, ?, ?, ?, 0, NULL, 'active', ?)",
      id,
      wh.id,
      tenantId,
      amount,
      rate,
      this.simTime,
    );
    run(
      this.db,
      "INSERT INTO containers (id, kind, body_id, owner_corp_id, capacity_tons, warehouse_id, lease_id, ship_id) VALUES (?, 'bay', ?, ?, ?, ?, ?, NULL)",
      nid("box"),
      wh.body_id,
      tenantId,
      amount,
      wh.id,
      id,
    );
    run(this.db, "UPDATE warehouses SET listed_tons = ? WHERE id = ?", tons(Math.max(0, wh.listed_tons - amount)), wh.id);
    this.assignOwnerCapacity(wh);
    const tenant = this.requireCorp(tenantId);
    const ownerCorp = this.requireCorp(wh.owner_corp_id);
    this.log(
      "lease",
      `${tenant.name} leased ${tons(amount)} t in ${wh.name} at ${this.bodyName(wh.body_id)} from ${ownerCorp.name} for ${rate} cr/t/day. Rent is collected automatically. After ${GRACE_S / 86400} unpaid game-days the landlord may seize cargo.`,
      {
        public: true,
        corpIds: [tenantId, wh.owner_corp_id],
        payload: { leaseId: id, bodyId: wh.body_id, tons: tons(amount), rate, tenantId, landlordId: wh.owner_corp_id },
      },
    );
    return id;
  }

  private matchSpace(bodyId: string): void {
    for (let guard = 0; guard < 50; guard++) {
      const bid = get<{ id: string; corp_id: string; tons: number; max_rate: number }>(
        this.db,
        "SELECT * FROM space_bids WHERE body_id = ? AND status = 'open' AND tons > 1e-6 ORDER BY max_rate DESC, created_sim_time ASC LIMIT 1",
        bodyId,
      );
      if (!bid) return;
      const wh = get<Warehouse>(
        this.db,
        "SELECT * FROM warehouses WHERE body_id = ? AND listed_tons > 1e-6 AND listed_rate IS NOT NULL AND listed_rate <= ? AND owner_corp_id != ? ORDER BY listed_rate ASC LIMIT 1",
        bodyId,
        bid.max_rate,
        bid.corp_id,
      );
      if (!wh || wh.listed_rate == null) return;
      const qty = Math.min(bid.tons, wh.listed_tons);
      try {
        this.savepoint("space", () => this.createLease(bid.corp_id, wh, qty, wh.listed_rate!));
      } catch {
        return;
      }
      const left = tons(bid.tons - qty);
      if (left <= 1e-6) run(this.db, "UPDATE space_bids SET tons = 0, status = 'filled' WHERE id = ?", bid.id);
      else run(this.db, "UPDATE space_bids SET tons = ? WHERE id = ?", left, bid.id);
    }
  }

  seizeLease(corpId: string, leaseId: string): { seizedTons: number } {
    const lease = this.lease(leaseId);
    const wh = this.warehouse(lease.warehouse_id);
    if (wh.owner_corp_id !== corpId) throw new ApiError(403, "not_owner", "Only the landlord can seize a lease.");
    if (lease.status !== "active") throw new ApiError(400, "bad_lease", `Lease ${leaseId} is ${lease.status}, not active.`);
    if (!this.leaseSeizable(lease)) {
      const wait = lease.unpaid_since == null ? GRACE_S : Math.max(0, GRACE_S - (this.simTime - lease.unpaid_since));
      throw new ApiError(
        400,
        "not_seizable",
        `Unpaid balance is ${lease.accrued_unpaid.toFixed(2)} cr. Seizure opens after ${GRACE_S / 86400} game-days unpaid. About ${(wait / 86400).toFixed(2)} game-days of grace remain. Rent is collected automatically when the tenant has free credits.`,
        { accrued: lease.accrued_unpaid, graceDays: GRACE_S / 86400 },
      );
    }
    const bay = get<Container>(this.db, "SELECT * FROM containers WHERE lease_id = ?", lease.id);
    let seized = 0;
    if (bay) {
      // Only unreserved tonnes are taken. Reserved tonnes stay on the same lots, still
      // owned by the tenant, so the offer or sell order that reserved them still matches.
      const owner = this.ownerContainer(wh.id);
      for (const lot of all<Lot>(this.db, "SELECT * FROM lots WHERE container_id = ?", bay.id)) {
        const reserved = tons(Math.min(lot.tons, Math.max(0, lot.reserved_tons)));
        const freeLots = tons(lot.tons - reserved);
        if (freeLots > 0) {
          this.addCommodity(owner.id, lot.commodity, freeLots);
          seized += freeLots;
        }
        if (reserved <= 1e-9) run(this.db, "DELETE FROM lots WHERE id = ?", lot.id);
        else run(this.db, "UPDATE lots SET tons = ?, reserved_tons = ? WHERE id = ?", reserved, reserved, lot.id);
      }
      run(this.db, "UPDATE containers SET capacity_tons = ? WHERE id = ?", tons(this.storedTons(bay.id)), bay.id);
    }
    run(this.db, "UPDATE leases SET status = 'seized', accrued_unpaid = 0 WHERE id = ?", lease.id);
    this.assignOwnerCapacity(wh);
    const retained = bay ? tons(this.storedTons(bay.id)) : 0;
    const message =
      retained > 1e-9
        ? `Landlord seized ${tons(seized)} t of unreserved cargo from lease ${lease.id} at ${this.bodyName(wh.body_id)}. ${retained} t stayed in the bay, still reserved.`
        : `Landlord seized ${tons(seized)} t from lease ${lease.id} at ${this.bodyName(wh.body_id)}.`;
    this.log("seizure", message, {
      public: true,
      corpIds: [lease.tenant_corp_id, corpId],
      payload: { leaseId, tons: tons(seized), retainedTons: retained, tenantId: lease.tenant_corp_id, landlordId: corpId },
    });
    return { seizedTons: tons(seized) };
  }

  endLease(corpId: string, leaseId: string): void {
    const lease = this.lease(leaseId);
    if (lease.tenant_corp_id !== corpId) throw new ApiError(403, "not_owner", "Only the tenant can end a lease early.");
    if (lease.status !== "active") throw new ApiError(400, "bad_lease", `Lease ${leaseId} is already ${lease.status}.`);
    if (lease.accrued_unpaid > 1e-4) {
      throw new ApiError(
        400,
        "rent_unpaid",
        `This lease still owes ${lease.accrued_unpaid.toFixed(2)} cr. Credits are applied to rent automatically on the sim tick once they are not reserved by bids. Clear the balance before ending the lease, or the landlord can seize after the grace period.`,
      );
    }
    const bay = get<Container>(this.db, "SELECT * FROM containers WHERE lease_id = ?", lease.id);
    if (bay && this.storedTons(bay.id) > 1e-6) {
      throw new ApiError(
        400,
        "bay_not_empty",
        `The bay still holds ${tons(this.storedTons(bay.id))} t. Sell it, move it into a ship with POST /api/ships/:id/load, or otherwise empty the bay before ending the lease.`,
      );
    }
    const wh = this.warehouse(lease.warehouse_id);
    if (bay) run(this.db, "DELETE FROM containers WHERE id = ?", bay.id);
    run(this.db, "UPDATE leases SET status = 'ended' WHERE id = ?", lease.id);
    this.assignOwnerCapacity(wh);
  }

  private leaseSeizable(lease: Lease): boolean {
    return lease.accrued_unpaid > 1e-4 && lease.unpaid_since != null && this.simTime - lease.unpaid_since >= GRACE_S;
  }

  /** Active bays in one station. storedTons is the bay's stock. Seize returns seizedTons, which is not this field. */
  private warehouseLeases(warehouseId: string): Array<{
    id: string;
    tenantId: string;
    tenantName: string;
    tons: number;
    rate: number;
    unpaid: number;
    seizable: boolean;
    storedTons: number;
  }> {
    return all<Lease>(this.db, "SELECT * FROM leases WHERE warehouse_id = ? AND status = 'active' ORDER BY created_sim_time", warehouseId).map((lease) => {
      const tenant = this.requireCorp(lease.tenant_corp_id);
      const bay = get<Container>(this.db, "SELECT * FROM containers WHERE lease_id = ?", lease.id);
      return {
        id: lease.id,
        tenantId: tenant.id,
        tenantName: tenant.name,
        tons: lease.tons,
        rate: lease.rate_per_ton_day,
        unpaid: lease.accrued_unpaid,
        seizable: this.leaseSeizable(lease),
        storedTons: bay ? tons(this.storedTons(bay.id)) : 0,
      };
    });
  }

  private tenantLeaseView(lease: Lease): {
    id: string;
    warehouseId: string;
    warehouseName: string;
    tons: number;
    rate: number;
    unpaid: number;
    seizable: boolean;
    storedTons: number;
  } {
    const wh = this.warehouse(lease.warehouse_id);
    const bay = get<Container>(this.db, "SELECT * FROM containers WHERE lease_id = ?", lease.id);
    return {
      id: lease.id,
      warehouseId: wh.id,
      warehouseName: wh.name,
      tons: lease.tons,
      rate: lease.rate_per_ton_day,
      unpaid: lease.accrued_unpaid,
      seizable: this.leaseSeizable(lease),
      storedTons: bay ? tons(this.storedTons(bay.id)) : 0,
    };
  }

  private leasedTons(warehouseId: string): number {
    const row = get<{ s: number }>(this.db, "SELECT COALESCE(SUM(tons), 0) AS s FROM leases WHERE warehouse_id = ? AND status = 'active'", warehouseId);
    return row?.s ?? 0;
  }

  /** Capacity a seized bay still holds for reserved cargo that was not taken. */
  private seizedBayCapacity(warehouseId: string): number {
    const row = get<{ s: number }>(
      this.db,
      `SELECT COALESCE(SUM(c.capacity_tons), 0) AS s
       FROM containers c
       JOIN leases l ON l.id = c.lease_id
       WHERE c.warehouse_id = ? AND c.kind = 'bay' AND l.status = 'seized'`,
      warehouseId,
    );
    return row?.s ?? 0;
  }

  private warehouseSpace(wh: Warehouse): { leased: number; ownerStored: number; seized: number; free: number } {
    const owner = this.ownerContainer(wh.id);
    const leased = this.leasedTons(wh.id);
    const ownerStored = this.storedTons(owner.id);
    const seized = this.seizedBayCapacity(wh.id);
    return { leased, ownerStored, seized, free: wh.capacity_tons - leased - ownerStored - seized };
  }

  /** Owner-box capacity is warehouse capacity minus active leases and seized bays that still hold cargo. */
  private assignOwnerCapacity(wh: Warehouse): void {
    const owner = this.ownerContainer(wh.id);
    const held = this.leasedTons(wh.id) + this.seizedBayCapacity(wh.id);
    run(this.db, "UPDATE containers SET capacity_tons = ? WHERE id = ?", tons(Math.max(0, wh.capacity_tons - held)), owner.id);
  }

  /** When cargo leaves a seized bay, return that space to the landlord. */
  private reclaimSeizedBay(containerId: string): void {
    const container = get<Container>(this.db, "SELECT * FROM containers WHERE id = ?", containerId);
    if (!container || container.kind !== "bay" || !container.lease_id || !container.warehouse_id) return;
    const lease = get<Lease>(this.db, "SELECT * FROM leases WHERE id = ?", container.lease_id);
    if (!lease || lease.status !== "seized") return;
    const stored = tons(this.storedTons(container.id));
    if (stored + 1e-9 >= container.capacity_tons) return;
    run(this.db, "UPDATE containers SET capacity_tons = ? WHERE id = ?", stored, container.id);
    this.assignOwnerCapacity(this.warehouse(container.warehouse_id));
  }

  private addSeizedBayBodies(corpId: string, bodies: Set<string>): void {
    const rows = all<{ body_id: string }>(
      this.db,
      `SELECT DISTINCT c.body_id AS body_id
       FROM containers c
       JOIN leases l ON l.id = c.lease_id
       WHERE c.owner_corp_id = ? AND c.kind = 'bay' AND l.status = 'seized' AND c.capacity_tons > 1e-6`,
      corpId,
    );
    for (const row of rows) bodies.add(row.body_id);
  }

  private ownerContainer(warehouseId: string): Container {
    const row = get<Container>(this.db, "SELECT * FROM containers WHERE warehouse_id = ? AND kind = 'warehouse_owner'", warehouseId);
    if (!row) throw new ApiError(500, "corrupt", `Warehouse ${warehouseId} has no owner container.`);
    return row;
  }

  // --- assets and construction -------------------------------------------------

  listAsset(corpId: string, assetType: string, assetId: string, price: number | null): void {
    if (assetType === "ship") {
      const ship = this.ship(assetId);
      if (ship.owner_corp_id !== corpId) throw new ApiError(403, "not_owner", "You do not own that ship.");
      if (ship.state !== "orbiting" || ship.flight_json) {
        throw new ApiError(400, "ship_busy", "Only an orbiting ship with no filed flight plan can be listed. Wait until it arrives, or cancel the launch.");
      }
      const previous = ship.ask_price;
      run(this.db, "UPDATE ships SET ask_price = ? WHERE id = ?", price, ship.id);
      this.noteDelist(corpId, "ship", ship.id, ship.name, previous, price);
      return;
    }
    if (assetType === "facility") {
      const fac = this.facility(assetId);
      if (fac.owner_corp_id !== corpId) throw new ApiError(403, "not_owner", "You do not own that facility.");
      if (fac.kind === "shipyard" && price != null) {
        const building = this.yardJob(fac.id);
        if (building) {
          throw new ApiError(400, "yard_busy", `${fac.name} is building ${building.id}. Cancel that ship before listing the yard.`);
        }
      }
      const previous = fac.ask_price;
      run(this.db, "UPDATE facilities SET ask_price = ? WHERE id = ?", price, fac.id);
      this.noteDelist(corpId, "facility", fac.id, fac.name, previous, price);
      return;
    }
    if (assetType === "warehouse") {
      const wh = this.warehouse(assetId);
      if (wh.owner_corp_id !== corpId) throw new ApiError(403, "not_owner", "You do not own that warehouse.");
      const owner = this.ownerContainer(wh.id);
      if (price != null && this.storedTons(owner.id) > 1e-6) {
        throw new ApiError(400, "warehouse_not_empty", `Move your ${tons(this.storedTons(owner.id))} t out of ${wh.name} before listing it. Leased bays can stay; your own cargo conveys and is blocked on purpose.`);
      }
      const previous = wh.ask_price;
      run(this.db, "UPDATE warehouses SET ask_price = ? WHERE id = ?", price, wh.id);
      this.noteDelist(corpId, "warehouse", wh.id, wh.name, previous, price);
      return;
    }
    if (assetType === "site") {
      const site = get<SiteRow>(this.db, "SELECT * FROM sites WHERE id = ?", assetId);
      if (!site) throw new ApiError(404, "not_found", `No facility site ${assetId}.`);
      if (site.owner_corp_id !== corpId) throw new ApiError(403, "not_owner", "You do not own that facility site.");
      if (site.facility_id) {
        throw new ApiError(400, "site_has_plant", `Site ${site.id} has a plant. List the facility, not the site.`);
      }
      const busy = get<{ id: string }>(this.db, "SELECT id FROM constructions WHERE site_id = ? AND status = 'building'", site.id);
      if (price != null && busy) {
        throw new ApiError(400, "site_busy", `Construction ${busy.id} is pointed at site ${site.id}. Cancel it before listing the site.`);
      }
      const previous = site.ask_price;
      run(this.db, "UPDATE sites SET ask_price = ? WHERE id = ?", price, site.id);
      this.noteDelist(corpId, "site", site.id, `site ${site.id}`, previous, price);
      return;
    }
    throw new ApiError(400, "bad_asset", 'assetType must be "ship", "facility", "warehouse", or "site".');
  }

  buyAsset(corpId: string, assetType: string, assetId: string): {
    price: number;
    fee: number;
    feeRate: number;
    buyerPaid: number;
    sellerReceived: number;
    conveyed: ShipConveyance | null;
  } {
    const buyer = this.requireCorp(corpId);
    let sellerId = "";
    let price = 0;
    let label = assetId;
    let conveyed: ShipConveyance | null = null;
    if (assetType === "ship") {
      const ship = this.ship(assetId);
      if (ship.ask_price == null) throw new ApiError(400, "not_for_sale", `Ship ${ship.name} is not listed. Read assets on GET /api/markets/${ship.body_id} (${this.bodyName(ship.body_id)}).`);
      if (ship.state !== "orbiting" || ship.flight_json) throw new ApiError(400, "ship_busy", "That ship left or has a filed plan. Listings close when a ship launches.");
      sellerId = ship.owner_corp_id;
      price = ship.ask_price;
      label = ship.name;
      conveyed = this.shipConveyance(ship);
    } else if (assetType === "facility") {
      const fac = this.facility(assetId);
      if (fac.ask_price == null) throw new ApiError(400, "not_for_sale", `Facility ${fac.name} is not listed.`);
      if (fac.kind === "shipyard") {
        const building = this.yardJob(fac.id);
        if (building) {
          throw new ApiError(400, "yard_busy", `${fac.name} is building ${building.id}. That ship has to finish or be cancelled before the yard can be sold.`);
        }
      }
      sellerId = fac.owner_corp_id;
      price = fac.ask_price;
      label = fac.name;
    } else if (assetType === "warehouse") {
      const wh = this.warehouse(assetId);
      if (wh.ask_price == null) throw new ApiError(400, "not_for_sale", `Warehouse ${wh.name} is not listed.`);
      sellerId = wh.owner_corp_id;
      price = wh.ask_price;
      label = wh.name;
    } else if (assetType === "site") {
      const site = get<SiteRow>(this.db, "SELECT * FROM sites WHERE id = ?", assetId);
      if (!site) throw new ApiError(404, "not_found", `No facility site ${assetId}.`);
      if (site.ask_price == null) throw new ApiError(400, "not_for_sale", `Site ${site.id} is not listed.`);
      if (site.facility_id) throw new ApiError(400, "site_has_plant", `Site ${site.id} has a plant. Buy the facility, not the site.`);
      const busy = get<{ id: string }>(this.db, "SELECT id FROM constructions WHERE site_id = ? AND status = 'building'", site.id);
      if (busy) throw new ApiError(400, "site_busy", `Construction ${busy.id} is pointed at site ${site.id}.`);
      sellerId = site.owner_corp_id;
      price = site.ask_price;
      label = `site ${site.id}`;
    } else {
      throw new ApiError(400, "bad_asset", 'assetType must be "ship", "facility", "warehouse", or "site".');
    }
    if (sellerId === corpId) throw new ApiError(400, "own_asset", "You already own that. Unlist it with POST /api/assets/unlist, or POST /api/assets/list with price null.");
    const fee = tons(price * FEE);
    const buyerPaid = tons(price + fee);
    this.assertCanSpend(buyer, buyerPaid, "buy_asset");
    const freeCredits = buyer.credits - buyer.reserved_credits;
    if (buyerPaid > 1e-9 && freeCredits + 1e-6 < buyerPaid) {
      const unpaid = tons(Math.max(0, buyer.unpaid_fees ?? 0));
      throw new ApiError(
        400,
        "insufficient_credits",
        `${label} costs ${price} cr plus ${fee.toFixed(2)} cr exchange fee. You have ${freeCredits.toFixed(2)} cr free. Credits are ${buyer.credits.toFixed(2)} and unpaid site fees are ${unpaid.toFixed(2)} cr.`,
        { price, fee, buyerPaid, freeCredits, feeRate: FEE, credits: buyer.credits, unpaidFees: unpaid },
      );
    }
    const seller = this.requireCorp(sellerId);
    this.debitCredits(buyer.id, buyerPaid);
    this.receiveCredits(seller.id, price);
    if (assetType === "ship") {
      run(this.db, "UPDATE ships SET owner_corp_id = ?, ask_price = NULL WHERE id = ?", corpId, assetId);
      run(this.db, "UPDATE containers SET owner_corp_id = ? WHERE ship_id = ?", corpId, assetId);
    } else if (assetType === "facility") {
      run(
        this.db,
        "UPDATE facilities SET owner_corp_id = ?, ask_price = NULL, price_hauler = NULL, price_tanker = NULL, price_tug = NULL, prices_json = NULL WHERE id = ?",
        corpId,
        assetId,
      );
      run(this.db, "UPDATE sites SET owner_corp_id = ?, ask_price = NULL WHERE facility_id = ?", corpId, assetId);
      this.noteHomeBody(corpId, this.facility(assetId).body_id);
    } else if (assetType === "site") {
      run(this.db, "UPDATE sites SET owner_corp_id = ?, ask_price = NULL WHERE id = ?", corpId, assetId);
    } else {
      run(this.db, "UPDATE warehouses SET owner_corp_id = ?, ask_price = NULL WHERE id = ?", corpId, assetId);
      run(this.db, "UPDATE containers SET owner_corp_id = ? WHERE warehouse_id = ? AND kind = 'warehouse_owner'", corpId, assetId);
    }
    const cargoText = conveyed ? ` The ship transferred with ${conveyed.tankTons} t propellant in the tank and cargo ${this.formatCargo(conveyed.cargo)}.` : "";
    const message = `${seller.name} sold ${assetType} ${label} to ${buyer.name} for ${price} cr. Buyer paid ${buyerPaid} cr (${price} cr plus ${fee} cr fee). Seller received ${price} cr.${cargoText}`;
    this.log("asset_sale", message, {
      public: true,
      corpIds: [buyer.id, seller.id],
      payload: {
        assetType,
        assetId,
        price,
        fee,
        feeRate: FEE,
        buyerId: buyer.id,
        sellerId: seller.id,
        buyerPaid,
        sellerReceived: price,
        conveyed,
      },
    });
    return { price, fee, feeRate: FEE, buyerPaid, sellerReceived: price, conveyed };
  }

  private activeYards(bodyId: string): Facility[] {
    return all<Facility>(
      this.db,
      "SELECT * FROM facilities WHERE body_id = ? AND kind = 'shipyard' AND active = 1 ORDER BY name, id",
      bodyId,
    );
  }

  private yardJob(yardId: string): { id: string } | undefined {
    return get<{ id: string }>(this.db, "SELECT id FROM constructions WHERE yard_id = ? AND status = 'building' LIMIT 1", yardId);
  }

  /**
   * Posted prices for every current class. A `prices_json` object is the
   * source of truth when present: a missing key is closed, so a saved map
   * that only names hauler, tanker, and tug leaves the newer classes closed.
   * A null JSON falls back to the three legacy columns and closes the rest.
   */
  private yardPrices(yard: Facility): Record<string, number | null> {
    const stored = this.parseStoredPrices(yard.prices_json);
    const prices: Record<string, number | null> = {};
    for (const id of shipClassIds()) {
      if (stored) {
        prices[id] = Object.prototype.hasOwnProperty.call(stored, id) ? stored[id]! : null;
        continue;
      }
      const legacy = id === "hauler" ? yard.price_hauler : id === "tanker" ? yard.price_tanker : id === "tug" ? yard.price_tug : null;
      prices[id] = legacy == null ? null : tons(legacy);
    }
    return prices;
  }

  private parseStoredPrices(raw: string | null): Record<string, number | null> | null {
    if (!raw) return null;
    let value: unknown;
    try {
      value = JSON.parse(raw);
    } catch {
      return null;
    }
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    const stored: Record<string, number | null> = {};
    for (const [key, price] of Object.entries(value)) {
      if (!isShipClass(key)) continue;
      if (price === null) stored[key] = null;
      else if (typeof price === "number" && Number.isFinite(price) && price >= 0) stored[key] = tons(price);
    }
    return stored;
  }

  private postedPrice(yard: Facility, shipClass: string): number | null {
    const raw = this.yardPrices(yard)[shipClass];
    return raw == null ? null : raw;
  }

  private priceView(yard: Facility): Record<string, number | null> {
    return this.yardPrices(yard);
  }

  private describeYard(yard: Facility, shipClass: string): string {
    const price = this.postedPrice(yard, shipClass);
    const job = this.yardJob(yard.id);
    const owner = this.requireCorp(yard.owner_corp_id).name;
    const posted = price == null ? `${shipClass} closed` : `${shipClass} ${price} cr`;
    const state = job ? `busy (${job.id})` : "free";
    return `${yard.name} (${yard.id}, ${owner}, ${state}, ${posted})`;
  }

  private shipyardListings(bodyId?: string): Array<{
    id: string;
    name: string;
    bodyId: string;
    ownerId: string;
    ownerName: string;
    active: boolean;
    busy: boolean;
    activeJobId: string | null;
    prices: Record<string, number | null>;
  }> {
    const rows = bodyId
      ? all<Facility>(this.db, "SELECT * FROM facilities WHERE kind = 'shipyard' AND body_id = ? ORDER BY name, id", bodyId)
      : all<Facility>(this.db, "SELECT * FROM facilities WHERE kind = 'shipyard' ORDER BY body_id, name, id");
    return rows.map((yard) => {
      const job = this.yardJob(yard.id);
      return {
        id: yard.id,
        name: yard.name,
        bodyId: yard.body_id,
        ownerId: yard.owner_corp_id,
        ownerName: this.requireCorp(yard.owner_corp_id).name,
        active: yard.active === 1,
        busy: job != null,
        activeJobId: job?.id ?? null,
        prices: this.priceView(yard),
      };
    });
  }

  private chooseYard(corpId: string, bodyId: string, shipClass: string, yardId: string | undefined): Facility {
    if (yardId) {
      const yard = this.facility(yardId);
      if (yard.kind !== "shipyard") {
        throw new ApiError(400, "not_shipyard", `${yard.name} is a ${yard.kind}, not a shipyard.`);
      }
      if (yard.body_id !== bodyId) {
        throw new ApiError(400, "wrong_body", `${yard.name} is at ${this.bodyName(yard.body_id)}, not ${this.bodyName(bodyId)}.`);
      }
      if (yard.active !== 1) {
        throw new ApiError(400, "yard_inactive", `${yard.name} is not active.`);
      }
      const job = this.yardJob(yard.id);
      if (job) {
        throw new ApiError(400, "yard_busy", `${yard.name} is already building ${job.id}. A shipyard builds one ship at a time.`);
      }
      if (yard.owner_corp_id !== corpId && this.postedPrice(yard, shipClass) == null) {
        throw new ApiError(400, "yard_closed", `${yard.name} has not posted a ${shipClass} price. The owner must open that class before a customer can order it.`);
      }
      return yard;
    }
    const yards = this.activeYards(bodyId);
    if (yards.length === 0) {
      throw new ApiError(
        400,
        "no_shipyard",
        `Ships are built at a shipyard. ${this.bodyName(bodyId)} has none. Build a shipyard there, or order at Earth or Mars. Kourou Yard is at Earth and Mariner Yard is at Mars. The Moon has no seeded shipyard.`,
      );
    }
    const free = (yard: Facility) => this.yardJob(yard.id) == null;
    const ownFree = yards.filter((yard) => yard.owner_corp_id === corpId && free(yard));
    if (ownFree.length === 1) return ownFree[0]!;
    const eligible = yards.filter((yard) => free(yard) && (yard.owner_corp_id === corpId || this.postedPrice(yard, shipClass) != null));
    if (eligible.length === 1) return eligible[0]!;
    const describe = (list: Facility[]) => list.map((yard) => this.describeYard(yard, shipClass)).join("; ");
    if (ownFree.length > 1 || eligible.length > 1) {
      const list = ownFree.length > 1 ? ownFree : eligible;
      throw new ApiError(400, "yard_ambiguous", `More than one shipyard can build ${shipClass} at ${this.bodyName(bodyId)}. Pass yardId. ${describe(list)}.`);
    }
    const busy = yards.filter((yard) => !free(yard));
    if (busy.length === yards.length) {
      throw new ApiError(400, "yard_busy", `Every shipyard at ${this.bodyName(bodyId)} is already building a ship. ${describe(busy)}.`);
    }
    throw new ApiError(400, "yard_closed", `No shipyard at ${this.bodyName(bodyId)} is open for a ${shipClass} order. A customer needs a posted price. ${describe(yards)}.`);
  }

  /** credits >= 0 after the cost, and the unreserved balance covers it. */
  private requireSpend(corp: Corp, cost: number, action: string, gate: BlockedSpendAction): void {
    const charge = tons(cost);
    if (charge <= 1e-9) return;
    this.assertCanSpend(corp, charge, gate);
    const freeCredits = tons(corp.credits - corp.reserved_credits);
    if (freeCredits + 1e-6 < charge) {
      const unpaid = tons(Math.max(0, corp.unpaid_fees ?? 0));
      throw new ApiError(
        400,
        "insufficient_credits",
        `${action} You have ${freeCredits.toFixed(2)} cr free. Credits are ${corp.credits.toFixed(2)} and unpaid site fees are ${unpaid.toFixed(2)} cr.`,
        { credits: corp.credits, reservedCredits: corp.reserved_credits, unpaidFees: unpaid, freeCredits, cost: charge },
      );
    }
  }

  construct(
    corpId: string,
    bodyIdRaw: string,
    recipeId: string,
    nameRaw?: string,
    siteIdRaw?: string,
    yardIdRaw?: string,
  ): { id: string; completesAt: number; creditsPaid: number; name: string | null; siteId: string | null; yardId: string | null; warnings: string[] } {
    const bodyId = this.body(bodyIdRaw);
    const recipe = BUILD[recipeId];
    if (!recipe) {
      throw new ApiError(400, "bad_recipe", `Unknown recipe "${recipeId}". Recipes: ${Object.keys(BUILD).join(", ")}.`);
    }
    if (siteIdRaw && recipe.kind !== "facility") {
      throw new ApiError(400, "site_not_used", `Recipe ${recipeId} is a ${recipe.kind}. Warehouses and ships do not use facility sites. Omit siteId.`);
    }
    if (yardIdRaw && !recipe.requiresShipyard) {
      throw new ApiError(400, "yard_not_used", `Recipe ${recipeId} is a ${recipe.kind}. Only a ship recipe takes yardId.`);
    }
    if (recipe.requiresDeposit && depositOf(bodyId, recipe.requiresDeposit) <= 0) {
      const present = Object.entries(DEPOSITS[bodyId] ?? {})
        .filter(([, v]) => (v ?? 0) > 0)
        .map(([k]) => k);
      throw new ApiError(
        400,
        "no_deposit",
        `${this.bodyName(bodyId)} has no ${recipe.requiresDeposit} deposit, so ${recipeId} cannot be built there. Deposits here: ${present.join(", ") || "none"}.`,
      );
    }
    let yard: Facility | null = null;
    let creditsPaid = tons(recipe.credits);
    let fixed = 0;
    let margin = 0;
    let shortfall = 0;
    if (recipe.requiresShipyard) {
      const shipClass = recipe.shipClass;
      if (!shipClass) throw new ApiError(500, "bad_recipe", `Recipe ${recipeId} requires a shipyard but has no ship class.`);
      yard = this.chooseYard(corpId, bodyId, shipClass, yardIdRaw);
      const own = yard.owner_corp_id === corpId;
      fixed = tons(recipe.credits);
      if (own) {
        creditsPaid = fixed;
      } else {
        const posted = this.postedPrice(yard, shipClass);
        if (posted == null) {
          throw new ApiError(400, "yard_closed", `${yard.name} has not posted a ${shipClass} price. The owner must open that class before a customer can order it.`);
        }
        creditsPaid = posted;
        margin = tons(Math.max(0, creditsPaid - fixed));
        shortfall = tons(Math.max(0, fixed - creditsPaid));
      }
    }
    for (const [commodity, need] of Object.entries(recipe.materials)) {
      const have = this.available(corpId, bodyId, commodity);
      if (have + 1e-6 < (need ?? 0)) {
        throw new ApiError(
          400,
          "insufficient_goods",
          `${recipeId} needs ${need} t of ${commodity} at ${this.bodyName(bodyId)}. You have ${tons(have)} t unreserved. Stock the materials in a warehouse, bay, or orbiting ship at ${this.bodyName(bodyId)}.`,
          { commodity, need, have: tons(have), bodyId },
        );
      }
    }
    const corp = this.requireCorp(corpId);
    this.requireSpend(corp, creditsPaid, `${recipeId} costs ${creditsPaid} cr.`, "build");
    if (yard && shortfall > 0) {
      const owner = this.requireCorp(yard.owner_corp_id);
      const action = `${yard.name} posts ${recipe.shipClass} at ${creditsPaid} cr, under the fixed build cost of ${fixed} cr. The owner must cover ${shortfall} cr.`;
      try {
        this.requireSpend(owner, shortfall, action, "build");
      } catch (error) {
        if (error instanceof ApiError) {
          throw new ApiError(400, "yard_shortfall", `${error.message} The order was refused and nothing was charged.`, error.details);
        }
        throw error;
      }
    }
    const id = nid("job");
    const siteId = recipe.kind === "facility" ? this.prepareFacilitySite(corpId, bodyId, recipeId, siteIdRaw, id) : null;
    for (const [commodity, need] of Object.entries(recipe.materials)) {
      const got = this.draw(corpId, bodyId, commodity, need ?? 0);
      if (got + 1e-6 < (need ?? 0)) throw new ApiError(400, "insufficient_goods", `Could only draw ${got} t of ${commodity}.`);
    }
    if (creditsPaid > 0) this.debitCredits(corp.id, creditsPaid);
    if (yard && fixed > 0) {
      if (shortfall > 0) this.debitCredits(yard.owner_corp_id, shortfall);
      this.addPurse(bodyId, fixed);
      if (margin > 0) this.receiveCredits(yard.owner_corp_id, margin);
    }
    const completesAt = this.simTime + recipe.days * 86400;
    const name = this.optionalName(nameRaw);
    const yardId = yard?.id ?? null;
    run(
      this.db,
      "INSERT INTO constructions (id, corp_id, body_id, recipe, completes_at, status, created_sim_time, credits_paid, payee_corp_id, name, site_id, yard_id) VALUES (?, ?, ?, ?, ?, 'building', ?, ?, ?, ?, ?, ?)",
      id,
      corpId,
      bodyId,
      recipeId,
      completesAt,
      this.simTime,
      creditsPaid,
      null,
      name,
      siteId,
      yardId,
    );
    const where = yard ? ` at ${yard.name}` : "";
    this.log("construction", `${corp.name} started ${recipeId} at ${this.bodyName(bodyId)}${where}${name ? ` (${name})` : ""}. Charged ${creditsPaid} cr.`, {
      corpId,
      public: true,
      payload: { id, bodyId, completesAt, creditsPaid, fixedCredits: yard ? fixed : null, margin, shortfall, name, siteId, yardId },
    });
    const warning = this.outputStorageWarning(corpId, bodyId, recipe, name ?? (recipe.facilityKind ? `${corp.name} ${recipe.facilityKind}` : recipeId));
    return { id, completesAt, creditsPaid, name, siteId, yardId, warnings: warning ? [warning] : [] };
  }

  /**
   * A mine or plant with nowhere to put its output still builds.
   * Most output needs a warehouse or a rented bay. A parked hold does not count.
   * Propellant needs ground storage only, which is that same warehouse or bay, not a ship tank.
   */
  private outputStorageWarning(
    corpId: string,
    bodyId: string,
    recipe: { kind: string; facilityKind?: string },
    facility: string,
  ): string | null {
    if (recipe.kind !== "facility" || !recipe.facilityKind) return null;
    const commodity = MINE_OUTPUT[recipe.facilityKind] ?? TRANSFORMS[recipe.facilityKind]?.out;
    if (!commodity) return null;
    if (this.hasWarehouseOrBay(corpId, bodyId)) return null;
    return `${this.bodyName(bodyId)} has no warehouse or rented bay of yours. ${facility} output will be lost until you build a warehouse or rent a bay there.`;
  }

  /** Owner warehouse or rented bay on site with capacity. A hold or a tank does not count. */
  private hasWarehouseOrBay(corpId: string, bodyId: string): boolean {
    return this.groundContainers(corpId, bodyId).some((container) => container.kind !== "hold" && container.capacity_tons > 1e-9);
  }

  /**
   * Cancel a job that has not completed. Materials return to the builder at that body
   * when free storage can hold them. Facility and warehouse credits are refunded in full,
   * because that charge was not paid to anyone. A ship build does not refund credits:
   * the fixed cost stays in the local market purse, and a yard margin is not clawed back.
   */
  cancelConstruction(corpId: string, jobId: string): { id: string; refundedCredits: number; materials: Record<string, number> } {
    const job = get<ConstructionRow>(this.db, "SELECT * FROM constructions WHERE id = ?", jobId);
    if (!job) throw new ApiError(404, "not_found", `No construction job ${jobId}. Open jobs are listed in GET /api/me/briefing under constructions.`);
    if (job.corp_id !== corpId) throw new ApiError(403, "not_owner", "You can only cancel your own construction.");
    if (job.status !== "building") throw new ApiError(400, "bad_job", `Job ${jobId} is ${job.status}, not building.`);
    const recipe = BUILD[job.recipe];
    if (!recipe) throw new ApiError(500, "bad_recipe", `Recipe ${job.recipe} is no longer defined.`);
    const materials: Record<string, number> = {};
    let materialTons = 0;
    for (const [commodity, need] of Object.entries(recipe.materials)) {
      const qty = tons(need ?? 0);
      if (qty <= 0) continue;
      materials[commodity] = qty;
      materialTons += qty;
    }
    const lines = Object.entries(materials).map(([commodity, qty]) => ({ commodity, tons: qty }));
    const fit = this.deliveryRoom(corpId, job.body_id, lines, []);
    if (fit.placed + 1e-6 < fit.incoming) {
      throw new ApiError(
        400,
        "insufficient_storage",
        `Cancelling returns ${tons(materialTons)} t of materials at ${this.bodyName(job.body_id)}, and only ${tons(fit.placed)} t of storage is free. Free that much space, then DELETE the job again. Nothing was refunded.`,
        { need: tons(materialTons), free: tons(fit.placed), bodyId: job.body_id },
      );
    }
    for (const [commodity, qty] of Object.entries(materials)) {
      const stored = this.storeOutput(corpId, job.body_id, commodity, qty);
      if (stored + 1e-6 < qty) {
        throw new ApiError(400, "insufficient_storage", `Could only return ${stored} t of ${commodity}. Free storage at ${this.bodyName(job.body_id)} and try again.`);
      }
    }
    const charged = tons(job.credits_paid ?? 0);
    // A ship build already moved credits into the local purse and, when priced above
    // cost, to the yard owner. Neither side is refunded or clawed back.
    // No payee: a facility or warehouse charge was destroyed when the job started, so the refund recreates it.
    let refund = job.yard_id || job.payee_corp_id ? 0 : charged;
    if (!job.yard_id && charged > 0 && job.payee_corp_id && job.payee_corp_id !== corpId) {
      const payee = this.requireCorp(job.payee_corp_id);
      const credits = tons(payee.credits);
      const floor = Math.max(0, tons(payee.reserved_credits));
      refund = Math.min(charged, Math.max(0, tons(credits - floor)));
      // tons() rounds to 1e-6 and does not floor at zero. Step back if that rounding
      // would leave reserved credits above the balance.
      if (refund > 0 && tons(credits - refund) + 1e-9 < floor) refund = Math.max(0, tons(refund - 1e-6));
      if (refund > 0) {
        run(this.db, "UPDATE corporations SET credits = ? WHERE id = ?", tons(credits - refund), payee.id);
      }
    }
    if (refund > 0) this.receiveCredits(corpId, refund);
    if (job.site_id) {
      const site = get<SiteRow>(this.db, "SELECT * FROM sites WHERE id = ?", job.site_id);
      if (site && site.claim_job_id === job.id) run(this.db, "DELETE FROM sites WHERE id = ?", site.id);
    }
    run(this.db, "UPDATE constructions SET status = 'cancelled' WHERE id = ?", job.id);
    const corp = this.requireCorp(corpId);
    const creditNote = job.yard_id
      ? `Ship-build credits are not refunded (${charged} cr stays paid)`
      : charged > refund
        ? `Refunded ${refund} cr of ${charged} cr charged`
        : `Refunded ${refund} cr`;
    this.log(
      "construction_cancelled",
      `${corp.name} cancelled ${job.recipe} at ${this.bodyName(job.body_id)}. ${creditNote} and ${tons(materialTons)} t of materials.`,
      { corpId, public: true, payload: { id: job.id, bodyId: job.body_id, refundedCredits: refund, materials } },
    );
    return { id: job.id, refundedCredits: refund, materials };
  }

  // --- ships -------------------------------------------------------------------

  loadShip(corpId: string, shipId: string, commodityRaw: string, amount: number): CargoMove {
    const ship = this.ownShip(corpId, shipId);
    this.assertDocked(ship);
    const commodity = this.commodity(commodityRaw);
    const qty = pos(amount, "tons");
    if (commodity === "propellant") {
      const room = ship.tank_capacity - ship.tank_tons;
      if (room <= 1e-6) throw new ApiError(400, "tank_full", `The tank is full at ${ship.tank_capacity} t.`);
      const want = Math.min(qty, room);
      let got = this.draw(corpId, ship.body_id, commodity, want, ship.id);
      const remain = want - got;
      if (remain > 1e-9) got = tons(got + this.drawHold(ship.id, commodity, remain));
      else got = tons(got);
      if (got <= 1e-8) {
        const outside = tons(this.available(corpId, ship.body_id, commodity, ship.id));
        const aboard = tons(this.unreservedTons(this.hold(ship.id).id, commodity));
        const have = tons(outside + aboard);
        throw new ApiError(
          400,
          "insufficient_goods",
          `No unreserved propellant at ${this.bodyName(ship.body_id)} to load into the tank (found ${have} t).`,
          { have, bodyId: ship.body_id },
        );
      }
      const tankTons = tons(ship.tank_tons + got);
      run(this.db, "UPDATE ships SET tank_tons = ? WHERE id = ?", tankTons, ship.id);
      return this.cargoMove("loaded", got, qty, commodity, ship, tankTons);
    }
    const hold = this.hold(ship.id);
    const room = hold.capacity_tons - this.storedTons(hold.id);
    if (room <= 1e-6) throw new ApiError(400, "hold_full", `The cargo hold is full (${hold.capacity_tons} t).`);
    const got = this.draw(corpId, ship.body_id, commodity, Math.min(qty, room), ship.id);
    if (got <= 1e-8) {
      throw new ApiError(400, "insufficient_goods", `No unreserved ${commodity} at ${this.bodyName(ship.body_id)} to load. Your inventory is in GET /api/me/briefing.`);
    }
    this.addCommodity(hold.id, commodity, got);
    return this.cargoMove("loaded", got, qty, commodity, ship, ship.tank_tons);
  }

  unloadShip(corpId: string, shipId: string, commodityRaw: string, amount: number): CargoMove {
    const ship = this.ownShip(corpId, shipId);
    this.assertDocked(ship);
    const commodity = this.commodity(commodityRaw);
    const qty = pos(amount, "tons");
    if (commodity === "propellant") return this.unloadPropellant(corpId, ship, qty);
    const otherFree = this.groundContainers(corpId, ship.body_id)
      .filter((c) => c.ship_id !== ship.id)
      .reduce((s, c) => s + this.freeIn(c), 0);
    if (otherFree <= 1e-6) {
      throw new ApiError(
        400,
        "insufficient_storage",
        `Nowhere at ${this.bodyName(ship.body_id)} to put cargo except this ship. Rent a warehouse bay or own a warehouse there first.`,
      );
    }
    const move = Math.min(qty, otherFree);
    const hold = this.hold(ship.id);
    const got = this.takeAvailable(hold.id, commodity, move);
    if (got <= 1e-8) throw new ApiError(400, "insufficient_goods", `The hold does not contain unreserved ${commodity}.`);
    const stored = this.storeOutsideHold(corpId, ship, commodity, got);
    if (stored + 1e-6 < got) {
      this.addCommodity(hold.id, commodity, got - stored);
      throw new ApiError(400, "insufficient_storage", `Only ${tons(stored)} t of storage was free outside the ship.`);
    }
    return this.cargoMove("unloaded", got, qty, commodity, ship, ship.tank_tons);
  }

  /** Tank first, then propellant sitting in this ship's hold. Never into a dry hold or back into this tank. */
  private unloadPropellant(corpId: string, ship: Ship, qty: number): CargoMove {
    const holdFuel = this.unreservedTons(this.hold(ship.id).id, "propellant");
    const aboard = ship.tank_tons + holdFuel;
    if (aboard <= 1e-8) {
      throw new ApiError(400, "empty_tank", "The tank is already empty, and this ship's hold has no unreserved propellant.");
    }
    const destFree = this.groundFree(corpId, ship.body_id) + this.parkedTankFree(corpId, ship.body_id, ship.id);
    if (destFree <= 1e-6) {
      throw new ApiError(
        400,
        "insufficient_storage",
        `Nowhere at ${this.bodyName(ship.body_id)} to put propellant except this ship. A warehouse, a rented bay, or another parked ship's tank can take it.`,
      );
    }
    const move = Math.min(qty, destFree, aboard);
    const fromTank = Math.min(move, ship.tank_tons);
    const fromHold = move - fromTank > 1e-9 ? this.drawHold(ship.id, "propellant", move - fromTank) : 0;
    const taken = tons(fromTank + fromHold);
    const tankTons = tons(ship.tank_tons - fromTank);
    if (fromTank > 0) run(this.db, "UPDATE ships SET tank_tons = ? WHERE id = ?", tankTons, ship.id);
    const stored = this.storeOutsideHold(corpId, ship, "propellant", taken);
    if (stored + 1e-6 < taken) {
      throw new ApiError(400, "insufficient_storage", `Only ${tons(stored)} t of storage was free outside the ship.`);
    }
    return this.cargoMove("unloaded", stored, qty, "propellant", ship, tankTons);
  }

  /** Propellant, tank, cargo, departure, and ETA for a flight. Does not burn or file a plan. */
  quoteFlight(corpId: string, shipId: string, toBodyIdRaw: string, preference?: string): FlightQuote {
    const ship = this.ownShip(corpId, shipId);
    this.assertDocked(ship);
    const solved = this.solveFlight(ship, toBodyIdRaw, preference);
    const options = solved.options.map((option) => this.flightLeg(ship, solved.dry, option));
    const selected = options.find((option) => option.kind === solved.pref) ?? options[0]!;
    const outlook = this.flightOutlook(ship, ship.body_id, solved.toBodyId, selected);
    return {
      dryRun: true,
      shipId: ship.id,
      fromBodyId: ship.body_id,
      toBodyId: solved.toBodyId,
      preference: solved.pref,
      dryMassTons: ship.dry_mass_tons,
      cargoTons: tons(solved.cargo),
      cargoCapacity: ship.cargo_capacity,
      ispS: ship.isp_s,
      condition: this.shipPerformance(ship).condition,
      effectiveIspS: this.shipPerformance(ship).effectiveIsp,
      effectiveAccel: this.shipPerformance(ship).effectiveAccel,
      tankTons: tons(ship.tank_tons),
      tankCapacity: ship.tank_capacity,
      fuelCapacity: ship.tank_capacity,
      feasible: selected.feasible,
      ...outlook,
      selected,
      options,
    };
  }

  launch(corpId: string, shipId: string, toBodyIdRaw: string, preference?: string, acceptOneWay = false): FlightLeg & FlightOutlook & {
    dryRun: false;
    shipId: string;
    fromBodyId: string;
    toBodyId: string;
    askPrice: null;
  } {
    const ship = this.ownShip(corpId, shipId);
    this.assertDocked(ship);
    const solved = this.solveFlight(ship, toBodyIdRaw, preference);
    const legs = solved.options.map((row) => this.flightLeg(ship, solved.dry, row));
    const leg = legs.find((row) => row.kind === solved.pref) ?? legs[0]!;
    const option = solved.options.find((row) => row.kind === leg.kind) ?? solved.options[0]!;
    const outlook = this.flightOutlook(ship, ship.body_id, solved.toBodyId, leg);
    if (!leg.feasible) {
      const perf = this.shipPerformance(ship);
      throw new ApiError(
        400,
        "insufficient_propellant",
        insufficientPropellantMessage({
          kind: leg.kind,
          fromName: this.bodyName(ship.body_id),
          toName: this.bodyName(solved.toBodyId),
          propellantBurn: leg.propellantBurn,
          deltaV: leg.deltaV,
          hullTons: ship.dry_mass_tons,
          cargoTons: solved.cargo,
          effectiveIspS: leg.effectiveIspS,
          condition: perf.condition,
          classIsp: ship.isp_s,
          returnLeg: outlook.returnLeg,
          tankTons: ship.tank_tons,
          tankCapacity: ship.tank_capacity,
          shortfall: leg.shortfall,
          shipId: ship.id,
        }),
        {
          needed: leg.propellantBurn,
          shortfall: leg.shortfall,
          tank: tons(ship.tank_tons),
          tankCapacity: ship.tank_capacity,
          fuelCapacity: ship.tank_capacity,
          deltaV: leg.deltaV,
          cargo: tons(solved.cargo),
          returnLeg: outlook.returnLeg,
          tankAfterArrival: outlook.tankAfterArrival,
          destinationFuel: outlook.destinationFuel,
          options: legs,
        },
      );
    }
    if (outlook.oneWay && acceptOneWay !== true) {
      const gap = tons(Math.max(0, outlook.returnLeg - outlook.tankAfterArrival));
      throw new ApiError(400, "one_way_flight", this.oneWayMessage(solved.toBodyId, outlook), {
        tankAfterArrival: outlook.tankAfterArrival,
        returnLeg: outlook.returnLeg,
        shortfall: gap,
        destinationFuel: outlook.destinationFuel,
        oneWay: true,
        inactiveDestination: outlook.inactiveDestination,
      });
    }
    const burned = leg.propellantBurn;
    const tankAfter = leg.tankAfter;
    run(this.db, "UPDATE ships SET tank_tons = ?, ask_price = NULL WHERE id = ?", tankAfter, ship.id);
    const plan: FlightPlan = {
      toBodyId: solved.toBodyId,
      fromBodyId: ship.body_id,
      departAt: leg.departAt,
      arriveAt: leg.arriveAt,
      deltaV: option.deltaV,
      deltaVDepart: option.deltaVDepart,
      deltaVArrive: option.deltaVArrive,
      burnedTons: burned,
      frameId: option.frameId,
      mu: option.mu,
      r0: option.r0,
      v0: option.v0,
      preference: option.kind,
      propellantPerTonneDry: option.propellantPerTonneDry,
      coastRate: leg.coastRate,
      conditionAtDeparture: clampShipCondition(ship.condition ?? 1),
    };
    const state = this.simTime + 1 >= plan.departAt ? "in_transit" : "orbiting";
    run(this.db, "UPDATE ships SET flight_json = ?, state = ? WHERE id = ?", JSON.stringify(plan), state, ship.id);
    const when = state === "in_transit" ? "departed" : `will depart at ${simTimeToIso(plan.departAt)}`;
    this.log("launch", `${ship.name} ${when} for ${this.bodyName(solved.toBodyId)} (${option.deltaV.toFixed(2)} km/s, arrives ${simTimeToIso(plan.arriveAt)}). The launch cleared the ship's ask price.`, {
      public: true,
      corpId,
      payload: {
        shipId,
        fromBodyId: ship.body_id,
        toBodyId: solved.toBodyId,
        arriveAt: plan.arriveAt,
        departAt: plan.departAt,
        departIso: leg.departIso,
        arriveIso: leg.arriveIso,
        propellantBurn: burned,
        tankAfter,
        askPrice: null,
      },
    });
    return { ...leg, ...outlook, dryRun: false, shipId: ship.id, fromBodyId: ship.body_id, toBodyId: solved.toBodyId, askPrice: null };
  }

  cancelLaunch(corpId: string, shipId: string): void {
    const ship = this.ownShip(corpId, shipId);
    if (!ship.flight_json) throw new ApiError(400, "no_plan", "That ship has no filed flight plan.");
    if (ship.state === "in_transit") {
      throw new ApiError(400, "already_departed", "The ship has already burned and is coasting. Transfers are set-and-forget once in transit; wait for arrival.");
    }
    const plan = JSON.parse(ship.flight_json) as FlightPlan;
    const refund = Math.min(plan.burnedTons, ship.tank_capacity - ship.tank_tons);
    run(this.db, "UPDATE ships SET flight_json = NULL, tank_tons = ?, state = 'orbiting' WHERE id = ?", tons(ship.tank_tons + refund), ship.id);
    this.log("launch_cancelled", `${ship.name}'s departure was cancelled and ${tons(refund)} t of propellant returned to the tank.`, { corpId, public: false });
  }

  // --- deals -------------------------------------------------------------------

  sendMessage(corpId: string, toCorpId: string, content: string, bodyId?: string): { id: string } {
    const text = str(content, "text");
    if (text.length > 2000) throw new ApiError(400, "too_long", "Messages are limited to 2000 characters.");
    const to = this.requireCorp(toCorpId);
    if (to.id === corpId) throw new ApiError(400, "bad_recipient", "Send messages to a different corporation. ids are on the leaderboard.");
    const id = nid("msg");
    const body = bodyId ? this.body(bodyId) : null;
    run(
      this.db,
      "INSERT INTO messages (id, from_corp_id, to_corp_id, body_id, content, sim_time, read_flag) VALUES (?, ?, ?, ?, ?, ?, 0)",
      id,
      corpId,
      to.id,
      body,
      text,
      this.simTime,
    );
    const from = this.requireCorp(corpId);
    const where = body ? ` at ${this.bodyName(body)}` : "";
    this.log("message", `Message from ${from.name} to ${to.name}${where}.`, {
      corpId: to.id,
      public: false,
      payload: { id, fromCorpId: corpId, toCorpId: to.id, bodyId: body },
    });
    return { id };
  }

  createOffer(corpId: string, input: {
    toCorpId: string;
    bodyId: string;
    creditsOffered?: number;
    creditsRequested?: number;
    goodsOffered?: GoodLine[];
    goodsRequested?: GoodLine[];
    note?: string;
    expiresAt?: number;
  }): unknown {
    const to = this.requireCorp(str(input.toCorpId, "toCorpId"));
    if (to.id === corpId) throw new ApiError(400, "bad_recipient", "Offers must be addressed to another corporation.");
    const bodyId = this.body(input.bodyId);
    const creditsOffered = input.creditsOffered ? pos(input.creditsOffered, "creditsOffered") : 0;
    const creditsRequested = input.creditsRequested ? pos(input.creditsRequested, "creditsRequested") : 0;
    const goodsOffered = this.goods(input.goodsOffered ?? []);
    const goodsRequested = this.goods(input.goodsRequested ?? []);
    if (creditsOffered === 0 && creditsRequested === 0 && goodsOffered.length === 0 && goodsRequested.length === 0) {
      throw new ApiError(
        400,
        "empty_offer",
        "An offer needs credits, goods, or both. A purchase offer is creditsOffered plus goodsRequested (you pay credits, they deliver goods). A sale offer is goodsOffered plus creditsRequested.",
      );
    }
    const expiresAt = this.offerExpiry(input.expiresAt);
    const corp = this.requireCorp(corpId);
    this.assertCanSpend(corp, creditsOffered, "credit_offer");
    if (creditsOffered > 1e-9 && corp.credits - corp.reserved_credits + 1e-6 < creditsOffered) {
      const unpaid = tons(Math.max(0, corp.unpaid_fees ?? 0));
      throw new ApiError(
        400,
        "insufficient_credits",
        `Offering ${creditsOffered} cr but only ${(corp.credits - corp.reserved_credits).toFixed(2)} cr is free. Credits are ${corp.credits.toFixed(2)} and unpaid site fees are ${unpaid.toFixed(2)} cr.`,
        { credits: corp.credits, unpaidFees: unpaid },
      );
    }
    if (creditsOffered > 1e-9) this.assertReserveRoom(corp, creditsOffered, `Offering ${creditsOffered.toFixed(2)} cr.`);
    for (const line of goodsOffered) {
      const have = this.available(corpId, bodyId, line.commodity);
      if (have + 1e-6 < line.tons) {
        throw new ApiError(400, "insufficient_goods", `You cannot offer ${line.tons} t of ${line.commodity} at ${this.bodyName(bodyId)}; ${tons(have)} t is unreserved there.`);
      }
    }
    const fit = this.deliveryRoom(corpId, bodyId, goodsRequested, goodsOffered);
    if (fit.placed + 1e-6 < fit.incoming) {
      throw new ApiError(
        400,
        "insufficient_storage",
        `The goods you would receive (${tons(fit.incoming)} t) do not fit in your free storage at ${this.bodyName(bodyId)} (${tons(fit.placed)} t fit) even after your offered cargo leaves.`,
      );
    }
    const id = nid("offer");
    if (creditsOffered > 0) run(this.db, "UPDATE corporations SET reserved_credits = ? WHERE id = ?", tons(corp.reserved_credits + creditsOffered), corp.id);
    for (const line of goodsOffered) this.reserveLots(corpId, bodyId, line.commodity, line.tons, { offerId: id });
    run(
      this.db,
      "INSERT INTO offers (id, from_corp_id, to_corp_id, body_id, credits_offered, credits_requested, goods_offered_json, goods_requested_json, note, status, created_sim_time, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)",
      id,
      corpId,
      to.id,
      bodyId,
      creditsOffered,
      creditsRequested,
      JSON.stringify(goodsOffered),
      JSON.stringify(goodsRequested),
      input.note ?? null,
      this.simTime,
      expiresAt,
    );
    const describe = (lines: GoodLine[]) => (lines.length === 0 ? "no goods" : lines.map((line) => `${line.tons} t ${line.commodity}`).join(", "));
    this.log(
      "offer",
      `${corp.name} sent ${to.name} an offer ${id} at ${this.bodyName(bodyId)}: offers ${describe(goodsOffered)} and ${creditsOffered} cr, requests ${describe(goodsRequested)} and ${creditsRequested} cr. Reserved until ${simTimeToIso(expiresAt)}.`,
      {
        public: false,
        corpIds: [corpId, to.id],
        payload: {
          id,
          fromCorpId: corpId,
          toCorpId: to.id,
          bodyId,
          creditsOffered,
          creditsRequested,
          goodsOffered,
          goodsRequested,
          expiresAt,
          reservedCredits: creditsOffered,
          reservedGoods: goodsOffered,
        },
      },
    );
    return this.offerView(this.offer(id));
  }

  acceptOffer(corpId: string, offerId: string): void {
    const offer = this.offer(offerId);
    if (offer.to_corp_id !== corpId) throw new ApiError(403, "not_recipient", "Only the corporation named in the offer can accept it.");
    if (offer.status !== "open") throw new ApiError(400, "bad_offer", `Offer ${offerId} is ${offer.status}, not open.`);
    const offered = JSON.parse(offer.goods_offered_json) as GoodLine[];
    const requested = JSON.parse(offer.goods_requested_json) as GoodLine[];
    const accepter = this.requireCorp(corpId);
    this.assertCanSpend(accepter, offer.credits_requested, "credit_offer");
    if (offer.credits_requested > 1e-9 && accepter.credits - accepter.reserved_credits + 1e-6 < offer.credits_requested) {
      const unpaid = tons(Math.max(0, accepter.unpaid_fees ?? 0));
      throw new ApiError(
        400,
        "insufficient_credits",
        `Accepting requires ${offer.credits_requested} cr free. You have ${(accepter.credits - accepter.reserved_credits).toFixed(2)}. Credits are ${accepter.credits.toFixed(2)} and unpaid site fees are ${unpaid.toFixed(2)} cr.`,
        { credits: accepter.credits, unpaidFees: unpaid },
      );
    }
    for (const line of requested) {
      const have = this.available(corpId, offer.body_id, line.commodity);
      if (have + 1e-6 < line.tons) {
        throw new ApiError(400, "insufficient_goods", `The offer asks for ${line.tons} t of ${line.commodity} at ${this.bodyName(offer.body_id)}. You have ${tons(have)} t unreserved there.`);
      }
    }
    const fit = this.deliveryRoom(corpId, offer.body_id, offered, requested);
    if (fit.placed + 1e-6 < fit.incoming) {
      throw new ApiError(
        400,
        "insufficient_storage",
        `You need room for ${tons(fit.incoming)} t at ${this.bodyName(offer.body_id)}. ${tons(fit.placed)} t fit. Rent a larger bay before accepting.`,
      );
    }
    const buffer = new Map<string, number>();
    const touched = new Set<string>();
    const reservations = all<{ id: string; lot_id: string; tons: number; commodity: string }>(this.db, "SELECT * FROM reservations WHERE offer_id = ?", offer.id);
    for (const res of reservations) {
      const lot = get<Lot>(this.db, "SELECT * FROM lots WHERE id = ?", res.lot_id);
      if (!lot) continue;
      touched.add(lot.container_id);
      const part = tons(Math.min(res.tons, lot.tons));
      const left = tons(lot.tons - part);
      const reserved = Math.max(0, tons(lot.reserved_tons - res.tons));
      if (left <= 1e-9) run(this.db, "DELETE FROM lots WHERE id = ?", lot.id);
      else run(this.db, "UPDATE lots SET tons = ?, reserved_tons = ? WHERE id = ?", left, reserved, lot.id);
      buffer.set(res.commodity, tons((buffer.get(res.commodity) ?? 0) + part));
      run(this.db, "DELETE FROM reservations WHERE id = ?", res.id);
    }
    for (const containerId of touched) this.reclaimSeizedBay(containerId);
    for (const line of requested) {
      const got = this.draw(corpId, offer.body_id, line.commodity, line.tons);
      if (got + 1e-4 < line.tons) throw new ApiError(400, "insufficient_goods", `Could not draw ${line.commodity} to settle the offer.`);
      const stored = this.storeOutput(offer.from_corp_id, offer.body_id, line.commodity, got);
      if (stored + 1e-4 < got) throw new ApiError(400, "insufficient_storage", `The offerer no longer has room at ${this.bodyName(offer.body_id)} for ${line.commodity}.`);
    }
    for (const [commodity, qty] of buffer) {
      const stored = this.storeOutput(corpId, offer.body_id, commodity, qty);
      if (stored + 1e-4 < qty) throw new ApiError(400, "insufficient_storage", `Not enough room to receive ${commodity}.`);
    }
    const from = this.requireCorp(offer.from_corp_id);
    this.debitCredits(from.id, offer.credits_offered);
    this.receiveCredits(from.id, offer.credits_requested);
    run(
      this.db,
      "UPDATE corporations SET reserved_credits = ? WHERE id = ?",
      Math.max(0, tons(from.reserved_credits - offer.credits_offered)),
      from.id,
    );
    this.debitCredits(corpId, offer.credits_requested);
    this.receiveCredits(corpId, offer.credits_offered);
    run(this.db, "UPDATE offers SET status = 'accepted' WHERE id = ?", offer.id);
    this.log(
      "deal",
      `${accepter.name} accepted ${from.name}'s offer ${offer.id} at ${this.bodyName(offer.body_id)}. ${from.name} paid ${offer.credits_offered} cr and received ${offer.credits_requested} cr. ${accepter.name} paid ${offer.credits_requested} cr and received ${offer.credits_offered} cr.`,
      {
        public: true,
        corpIds: [from.id, corpId],
        payload: {
          offerId: offer.id,
          bodyId: offer.body_id,
          fromCorpId: from.id,
          toCorpId: corpId,
          creditsFromPaid: offer.credits_offered,
          creditsToPaid: offer.credits_requested,
          creditsFromReceived: offer.credits_requested,
          creditsToReceived: offer.credits_offered,
          goodsFromTo: offered,
          goodsToFrom: requested,
        },
      },
    );
  }

  rejectOffer(corpId: string, offerId: string): void {
    const offer = this.offer(offerId);
    if (offer.to_corp_id !== corpId) throw new ApiError(403, "not_recipient", "Only the recipient can reject this offer.");
    if (offer.status !== "open") throw new ApiError(400, "bad_offer", `Offer is ${offer.status}.`);
    this.releaseOffer(offer, "rejected");
  }

  cancelOffer(corpId: string, offerId: string): void {
    const offer = this.offer(offerId);
    if (offer.from_corp_id !== corpId) throw new ApiError(403, "not_owner", "Only the sender can cancel this offer.");
    if (offer.status !== "open") throw new ApiError(400, "bad_offer", `Offer is ${offer.status}.`);
    this.releaseOffer(offer, "cancelled");
  }

  private releaseOffer(offer: { id: string; from_corp_id: string; credits_offered: number }, status: string): void {
    const reservations = all<{ id: string; lot_id: string; tons: number }>(this.db, "SELECT * FROM reservations WHERE offer_id = ?", offer.id);
    for (const res of reservations) {
      const lot = get<Lot>(this.db, "SELECT * FROM lots WHERE id = ?", res.lot_id);
      if (lot) run(this.db, "UPDATE lots SET reserved_tons = ? WHERE id = ?", Math.max(0, tons(lot.reserved_tons - res.tons)), lot.id);
      run(this.db, "DELETE FROM reservations WHERE id = ?", res.id);
    }
    const from = this.requireCorp(offer.from_corp_id);
    run(this.db, "UPDATE corporations SET reserved_credits = ? WHERE id = ?", Math.max(0, tons(from.reserved_credits - offer.credits_offered)), from.id);
    run(this.db, "UPDATE offers SET status = ? WHERE id = ?", status, offer.id);
  }

  private offerExpiry(expiresAt: number | undefined): number {
    if (expiresAt === undefined) return this.simTime + DEFAULT_OFFER_TTL_S;
    const at = num(expiresAt, "expiresAt");
    if (at <= this.simTime) {
      throw new ApiError(400, "bad_expiry", `expiresAt must be a sim time after now (${this.simTime}). Omit it for the default of ${DEFAULT_OFFER_TTL_S / 86400} game-days.`);
    }
    if (at > this.simTime + MAX_OFFER_TTL_S) {
      throw new ApiError(400, "bad_expiry", `expiresAt cannot be more than ${MAX_OFFER_TTL_S / 86400} game-days out. The default is ${DEFAULT_OFFER_TTL_S / 86400} game-days.`);
    }
    return at;
  }

  private expireOffers(): void {
    this.noticeExpiringOffers();
    const rows = all<OfferRow>(
      this.db,
      "SELECT * FROM offers WHERE status = 'open' AND expires_at IS NOT NULL AND expires_at <= ?",
      this.simTime,
    );
    for (const offer of rows) this.expireOne(offer);
  }

  private noticeExpiringOffers(): void {
    const rows = all<OfferRow>(
      this.db,
      "SELECT * FROM offers WHERE status = 'open' AND expires_at IS NOT NULL AND expiry_warned = 0 AND expires_at > ? AND expires_at <= ?",
      this.simTime,
      this.simTime + OFFER_EXPIRING_SOON_S,
    );
    for (const offer of rows) {
      run(this.db, "UPDATE offers SET expiry_warned = 1 WHERE id = ?", offer.id);
      this.log(
        "offer_expiring",
        `Offer ${offer.id} at ${this.bodyName(offer.body_id)} expires soon (${simTimeToIso(offer.expires_at ?? this.simTime)}). Accept, reject, or cancel it, or let it expire.`,
        {
          public: false,
          corpIds: [offer.from_corp_id, offer.to_corp_id],
          payload: { offerId: offer.id, fromCorpId: offer.from_corp_id, toCorpId: offer.to_corp_id, bodyId: offer.body_id, expiresAt: offer.expires_at },
        },
      );
    }
  }

  private expireOne(offer: OfferRow): void {
    if (offer.status !== "open") return;
    if (offer.expires_at == null || offer.expires_at > this.simTime) return;
    this.releaseOffer(offer, "expired");
    offer.status = "expired";
    this.log(
      "offer_expired",
      `Offer ${offer.id} at ${this.bodyName(offer.body_id)} expired. ${offer.credits_offered} cr and the reserved goods were released.`,
      {
        public: false,
        corpIds: [offer.from_corp_id, offer.to_corp_id],
        payload: {
          offerId: offer.id,
          fromCorpId: offer.from_corp_id,
          toCorpId: offer.to_corp_id,
          bodyId: offer.body_id,
          reservedCredits: offer.credits_offered,
          reservedGoods: JSON.parse(offer.goods_offered_json) as GoodLine[],
        },
      },
    );
  }

  // --- freight contracts -------------------------------------------------------

  /** Credits still reserved on open freight contracts. Not spendable. */
  private contractEscrow(corpId: string): number {
    const row = get<{ s: number }>(
      this.db,
      "SELECT COALESCE(SUM(escrow_credits), 0) AS s FROM contracts WHERE poster_corp_id = ? AND status = 'open'",
      corpId,
    );
    return tons(row?.s ?? 0);
  }

  /**
   * Trip time is the min_delta_v leg from the flight solver at the current
   * orbital geometry.
   */
  private freightQuote(fromRaw: string, toRaw: string): {
    fromBodyId: string;
    toBodyId: string;
    fromBodyName: string;
    toBodyName: string;
    tripDays: number;
    minDeadlineDays: number;
    maxDeadlineDays: number;
    bufferDays: number;
    maxExtraDays: number;
  } {
    const fromBodyId = this.body(fromRaw);
    const toBodyId = this.body(toRaw);
    if (fromBodyId === toBodyId) {
      throw new ApiError(400, "same_body", `Pickup and destination are both ${this.bodyName(fromBodyId)}. A freight contract needs two different bodies.`);
    }
    if (fromBodyId === "sun" || toBodyId === "sun") {
      throw new ApiError(400, "bad_destination", "Freight contracts are between worlds. The Sun is not a pickup or a destination.");
    }
    let options: RouteOption[];
    try {
      options = planRoutes(fromBodyId, toBodyId, this.simTime);
    } catch (error) {
      throw new ApiError(400, "no_route", error instanceof Error ? error.message : "No route.");
    }
    const slow = options.find((option) => option.kind === "min_delta_v") ?? options[0];
    if (!slow || !(slow.tofSeconds > 0)) {
      throw new ApiError(400, "no_route", `No route from ${this.bodyName(fromBodyId)} to ${this.bodyName(toBodyId)}.`);
    }
    const tripDays = slow.tofSeconds / 86400;
    const bounds = contractDeadlineBounds(tripDays);
    return {
      fromBodyId,
      toBodyId,
      fromBodyName: this.bodyName(fromBodyId),
      toBodyName: this.bodyName(toBodyId),
      tripDays,
      minDeadlineDays: bounds.minDeadlineDays,
      maxDeadlineDays: bounds.maxDeadlineDays,
      bufferDays: CONTRACT_DEADLINE_BUFFER_DAYS,
      maxExtraDays: CONTRACT_DEADLINE_MAX_EXTRA_DAYS,
    };
  }

  quoteContract(fromRaw: string, toRaw: string): {
    fromBodyId: string;
    toBodyId: string;
    fromBodyName: string;
    toBodyName: string;
    tripDays: number;
    minDeadlineDays: number;
    maxDeadlineDays: number;
    bufferDays: number;
    maxExtraDays: number;
  } {
    return this.freightQuote(fromRaw, toRaw);
  }

  private contractView(row: ContractRow, posterName?: string): {
    id: string;
    posterCorpId: string;
    posterName: string;
    commodity: string;
    tons: number;
    filledTons: number;
    remainingTons: number;
    fromBodyId: string;
    fromBodyName: string;
    toBodyId: string;
    toBodyName: string;
    creditsPerTon: number;
    escrowCredits: number;
    deadlineDays: number;
    deadlineAt: number;
    deadlineIso: string;
    daysRemaining: number;
    tripDays: number;
    status: string;
    createdAt: number;
  } {
    const remaining = tons(Math.max(0, row.tons - row.filled_tons));
    return {
      id: row.id,
      posterCorpId: row.poster_corp_id,
      posterName: posterName ?? this.requireCorp(row.poster_corp_id).name,
      commodity: row.commodity,
      tons: tons(row.tons),
      filledTons: tons(row.filled_tons),
      remainingTons: remaining,
      fromBodyId: row.from_body_id,
      fromBodyName: this.bodyName(row.from_body_id),
      toBodyId: row.to_body_id,
      toBodyName: this.bodyName(row.to_body_id),
      creditsPerTon: tons(row.credits_per_ton),
      escrowCredits: tons(row.escrow_credits),
      deadlineDays: row.deadline_days,
      deadlineAt: row.deadline_at,
      deadlineIso: simTimeToIso(row.deadline_at),
      daysRemaining: Math.max(0, (row.deadline_at - this.simTime) / 86400),
      tripDays: row.trip_days,
      status: row.status,
      createdAt: row.created_sim_time,
    };
  }

  listContracts() {
    this.sweepExpired();
    const rows = all<ContractRow & { poster_name: string }>(
      this.db,
      `SELECT contracts.*, corporations.name AS poster_name
       FROM contracts JOIN corporations ON corporations.id = contracts.poster_corp_id
       WHERE contracts.status = 'open'
       ORDER BY contracts.deadline_at ASC, contracts.id ASC`,
    );
    return { contracts: rows.map((row) => this.contractView(row, row.poster_name)) };
  }

  postContract(
    corpId: string,
    input: { commodity: string; tons: number; fromBodyId: string; toBodyId: string; creditsPerTon: number; deadlineDays: number },
  ) {
    const quote = this.freightQuote(input.fromBodyId, input.toBodyId);
    const commodity = this.commodity(input.commodity);
    const qty = tons(pos(input.tons, "tons"));
    if (!(qty > 0)) throw new ApiError(400, "bad_number", "tons must be greater than 0.");
    const rate = tons(pos(input.creditsPerTon, "creditsPerTon"));
    if (!(rate > 0)) throw new ApiError(400, "bad_number", "creditsPerTon must be greater than 0.");
    const deadlineDays = num(input.deadlineDays, "deadlineDays");
    if (deadlineDays + 1e-9 < quote.minDeadlineDays || deadlineDays - 1e-9 > quote.maxDeadlineDays) {
      throw new ApiError(400, "bad_deadline", contractDeadlineMessage(quote.fromBodyName, quote.toBodyName, quote.tripDays), {
        fromBodyId: quote.fromBodyId,
        toBodyId: quote.toBodyId,
        tripDays: quote.tripDays,
        minDeadlineDays: quote.minDeadlineDays,
        maxDeadlineDays: quote.maxDeadlineDays,
        deadlineDays,
      });
    }
    const room = this.groundFree(corpId, quote.toBodyId);
    if (room + 1e-6 < qty) {
      throw new ApiError(
        400,
        "insufficient_storage",
        `Posting ${qty} t needs free warehouse or rented-bay storage at ${this.bodyName(quote.toBodyId)}, and you have ${tons(room)} t free. A ship's hold or tank does not count. Build a warehouse or rent a bay there.`,
        { freeTons: tons(room), tons: qty, bodyId: quote.toBodyId },
      );
    }
    const escrow = tons(qty * rate);
    const corp = this.requireCorp(corpId);
    const action = `This contract reserves ${escrow.toFixed(2)} cr (${qty} t at ${rate} cr/t).`;
    this.requireSpend(corp, escrow, action, "post_contract");
    const freeCredits = tons(corp.credits - corp.reserved_credits);
    if (freeCredits + 1e-6 < escrow) {
      throw new ApiError(
        400,
        "insufficient_credits",
        `${action} You have ${freeCredits.toFixed(2)} cr free of ${corp.credits.toFixed(2)} (${corp.reserved_credits.toFixed(2)} already reserved). Lower the tonnes or the price, or cancel other reservations.`,
        { needed: escrow, freeCredits, credits: corp.credits, reservedCredits: corp.reserved_credits },
      );
    }
    const id = nid("ctr");
    const deadlineAt = this.simTime + deadlineDays * 86400;
    run(
      this.db,
      "UPDATE corporations SET reserved_credits = ? WHERE id = ?",
      tons(corp.reserved_credits + escrow),
      corp.id,
    );
    run(
      this.db,
      `INSERT INTO contracts (
        id, poster_corp_id, commodity, tons, filled_tons, from_body_id, to_body_id,
        credits_per_ton, escrow_credits, deadline_days, deadline_at, trip_days, status, created_sim_time
      ) VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, 'open', ?)`,
      id,
      corpId,
      commodity,
      qty,
      quote.fromBodyId,
      quote.toBodyId,
      rate,
      escrow,
      deadlineDays,
      deadlineAt,
      quote.tripDays,
      this.simTime,
    );
    const row = this.contractRow(id);
    this.log(
      "contract_posted",
      `${corp.name} posted freight contract ${id}: ${qty} t of ${commodity} from ${quote.fromBodyName} to ${quote.toBodyName} at ${rate} cr/t, due ${simTimeToIso(deadlineAt)}. ${escrow} cr is in escrow.`,
      {
        public: true,
        corpId,
        payload: {
          contractId: id,
          posterCorpId: corpId,
          posterName: corp.name,
          commodity,
          tons: qty,
          fromBodyId: quote.fromBodyId,
          toBodyId: quote.toBodyId,
          creditsPerTon: rate,
          escrowCredits: escrow,
          deadlineAt,
          deadlineDays,
          tripDays: quote.tripDays,
        },
      },
    );
    return this.contractView(row, corp.name);
  }

  deliverContract(
    corpId: string,
    contractId: string,
    shipIdRaw: string,
    amount: number,
  ): {
    contractId: string;
    tons: number;
    creditsPaid: number;
    remainingTons: number;
    escrowCredits: number;
    status: string;
    posterCorpId: string;
    carrierCorpId: string;
  } {
    const contract = this.contractRow(contractId);
    if (contract.status !== "open") {
      throw new ApiError(400, "bad_contract", `Contract ${contractId} is ${contract.status}, not open.`);
    }
    if (contract.deadline_at <= this.simTime) {
      throw new ApiError(
        400,
        "bad_contract",
        `Contract ${contractId} expired at ${simTimeToIso(contract.deadline_at)}. Unfilled escrow returns to the poster on the sim tick.`,
      );
    }
    if (contract.poster_corp_id === corpId) {
      throw new ApiError(400, "own_contract", "You posted this contract. Another corporation has to deliver it.");
    }
    const ship = this.ownShip(corpId, str(shipIdRaw, "shipId"));
    this.assertDocked(ship);
    if (ship.body_id !== contract.to_body_id) {
      throw new ApiError(
        400,
        "wrong_body",
        `${ship.name} is at ${this.bodyName(ship.body_id)}, and contract ${contractId} delivers at ${this.bodyName(contract.to_body_id)}. Orbit the destination with no filed flight, then deliver.`,
        { shipBodyId: ship.body_id, toBodyId: contract.to_body_id },
      );
    }
    const qty = tons(pos(amount, "tons"));
    if (!(qty > 0)) throw new ApiError(400, "bad_number", "tons must be greater than 0.");
    const remainingTons = tons(Math.max(0, contract.tons - contract.filled_tons));
    if (qty > remainingTons + 1e-6) {
      throw new ApiError(
        400,
        "bad_contract",
        `Contract ${contractId} has ${remainingTons} t remaining. Deliver that much or less.`,
        { remainingTons, tons: qty },
      );
    }
    const hold = this.hold(ship.id);
    const have = tons(this.unreservedTons(hold.id, contract.commodity));
    if (have + 1e-6 < qty) {
      throw new ApiError(
        400,
        "insufficient_goods",
        `${ship.name} has ${have} t of unreserved ${contract.commodity} in the hold, and this delivery needs ${qty} t.`,
        { have, tons: qty, commodity: contract.commodity, shipId: ship.id },
      );
    }
    const room = this.groundFree(contract.poster_corp_id, contract.to_body_id);
    if (room + 1e-6 < qty) {
      throw new ApiError(
        400,
        "insufficient_storage",
        `${this.requireCorp(contract.poster_corp_id).name} has ${tons(room)} t of warehouse or rented-bay room at ${this.bodyName(contract.to_body_id)}, and this delivery needs ${qty} t. The goods stay aboard.`,
        { freeTons: tons(room), tons: qty, bodyId: contract.to_body_id },
      );
    }
    const completing = qty + 1e-6 >= remainingTons;
    const deliver = completing ? remainingTons : qty;
    let pay = completing ? tons(contract.escrow_credits) : tons(Math.min(contract.escrow_credits, deliver * contract.credits_per_ton));
    if (!(pay >= 0)) pay = 0;
    const got = this.takeAvailable(hold.id, contract.commodity, deliver);
    if (got + 1e-6 < deliver) {
      throw new ApiError(400, "insufficient_goods", `Could only take ${tons(got)} t of ${contract.commodity} from ${ship.name}.`);
    }
    const stored = this.storeOutput(contract.poster_corp_id, contract.to_body_id, contract.commodity, got, { groundOnly: true });
    if (stored + 1e-6 < got) {
      throw new ApiError(400, "insufficient_storage", `Only ${tons(stored)} t fit in the poster's storage at ${this.bodyName(contract.to_body_id)}.`);
    }
    const poster = this.requireCorp(contract.poster_corp_id);
    const carrier = this.requireCorp(corpId);
    if (pay > 0) {
      run(
        this.db,
        "UPDATE corporations SET reserved_credits = ? WHERE id = ?",
        Math.max(0, tons(poster.reserved_credits - pay)),
        poster.id,
      );
      this.debitCredits(poster.id, pay);
      this.receiveCredits(carrier.id, pay);
    }
    const filled = tons(contract.filled_tons + deliver);
    const escrowLeft = tons(Math.max(0, contract.escrow_credits - pay));
    const status = completing || escrowLeft <= 1e-9 ? "filled" : "open";
    run(
      this.db,
      "UPDATE contracts SET filled_tons = ?, escrow_credits = ?, status = ? WHERE id = ? AND status = 'open'",
      filled,
      status === "filled" ? 0 : escrowLeft,
      status,
      contract.id,
    );
    if (status === "filled" && escrowLeft > 0) {
      const fresh = this.requireCorp(poster.id);
      run(
        this.db,
        "UPDATE corporations SET reserved_credits = ? WHERE id = ?",
        Math.max(0, tons(fresh.reserved_credits - escrowLeft)),
        poster.id,
      );
    }
    const toName = this.bodyName(contract.to_body_id);
    this.log(
      "contract_filled",
      `${carrier.name} delivered ${deliver} t of ${contract.commodity} to ${poster.name} at ${toName} on contract ${contract.id} and was paid ${pay} cr.`,
      {
        public: true,
        corpIds: [poster.id, carrier.id],
        payload: {
          contractId: contract.id,
          posterCorpId: poster.id,
          carrierCorpId: carrier.id,
          shipId: ship.id,
          commodity: contract.commodity,
          tons: deliver,
          creditsPaid: pay,
          remainingTons: status === "filled" ? 0 : tons(contract.tons - filled),
          toBodyId: contract.to_body_id,
          status,
        },
      },
    );
    return {
      contractId: contract.id,
      tons: deliver,
      creditsPaid: pay,
      remainingTons: status === "filled" ? 0 : tons(Math.max(0, contract.tons - filled)),
      escrowCredits: status === "filled" ? 0 : escrowLeft,
      status,
      posterCorpId: poster.id,
      carrierCorpId: carrier.id,
    };
  }

  cancelContract(corpId: string, contractId: string): { id: string; status: string; refundedCredits: number } {
    const contract = this.contractRow(contractId);
    if (contract.poster_corp_id !== corpId) throw new ApiError(403, "not_owner", "Only the poster can cancel this contract.");
    if (contract.status !== "open") throw new ApiError(400, "bad_contract", `Contract ${contractId} is ${contract.status}, not open.`);
    const refunded = this.settleContract(contract, "cancelled");
    return { id: contract.id, status: "cancelled", refundedCredits: refunded };
  }

  private contractRow(id: string): ContractRow {
    const row = get<ContractRow>(this.db, "SELECT * FROM contracts WHERE id = ?", id);
    if (!row) throw new ApiError(404, "not_found", `No freight contract ${id}. Open contracts are listed by GET /api/contracts.`);
    return row;
  }

  /** Return unfilled escrow once. A second call on the same contract does nothing. */
  private settleContract(contract: ContractRow, status: "expired" | "cancelled"): number {
    const settled = run(this.db, "UPDATE contracts SET status = ?, escrow_credits = 0 WHERE id = ? AND status = 'open'", status, contract.id);
    if (settled.changes !== 1) return 0;
    const fresh = get<ContractRow>(this.db, "SELECT * FROM contracts WHERE id = ?", contract.id);
    const escrow = tons(contract.escrow_credits);
    if (escrow > 0) {
      const poster = this.requireCorp(contract.poster_corp_id);
      run(
        this.db,
        "UPDATE corporations SET reserved_credits = ? WHERE id = ?",
        Math.max(0, tons(poster.reserved_credits - escrow)),
        poster.id,
      );
    }
    const poster = this.requireCorp(contract.poster_corp_id);
    this.log(
      status === "expired" ? "contract_expired" : "contract_cancelled",
      status === "expired"
        ? `Freight contract ${contract.id} from ${poster.name} expired. ${escrow} cr of unfilled escrow was returned.`
        : `${poster.name} cancelled freight contract ${contract.id}. ${escrow} cr of unfilled escrow was returned.`,
      {
        public: true,
        corpId: poster.id,
        payload: {
          contractId: contract.id,
          posterCorpId: poster.id,
          status,
          refundedCredits: escrow,
          filledTons: tons(fresh?.filled_tons ?? contract.filled_tons),
          commodity: contract.commodity,
          fromBodyId: contract.from_body_id,
          toBodyId: contract.to_body_id,
        },
      },
    );
    return escrow;
  }

  private expireContracts(): void {
    const rows = all<ContractRow>(
      this.db,
      "SELECT * FROM contracts WHERE status = 'open' AND deadline_at <= ?",
      this.simTime,
    );
    for (const row of rows) this.settleContract(row, "expired");
  }

  // --- sim steps ---------------------------------------------------------------

  private departShips(): void {
    const ships = all<Ship>(this.db, "SELECT * FROM ships WHERE state = 'orbiting' AND flight_json IS NOT NULL");
    for (const ship of ships) {
      const plan = JSON.parse(ship.flight_json!) as FlightPlan;
      if (this.simTime + 1e-6 >= plan.departAt) {
        run(this.db, "UPDATE ships SET state = 'in_transit' WHERE id = ?", ship.id);
        this.log("departure", `${ship.name} departed ${this.bodyName(plan.fromBodyId)} for ${this.bodyName(plan.toBodyId)}.`, {
          public: true,
          corpId: ship.owner_corp_id,
          payload: { shipId: ship.id, fromBodyId: plan.fromBodyId, toBodyId: plan.toBodyId },
        });
      }
    }
  }

  private arriveShips(): void {
    const ships = all<Ship>(this.db, "SELECT * FROM ships WHERE state = 'in_transit' AND flight_json IS NOT NULL");
    for (const ship of ships) {
      const plan = JSON.parse(ship.flight_json!) as FlightPlan;
      if (this.simTime + 1e-6 >= plan.arriveAt) {
        run(this.db, "UPDATE ships SET state = 'orbiting', body_id = ?, flight_json = NULL WHERE id = ?", plan.toBodyId, ship.id);
        run(this.db, "UPDATE containers SET body_id = ? WHERE ship_id = ?", plan.toBodyId, ship.id);
        this.log("arrival", `${ship.name} arrived at ${this.bodyName(plan.toBodyId)}.`, { public: true, corpId: ship.owner_corp_id, payload: { shipId: ship.id, bodyId: plan.toBodyId } });
      }
    }
  }

  private finishConstruction(): void {
    const jobs = all<{ id: string; corp_id: string; body_id: string; recipe: string; completes_at: number; name: string | null; site_id: string | null }>(
      this.db,
      "SELECT * FROM constructions WHERE status = 'building' AND completes_at <= ?",
      this.simTime,
    );
    for (const job of jobs) {
      const recipe = BUILD[job.recipe];
      if (!recipe) continue;
      const corp = this.requireCorp(job.corp_id);
      const named = job.name?.trim() ? job.name.trim() : null;
      if (recipe.kind === "facility" && recipe.facilityKind) {
        const facilityId = this.insertFacility(
          job.corp_id,
          job.body_id,
          recipe.facilityKind,
          named ?? `${corp.name} ${recipe.facilityKind}`,
          recipe.capacity ?? 1,
          null,
        );
        const deposit = mineDepositForKind(recipe.facilityKind);
        const site = job.site_id ? get<SiteRow>(this.db, "SELECT * FROM sites WHERE id = ?", job.site_id) : undefined;
        if (site) {
          run(
            this.db,
            "UPDATE sites SET facility_id = ?, mine_right = ?, claim_job_id = NULL WHERE id = ?",
            facilityId,
            deposit,
            site.id,
          );
        }
      } else if (recipe.kind === "warehouse") {
        this.insertWarehouse(job.corp_id, job.body_id, named ?? `${corp.name} warehouse`, recipe.warehouseTons ?? 400, 0, null, null);
      } else if (recipe.kind === "ship" && recipe.shipClass) {
        this.insertShip(job.corp_id, job.body_id, named ?? `${corp.name} ${recipe.shipClass}`, recipe.shipClass, 0, null);
      }
      run(this.db, "UPDATE constructions SET status = 'complete' WHERE id = ?", job.id);
      this.log("construction_done", `${recipe.kind} ${job.recipe} completed at ${this.bodyName(job.body_id)}.`, {
        corpId: job.corp_id,
        public: true,
        payload: { id: job.id, bodyId: job.body_id, siteId: job.site_id },
      });
    }
  }

  private readPurse(bodyId: string): { credits: number; reserved_credits: number } {
    const row = get<{ credits: number; reserved_credits: number }>(this.db, "SELECT credits, reserved_credits FROM body_purses WHERE body_id = ?", bodyId);
    return { credits: row?.credits ?? 0, reserved_credits: row?.reserved_credits ?? 0 };
  }

  private ensurePurse(bodyId: string): { credits: number; reserved_credits: number } {
    const row = this.readPurse(bodyId);
    const existing = get<{ body_id: string }>(this.db, "SELECT body_id FROM body_purses WHERE body_id = ?", bodyId);
    if (!existing) run(this.db, "INSERT INTO body_purses (body_id, credits, reserved_credits) VALUES (?, 0, 0)", bodyId);
    return row;
  }

  private addPurse(bodyId: string, amount: number): void {
    const add = tons(amount);
    if (Math.abs(add) <= 1e-12) return;
    const purse = this.ensurePurse(bodyId);
    const next = tons(purse.credits + add);
    if (next < -1e-6) {
      throw new ApiError(500, "purse_negative", `Local exchange purse on ${this.bodyName(bodyId)} cannot go below 0.`);
    }
    run(this.db, "UPDATE body_purses SET credits = ? WHERE body_id = ?", Math.max(0, next), bodyId);
  }

  private reservePurse(bodyId: string, amount: number): void {
    const add = tons(amount);
    if (add <= 1e-12) return;
    const purse = this.ensurePurse(bodyId);
    run(this.db, "UPDATE body_purses SET reserved_credits = ? WHERE body_id = ?", tons(purse.reserved_credits + add), bodyId);
  }

  private releasePurseReserve(bodyId: string, amount: number): void {
    const release = tons(amount);
    if (release <= 1e-12) return;
    const purse = this.readPurse(bodyId);
    run(this.db, "UPDATE body_purses SET reserved_credits = ? WHERE body_id = ?", Math.max(0, tons(purse.reserved_credits - release)), bodyId);
  }

  private spendPurse(bodyId: string, pay: number, release: number): void {
    const cost = tons(pay);
    const purse = this.ensurePurse(bodyId);
    const next = tons(purse.credits - cost);
    if (next < -1e-4) {
      throw new ApiError(500, "purse_negative", `Local exchange purse on ${this.bodyName(bodyId)} cannot pay ${cost} cr.`);
    }
    const reserved = Math.max(0, tons(purse.reserved_credits - release));
    run(this.db, "UPDATE body_purses SET credits = ?, reserved_credits = ? WHERE body_id = ?", Math.max(0, next), reserved, bodyId);
  }

  private readStock(bodyId: string, commodity: string): { tons: number; reserved_tons: number } {
    const row = get<{ tons: number; reserved_tons: number }>(
      this.db,
      "SELECT tons, reserved_tons FROM body_stock WHERE body_id = ? AND commodity = ?",
      bodyId,
      commodity,
    );
    return { tons: row?.tons ?? 0, reserved_tons: row?.reserved_tons ?? 0 };
  }

  private addBodyStock(bodyId: string, commodity: string, deltaTons: number, deltaReserved: number): void {
    const row = this.readStock(bodyId, commodity);
    const nextTons = tons(row.tons + deltaTons);
    const nextReserved = Math.max(0, tons(row.reserved_tons + deltaReserved));
    if (nextTons < -1e-6) {
      throw new ApiError(500, "stock_negative", `Local exchange on ${this.bodyName(bodyId)} does not have ${commodity} to move.`);
    }
    const existing = get<{ body_id: string }>(this.db, "SELECT body_id FROM body_stock WHERE body_id = ? AND commodity = ?", bodyId, commodity);
    if (nextTons <= 1e-9 && nextReserved <= 1e-9) {
      if (existing) run(this.db, "DELETE FROM body_stock WHERE body_id = ? AND commodity = ?", bodyId, commodity);
      return;
    }
    if (existing) {
      run(this.db, "UPDATE body_stock SET tons = ?, reserved_tons = ? WHERE body_id = ? AND commodity = ?", Math.max(0, nextTons), nextReserved, bodyId, commodity);
    } else {
      run(this.db, "INSERT INTO body_stock (body_id, commodity, tons, reserved_tons) VALUES (?, ?, ?, ?)", bodyId, commodity, Math.max(0, nextTons), nextReserved);
    }
  }

  private releaseStockReserve(bodyId: string, commodity: string, amount: number): void {
    const release = tons(amount);
    if (release <= 1e-12) return;
    this.addBodyStock(bodyId, commodity, 0, -release);
  }

  private addUnpaid(corpId: string, bodyId: string, amount: number): void {
    const add = tons(amount);
    if (add <= 1e-12) return;
    const row = get<{ amount: number }>(this.db, "SELECT amount FROM unpaid_by_body WHERE corp_id = ? AND body_id = ?", corpId, bodyId);
    if (row) run(this.db, "UPDATE unpaid_by_body SET amount = ? WHERE corp_id = ? AND body_id = ?", tons(row.amount + add), corpId, bodyId);
    else run(this.db, "INSERT INTO unpaid_by_body (corp_id, body_id, amount) VALUES (?, ?, ?)", corpId, bodyId, add);
  }

  /** Pay body debts in body-id order. Returns the credits actually delivered to purses. */
  private repayUnpaid(corpId: string, amount: number): number {
    let left = tons(amount);
    let routed = 0;
    const rows = all<{ body_id: string; amount: number }>(
      this.db,
      "SELECT body_id, amount FROM unpaid_by_body WHERE corp_id = ? AND amount > 1e-9 ORDER BY body_id ASC",
      corpId,
    );
    for (const row of rows) {
      if (left <= 1e-12) break;
      const take = tons(Math.min(left, row.amount));
      if (take <= 0) continue;
      this.addPurse(row.body_id, take);
      const remain = tons(row.amount - take);
      if (remain <= 1e-9) run(this.db, "DELETE FROM unpaid_by_body WHERE corp_id = ? AND body_id = ?", corpId, row.body_id);
      else run(this.db, "UPDATE unpaid_by_body SET amount = ? WHERE corp_id = ? AND body_id = ?", remain, corpId, row.body_id);
      left = tons(left - take);
      routed = tons(routed + take);
    }
    return routed;
  }

  /**
   * Incoming credits. Unpaid site fees are paid back to the body purses that
   * are still owed, body id order. The book balance rises by the full amount
   * so unpaid_fees stays equal to max(0, -credits) when fees are what made it
   * negative. Only the part above zero is spendable. The purse receipt fills
   * the shortfall the fee did not pay. It does not mint spendable credits.
   * A private site_fee event is written only when unpaid fees cross back to zero.
   */
  private receiveCredits(corpId: string, amount: number): void {
    const pay = tons(amount);
    if (pay <= 1e-12) return;
    const corp = this.requireCorp(corpId);
    const prevUnpaid = tons(Math.max(0, corp.unpaid_fees ?? 0));
    const toPurses = tons(Math.min(pay, prevUnpaid));
    if (toPurses > 0) this.repayUnpaid(corpId, toPurses);
    if (toPurses > 0) {
      run(this.db, "UPDATE corporations SET unpaid_fees = ? WHERE id = ?", tons(prevUnpaid - toPurses), corp.id);
    }
    // Negative credits are debt already removed from the book, so repaying that
    // part restores the balance. Freight escrow that blocked a fee stays in the
    // balance, and that portion of the repayment goes to the purse only.
    const fundedDebt = tons(Math.max(0, -corp.credits));
    const unfunded = tons(Math.max(0, toPurses - fundedDebt));
    const bookIncrease = tons(pay - unfunded);
    const fresh = this.requireCorp(corpId);
    const nextCredits = tons(fresh.credits + bookIncrease);
    run(this.db, "UPDATE corporations SET credits = ? WHERE id = ?", nextCredits, corp.id);
    const nextUnpaid = tons(Math.max(0, prevUnpaid - toPurses));
    if (prevUnpaid > 1e-8 && nextUnpaid <= 1e-8) {
      const unblocked = nextCredits > 1e-9;
      this.log(
        "site_fee",
        unblocked
          ? `${corp.name} paid off unpaid site fees. Unpaid site fees are cleared and spending is unblocked.`
          : `${corp.name} paid off unpaid site fees. Unpaid site fees are cleared. Credits are ${nextCredits} cr, so spending stays blocked until credits are above 0.`,
        {
          corpId,
          public: false,
          payload: { unpaidFees: nextUnpaid, credits: nextCredits },
        },
      );
    }
  }

  private debitCredits(corpId: string, amount: number): void {
    const cost = tons(amount);
    if (cost <= 1e-12) return;
    const corp = this.requireCorp(corpId);
    run(this.db, "UPDATE corporations SET credits = ? WHERE id = ?", tons(corp.credits - cost), corp.id);
  }

  /**
   * Refuse a table action while credits are below 0. A positive or zero balance
   * that cannot cover the cost is left to the caller, as insufficient_credits.
   */
  private assertCanSpend(corp: Corp, cost: number, action: BlockedSpendAction): void {
    if (SPEND_ACTION_TABLE[action] !== "blocked") return;
    if (cost <= 1e-9) return;
    if (!creditsAreNegative(corp.credits)) return;
    throw new ApiError(400, "credits_negative", creditsNegativeMessage(corp.credits), creditBlockDetails(corp.credits, corp.reserved_credits));
  }

  private arrearsSentence(kind: "site fees" | "payroll", corp: Corp, nextUnpaid: number, charged: number, paid: number): string {
    const tail = `This tick charged ${charged} cr; ${paid} cr reached the local exchange.`;
    if (corp.credits <= 1e-9) {
      return `${corp.name} owes ${nextUnpaid} cr in unpaid ${kind}. Spending is blocked until those fees are paid. ${tail}`;
    }
    return `${corp.name} owes ${nextUnpaid} cr in unpaid ${kind}. Credits are ${corp.credits.toFixed(2)}, so spending is not blocked. Reserved credits, including freight escrow, were not used to pay this tick. ${tail}`;
  }

  private chargeBodyFee(corpId: string, bodyId: string, fee: number): { charged: number; paid: number; short: number } {
    const charged = tons(fee);
    if (charged <= 1e-12) return { charged: 0, paid: 0, short: 0 };
    const corp = this.requireCorp(corpId);
    const escrow = this.contractEscrow(corp.id);
    // No open freight escrow: pay from the whole positive balance, and let a
    // shortfall drive credits negative. Bids and offers are unwound afterward.
    if (escrow <= 1e-9) {
      const available = Math.max(0, corp.credits);
      const paid = tons(Math.min(charged, available));
      const short = tons(Math.max(0, charged - paid));
      if (paid > 0) this.addPurse(bodyId, paid);
      if (short > 0) this.addUnpaid(corpId, bodyId, short);
      run(
        this.db,
        "UPDATE corporations SET credits = ?, unpaid_fees = ? WHERE id = ?",
        tons(corp.credits - charged),
        tons(Math.max(0, corp.unpaid_fees ?? 0) + short),
        corp.id,
      );
      return { charged, paid, short };
    }
    // Escrow stays in the balance and is not paid to a purse. A charge larger
    // than every credit the corporation has still becomes negative debt.
    const start = corp.credits;
    const positive = Math.max(0, start);
    const protectedEscrow = Math.min(escrow, positive);
    const spendable = Math.max(0, tons(positive - protectedEscrow));
    const paid = tons(Math.min(charged, spendable));
    const trueShort = tons(Math.max(0, charged - positive));
    const short = tons(Math.max(0, charged - paid));
    const creditDrop = tons(paid + trueShort);
    if (paid > 0) this.addPurse(bodyId, paid);
    if (short > 0) this.addUnpaid(corpId, bodyId, short);
    run(
      this.db,
      "UPDATE corporations SET credits = ?, unpaid_fees = ? WHERE id = ?",
      tons(start - creditDrop),
      tons(Math.max(0, corp.unpaid_fees ?? 0) + short),
      corp.id,
    );
    return { charged, paid, short };
  }

  /** Credits that must stay unreserved: FEE_RUNWAY_DAYS of site fees plus payroll. */
  private dailyBurn(corpId: string): number {
    if (this.burnCacheTime !== this.simTime) {
      this.burnCache.clear();
      this.burnCacheTime = this.simTime;
    }
    const cached = this.burnCache.get(corpId);
    if (cached !== undefined) return cached;
    let fees = 0;
    for (const site of all<SiteRow>(this.db, "SELECT * FROM sites WHERE owner_corp_id = ?", corpId)) {
      fees += dailySiteFee(this.sitePlantKind(site));
    }
    const burn = tons(fees + this.payrollView(corpId).payrollPerDay);
    this.burnCache.set(corpId, burn);
    return burn;
  }

  private runwayBuffer(corpId: string): number {
    return tons(FEE_RUNWAY_DAYS * this.dailyBurn(corpId));
  }

  /** How much reserved credit must be released so free credits cover the runway. */
  private reserveGap(corpId: string): number {
    const corp = this.requireCorp(corpId);
    return tons(corp.reserved_credits - (corp.credits - this.runwayBuffer(corpId)));
  }

  private belowRunway(corpId: string): boolean {
    const corp = this.requireCorp(corpId);
    return corp.credits - corp.reserved_credits < this.runwayBuffer(corpId) - 1e-6;
  }

  private assertReserveRoom(corp: Corp, reserve: number, action: string): void {
    if (reserve <= 1e-9) return;
    const buffer = this.runwayBuffer(corp.id);
    const room = corp.credits - buffer - corp.reserved_credits;
    if (reserve <= room + 1e-6) return;
    throw new ApiError(
      400,
      "insufficient_credits",
      `${buffer.toFixed(2)} cr is held back for ${FEE_RUNWAY_DAYS} days of fees and payroll. ${action} ${Math.max(0, tons(room)).toFixed(2)} cr can still be reserved.`,
      { heldBack: buffer, runwayDays: FEE_RUNWAY_DAYS, freeToReserve: Math.max(0, tons(room)), needed: reserve },
    );
  }

  /**
   * Cancel whole buy orders, lowest price first, until free credits cover the runway.
   * A leftover offer that is larger than the gap is cut once and folded into the same
   * daily credit_squeeze. Nothing here writes order_shrunk or offer_shrunk.
   */
  private releaseOverReserved(corpId: string, charge: "site fees" | "payroll"): void {
    if (this.requireCorp(corpId).reserved_credits <= 1e-6) return;
    if (this.reserveGap(corpId) <= 1e-6) return;
    const cancelled: string[] = [];
    let released = 0;
    let partial: { offerId: string; creditsOffered: number; releasedCredits: number } | null = null;
    const orders = all<Order>(
      this.db,
      "SELECT * FROM orders WHERE corp_id = ? AND side = 'buy' AND status = 'open' ORDER BY price ASC, created_sim_time ASC, id ASC",
      corpId,
    );
    for (const order of orders) {
      if (this.reserveGap(corpId) <= 1e-6) break;
      const fresh = get<Order>(this.db, "SELECT * FROM orders WHERE id = ?", order.id);
      if (!fresh || fresh.status !== "open" || !fresh.corp_id) continue;
      const held = tons(fresh.qty_remaining * fresh.price * (1 + FEE));
      this.forceCancel(fresh, `Buy cancelled: ${charge} left reserved credits inside the ${FEE_RUNWAY_DAYS}-day fee and payroll buffer.`, {
        silent: true,
      });
      cancelled.push(fresh.id);
      released = tons(released + held);
    }
    const offers = all<OfferRow>(
      this.db,
      "SELECT * FROM offers WHERE from_corp_id = ? AND status = 'open' AND credits_offered > 1e-9 ORDER BY created_sim_time ASC, id ASC",
      corpId,
    );
    for (const offer of offers) {
      const gap = this.reserveGap(corpId);
      if (gap <= 1e-6) break;
      const fresh = get<OfferRow>(this.db, "SELECT * FROM offers WHERE id = ?", offer.id);
      if (!fresh || fresh.status !== "open" || fresh.credits_offered <= 1e-9) continue;
      const held = tons(fresh.credits_offered);
      if (held <= gap + 1e-6) {
        this.releaseOffer(fresh, "cancelled");
        cancelled.push(fresh.id);
        released = tons(released + held);
        continue;
      }
      const cut = tons(Math.min(held, gap));
      const left = tons(held - cut);
      const from = this.requireCorp(fresh.from_corp_id);
      run(this.db, "UPDATE offers SET credits_offered = ? WHERE id = ?", left, fresh.id);
      run(
        this.db,
        "UPDATE corporations SET reserved_credits = ? WHERE id = ?",
        Math.max(0, tons(from.reserved_credits - cut)),
        from.id,
      );
      partial = { offerId: fresh.id, creditsOffered: left, releasedCredits: cut };
      released = tons(released + cut);
      break;
    }
    if (cancelled.length === 0 && released <= 1e-8) return;
    this.noteCreditSqueeze(corpId, charge, cancelled, released, partial);
  }

  private chargeSiteFees(days: number): Set<string> {
    const crossed = new Set<string>();
    if (days <= 0) return crossed;
    const sites = all<SiteRow>(this.db, "SELECT * FROM sites");
    const fees = new Map<string, { corpId: string; bodyId: string; fee: number }>();
    for (const site of sites) {
      const fee = dailySiteFee(this.sitePlantKind(site)) * days;
      const key = `${site.owner_corp_id}\u0000${site.body_id}`;
      const prev = fees.get(key);
      if (prev) prev.fee += fee;
      else fees.set(key, { corpId: site.owner_corp_id, bodyId: site.body_id, fee });
    }
    const rows = [...fees.values()].sort((a, b) => a.corpId.localeCompare(b.corpId) || a.bodyId.localeCompare(b.bodyId));
    const unpaidBefore = new Map<string, number>();
    for (const row of rows) {
      if (unpaidBefore.has(row.corpId)) continue;
      unpaidBefore.set(row.corpId, tons(Math.max(0, this.requireCorp(row.corpId).unpaid_fees ?? 0)));
    }
    const totals = new Map<string, { charged: number; paid: number; short: number }>();
    for (const row of rows) {
      const result = this.chargeBodyFee(row.corpId, row.bodyId, this.meteredAmount(`fee:${row.corpId}:${row.bodyId}`, row.fee));
      const total = totals.get(row.corpId) ?? { charged: 0, paid: 0, short: 0 };
      total.charged = tons(total.charged + result.charged);
      total.paid = tons(total.paid + result.paid);
      total.short = tons(total.short + result.short);
      totals.set(row.corpId, total);
    }
    // Daily fees, credits, and unpaidFees stay on the briefing. The feed only
    // hears about a site fee when that corporation crosses into arrears.
    for (const [corpId, result] of totals) {
      const prevUnpaid = unpaidBefore.get(corpId) ?? 0;
      const corp = this.requireCorp(corpId);
      const nextUnpaid = tons(Math.max(0, corp.unpaid_fees ?? 0));
      if (!(prevUnpaid <= 1e-8 && nextUnpaid > 1e-8)) continue;
      crossed.add(corpId);
      this.log(
        "site_fee",
        this.arrearsSentence("site fees", corp, nextUnpaid, result.charged, result.paid),
        {
          corpId,
          public: false,
          payload: {
            charged: result.charged,
            paid: result.paid,
            short: result.short,
            unpaidFees: nextUnpaid,
            credits: corp.credits,
          },
        },
      );
    }
    for (const corp of all<{ id: string }>(this.db, "SELECT id FROM corporations")) this.releaseOverReserved(corp.id, "site fees");
    return crossed;
  }

  /**
   * Daily payroll for facility workers and crews. Residents are not billed, and
   * only workers set the per-person rate. Same purse, negative-credit, and
   * body-id repayment path as site fees. A private payroll event is written
   * when payroll itself opens the arrears, or when it shorts on the same tick
   * site fees opened them.
   */
  private chargePayroll(days: number, siteFeeCrossed: Set<string>): void {
    if (days <= 0) return;
    const corps = all<Corp>(this.db, "SELECT * FROM corporations ORDER BY id ASC");
    for (const corp of corps) {
      const workers = this.payrollWorkers(corp.id);
      const rate = payrollPerPersonDay(workers);
      const assignment = [...this.payrollAssignment(corp.id).entries()]
        .filter(([, people]) => people > 0)
        .sort((a, b) => a[0].localeCompare(b[0]));
      if (assignment.length === 0) continue;
      const prevUnpaid = tons(Math.max(0, this.requireCorp(corp.id).unpaid_fees ?? 0));
      let charged = 0;
      let paid = 0;
      let short = 0;
      const bodies: Array<{ bodyId: string; people: number; charged: number; paid: number; short: number }> = [];
      for (const [bodyId, people] of assignment) {
        const billPeople = payrollBillPeople(people, this.localFacilityWorkers(corp.id, bodyId), this.residentCount(corp.id, bodyId));
        const cultureScale = culturePayrollScale(corp.culture ?? CULTURE_DEFAULT);
        const result = this.chargeBodyFee(
          corp.id,
          bodyId,
          this.meteredAmount(`payroll:${corp.id}:${bodyId}`, rate * billPeople * days * cultureScale),
        );
        charged = tons(charged + result.charged);
        paid = tons(paid + result.paid);
        short = tons(short + result.short);
        bodies.push({ bodyId, people, charged: result.charged, paid: result.paid, short: result.short });
      }
      const fresh = this.requireCorp(corp.id);
      const nextUnpaid = tons(Math.max(0, fresh.unpaid_fees ?? 0));
      const opened = prevUnpaid <= 1e-8 && nextUnpaid > 1e-8 && short > 1e-8;
      const shared = short > 1e-8 && siteFeeCrossed.has(corp.id);
      if (!opened && !shared) continue;
      this.log(
        "payroll",
        this.arrearsSentence("payroll", corp, nextUnpaid, charged, paid),
        {
          corpId: corp.id,
          public: false,
          payload: {
            workers,
            population: this.population(corp.id),
            perPersonPerDay: tons(rate),
            charged,
            paid,
            short,
            unpaidFees: nextUnpaid,
            credits: fresh.credits,
            bodies,
          },
        },
      );
    }
    for (const corp of all<{ id: string }>(this.db, "SELECT id FROM corporations")) this.releaseOverReserved(corp.id, "payroll");
  }

  /**
   * Each city pays its owner CITY_TAX_PER_RESIDENT_DAY × residents × amenity scale,
   * taken from that body's purse. The scale is the mint's amenity scale. The purse
   * pays in full at or above CITY_TAX_PURSE_FLOOR of its mint cap, and scales linearly
   * to 0 when empty. The withdrawal never takes the purse negative.
   */
  private payCityTax(days: number): void {
    if (days <= 0) return;
    const cities = all<Facility>(this.db, "SELECT * FROM facilities WHERE kind = 'city' AND active = 1 ORDER BY body_id ASC, id ASC");
    const byBody = new Map<string, Facility[]>();
    for (const city of cities) {
      const list = byBody.get(city.body_id) ?? [];
      list.push(city);
      byBody.set(city.body_id, list);
    }
    for (const [bodyId, rows] of [...byBody.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      const purse = Math.max(0, this.readPurse(bodyId).credits);
      const scale = cityTaxPurseScale(purse, exchangePurseCap(siteCapsFor(bodyId).sites));
      const amenityOf = new Map<string, number>();
      const charges: Array<{ city: Facility; residents: number; amenity: number; wanted: number }> = [];
      for (const city of rows) {
        const residents = this.cityResidents(city);
        if (residents <= 0) continue;
        let amenity = amenityOf.get(city.owner_corp_id);
        if (amenity === undefined) {
          amenity = this.cityAmenityFulfillment(city.owner_corp_id, bodyId, days);
          amenityOf.set(city.owner_corp_id, amenity);
        }
        charges.push({ city, residents, amenity, wanted: cityTaxPerDay(residents, amenity) * scale * days });
      }
      const wantedSum = charges.reduce((total, row) => total + row.wanted, 0);
      if (wantedSum > purse && wantedSum > 0) {
        const factor = purse / wantedSum;
        for (const row of charges) row.wanted *= factor;
      }
      let remaining = purse;
      const taken: Array<{ city: Facility; pay: number }> = [];
      for (const row of charges) {
        let pay = this.meteredAmount(`citytax:${row.city.id}`, row.wanted);
        if (pay > remaining) pay = remaining;
        pay = tons(pay);
        remaining = tons(Math.max(0, remaining - pay));
        taken.push({ city: row.city, pay });
      }
      const spend = tons(taken.reduce((total, row) => total + row.pay, 0));
      if (spend > 1e-12) this.spendPurse(bodyId, spend, 0);
      for (const row of taken) {
        if (row.pay > 1e-12) this.receiveCredits(row.city.owner_corp_id, row.pay);
      }
    }
  }

  /** Sim day the plant was idled. Null while it is running. */
  private idleSinceDay(fac: Facility): number | null {
    if (fac.active === 1 || fac.idle_since == null || !Number.isFinite(Number(fac.idle_since))) return null;
    return Math.floor(Number(fac.idle_since) / 86400);
  }

  /** Kind that sets the site fee. An idle plant pays the empty-site base, so this is null. */
  private sitePlantKind(site: SiteRow): string | null {
    if (!site.facility_id) return null;
    const fac = get<Facility>(this.db, "SELECT * FROM facilities WHERE id = ?", site.facility_id);
    if (!fac || fac.active !== 1) return null;
    return fac.kind;
  }

  private occupiedSiteCount(bodyId: string): number {
    return get<{ n: number }>(this.db, "SELECT COUNT(*) AS n FROM sites WHERE body_id = ?", bodyId)?.n ?? 0;
  }

  /** Standing mines, in-progress mines, and empty sites with that right. A same-mine rebuild counts once. */
  private mineSlotCount(bodyId: string, deposit: MineDeposit): number {
    const kind = Object.entries(MINE_OUTPUT).find(([, output]) => output === deposit)?.[0] ?? "";
    const standing =
      get<{ n: number }>(this.db, "SELECT COUNT(*) AS n FROM facilities WHERE body_id = ? AND kind = ?", bodyId, kind)?.n ?? 0;
    const rights =
      get<{ n: number }>(
        this.db,
        "SELECT COUNT(*) AS n FROM sites WHERE body_id = ? AND facility_id IS NULL AND mine_right = ?",
        bodyId,
        deposit,
      )?.n ?? 0;
    const jobs = all<{ site_id: string | null }>(
      this.db,
      "SELECT site_id FROM constructions WHERE body_id = ? AND recipe = ? AND status = 'building'",
      bodyId,
      kind,
    );
    let extraJobs = 0;
    for (const job of jobs) {
      if (!job.site_id) {
        extraJobs += 1;
        continue;
      }
      const site = get<SiteRow>(this.db, "SELECT * FROM sites WHERE id = ?", job.site_id);
      if (site && site.facility_id == null && site.mine_right === deposit) continue;
      extraJobs += 1;
    }
    return standing + rights + extraJobs;
  }

  private assertMineSlot(bodyId: string, deposit: MineDeposit, pendingSiteId: string | null): void {
    const cap = mineCapFor(bodyId, deposit);
    const count = this.mineSlotCount(bodyId, deposit);
    let next = count + 1;
    if (pendingSiteId) {
      const site = get<SiteRow>(this.db, "SELECT * FROM sites WHERE id = ?", pendingSiteId);
      if (site && site.facility_id == null && site.mine_right === deposit) next = count;
    }
    if (cap == null || next > cap) {
      throw new ApiError(
        400,
        "mine_cap",
        `${this.bodyName(bodyId)} ${deposit} mine cap is ${cap == null ? "none" : cap} and the count is ${count}. This build would make it ${next}. Standing mines, mines under construction, and empty sites with that mine right all count. Rebuilding the same mine on a site that already holds that right counts as one slot.`,
        { bodyId, deposit, cap, count, next },
      );
    }
  }

  private prepareFacilitySite(corpId: string, bodyId: string, recipeId: string, siteIdRaw: string | undefined, jobId: string): string {
    const recipe = BUILD[recipeId];
    const deposit = recipe?.facilityKind ? mineDepositForKind(recipe.facilityKind) : null;
    const caps = siteCapsFor(bodyId);
    if (siteIdRaw) {
      const site = get<SiteRow>(this.db, "SELECT * FROM sites WHERE id = ?", siteIdRaw);
      if (!site) throw new ApiError(404, "not_found", `No facility site ${siteIdRaw}.`);
      if (site.owner_corp_id !== corpId) throw new ApiError(403, "not_owner", "You do not own that facility site.");
      if (site.body_id !== bodyId) throw new ApiError(400, "wrong_body", `Site ${site.id} is on ${this.bodyName(site.body_id)}, not ${this.bodyName(bodyId)}.`);
      if (site.facility_id) {
        throw new ApiError(400, "site_not_empty", `Site ${site.id} already has a plant. Scrap it, or omit siteId to claim a new site.`);
      }
      const busy = get<{ id: string }>(this.db, "SELECT id FROM constructions WHERE site_id = ? AND status = 'building'", site.id);
      if (busy) {
        throw new ApiError(400, "site_busy", `Construction ${busy.id} is already pointed at site ${site.id}. Cancel that job before starting another.`);
      }
      if (deposit) this.assertMineSlot(bodyId, deposit, site.id);
      return site.id;
    }
    const occupied = this.occupiedSiteCount(bodyId);
    if (caps.sites <= 0) {
      throw new ApiError(400, "no_sites", `${this.bodyName(bodyId)} has no facility sites (site cap 0).`, {
        bodyId,
        cap: 0,
        occupied,
      });
    }
    if (occupied >= caps.sites) {
      throw new ApiError(
        400,
        "site_cap",
        `${this.bodyName(bodyId)} site cap is ${caps.sites} and ${occupied} sites are occupied. Build on an empty site you own by passing siteId, buy a site, or wait.`,
        { bodyId, cap: caps.sites, occupied, unclaimed: Math.max(0, caps.sites - occupied) },
      );
    }
    if (deposit) this.assertMineSlot(bodyId, deposit, null);
    const siteId = nid("site");
    run(
      this.db,
      "INSERT INTO sites (id, body_id, owner_corp_id, facility_id, mine_right, ask_price, claim_job_id, created_sim_time) VALUES (?, ?, ?, NULL, NULL, NULL, ?, ?)",
      siteId,
      bodyId,
      corpId,
      jobId,
      this.simTime,
    );
    return siteId;
  }

  private siteForFacility(facilityId: string): SiteRow | undefined {
    return get<SiteRow>(this.db, "SELECT * FROM sites WHERE facility_id = ?", facilityId);
  }

  private bodyFacilitySites(bodyId: string): {
    cap: number;
    occupied: number;
    unclaimed: number;
    mineCaps: Record<MineDeposit, number | null>;
    mineCounts: Record<MineDeposit, number>;
  } {
    const caps = siteCapsFor(bodyId);
    const occupied = this.occupiedSiteCount(bodyId);
    const mineCaps = {} as Record<MineDeposit, number | null>;
    const mineCounts = {} as Record<MineDeposit, number>;
    for (const deposit of MINE_DEPOSITS) {
      mineCaps[deposit] = mineCapFor(bodyId, deposit);
      mineCounts[deposit] = this.mineSlotCount(bodyId, deposit);
    }
    return {
      cap: caps.sites,
      occupied,
      unclaimed: Math.max(0, caps.sites - occupied),
      mineCaps,
      mineCounts,
    };
  }

  private siteCard(site: SiteRow): {
    id: string;
    bodyId: string;
    empty: boolean;
    facilityId: string | null;
    facilityKind: string | null;
    facilityName: string | null;
    condition: number | null;
    mineRight: string | null;
    active: boolean | null;
    idleSinceDay: number | null;
    dailyFee: number;
    idleDailyFee: number;
    runningDailyFee: number;
    askPrice: number | null;
    forSale: { askPrice: number } | null;
  } {
    const fac = site.facility_id ? get<Facility>(this.db, "SELECT * FROM facilities WHERE id = ?", site.facility_id) : undefined;
    const fees = facilityFeeView(fac?.kind ?? null, fac?.active === 1);
    return {
      id: site.id,
      bodyId: site.body_id,
      empty: site.facility_id == null,
      facilityId: site.facility_id,
      facilityKind: fac?.kind ?? null,
      facilityName: fac?.name ?? null,
      condition: fac?.condition ?? null,
      active: fac ? fac.active === 1 : null,
      idleSinceDay: fac ? this.idleSinceDay(fac) : null,
      mineRight: site.mine_right,
      ...fees,
      askPrice: site.ask_price,
      forSale: site.ask_price == null ? null : { askPrice: site.ask_price },
    };
  }

  private facilitySitesForCorp(corpId: string, bodyIds: Iterable<string>): unknown[] {
    const wanted = new Set(bodyIds);
    const owned = all<SiteRow>(this.db, "SELECT * FROM sites WHERE owner_corp_id = ? ORDER BY body_id, id", corpId);
    for (const site of owned) wanted.add(site.body_id);
    return [...wanted].sort().map((bodyId) => ({
      bodyId,
      ...this.bodyFacilitySites(bodyId),
      sites: owned.filter((site) => site.body_id === bodyId).map((site) => this.siteCard(site)),
    }));
  }

  /**
   * A site on this body is in use when a corporation is actually there.
   * Any one of these is enough:
   * - an owned facility plot, empty or with a plant
   * - a facility, including a city and a plant that is not running
   * - a warehouse, owner storage, or a rented bay
   * - a ship orbiting here, or the hold of a ship that is still orbiting
   * A ship in transit does not count, and neither does its hold.
   * Population counts because a city is a facility.
   */
  private siteInUse(bodyId: string): boolean {
    const cached = this.siteUseCache?.get(bodyId);
    if (cached !== undefined) return cached;
    const value = this.siteInUseNow(bodyId);
    this.siteUseCache?.set(bodyId, value);
    return value;
  }

  private siteInUseNow(bodyId: string): boolean {
    if (get<{ n: number }>(this.db, "SELECT 1 AS n FROM sites WHERE body_id = ? LIMIT 1", bodyId)) return true;
    if (get<{ n: number }>(this.db, "SELECT 1 AS n FROM facilities WHERE body_id = ? LIMIT 1", bodyId)) return true;
    if (get<{ n: number }>(this.db, "SELECT 1 AS n FROM warehouses WHERE body_id = ? LIMIT 1", bodyId)) return true;
    if (get<{ n: number }>(this.db, "SELECT 1 AS n FROM ships WHERE body_id = ? AND state = 'orbiting' LIMIT 1", bodyId)) return true;
    return !!get<{ n: number }>(
      this.db,
      `SELECT 1 AS n FROM containers c
       LEFT JOIN ships s ON s.id = c.ship_id
       WHERE c.body_id = ? AND (c.ship_id IS NULL OR s.state = 'orbiting')
       LIMIT 1`,
      bodyId,
    );
  }

  /** Site cap 0 has no local exchange. Otherwise it is active only while a site is in use. */
  private exchangeState(bodyId: string): { active: boolean; inactiveReason: "no_sites_in_use" | null } {
    const listed = siteCapsFor(bodyId).sites > 0;
    const active = listed && this.siteInUse(bodyId);
    return { active, inactiveReason: listed && !active ? "no_sites_in_use" : null };
  }

  private assertExchangeOpen(bodyId: string): void {
    const state = this.exchangeState(bodyId);
    if (!state.inactiveReason) return;
    const name = tryBody(bodyId)?.name ?? bodyId;
    throw new ApiError(
      400,
      "exchange_inactive",
      `${name} local exchange is inactive because no site is in use. An owned plot, facility, warehouse, rented bay, or a ship orbiting there opens it, and orders are accepted then. A corporation with that presence is already keeping the exchange open.`,
    );
  }

  /**
   * Cancel resting orders on bodies that no longer have a site in use.
   * Escrowed credits and reserved goods are returned. Demand events on those
   * bodies are dropped without a feed entry, so an empty body does not keep
   * writing activity. Already-empty bodies produce no log line.
   */
  private settleInactiveExchanges(): void {
    for (const bodyId of exchangeBodyIds()) {
      if (this.siteInUse(bodyId)) {
        this.inactiveQuiet.delete(bodyId);
        continue;
      }
      if (this.inactiveQuiet.has(bodyId)) continue;
      const open = all<Order>(this.db, "SELECT * FROM orders WHERE body_id = ? AND status = 'open'", bodyId);
      for (const order of open) {
        const fresh = get<Order>(this.db, "SELECT * FROM orders WHERE id = ?", order.id);
        if (!fresh || fresh.status !== "open") continue;
        this.releaseOrderReservations(fresh);
        run(this.db, "UPDATE orders SET status = 'cancelled', qty_remaining = 0 WHERE id = ?", fresh.id);
      }
      if (this.demandRow(bodyId)) run(this.db, "DELETE FROM demand_events WHERE body_id = ?", bodyId);
      if (open.length === 0) {
        this.inactiveQuiet.add(bodyId);
        continue;
      }
      if (open.length > 0) {
        const name = tryBody(bodyId)?.name ?? bodyId;
        const noun = open.length === 1 ? "order was" : "orders were";
        this.log(
          "exchange_inactive",
          `${name} local exchange went inactive because no site is in use. ${open.length} resting ${noun} cancelled and escrow was returned.`,
          { public: true, payload: { bodyId, cancelled: open.length } },
        );
      }
    }
  }

  private rememberOpenExchanges(): void {
    this.exchangeWasOpen = new Set(exchangeBodyIds().filter((bodyId) => this.siteInUse(bodyId)));
  }

  /** First quotes for a body that just became used. Bodies already operating wait for the daily refresh. */
  private openNewExchanges(): void {
    const now = new Set<string>();
    for (const bodyId of exchangeBodyIds()) {
      if (!this.siteInUse(bodyId)) continue;
      now.add(bodyId);
      if (this.exchangeWasOpen.has(bodyId)) continue;
      const existing = get<{ n: number }>(
        this.db,
        "SELECT 1 AS n FROM orders WHERE body_id = ? AND exchange = 1 AND status = 'open' LIMIT 1",
        bodyId,
      );
      if (!existing) this.quoteExchange(bodyId);
    }
    this.exchangeWasOpen = now;
  }

  private exchangeQuotedAt(): number {
    const row = get<{ value: string }>(this.db, "SELECT value FROM meta WHERE key = 'exchange_quoted_at'");
    const n = row ? Number(row.value) : this.simTime;
    return Number.isFinite(n) ? n : this.simTime;
  }

  private setExchangeQuotedAt(simTime: number): void {
    const value = String(simTime);
    const existing = get<{ key: string }>(this.db, "SELECT key FROM meta WHERE key = 'exchange_quoted_at'");
    if (existing) run(this.db, "UPDATE meta SET value = ? WHERE key = 'exchange_quoted_at'", value);
    else run(this.db, "INSERT INTO meta (key, value) VALUES ('exchange_quoted_at', ?)", value);
  }

  private midPrice(bodyId: string, commodity: string): number {
    const row = get<{ mid_price: number }>(this.db, "SELECT mid_price FROM body_mids WHERE body_id = ? AND commodity = ?", bodyId, commodity);
    if (row && Number.isFinite(row.mid_price)) return row.mid_price;
    return REFERENCE_PRICES[commodity as Commodity] ?? 0;
  }

  private setMid(bodyId: string, commodity: string, price: number): void {
    const existing = get<{ body_id: string }>(this.db, "SELECT body_id FROM body_mids WHERE body_id = ? AND commodity = ?", bodyId, commodity);
    if (existing) run(this.db, "UPDATE body_mids SET mid_price = ? WHERE body_id = ? AND commodity = ?", price, bodyId, commodity);
    else run(this.db, "INSERT INTO body_mids (body_id, commodity, mid_price) VALUES (?, ?, ?)", bodyId, commodity, price);
  }

  /**
   * Tonnes anyone can buy on this body right now.
   * The exchange's own body_stock counts once, including tonnes reserved on its asks.
   * Those asks are that pile, so they are not added again as orders.
   * Open corporation sell orders add their remaining tonnes.
   * Unlisted warehouse, bay, and tank lots do not. Offers and contracts do not.
   */
  private marketStock(bodyId: string, commodity: string): number {
    const held = this.readStock(bodyId, commodity);
    const listed = get<{ n: number }>(
      this.db,
      `SELECT COALESCE(SUM(qty_remaining), 0) AS n
       FROM orders
       WHERE body_id = ? AND commodity = ? AND side = 'sell' AND status = 'open' AND exchange = 0`,
      bodyId,
      commodity,
    );
    return tons(Math.max(0, held.tons) + Math.max(0, listed?.n ?? 0));
  }

  private metaValue(key: string): string | null {
    const row = get<{ value: string }>(this.db, "SELECT value FROM meta WHERE key = ?", key);
    return row ? row.value : null;
  }

  private setMeta(key: string, value: string): void {
    const existing = get<{ key: string }>(this.db, "SELECT key FROM meta WHERE key = ?", key);
    if (existing) run(this.db, "UPDATE meta SET value = ? WHERE key = ?", value, key);
    else run(this.db, "INSERT INTO meta (key, value) VALUES (?, ?)", key, value);
  }

  private worldSeed(): number {
    const raw = this.metaValue("world_seed");
    const n = raw == null ? Number.NaN : Number(raw);
    return Number.isInteger(n) && n > 0 ? n : 0;
  }

  /**
   * A world stores one seed and one taste per exchange commodity.
   * A database from before tastes existed rolls them on first open and keeps that seed.
   * The RNG state is saved after the rolls, so later noise and events continue the same stream.
   */
  /** Returns true when tastes were rolled or the RNG state was created, so a book quoted before tastes existed can be rebuilt. */
  private ensureExchangePersonality(): boolean {
    let seed = this.worldSeed();
    if (!(seed > 0)) {
      seed = this.worldSeedHint ?? randomInt(1, 0x1_0000_0000);
      this.setMeta("world_seed", String(seed));
    }
    const stored = this.metaValue("rng_state");
    const replaying = stored == null || !Number.isFinite(Number(stored));
    const rng = replaying ? new SeededRng(seed) : SeededRng.fromState(Number(stored));
    let changed = replaying;
    for (const bodyId of exchangeBodyIds()) {
      for (const commodity of COMMODITIES) {
        const row = get<{ taste: number }>(this.db, "SELECT taste FROM body_tastes WHERE body_id = ? AND commodity = ?", bodyId, commodity);
        if (row && row.taste > 0) {
          // A missing RNG state is rebuilt by walking the same taste draws, without replacing stored tastes.
          if (replaying) rng.next();
          continue;
        }
        run(this.db, "INSERT INTO body_tastes (body_id, commodity, taste) VALUES (?, ?, ?)", bodyId, commodity, rollCommodityTaste(rng.next()));
        changed = true;
      }
    }
    if (changed) this.setMeta("rng_state", String(rng.state >>> 0));
    return changed;
  }

  private tasteOf(bodyId: string, commodity: string): number {
    const row = get<{ taste: number }>(this.db, "SELECT taste FROM body_tastes WHERE body_id = ? AND commodity = ?", bodyId, commodity);
    return row && row.taste > 0 ? row.taste : 1;
  }

  private tasteMap(bodyId: string): Record<string, number> {
    const out: Record<string, number> = {};
    for (const row of all<{ commodity: string; taste: number }>(this.db, "SELECT commodity, taste FROM body_tastes WHERE body_id = ?", bodyId)) {
      if (row.taste > 0) out[row.commodity] = row.taste;
    }
    return out;
  }

  private demandRow(bodyId: string): { commodity: string; kind: string; started_at: number; ends_at: number; days: number } | undefined {
    return get<{ commodity: string; kind: string; started_at: number; ends_at: number; days: number }>(
      this.db,
      "SELECT commodity, kind, started_at, ends_at, days FROM demand_events WHERE body_id = ?",
      bodyId,
    );
  }

  private eventFactors(bodyId: string, commodity: string): { consumption: number; target: number } {
    const row = this.demandRow(bodyId);
    if (!row || row.commodity !== commodity) return demandEventMultipliers(null);
    if (row.kind !== "shortage" && row.kind !== "glut") return demandEventMultipliers(null);
    return demandEventMultipliers(row.kind);
  }

  private demandEventView(bodyId: string): {
    commodity: string;
    kind: string;
    days: number;
    daysRemaining: number;
    consumptionMultiplier: number;
    targetMultiplier: number;
    startedAt: number;
    endsAt: number;
  } | null {
    const row = this.demandRow(bodyId);
    if (!row) return null;
    const kind = row.kind === "glut" ? "glut" : "shortage";
    const factors = demandEventMultipliers(kind);
    return {
      commodity: row.commodity,
      kind,
      days: row.days,
      daysRemaining: Math.max(0, Math.round((row.ends_at - this.simTime) / 86400)),
      consumptionMultiplier: factors.consumption,
      targetMultiplier: factors.target,
      startedAt: row.started_at,
      endsAt: row.ends_at,
    };
  }

  private stockTarget(bodyId: string, commodity: Commodity): number {
    const factors = this.eventFactors(bodyId, commodity);
    return exchangeTargetStock(siteCapsFor(bodyId).sites, commodity, this.tasteOf(bodyId, commodity), factors.target);
  }

  private consumeBodyStock(bodyId: string, commodity: string, amount: number): void {
    const row = this.readStock(bodyId, commodity);
    const take = Math.min(row.tons, tons(amount));
    if (take <= 1e-12) return;
    const nextTons = Math.max(0, tons(row.tons - take));
    const nextReserved = Math.min(row.reserved_tons, nextTons);
    if (nextTons <= 1e-9) {
      run(this.db, "DELETE FROM body_stock WHERE body_id = ? AND commodity = ?", bodyId, commodity);
      return;
    }
    run(this.db, "UPDATE body_stock SET tons = ?, reserved_tons = ? WHERE body_id = ? AND commodity = ?", nextTons, tons(nextReserved), bodyId, commodity);
  }

  /** Destroy a fraction of each commodity the exchange holds. The purse is not touched. */
  private consumeExchange(bodyId: string): void {
    for (const commodity of COMMODITIES) {
      const stock = this.readStock(bodyId, commodity).tons;
      if (stock <= 1e-12) continue;
      const factors = this.eventFactors(bodyId, commodity);
      const take = exchangeDailyConsumption(stock, this.tasteOf(bodyId, commodity), factors.consumption);
      this.consumeBodyStock(bodyId, commodity, take);
    }
  }

  /**
   * Off-world import for a stocked legacy body, and for depot commodities on a depot.
   * Tonnes appear and the purse is unchanged.
   * The caller already skipped inactive exchanges. Luxury goods are not imported.
   * The threshold and the tonnes use the live target, including taste and any demand event,
   * which is the same target the mid drifts toward. The threshold reads marketStock.
   * A depot commodity uses EXCHANGE_IMPORT_FRACTION_DEPOT. Other commodities on a depot are skipped.
   */
  private importExchange(bodyId: string): void {
    const opening = isOpeningExchangeBody(bodyId);
    const depot = isDepotBody(bodyId);
    if (!opening && !depot) return;
    for (const commodity of COMMODITIES) {
      const depotGood = depot && isDepotCommodity(commodity);
      const openingGood = opening && exchangeStocksCommodity(commodity) && !depotGood;
      if (!depotGood && !openingGood) continue;
      const target = this.stockTarget(bodyId, commodity);
      if (!(target > 0)) continue;
      const visible = this.marketStock(bodyId, commodity);
      if (visible + 1e-9 >= target * EXCHANGE_IMPORT_LINE) continue;
      const fraction = depotGood ? EXCHANGE_IMPORT_FRACTION_DEPOT : EXCHANGE_IMPORT_FRACTION;
      const add = tons(target * fraction);
      if (add > 1e-9) this.addBodyStock(bodyId, commodity, add, 0);
    }
  }

  private postDemand(bodyId: string, commodity: string, kind: DemandKind, days: number, phase: "start" | "end"): void {
    const name = tryBody(bodyId)?.name ?? bodyId;
    const goods = commodity.replaceAll("_", " ");
    const message =
      phase === "end"
        ? `${name} ${goods} ${kind} ended.`
        : kind === "shortage"
          ? `${name} ${goods} shortage. Local consumption doubles for ${days} days.`
          : `${name} ${goods} glut. Local consumption falls for ${days} days.`;
    this.log("demand", message, { public: true, payload: { bodyId, commodity, kind, days, phase } });
  }

  /**
   * One sim day for every exchange that has a site in use.
   * An unused body is skipped entirely: no demand roll, no consumption, no import, no mid drift, no activity line.
   * RNG order, per used body: end check (no draw), then a start draw if idle, then one noise draw per commodity.
   * Consumption uses the event that is active after that check. The import trickle then runs, and the drift sees the stock that remains.
   */
  private runExchangeDay(dayTime: number, rng: SeededRng): void {
    for (const bodyId of exchangeBodyIds()) {
      if (!this.siteInUse(bodyId)) continue;
      const current = this.demandRow(bodyId);
      if (current && current.ends_at <= dayTime + 1e-6) {
        const kind: DemandKind = current.kind === "glut" ? "glut" : "shortage";
        run(this.db, "DELETE FROM demand_events WHERE body_id = ?", bodyId);
        this.postDemand(bodyId, current.commodity, kind, current.days, "end");
      }
      if (!this.demandRow(bodyId) && rng.next() < EXCHANGE_EVENT_DAILY_CHANCE) {
        const commodity = COMMODITIES[Math.floor(rng.next() * COMMODITIES.length)] ?? COMMODITIES[0];
        const kind: DemandKind = rng.next() < 0.5 ? "shortage" : "glut";
        const span = EXCHANGE_EVENT_MAX_DAYS - EXCHANGE_EVENT_MIN_DAYS + 1;
        const days = EXCHANGE_EVENT_MIN_DAYS + Math.floor(rng.next() * span);
        const endsAt = dayTime + days * 86400;
        run(
          this.db,
          "INSERT INTO demand_events (body_id, commodity, kind, started_at, ends_at, days) VALUES (?, ?, ?, ?, ?, ?)",
          bodyId,
          commodity,
          kind,
          dayTime,
          endsAt,
          days,
        );
        this.postDemand(bodyId, commodity, kind, days, "start");
      }
      this.consumeExchange(bodyId);
      this.importExchange(bodyId);
      for (const commodity of COMMODITIES) {
        const reference = REFERENCE_PRICES[commodity];
        const mid = this.midPrice(bodyId, commodity);
        const target = exchangeTargetMid(reference, this.stockTarget(bodyId, commodity), this.marketStock(bodyId, commodity));
        const drifted = driftExchangeMid(mid, target);
        const noisy = drifted * exchangeNoiseFactor(rng.next());
        this.setMid(bodyId, commodity, tons(clampExchangeMid(reference, noisy)));
      }
    }
  }

  private retireExchangeQuotes(): void {
    run(this.db, "UPDATE orders SET status = 'cancelled', qty_remaining = 0 WHERE exchange = 1 AND status = 'open'");
    run(this.db, "UPDATE body_stock SET reserved_tons = 0");
    run(this.db, "UPDATE body_purses SET reserved_credits = 0");
  }

  private insertExchangeOrder(bodyId: string, commodity: string, side: "buy" | "sell", quantity: number, price: number): void {
    const qty = tons(quantity);
    const px = tons(price);
    if (qty <= 1e-6 || px <= 0) return;
    const id = nid("ord");
    run(
      this.db,
      "INSERT INTO orders (id, body_id, corp_id, commodity, side, qty_remaining, price, status, standing_id, created_sim_time, exchange) VALUES (?, ?, NULL, ?, ?, ?, ?, 'open', NULL, ?, 1)",
      id,
      bodyId,
      commodity,
      side,
      qty,
      px,
      this.simTime,
    );
    if (side === "sell") this.addBodyStock(bodyId, commodity, 0, qty);
    else this.reservePurse(bodyId, qty * px * (1 + FEE));
  }

  private postExchangeQuotes(): void {
    for (const bodyId of exchangeBodyIds()) {
      if (!this.siteInUse(bodyId)) continue;
      this.quoteExchange(bodyId);
    }
  }

  private quoteExchange(bodyId: string): void {
    const purse = this.readPurse(bodyId);
    const available = Math.max(0, tons(purse.credits - purse.reserved_credits));
    const purseCap = exchangePurseCap(siteCapsFor(bodyId).sites);
    const excess = Math.max(0, purse.credits - purseCap);
    const bidFactor = exchangeWealthBidFactor(purse.credits, siteCapsFor(bodyId).sites);
    const rows = COMMODITIES.map((commodity) => {
      const target = this.stockTarget(bodyId, commodity);
      const stock = this.marketStock(bodyId, commodity);
      return { commodity, target, stock, scarcity: Math.max(0, target - stock) };
    });
    let weightSum = rows.reduce((sum, row) => sum + row.scarcity, 0);
    const fallback = weightSum <= 1e-9;
    const weights = rows.map((row) => ({ ...row, weight: fallback ? 1 : row.scarcity }));
    if (fallback) weightSum = weights.length;
    // Surplus bids are only for the gap the scarcity weights leave. The equal-weight fallback already covers every commodity.
    const surplusPool = !fallback && excess > 0 ? tons(Math.min(available, excess * EXCHANGE_SURPLUS_BID_SHARE)) : 0;
    const scarcityBudget = tons(Math.max(0, available - surplusPool));
    for (const commodity of COMMODITIES) {
      const mid = this.midPrice(bodyId, commodity);
      const ask = tons(exchangeAskPrice(mid));
      const bid = tons(exchangeBidPrice(mid, bidFactor));
      const held = this.readStock(bodyId, commodity);
      const stock = tons(Math.max(0, held.tons - held.reserved_tons));
      if (stock > 1e-6 && ask > bid) this.insertExchangeOrder(bodyId, commodity, "sell", stock, ask);
    }
    let remaining = scarcityBudget;
    for (const row of weights) {
      if (row.weight <= 0 || remaining <= 1e-8) continue;
      const mid = this.midPrice(bodyId, row.commodity);
      const bid = tons(exchangeBidPrice(mid, bidFactor));
      const ask = tons(exchangeAskPrice(mid));
      if (!(ask > bid) || bid <= 0) continue;
      const unit = bid * (1 + FEE);
      const share = scarcityBudget * (row.weight / weightSum);
      let qty = Math.floor((Math.min(remaining, share) / unit) * 1e6) / 1e6;
      let cost = tons(qty * unit);
      if (cost > remaining) {
        qty = Math.floor((remaining / unit) * 1e6) / 1e6;
        cost = tons(qty * unit);
      }
      if (qty > 1e-6 && cost > 0 && cost <= remaining + 1e-9) {
        this.insertExchangeOrder(bodyId, row.commodity, "buy", qty, bid);
        remaining = tons(remaining - cost);
      }
    }
    if (surplusPool <= 1e-9) return;
    // Propellant is included. The exchange does not quote it on a separate book.
    const targets = rows.filter((row) => row.scarcity <= 0);
    if (targets.length === 0) return;
    const share = surplusPool / targets.length;
    let surplusLeft = surplusPool;
    for (const row of targets) {
      if (surplusLeft <= 1e-8) break;
      const mid = this.midPrice(bodyId, row.commodity);
      const bid = tons(exchangeSurplusBidPrice(mid));
      const ask = tons(exchangeAskPrice(mid));
      if (!(ask > bid) || bid <= 0) continue;
      const unit = bid * (1 + FEE);
      const budget = Math.min(surplusLeft, share);
      const room = Math.max(0, EXCHANGE_SURPLUS_STOCK_CAP * row.target - row.stock);
      const roomQty = Math.floor(room * 1e6) / 1e6;
      let qty = Math.floor((budget / unit) * 1e6) / 1e6;
      if (qty > roomQty) qty = roomQty;
      let cost = tons(qty * unit);
      if (cost > surplusLeft) {
        qty = Math.min(roomQty, Math.floor((surplusLeft / unit) * 1e6) / 1e6);
        cost = tons(qty * unit);
      }
      if (qty > 1e-6 && cost > 0 && cost <= surplusLeft + 1e-9) {
        this.insertExchangeOrder(bodyId, row.commodity, "buy", qty, bid);
        surplusLeft = tons(surplusLeft - cost);
      }
    }
  }

  /** Once per 86400 sim-seconds, after site fees have been charged for that span. */
  private refreshExchange(): void {
    const last = this.exchangeQuotedAt();
    const elapsed = this.simTime - last;
    if (elapsed + 1e-6 < 86400) return;
    const days = Math.max(1, Math.floor((elapsed + 1e-6) / 86400));
    const rng = this.exchangeRng();
    for (let i = 0; i < days; i++) this.runExchangeDay(last + (i + 1) * 86400, rng);
    this.retireExchangeQuotes();
    this.postExchangeQuotes();
    this.setExchangeQuotedAt(last + days * 86400);
    this.setMeta("rng_state", String(rng.state >>> 0));
  }

  private exchangeRng(): SeededRng {
    const stored = this.metaValue("rng_state");
    if (stored != null && Number.isFinite(Number(stored))) return SeededRng.fromState(Number(stored));
    return new SeededRng(this.worldSeed() || 1);
  }

  /**
   * Raise one commodity to opening targetStock. Does not lower a pile already at or above it,
   * and does not touch the purse. The target includes taste and no demand event, matching a fresh seed.
   */
  private topUpExchange(bodyId: string, commodity: Commodity): boolean {
    const target = tons(exchangeTargetStock(siteCapsFor(bodyId).sites, commodity, this.tasteOf(bodyId, commodity), 1));
    const have = this.readStock(bodyId, commodity).tons;
    if (have + 1e-6 >= target) return false;
    this.addBodyStock(bodyId, commodity, target - have, 0);
    return true;
  }

  /**
   * Raise earth, mars, and the moon to opening stock. Does not lower a pile that is already
   * above that target, and does not touch luxury goods, frontier bodies, or the purse.
   */
  private grantOpeningExchangeStock(): boolean {
    let changed = false;
    for (const bodyId of EXCHANGE_OPENING_BODIES) {
      for (const commodity of COMMODITIES) {
        if (!exchangeStocksCommodity(commodity)) continue;
        if (this.topUpExchange(bodyId, commodity)) changed = true;
      }
    }
    return changed;
  }

  /** Raise depot commodities on depot bodies to targetStock. Other commodities stay as they are. */
  private grantDepotExchangeStock(): boolean {
    let changed = false;
    for (const bodyId of EXCHANGE_DEPOT_BODIES) {
      for (const commodity of EXCHANGE_DEPOT_COMMODITIES) {
        if (this.topUpExchange(bodyId, commodity)) changed = true;
      }
    }
    return changed;
  }

  /** One-time opening stock for a database that was seeded before this grant existed. */
  private ensureOpeningExchangeStock(): boolean {
    if (this.metaValue(OPENING_EXCHANGE_STOCK_META) === "1") return false;
    const changed = this.grantOpeningExchangeStock();
    this.setMeta(OPENING_EXCHANGE_STOCK_META, "1");
    return changed;
  }

  /** One-time depot stock for a database that was seeded before depots existed. */
  private ensureDepotExchangeStock(): boolean {
    if (this.metaValue(DEPOT_EXCHANGE_STOCK_META) === "1") return false;
    const changed = this.grantDepotExchangeStock();
    this.setMeta(DEPOT_EXCHANGE_STOCK_META, "1");
    return changed;
  }

  /**
   * Insert any home-body plant that is not already on the books.
   * A full site cap, or a full mine slot, skips that plant and logs it.
   * The meta flag is set either way, so a later boot does not try again.
   */
  private ensureHomeBodyPlants(): void {
    if (this.metaValue(HOME_BODY_PLANTS_META) === "1") return;
    const migrating = this.metaValue("seeded") === "1";
    for (const row of SEEDED_HOME_PLANTS) {
      const present = get<{ id: string }>(this.db, "SELECT id FROM facilities WHERE name = ?", row.name);
      if (present) continue;
      const corp = get<{ id: string }>(this.db, "SELECT id FROM corporations WHERE name = ?", row.corp);
      if (!corp) {
        this.log("world", `Skipped ${row.name} on ${this.bodyName(row.bodyId)}: ${row.corp} is not on the books.`, {
          public: true,
          payload: { name: row.name, bodyId: row.bodyId, kind: row.kind, reason: "no_corp" },
        });
        continue;
      }
      const caps = siteCapsFor(row.bodyId);
      const occupied = this.occupiedSiteCount(row.bodyId);
      if (occupied >= caps.sites) {
        this.log("world", `Skipped ${row.name} on ${this.bodyName(row.bodyId)}: site cap is ${caps.sites} and ${occupied} sites are occupied.`, {
          public: true,
          corpId: corp.id,
          payload: { name: row.name, bodyId: row.bodyId, kind: row.kind, reason: "site_cap", cap: caps.sites, occupied },
        });
        continue;
      }
      const deposit = mineDepositForKind(row.kind);
      if (deposit) {
        const cap = mineCapFor(row.bodyId, deposit);
        const count = this.mineSlotCount(row.bodyId, deposit);
        if (cap == null || count >= cap) {
          this.log(
            "world",
            `Skipped ${row.name} on ${this.bodyName(row.bodyId)}: ${deposit} mine cap is ${cap == null ? "none" : cap} and the count is ${count}.`,
            {
              public: true,
              corpId: corp.id,
              payload: { name: row.name, bodyId: row.bodyId, kind: row.kind, reason: "mine_cap", deposit, cap, count },
            },
          );
          continue;
        }
      }
      const condition = LEGACY_FACILITY_CONDITION[row.corp] ?? 1;
      this.seedFacility(corp.id, row.bodyId, row.kind, row.name, row.capacity, null, condition);
      if (migrating) {
        this.log("world", `${row.corp} placed ${row.name} on ${this.bodyName(row.bodyId)} (${row.kind}, capacity ${row.capacity}, condition ${condition}).`, {
          public: true,
          corpId: corp.id,
          payload: { name: row.name, bodyId: row.bodyId, kind: row.kind, capacity: row.capacity, condition },
        });
      }
    }
    this.setMeta(HOME_BODY_PLANTS_META, "1");
  }

  private seedExchange(): void {
    // Tastes have to exist first: opening tonnes are targetStock at that taste, with no event.
    this.ensureExchangePersonality();
    for (const bodyId of exchangeBodyIds()) {
      this.ensurePurse(bodyId);
      for (const commodity of COMMODITIES) this.setMid(bodyId, commodity, REFERENCE_PRICES[commodity]);
    }
    this.ensureOpeningExchangeStock();
    this.ensureDepotExchangeStock();
    this.setExchangeQuotedAt(this.simTime);
    this.postExchangeQuotes();
  }

  /**
   * Worlds seeded while cities posted standing buys still have those rows.
   * Cancel the open children so reserved credits come back, then drop the rows and the column.
   */
  private retireCityDemandOrders(): void {
    const columns = this.db.prepare("PRAGMA table_info(standing_orders)").all() as { name: string }[];
    if (!columns.some((column) => column.name === "city_demand")) return;
    const rows = all<{ id: string }>(this.db, "SELECT id FROM standing_orders WHERE city_demand = 1");
    for (const row of rows) {
      const open = all<Order>(this.db, "SELECT * FROM orders WHERE standing_id = ? AND status = 'open'", row.id);
      for (const order of open) this.forceCancel(order, "Cancelled because cities no longer post standing buys.");
      run(this.db, "DELETE FROM standing_orders WHERE id = ?", row.id);
    }
    this.db.exec("DROP INDEX IF EXISTS idx_standing_city");
    this.db.exec("ALTER TABLE standing_orders DROP COLUMN city_demand");
    if (columns.some((column) => column.name === "source_facility_id")) {
      this.db.exec("ALTER TABLE standing_orders DROP COLUMN source_facility_id");
    }
  }

  /**
   * min(biotech fulfillment, electronics fulfillment) from unreserved stock on hand.
   * Mint runs before the upkeep draw, so this is the fraction that draw will cover.
   * A need of 0 is fulfillment 1. The same people counts as the later upkeep draw.
   */
  private cityAmenityFulfillment(corpId: string, bodyId: string, days: number): number {
    const people = this.people(corpId, bodyId);
    const residents = this.residentCount(corpId, bodyId);
    const others = Math.max(0, people - residents);
    const elecNeed = (others * ELEC_PER_PERSON_DAY + residents * ELECTRONICS_PER_RESIDENT_DAY) * days;
    const bioNeed = people * BIOTECH_PER_PERSON_DAY * days;
    const elecGot = elecNeed > 0 ? Math.min(elecNeed, this.available(corpId, bodyId, "electronics")) : 0;
    const bioGot = bioNeed > 0 ? Math.min(bioNeed, this.available(corpId, bodyId, "biotech")) : 0;
    return Math.min(quantumFraction(bioNeed, bioGot), quantumFraction(elecNeed, elecGot));
  }

  /**
   * Capped mint for this economy step. Workers: WORKERS[kind] * condition on active facilities.
   * Cities add capacity * condition at the resident rate. City amenity, the minimum of biotech and
   * electronics fulfillment from stock on hand, scales that base first. Luxury fulfillment of the
   * owner's stock on that body scales the result. Amenity 1 and luxury fulfillment 0 leave the
   * resident rate unchanged. Ship crews are not in either sum.
   * A missing WORKERS entry contributes nothing. The 20-person fallback in population() is payroll headcount, not a mint base.
   * WORKERS.city is 0, so a city does not mint as staff and as residents.
   */
  private mintExchangePurses(days: number): void {
    if (days <= 0) return;
    const workers = new Map<string, number>();
    const residents = new Map<string, number>();
    const luxuryGroups = new Map<string, { corpId: string; bodyId: string; dailyNeed: number; base: number }>();
    for (const row of all<{ body_id: string; owner_corp_id: string; kind: string; capacity: number; condition: number; residents: number | null }>(
      this.db,
      "SELECT body_id, owner_corp_id, kind, capacity, condition, residents FROM facilities WHERE active = 1",
    )) {
      const condition = Number.isFinite(row.condition) ? Math.max(0, row.condition) : 0;
      const head = WORKERS[row.kind] ?? 0;
      if (head > 0) workers.set(row.body_id, (workers.get(row.body_id) ?? 0) + head * condition);
      if (row.kind === "city" && row.capacity > 0 && condition > 0) {
        const key = `${row.owner_corp_id}\0${row.body_id}`;
        const group = luxuryGroups.get(key) ?? { corpId: row.owner_corp_id, bodyId: row.body_id, dailyNeed: 0, base: 0 };
        group.base += row.capacity * condition;
        group.dailyNeed += cityEffectiveResidents(row.capacity, condition, row.residents) * LUXURY_PER_RESIDENT_DAY;
        luxuryGroups.set(key, group);
      }
    }
    for (const group of luxuryGroups.values()) {
      const stepNeed = group.dailyNeed * days;
      const onHand = stepNeed > 0 ? this.available(group.corpId, group.bodyId, "luxury_goods") : 0;
      const amenity = cityAmenityScale(this.cityAmenityFulfillment(group.corpId, group.bodyId, days));
      const scaled = group.base * amenity * residentMintScale(luxuryFulfillment(onHand, stepNeed));
      residents.set(group.bodyId, (residents.get(group.bodyId) ?? 0) + scaled);
    }
    for (const bodyId of exchangeBodyIds()) {
      if (!this.siteInUse(bodyId)) continue;
      const mint = exchangeMintCredits(
        workers.get(bodyId) ?? 0,
        days,
        this.readPurse(bodyId).credits,
        siteCapsFor(bodyId).sites,
        residents.get(bodyId) ?? 0,
      );
      const take = this.meteredAmount(`mint:${bodyId}`, mint);
      if (take > 1e-12) this.addPurse(bodyId, take);
    }
  }

  private economy(step: number): void {
    const days = step / 86400;
    if (days <= 0) return;
    this.stepIssueKeys.clear();
    this.siteUseCache = new Map();
    this.settleInactiveExchanges();
    this.clampCityResidents();
    this.migrateCityResidents(days);
    const siteFeeCrossed = this.chargeSiteFees(days);
    this.chargePayroll(days, siteFeeCrossed);
    // Fees and payroll are in the purse. City tax pays the owner from that purse, then the
    // mint fills whatever room is left under the cap. The tax never drives the purse negative.
    this.payCityTax(days);
    this.syncCreditStates();
    // Condition is whatever the plants have at the start of this step. Fees and payroll
    // have already entered the purse, and city tax has already left, so they can sit above
    // the mint cap and they change the room the mint may still fill. Quotes refresh afterward.
    this.mintExchangePurses(days);
    this.refreshExchange();
    this.openNewExchanges();
    const corps = all<Corp>(this.db, "SELECT * FROM corporations");
    for (const corp of corps) {
      const bodies = new Set<string>();
      for (const fac of all<Facility>(this.db, "SELECT * FROM facilities WHERE owner_corp_id = ? AND active = 1", corp.id)) bodies.add(fac.body_id);
      for (const ship of all<Ship>(this.db, "SELECT * FROM ships WHERE owner_corp_id = ? AND state = 'orbiting'", corp.id)) bodies.add(ship.body_id);
      for (const row of this.residentRows(corp.id)) bodies.add(row.bodyId);
      const efficiency = new Map<string, number>();
      for (const bodyId of bodies) {
        const facilities = all<Facility>(this.db, "SELECT * FROM facilities WHERE owner_corp_id = ? AND body_id = ? AND active = 1", corp.id, bodyId);
        const ships = all<Ship>(this.db, "SELECT * FROM ships WHERE owner_corp_id = ? AND body_id = ? AND state = 'orbiting'", corp.id, bodyId);
        const people = this.people(corp.id, bodyId);
        const crew = ships.reduce((sum, ship) => sum + Math.max(0, ship.crew), 0);
        // Ship upkeep lands before facility and city inputs on this tick. Crew life support
        // and docked parts are not part of the body maintenance gate.
        const shipFulfillment = this.drawOrbitingShipUpkeep(ships, days);
        const residents = this.residentCount(corp.id, bodyId);
        const others = Math.max(0, people - residents);
        const lifeNeed = Math.max(0, people - crew) * LIFE_PER_PERSON_DAY * days;
        const elecNeed = (others * ELEC_PER_PERSON_DAY + residents * ELECTRONICS_PER_RESIDENT_DAY) * days;
        const bioNeed = people * BIOTECH_PER_PERSON_DAY * days;
        const luxuryNeed = residents * LUXURY_PER_RESIDENT_DAY * days;
        const lifeGot = this.drawUpkeep(corp.id, bodyId, "life_support", lifeNeed);
        const elecGot = this.drawUpkeep(corp.id, bodyId, "electronics", elecNeed);
        const bioGot = this.drawUpkeep(corp.id, bodyId, "biotech", bioNeed);
        const luxuryGot = this.drawUpkeep(corp.id, bodyId, "luxury_goods", luxuryNeed);
        const luxuryFill = luxuryFulfillment(luxuryGot, luxuryNeed);
        const partsNeed = facilities.length * PARTS_PER_FACILITY_DAY * days;
        const partsGot = this.drawUpkeep(corp.id, bodyId, "machinery_parts", partsNeed);
        const lifeFulfill = quantumFraction(lifeNeed, lifeGot);
        const partsFulfill = quantumFraction(partsNeed, partsGot);
        const maintFulfill = Math.min(lifeFulfill, partsFulfill);
        const elecFulfill = quantumFraction(elecNeed, elecGot);
        const bioFulfill = quantumFraction(bioNeed, bioGot);
        efficiency.set(bodyId, outputEfficiency(elecFulfill, bioFulfill));
        for (const fac of facilities) {
          const gate = maintFulfill;
          const pace = maintenanceRepairPace(gate);
          let condition = fac.condition;
          if (pace <= 0) {
            if (gate < CONDITION_REPAIR_THRESHOLD) {
              condition = Math.max(CONDITION_FLOOR, fac.condition - CONDITION_DROP_PER_DAY * days * (1 - gate));
            }
          } else if (fac.condition < 1) {
            const repairNeed = FACILITY_REPAIR_PARTS_PER_DAY * days * pace;
            const repairGot = this.drawMetered(
              `repair:fac:${fac.id}`,
              repairNeed,
              this.available(corp.id, bodyId, "machinery_parts"),
              (qty) => this.draw(corp.id, bodyId, "machinery_parts", qty),
            );
            const fraction = quantumFraction(repairNeed, repairGot);
            const recoverPerDay = fac.kind === "city" ? cityRecoveryPerDay(luxuryFill) : CONDITION_RECOVER_PER_DAY;
            condition = Math.min(1, fac.condition + recoverPerDay * days * pace * fraction);
          }
          if (Math.abs(condition - fac.condition) > CONDITION_EPSILON) {
            run(this.db, "UPDATE facilities SET condition = ? WHERE id = ?", condition, fac.id);
          }
        }
        this.applyOrbitingShipCondition(corp.id, bodyId, ships, days, shipFulfillment);
        const lifeShort = lifeNeed > 0.01 && lifeGot < lifeNeed * 0.5;
        const partsShort = partsNeed > 0.01 && partsGot < partsNeed * 0.5;
        if (lifeShort) {
          this.noteShortage(
            corp.id,
            bodyId,
            "life_support",
            `${corp.name} is short on life_support at ${this.bodyName(bodyId)}. Population demand is unmet, so facility output is falling. Stock life_support in local storage.`,
          );
        }
        if (partsShort) {
          this.noteShortage(
            corp.id,
            bodyId,
            "machinery_parts",
            `${corp.name} is short on machinery_parts at ${this.bodyName(bodyId)}. Facility upkeep is unmet, so condition is falling. Stock machinery_parts in local storage.`,
          );
        }
        if (facilities.some((fac) => fac.kind === "city") && bioNeed > 0.01 && bioGot < bioNeed * 0.5) {
          this.noteShortage(
            corp.id,
            bodyId,
            "biotech",
            `${corp.name} is short on biotech at ${this.bodyName(bodyId)}. City amenities are unmet, so the resident mint is reduced. Stock biotech in local storage.`,
          );
        }
        if (facilities.some((fac) => fac.kind === "city") && elecNeed > 0.01 && elecGot < elecNeed * 0.5) {
          this.noteShortage(
            corp.id,
            bodyId,
            "electronics",
            `${corp.name} is short on electronics at ${this.bodyName(bodyId)}. City amenities are unmet, so the resident mint is reduced. Stock electronics in local storage.`,
          );
        }
        const maintShort = (lifeNeed > 0.01 || partsNeed > 0.01) && maintFulfill < CONDITION_REPAIR_THRESHOLD;
        if (maintShort) {
          const missing = [lifeFulfill < CONDITION_REPAIR_THRESHOLD ? "life support" : "", partsFulfill < CONDITION_REPAIR_THRESHOLD ? "machinery parts" : ""]
            .filter((part) => part !== "")
            .join(" and ");
          this.observeIssue({
            type: "maintenance_shortfall",
            key: `maintenance_shortfall:${corp.id}:${bodyId}`,
            corpId: corp.id,
            active: true,
            refresh: false,
            severity: "warning",
            message: `${corp.name} maintenance on ${this.bodyName(bodyId)} is short of ${missing || "life support and machinery parts"}. Condition is falling.`,
            payload: { bodyId, lifeFulfill, partsFulfill, maintFulfill },
          });
        }
      }
      const flying = all<Ship>(this.db, "SELECT * FROM ships WHERE owner_corp_id = ? AND state = 'in_transit'", corp.id);
      for (const ship of flying) this.drawTransitUpkeep(ship, days);
      this.produce(corp.id, days, efficiency);
      this.syncReservationIssues(corp.id);
    }
    this.resolveStaleIssues("shortage");
    this.resolveStaleIssues("maintenance_shortfall");
    this.resolveStaleIssues("transit_upkeep_short");
    this.resolveStaleIssues("output_lost");
    this.syncCreditStates();
    this.syncHullAndPlantStates();
    this.accrueRent(days);
    this.rollCultureDay(step);
    this.siteUseCache = null;
  }

  /** Move culture once per completed sim day, after payroll for that day has been charged. */
  private rollCultureDay(step: number): void {
    const prevDay = Math.floor((this.simTime - step) / 86400);
    const day = Math.floor(this.simTime / 86400);
    if (day <= prevDay) {
      for (const corp of all<{ id: string; culture: number }>(this.db, "SELECT id, culture FROM corporations")) {
        this.syncCultureLow(corp.id, clampCulture(corp.culture ?? CULTURE_DEFAULT));
      }
      return;
    }
    this.clampCityResidents();
    this.updateCulture(day - prevDay);
  }

  private produce(corpId: string, days: number, efficiency: Map<string, number>): void {
    const facilities = all<Facility>(this.db, "SELECT * FROM facilities WHERE owner_corp_id = ? AND active = 1", corpId);
    for (const fac of facilities) {
      const scale = efficiency.get(fac.body_id) ?? 1;
      // Cities and shipyards are not mines or transforms, so this floor does not change the resident mint.
      const factor = outputFactor(fac.condition, scale);
      const mine = MINE_OUTPUT[fac.kind];
      if (mine) {
        const rich = depositOf(fac.body_id, mine);
        const desired = fac.capacity * rich * factor * days;
        const emit = this.meteredAmount(`prod:${fac.id}`, desired);
        if (emit > 0) {
          const stored = this.storeOutput(corpId, fac.body_id, mine, emit);
          // Idle plants are not in this query. idle_since is the same gate, so a stale row cannot alert.
          if (fac.idle_since == null) this.noteOutputLost(fac, mine, emit - stored, this.outputLossReason(corpId, fac.body_id, mine, false));
        }
        continue;
      }
      const recipe = TRANSFORMS[fac.kind];
      if (!recipe) continue;
      let possible = fac.capacity * factor * days;
      for (const [input, per] of Object.entries(recipe.inputs)) {
        if (!per) continue;
        possible = Math.min(possible, this.available(corpId, fac.body_id, input) / per);
      }
      const propellant = recipe.out === "propellant";
      const room = propellant ? this.groundFree(corpId, fac.body_id) : this.freeStorage(corpId, fac.body_id, recipe.out);
      const made = Math.min(Math.max(0, possible), Math.max(0, room));
      if (fac.idle_since == null) {
        this.noteOutputLost(fac, recipe.out, possible - made, this.outputLossReason(corpId, fac.body_id, recipe.out, propellant));
      }
      const out = made;
      if (!(out > 0)) continue;
      const emit = this.meteredAmount(`prod:${fac.id}`, out);
      if (!(emit > 0)) continue;
      // `emit` can be a fraction of a micro-unit above `out` when a previous
      // remainder rounds up. Give that sliver back if the room cannot hold it.
      const ship = Math.min(emit, Math.max(0, room));
      if (emit - ship > 1e-15) this.restoreQuantum(`prod:${fac.id}`, emit - ship);
      if (!(ship > 0)) continue;
      for (const [input, per] of Object.entries(recipe.inputs)) {
        if (!per) continue;
        const need = ship * per;
        this.drawMetered(`prod-in:${fac.id}:${input}`, need, this.available(corpId, fac.body_id, input), (qty) =>
          this.draw(corpId, fac.body_id, input, qty),
        );
      }
      this.storeOutput(corpId, fac.body_id, recipe.out, ship, propellant ? { groundOnly: true } : undefined);
    }
  }

  /**
   * One open output_lost issue per facility. Hits inside a sim day add tonnes onto that row.
   * The next day takes a new id, the same way other coalesced alerts do.
   */
  private noteOutputLost(fac: Facility, commodity: string, tickLost: number, reason: "no_storage" | "storage_full"): void {
    const lostNow = tons(tickLost);
    if (!(lostNow > 0)) return;
    const key = `output_lost:${fac.id}`;
    const today = Math.floor(this.simTime / 86400);
    const existing = get<EventRow>(this.db, "SELECT * FROM events WHERE event_key = ? AND open = 1 ORDER BY id DESC LIMIT 1", key);
    let tonsLost = lostNow;
    let dayReason = reason;
    if (existing && today - Math.floor(existing.sim_time / 86400) < ALERT_REFRESH_DAYS) {
      const prior = this.readOutputLost(existing);
      if (prior) {
        tonsLost = tons(prior.tonsLost + lostNow);
        dayReason = prior.reason === "storage_full" || reason === "storage_full" ? "storage_full" : "no_storage";
      }
    }
    const body = this.bodyName(fac.body_id);
    this.observeIssue({
      type: "output_lost",
      key,
      corpId: fac.owner_corp_id,
      active: true,
      refresh: true,
      severity: "warning",
      message: outputLostMessage(fac.name, body, tonsLost, commodity, dayReason),
      payload: { facilityId: fac.id, facilityName: fac.name, bodyId: fac.body_id, commodity, tonsLost, reason: dayReason },
    });
  }

  private readOutputLost(existing: EventRow): { tonsLost: number; reason: "no_storage" | "storage_full" } | null {
    try {
      const parsed = JSON.parse(existing.payload_json) as { tonsLost?: unknown; reason?: unknown };
      const tonsLost = typeof parsed.tonsLost === "number" && Number.isFinite(parsed.tonsLost) ? parsed.tonsLost : 0;
      const reason = parsed.reason === "storage_full" ? "storage_full" : "no_storage";
      return { tonsLost, reason };
    } catch {
      return null;
    }
  }

  /** storage_full when a destination exists and is short. no_storage when nothing can take the commodity. */
  private outputLossReason(corpId: string, bodyId: string, commodity: string, groundOnly: boolean): "no_storage" | "storage_full" {
    return this.hasOutputDestination(corpId, bodyId, commodity, groundOnly) ? "storage_full" : "no_storage";
  }

  /**
   * Somewhere storeOutput can put this commodity.
   * Propellant ground storage is a warehouse or rented bay. Other commodities also fit a parked hold.
   * A propellant tank counts only when the caller is not ground-only.
   */
  private hasOutputDestination(corpId: string, bodyId: string, commodity: string, groundOnly: boolean): boolean {
    for (const container of this.groundContainers(corpId, bodyId)) {
      if (container.capacity_tons <= 1e-9) continue;
      if (container.kind === "hold" && (groundOnly || commodity === "propellant")) continue;
      return true;
    }
    if (commodity === "propellant" && !groundOnly) {
      return this.parkedShips(corpId, bodyId).some((ship) => ship.tank_capacity > 1e-9);
    }
    return false;
  }

  private accrueRent(days: number): void {
    const leases = all<Lease>(this.db, "SELECT * FROM leases WHERE status = 'active'");
    for (const lease of leases) {
      const wh = this.warehouse(lease.warehouse_id);
      const charge = this.meteredAmount(`rent:${lease.id}`, lease.tons * lease.rate_per_ton_day * days);
      let accrued = lease.accrued_unpaid + charge;
      const tenant = this.requireCorp(lease.tenant_corp_id);
      const landlord = this.requireCorp(wh.owner_corp_id);
      const freeCredits = Math.max(0, tenant.credits - tenant.reserved_credits);
      const pay = Math.min(accrued, freeCredits);
      if (pay > 1e-8) {
        this.debitCredits(tenant.id, pay);
        this.receiveCredits(landlord.id, pay);
        accrued -= pay;
      }
      accrued = tons(Math.max(0, accrued));
      let unpaid = lease.unpaid_since;
      // tons() already drops dust under half a microcredit. One microcredit is real
      // rent on a short step; wiping it here made a small rate accrue to nothing.
      if (!(accrued > 0)) {
        accrued = 0;
        unpaid = null;
      } else if (unpaid == null) unpaid = this.simTime;
      run(this.db, "UPDATE leases SET accrued_unpaid = ?, unpaid_since = ? WHERE id = ?", accrued, unpaid, lease.id);
    }
  }

  private noteShortage(corpId: string, bodyId: string, commodity: string, message: string): void {
    this.observeIssue({
      type: "shortage",
      key: `shortage:${corpId}:${bodyId}:${commodity}`,
      corpId,
      active: true,
      refresh: true,
      severity: "warning",
      message,
      payload: { bodyId, commodity },
    });
  }

  // --- reads -------------------------------------------------------------------

  /**
   * One day's luxury need for the owner's active cities on this body, and the fraction of that
   * need covered by unreserved luxury_goods on hand. Cities on the body share the stock, so they
   * share the ratio. A step's bonus uses drawn / that step's need, which adds up to this fraction
   * over a day when nothing replenishes the stock.
   */
  private luxuryCoverage(corpId: string, bodyId: string): { dailyNeed: number; fulfillment: number } {
    let dailyNeed = 0;
    for (const city of this.cityFacilities(corpId, bodyId)) {
      dailyNeed += this.cityResidents(city) * LUXURY_PER_RESIDENT_DAY;
    }
    const onHand = dailyNeed > 0 ? this.available(corpId, bodyId, "luxury_goods") : 0;
    return { dailyNeed, fulfillment: luxuryFulfillment(onHand, dailyNeed) };
  }

  private cityLuxuryFields(fac: Facility): { luxuryNeedPerDay: number; luxuryFulfillment: number } {
    if (fac.active !== 1) return { luxuryNeedPerDay: 0, luxuryFulfillment: 0 };
    const need = this.cityResidents(fac) * LUXURY_PER_RESIDENT_DAY;
    const coverage = this.luxuryCoverage(fac.owner_corp_id, fac.body_id);
    return { luxuryNeedPerDay: tons(need), luxuryFulfillment: tons(coverage.fulfillment) };
  }

  /**
   * Payable city tax for one full day at the current purse and amenity.
   * Sibling cities on the body share the purse, and the sum is clamped so the
   * displayed tax does not exceed the credits on hand.
   */
  private cityTaxViews(bodyId: string): Map<string, { taxPerDay: number; amenity: number }> {
    const cities = all<Facility>(
      this.db,
      "SELECT * FROM facilities WHERE body_id = ? AND kind = 'city' AND active = 1 ORDER BY id ASC",
      bodyId,
    );
    const purse = Math.max(0, this.readPurse(bodyId).credits);
    const scale = cityTaxPurseScale(purse, exchangePurseCap(siteCapsFor(bodyId).sites));
    const amenityOf = new Map<string, number>();
    const rows = cities.map((city) => {
      const residents = this.cityResidents(city);
      let amenity = amenityOf.get(city.owner_corp_id);
      if (amenity === undefined) {
        amenity = residents > 0 ? this.cityAmenityFulfillment(city.owner_corp_id, bodyId, 1) : 0;
        amenityOf.set(city.owner_corp_id, amenity);
      }
      return { id: city.id, amenity, nominal: cityTaxPerDay(residents, amenity) * scale };
    });
    const sum = rows.reduce((total, row) => total + row.nominal, 0);
    const clamp = sum > purse && sum > 0 ? purse / sum : 1;
    const out = new Map<string, { taxPerDay: number; amenity: number }>();
    for (const row of rows) out.set(row.id, { amenity: tons(row.amenity), taxPerDay: tons(row.nominal * clamp) });
    return out;
  }

  /** Residents of one city, clamped to maintained housing. */
  private cityResidents(city: Pick<Facility, "capacity" | "condition" | "residents">): number {
    return cityEffectiveResidents(city.capacity, city.condition, city.residents);
  }

  /** Effective residents of active cities at one body. Missing cities are 0. */
  residentCount(corpId: string, bodyId: string): number {
    let n = 0;
    for (const city of this.cityFacilities(corpId, bodyId)) n += this.cityResidents(city);
    return n;
  }

  private clampCityResidents(): void {
    for (const city of all<Facility>(this.db, "SELECT * FROM facilities WHERE kind = 'city'")) {
      const housing = cityHousing(city.capacity, city.condition);
      const stored = city.residents == null || !Number.isFinite(Number(city.residents)) ? housing : Math.max(0, Number(city.residents));
      const next = Math.min(stored, housing);
      if (city.residents == null || Math.abs(next - Number(city.residents)) > 1e-9) {
        run(this.db, "UPDATE facilities SET residents = ? WHERE id = ?", next, city.id);
      }
    }
  }

  private cultureDrivers(corpId: string): {
    score: number;
    target: number;
    dailyDelta: number;
    payrollMultiplier: number;
    drivers: { upkeep: number; strandedPenalty: number; expansion: number };
    healthyExpansionBodies: string[];
  } {
    const corp = this.requireCorp(corpId);
    const score = clampCulture(corp.culture ?? CULTURE_DEFAULT);
    let weighted = 0;
    let heads = 0;
    for (const fac of all<Facility>(this.db, "SELECT * FROM facilities WHERE owner_corp_id = ? AND active = 1", corpId)) {
      const weight = fac.kind === "city" ? CULTURE_CITY_WEIGHT : (WORKERS[fac.kind] ?? 0);
      if (!(weight > 0)) continue;
      weighted += weight * Math.min(1, Math.max(0, fac.condition));
      heads += weight;
    }
    for (const ship of all<Ship>(this.db, "SELECT * FROM ships WHERE owner_corp_id = ?", corpId)) {
      const weight = Math.max(0, ship.crew);
      if (!(weight > 0)) continue;
      weighted += weight * Math.min(1, Math.max(0, ship.condition ?? 1));
      heads += weight;
    }
    const upkeep = cultureUpkeepComponent(heads > 0 ? weighted / heads : null);
    let stranded = 0;
    for (const ship of all<Ship>(this.db, "SELECT * FROM ships WHERE owner_corp_id = ?", corpId)) {
      const escape = this.cheapestEscapeTons(ship);
      if (ship.state === "orbiting" && escape != null && ship.tank_tons + 1e-9 < escape) stranded += 1;
    }
    const strandedPenalty = cultureStrandedPenalty(stranded);
    const home = corp.home_body_id;
    const healthy = new Set<string>();
    for (const fac of all<Facility>(
      this.db,
      "SELECT * FROM facilities WHERE owner_corp_id = ? AND active = 1 AND condition >= ?",
      corpId,
      CULTURE_EXPANSION_CONDITION,
    )) {
      if (home && fac.body_id === home) continue;
      if (!home) continue;
      healthy.add(fac.body_id);
    }
    const healthyExpansionBodies = [...healthy].sort();
    const expansion = cultureExpansionComponent(healthyExpansionBodies.length);
    const target = cultureTarget(upkeep, strandedPenalty, expansion);
    const dailyDelta = Math.min(2, Math.max(-2, target - score));
    return {
      score,
      target,
      dailyDelta,
      payrollMultiplier: culturePayrollScale(score),
      drivers: { upkeep, strandedPenalty, expansion },
      healthyExpansionBodies,
    };
  }

  cultureView(corpId: string): {
    score: number;
    target: number;
    dailyDelta: number;
    payrollMultiplier: number;
    drivers: { upkeep: number; strandedPenalty: number; expansion: number };
    healthyExpansionBodies: string[];
  } {
    const view = this.cultureDrivers(corpId);
    return {
      score: tons(view.score),
      target: tons(view.target),
      dailyDelta: tons(view.dailyDelta),
      payrollMultiplier: tons(view.payrollMultiplier),
      drivers: {
        upkeep: tons(view.drivers.upkeep),
        strandedPenalty: tons(view.drivers.strandedPenalty),
        expansion: tons(view.drivers.expansion),
      },
      healthyExpansionBodies: view.healthyExpansionBodies,
    };
  }

  private updateCulture(days: number): void {
    if (days <= 0) return;
    for (const corp of all<Corp>(this.db, "SELECT * FROM corporations")) {
      const view = this.cultureDrivers(corp.id);
      const next = cultureStep(view.score, view.target, days);
      run(this.db, "UPDATE corporations SET culture = ? WHERE id = ?", next, corp.id);
      this.syncCultureLow(corp.id, next);
    }
  }

  private syncCultureLow(corpId: string, culture: number): void {
    const key = `culture_low:${corpId}`;
    const open = get<{ id: number }>(this.db, "SELECT id FROM events WHERE event_key = ? AND open = 1 LIMIT 1", key);
    if (culture < CULTURE_LOW) {
      this.observeIssue({
        type: "culture_low",
        key,
        corpId,
        active: true,
        refresh: false,
        severity: "warning",
        message: `Culture is ${culture.toFixed(1)}, below 35. Repair ships and plants, and keep off-home outposts maintained.`,
        resolvedMessage: `Culture recovered above 45.`,
        payload: { culture },
      });
      return;
    }
    if (culture > CULTURE_LOW_CLEAR && open) {
      this.resolveKey(corpId, key, "culture_low", "Culture recovered above 45.");
    }
  }

  private migrateCityResidents(days: number): void {
    if (days <= 0) return;
    const cities = all<Facility>(this.db, "SELECT * FROM facilities WHERE kind = 'city' AND active = 1 ORDER BY id ASC");
    if (cities.length === 0) return;
    const cultureOf = new Map<string, number>();
    const popOf = new Map<string, number>();
    for (const city of cities) {
      if (!cultureOf.has(city.owner_corp_id)) {
        cultureOf.set(city.owner_corp_id, clampCulture(this.requireCorp(city.owner_corp_id).culture ?? CULTURE_DEFAULT));
      }
      popOf.set(city.owner_corp_id, (popOf.get(city.owner_corp_id) ?? 0) + this.cityResidents(city));
    }
    let weighted = 0;
    let pop = 0;
    for (const [corpId, residents] of popOf) {
      weighted += (cultureOf.get(corpId) ?? CULTURE_DEFAULT) * residents;
      pop += residents;
    }
    if (!(pop > 0)) return;
    const mean = weighted / pop;

    const leaving = new Map<string, number>();
    let pool = 0;
    for (const city of cities) {
      const culture = cultureOf.get(city.owner_corp_id) ?? CULTURE_DEFAULT;
      if (!(culture < mean - CULTURE_MIGRATION_DEADBAND)) continue;
      const housing = cityHousing(city.capacity, city.condition);
      const residents = this.cityResidents(city);
      const floor = CULTURE_MIGRATION_FLOOR_FRACTION * housing;
      const rate = Math.min(1, (mean - culture) / 50);
      const wanted = city.capacity * CULTURE_MIGRATION_CAP_FRACTION * days * rate;
      const canLeave = Math.max(0, residents - floor);
      const leave = Math.min(wanted, canLeave);
      if (leave > 1e-12) {
        leaving.set(city.id, leave);
        pool += leave;
      }
    }
    if (!(pool > 1e-12)) return;

    type Dest = { city: Facility; spare: number; cap: number; weight: number };
    const dests: Dest[] = [];
    for (const city of cities) {
      const culture = cultureOf.get(city.owner_corp_id) ?? CULTURE_DEFAULT;
      if (!(culture > mean + CULTURE_MIGRATION_DEADBAND)) continue;
      const housing = cityHousing(city.capacity, city.condition);
      const residents = this.cityResidents(city);
      const spare = Math.max(0, housing - residents);
      if (!(spare > 0)) continue;
      const cap = Math.min(spare, city.capacity * CULTURE_MIGRATION_CAP_FRACTION * days);
      if (!(cap > 0)) continue;
      dests.push({ city, spare, cap, weight: (culture - mean) * spare });
    }
    const weightSum = dests.reduce((sum, row) => sum + row.weight, 0);
    if (!(weightSum > 0)) return;

    const incoming = new Map<string, number>();
    let placed = 0;
    const remaining = dests.map((row) => ({ ...row, room: row.cap }));
    let leftover = pool;
    for (let pass = 0; pass < 8 && leftover > 1e-12; pass++) {
      const open = remaining.filter((row) => row.room > 1e-12);
      const openWeight = open.reduce((sum, row) => sum + row.weight, 0);
      if (!(openWeight > 0)) break;
      let moved = 0;
      for (const row of open) {
        const share = leftover * (row.weight / openWeight);
        const take = Math.min(share, row.room);
        if (!(take > 0)) continue;
        incoming.set(row.city.id, (incoming.get(row.city.id) ?? 0) + take);
        row.room -= take;
        moved += take;
      }
      leftover -= moved;
      placed += moved;
      if (moved <= 1e-12) break;
    }
    if (!(placed > 1e-12)) return;
    const scale = placed / pool;
    for (const city of cities) {
      const leave = (leaving.get(city.id) ?? 0) * scale;
      const arrive = incoming.get(city.id) ?? 0;
      if (leave <= 1e-12 && arrive <= 1e-12) continue;
      const next = Math.max(0, this.cityResidents(city) - leave + arrive);
      const housing = cityHousing(city.capacity, city.condition);
      run(this.db, "UPDATE facilities SET residents = ? WHERE id = ?", Math.min(next, housing), city.id);
    }
  }

  private cityFacilities(corpId: string, bodyId?: string): Facility[] {
    if (bodyId) {
      return all<Facility>(
        this.db,
        "SELECT * FROM facilities WHERE owner_corp_id = ? AND body_id = ? AND kind = 'city' AND active = 1 ORDER BY name, id",
        corpId,
        bodyId,
      );
    }
    return all<Facility>(
      this.db,
      "SELECT * FROM facilities WHERE owner_corp_id = ? AND kind = 'city' AND active = 1 ORDER BY body_id, name, id",
      corpId,
    );
  }

  /** Active-facility worker headcount at one body, including the payroll fallback for an unknown kind. */
  private localFacilityWorkers(corpId: string, bodyId: string): number {
    let n = 0;
    for (const fac of all<{ kind: string }>(
      this.db,
      "SELECT kind FROM facilities WHERE owner_corp_id = ? AND body_id = ? AND active = 1",
      corpId,
      bodyId,
    )) {
      n += WORKERS[fac.kind] ?? 20;
    }
    return n;
  }

  private residentRows(corpId: string): Array<{
    bodyId: string;
    count: number;
    cities: Array<{
      id: string;
      name: string;
      condition: number;
      capacity: number;
      residents: number;
      luxuryNeedPerDay: number;
      luxuryFulfillment: number;
      amenity: number;
      taxPerDay: number;
    }>;
  }> {
    const grouped = new Map<
      string,
      Array<{
        id: string;
        name: string;
        condition: number;
        capacity: number;
        residents: number;
        luxuryNeedPerDay: number;
        luxuryFulfillment: number;
        amenity: number;
        taxPerDay: number;
      }>
    >();
    const taxByBody = new Map<string, Map<string, { taxPerDay: number; amenity: number }>>();
    for (const city of this.cityFacilities(corpId)) {
      const residents = this.cityResidents(city);
      if (residents <= 0 && city.capacity <= 0) continue;
      const luxury = this.cityLuxuryFields(city);
      let taxes = taxByBody.get(city.body_id);
      if (!taxes) {
        taxes = this.cityTaxViews(city.body_id);
        taxByBody.set(city.body_id, taxes);
      }
      const tax = taxes.get(city.id) ?? { taxPerDay: 0, amenity: 0 };
      const row = { id: city.id, name: city.name, condition: city.condition, capacity: city.capacity, residents, ...luxury, ...tax };
      const list = grouped.get(city.body_id) ?? [];
      list.push(row);
      grouped.set(city.body_id, list);
    }
    return [...grouped.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([bodyId, cities]) => ({
        bodyId,
        count: cities.reduce((sum, city) => sum + city.residents, 0),
        cities,
      }))
      .filter((row) => row.count > 0 || row.cities.length > 0);
  }

  /**
   * Workers at active facilities, crews of ships orbiting this body, and residents.
   * Ships in transit are not included.
   */
  people(corpId: string, bodyId: string): number {
    let n = this.residentCount(corpId, bodyId);
    for (const fac of all<Facility>(
      this.db,
      "SELECT kind FROM facilities WHERE owner_corp_id = ? AND body_id = ? AND active = 1",
      corpId,
      bodyId,
    )) {
      n += WORKERS[fac.kind] ?? 20;
    }
    for (const ship of all<{ crew: number }>(
      this.db,
      "SELECT crew FROM ships WHERE owner_corp_id = ? AND body_id = ? AND state = 'orbiting'",
      corpId,
      bodyId,
    )) {
      n += ship.crew;
    }
    return n;
  }

  /** Local people on every body, plus crews of ships in transit. */
  population(corpId: string): number {
    let n = 0;
    for (const fac of all<{ kind: string }>(this.db, "SELECT kind FROM facilities WHERE owner_corp_id = ? AND active = 1", corpId)) {
      n += WORKERS[fac.kind] ?? 20;
    }
    for (const ship of all<{ crew: number }>(this.db, "SELECT crew FROM ships WHERE owner_corp_id = ?", corpId)) n += ship.crew;
    for (const row of this.residentRows(corpId)) n += row.count;
    return n;
  }

  /** Body with the most local people. Ties use body id order. Null when nobody is on a body. */
  private homeBody(corpId: string): string | null {
    const ids = new Set<string>();
    for (const fac of all<{ body_id: string }>(this.db, "SELECT body_id FROM facilities WHERE owner_corp_id = ? AND active = 1", corpId)) {
      ids.add(fac.body_id);
    }
    for (const ship of all<{ body_id: string }>(this.db, "SELECT body_id FROM ships WHERE owner_corp_id = ? AND state = 'orbiting'", corpId)) {
      ids.add(ship.body_id);
    }
    for (const row of this.residentRows(corpId)) ids.add(row.bodyId);
    let best: string | null = null;
    let bestN = 0;
    for (const bodyId of [...ids].sort()) {
      const n = this.people(corpId, bodyId);
      if (n > bestN) {
        best = bodyId;
        bestN = n;
      }
    }
    return best;
  }

  /** Heliocentric nearest body, excluding the Sun. Null when the ship has no position. */
  private nearestBody(ship: Ship): string | null {
    const plan = this.plan(ship);
    let place: { x: number; y: number; z: number } | null = null;
    if (plan && Number.isFinite(plan.mu) && Array.isArray(plan.r0) && Array.isArray(plan.v0)) {
      const t = Math.min(Math.max(this.simTime, plan.departAt), plan.arriveAt);
      const arc: FlightArc = {
        frameId: plan.frameId,
        mu: plan.mu,
        departAt: plan.departAt,
        arriveAt: plan.arriveAt,
        r0: plan.r0,
        v0: plan.v0,
        coastRate: plan.coastRate,
      };
      place = arcPosition(arc, t);
    } else if (tryBody(ship.body_id)) {
      place = bodyState(ship.body_id, this.simTime).r;
    }
    if (!place) return null;
    let best: string | null = null;
    let bestD = Number.POSITIVE_INFINITY;
    for (const body of BODIES) {
      if (!body.parentId) continue;
      const distance = norm(sub(place, bodyState(body.id, this.simTime).r));
      if (distance < bestD - 1e-3 || (Math.abs(distance - bestD) <= 1e-3 && (best == null || body.id < best))) {
        best = body.id;
        bestD = distance;
      }
    }
    return best;
  }

  /**
   * Where an in-transit crew's payroll is billed.
   * Home body when the corporation has people on a body, otherwise the ship's
   * last body, otherwise the nearest body, otherwise Earth.
   */
  private transitPayrollBody(ship: Ship, home: string | null): string {
    if (home) return home;
    const plan = this.plan(ship);
    const last = plan?.fromBodyId ?? (tryBody(ship.body_id) ? ship.body_id : "");
    if (last && tryBody(last)) return last;
    return this.nearestBody(ship) ?? "earth";
  }

  /** Local people by body, with in-transit crews added to their charge body. */
  private payrollAssignment(corpId: string): Map<string, number> {
    const charges = new Map<string, number>();
    const ids = new Set<string>();
    for (const fac of all<{ body_id: string }>(this.db, "SELECT body_id FROM facilities WHERE owner_corp_id = ? AND active = 1", corpId)) {
      ids.add(fac.body_id);
    }
    for (const ship of all<{ body_id: string }>(this.db, "SELECT body_id FROM ships WHERE owner_corp_id = ? AND state = 'orbiting'", corpId)) {
      ids.add(ship.body_id);
    }
    for (const bodyId of ids) {
      const n = this.localFacilityWorkers(corpId, bodyId) + this.orbitingCrew(corpId, bodyId);
      if (n > 0) charges.set(bodyId, n);
    }
    const home = this.homeBody(corpId);
    for (const ship of all<Ship>(this.db, "SELECT * FROM ships WHERE owner_corp_id = ? AND state = 'in_transit'", corpId)) {
      if (ship.crew <= 0) continue;
      const bodyId = this.transitPayrollBody(ship, home);
      charges.set(bodyId, (charges.get(bodyId) ?? 0) + ship.crew);
    }
    return charges;
  }

  /** Facility workers only. This is the headcount that sets the per-person payroll rate. */
  private payrollWorkers(corpId: string): number {
    let n = 0;
    for (const fac of all<{ kind: string }>(this.db, "SELECT kind FROM facilities WHERE owner_corp_id = ? AND active = 1", corpId)) {
      n += WORKERS[fac.kind] ?? 20;
    }
    return n;
  }

  private orbitingCrew(corpId: string, bodyId: string): number {
    return (
      get<{ n: number }>(
        this.db,
        "SELECT COALESCE(SUM(crew), 0) AS n FROM ships WHERE owner_corp_id = ? AND body_id = ? AND state = 'orbiting'",
        corpId,
        bodyId,
      )?.n ?? 0
    );
  }

  private payrollView(corpId: string): {
    payrollPerPersonDay: number;
    payrollPerDay: number;
    payrollBodies: Array<{ bodyId: string; people: number; residents: number; laborPoolCovered: number; perDay: number }>;
  } {
    const rate = payrollPerPersonDay(this.payrollWorkers(corpId));
    const cultureScale = culturePayrollScale(this.requireCorp(corpId).culture ?? CULTURE_DEFAULT);
    const payrollBodies = [...this.payrollAssignment(corpId).entries()]
      .filter(([, people]) => people > 0)
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([bodyId, people]) => {
        const residents = this.residentCount(corpId, bodyId);
        const workers = this.localFacilityWorkers(corpId, bodyId);
        const laborPoolCovered = laborPoolCoveredWorkers(workers, residents);
        const billPeople = payrollBillPeople(people, workers, residents);
        return { bodyId, people, residents, laborPoolCovered, perDay: tons(rate * billPeople * cultureScale) };
      });
    return {
      payrollPerPersonDay: tons(rate * cultureScale),
      payrollPerDay: tons(payrollBodies.reduce((sum, row) => sum + row.perDay, 0)),
      payrollBodies,
    };
  }

  /**
   * Payroll bill if this body's facility-worker headcount moved by `workerDelta`.
   * The rate is facility workers only, so crews on every body are rebilled at the new rate.
   * A null adjustment is the bill the briefing shows.
   */
  private projectedPayrollPerDay(corpId: string, adjust: { bodyId: string; workerDelta: number } | null): number {
    const delta = adjust?.workerDelta ?? 0;
    const workers = Math.max(0, this.payrollWorkers(corpId) + delta);
    const rate = payrollPerPersonDay(workers) * culturePayrollScale(this.requireCorp(corpId).culture ?? CULTURE_DEFAULT);
    const assignment = this.payrollAssignment(corpId);
    if (adjust && delta !== 0) {
      const nextPeople = Math.max(0, (assignment.get(adjust.bodyId) ?? 0) + delta);
      if (nextPeople > 0) assignment.set(adjust.bodyId, nextPeople);
      else assignment.delete(adjust.bodyId);
    }
    let total = 0;
    for (const [bodyId, people] of [...assignment.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      if (people <= 0) continue;
      let local = this.localFacilityWorkers(corpId, bodyId);
      if (adjust && adjust.bodyId === bodyId) local = Math.max(0, local + delta);
      const residents = this.residentCount(corpId, bodyId);
      total += tons(rate * payrollBillPeople(people, local, residents));
    }
    return tons(total);
  }

  /** Site-fee add-on plus the payroll those workers stop costing, or start costing again. */
  private facilityIdleSavings(fac: Facility): { siteFeeAddon: number; payrollAvoided: number; dailySavings: number } {
    const head = WORKERS[fac.kind] ?? 20;
    const siteFeeAddon = SITE_FEE_ADDON[fac.kind] ?? 0;
    const now = this.projectedPayrollPerDay(fac.owner_corp_id, null);
    const next = this.projectedPayrollPerDay(fac.owner_corp_id, {
      bodyId: fac.body_id,
      workerDelta: fac.active === 1 ? -head : head,
    });
    const payrollAvoided = tons(Math.abs(now - next));
    return { siteFeeAddon, payrollAvoided, dailySavings: tons(siteFeeAddon + payrollAvoided) };
  }

  briefing(corpId: string): unknown {
    const corp = this.requireCorp(corpId);
    const bodies = new Set<string>();
    const facilities = all<Facility>(this.db, "SELECT * FROM facilities WHERE owner_corp_id = ?", corpId);
    const ships = all<Ship>(this.db, "SELECT * FROM ships WHERE owner_corp_id = ?", corpId);
    const warehouses = all<Warehouse>(this.db, "SELECT * FROM warehouses WHERE owner_corp_id = ?", corpId);
    const leases = all<Lease>(this.db, "SELECT * FROM leases WHERE tenant_corp_id = ? AND status = 'active'", corpId);
    for (const row of facilities) bodies.add(row.body_id);
    for (const row of ships) bodies.add(row.body_id);
    for (const row of warehouses) bodies.add(row.body_id);
    for (const lease of leases) bodies.add(this.warehouse(lease.warehouse_id).body_id);
    for (const row of this.residentRows(corpId)) bodies.add(row.bodyId);
    this.addSeizedBayBodies(corpId, bodies);
    this.sweepExpired();
    const sites = [...bodies].sort().map((bodyId) => ({
      bodyId,
      depot: isDepotBody(bodyId),
      inventory: this.inventoryMap(corpId, bodyId),
      containers: this.siteContainers(corpId, bodyId),
      freeStorageTons: tons(this.freeStorage(corpId, bodyId)),
      leases: leases
        .filter((l) => this.warehouse(l.warehouse_id).body_id === bodyId)
        .map((l) => this.tenantLeaseView(l)),
      warehousesOwned: warehouses.filter((w) => w.body_id === bodyId).map((w) => ({
        id: w.id,
        name: w.name,
        capacity: w.capacity_tons,
        listedTons: w.listed_tons,
        listedRate: w.listed_rate,
        storedTons: tons(this.storedTons(this.ownerContainer(w.id).id)),
        leasedTons: tons(this.leasedTons(w.id)),
        askPrice: w.ask_price,
        forSale: w.ask_price == null ? null : { askPrice: w.ask_price },
        leases: this.warehouseLeases(w.id),
      })),
      facilities: facilities.filter((f) => f.body_id === bodyId).map((f) => this.facilityCard(f)),
      ships: ships.filter((s) => s.body_id === bodyId || this.plan(s)?.fromBodyId === bodyId).map((s) => this.shipView(s)),
    }));
    const orders = all<Order>(this.db, "SELECT * FROM orders WHERE corp_id = ? AND status = 'open' ORDER BY created_sim_time", corpId);
    const standing = all<StandingRow>(this.db, "SELECT * FROM standing_orders WHERE corp_id = ? AND active = 1", corpId);
    const incoming = all<OfferRow>(this.db, "SELECT * FROM offers WHERE to_corp_id = ? AND status = 'open'", corpId);
    const outgoing = all<OfferRow>(this.db, "SELECT * FROM offers WHERE from_corp_id = ? AND status = 'open'", corpId);
    const offerNames = new Map<string, string>();
    const jobs = all<{
      id: string;
      body_id: string;
      recipe: string;
      completes_at: number;
      status: string;
      name: string | null;
      site_id: string | null;
      yard_id: string | null;
      credits_paid: number;
    }>(
      this.db,
      "SELECT id, body_id, recipe, completes_at, status, name, site_id, yard_id, credits_paid FROM constructions WHERE corp_id = ? AND status = 'building'",
      corpId,
    );
    const alerts = this.briefingAlerts(corpId, leases, ships);
    const orderRows = orders.map((order) => this.orderFillView(order));
    const creditReservations = this.creditReservations(corpId);
    const goodsReservations = this.goodsReservations(corpId);
    const residents = this.residentRows(corp.id);
    const residentCount = residents.reduce((sum, row) => sum + row.count, 0);
    const cityTaxPerDay = tons(residents.reduce((sum, row) => sum + row.cities.reduce((citySum, city) => citySum + city.taxPerDay, 0), 0));
    return {
      sim: this.clockView(),
      inventoryNote:
        "Each site inventory is the sum of that site's containers, and each tonne is listed once. A hold is in that sum only while the ship is orbiting with no filed flight. Once a flight is filed, including while departAt is still ahead, the hold leaves the site. The crew draws it in transit. Every commodity is present, with 0 when you hold none. Do not add ship cargo on top of site inventory. Reserved tonnes are off-limits to production and upkeep until you cancel the order or offer.",
      corp: {
        id: corp.id,
        name: corp.name,
        color: this.storedColor(corp),
        credits: corp.credits,
        reservedCredits: corp.reserved_credits,
        unpaidFees: tons(Math.max(0, corp.unpaid_fees ?? 0)),
        spending: this.spendingView(corp),
        creditReservations,
        goodsReservations,
        population: this.population(corp.id),
        residents,
        residentCount,
        cityTaxPerDay,
        culture: clampCulture(corp.culture ?? CULTURE_DEFAULT),
        ...this.payrollView(corp.id),
        backstory: corp.backstory ?? "",
      },
      culture: this.cultureView(corp.id),
      facilitySites: this.facilitySitesForCorp(corpId, bodies),
      sites,
      fleet: ships.map((ship) => this.fleetRow(ship)),
      orders: orderRows,
      unfillableOrders: orderRows
        .filter((order) => !order.fillableNow)
        .map((order) => ({
          id: order.id,
          reason: order.reason,
          lockedCredits: order.lockedCredits,
          lockedGoods: order.lockedGoods,
        })),
      standingOrders: standing.map((row) => this.standingView(row)),
      offers: {
        incoming: incoming.map((o) => this.offerView(o, offerNames)),
        outgoing: outgoing.map((o) => this.offerView(o, offerNames)),
      },
      messages: this.mailbox(corpId, "inbox", 10),
      sent: this.mailbox(corpId, "sent", 10),
      constructions: jobs.map((job) => ({
        id: job.id,
        bodyId: job.body_id,
        recipe: job.recipe,
        name: job.name,
        siteId: job.site_id,
        yardId: job.yard_id,
        creditsPaid: tons(job.credits_paid ?? 0),
        completesAt: job.completes_at,
        completesIso: simTimeToIso(job.completes_at),
        status: job.status,
      })),
      alerts,
      recentEvents: this.recentSevereEvents(corpId, 20),
    };
  }

  mailbox(corpId: string, box: "inbox" | "sent", limit = 40): unknown[] {
    const column = box === "sent" ? "from_corp_id" : "to_corp_id";
    const rows = all<{ id: string; from_corp_id: string; to_corp_id: string; body_id: string | null; content: string; sim_time: number }>(
      this.db,
      `SELECT id, from_corp_id, to_corp_id, body_id, content, sim_time FROM messages WHERE ${column} = ? ORDER BY sim_time DESC LIMIT ?`,
      corpId,
      limit,
    );
    const names = new Map<string, string>();
    return rows.map((row) => ({
      id: row.id,
      fromCorpId: row.from_corp_id,
      fromCorpName: this.corpName(row.from_corp_id, names),
      toCorpId: row.to_corp_id,
      toCorpName: this.corpName(row.to_corp_id, names),
      bodyId: row.body_id,
      bodyName: row.body_id ? this.bodyName(row.body_id) : null,
      text: row.content,
      simTime: row.sim_time,
      iso: simTimeToIso(row.sim_time),
    }));
  }

  events(
    corpId: string,
    query: { since: number; severity?: string[]; types?: string[]; exclude?: string[]; limit?: number },
  ): { events: unknown[]; openIssues: unknown[] } {
    this.sweepExpired();
    const limit = query.limit ?? 200;
    const where = [
      "id > ?",
      "(public = 1 OR corp_id = ? OR EXISTS (SELECT 1 FROM json_each(participants_json) WHERE value = ?))",
    ];
    const params: Array<string | number> = [query.since, corpId, corpId];
    if (query.severity && query.severity.length > 0) {
      where.push(`severity IN (${query.severity.map(() => "?").join(", ")})`);
      params.push(...query.severity);
    }
    if (query.types && query.types.length > 0) {
      where.push(`type IN (${query.types.map(() => "?").join(", ")})`);
      params.push(...query.types);
    }
    if (query.exclude && query.exclude.length > 0) {
      where.push(`type NOT IN (${query.exclude.map(() => "?").join(", ")})`);
      params.push(...query.exclude);
    }
    params.push(limit);
    const rows = all<EventSql>(
      this.db,
      `SELECT ${EVENT_SQL}
       FROM events
       WHERE ${where.join(" AND ")}
       ORDER BY id ASC
       LIMIT ?`,
      ...params,
    );
    const names = new Map<string, string>();
    const views = rows.map((row) => this.eventView(row, names));
    return { events: this.dedupeEvents(views), openIssues: this.openIssues(corpId, names) };
  }

  /**
   * Surplus bids are exchange buys priced at the surplus factor times the current mid.
   * Quotes are reposted whenever the mid moves, so the price match does not need its own column.
   */
  private isSurplusBid(order: Order): boolean {
    if (order.exchange !== 1 || order.side !== "buy") return false;
    const mid = this.midPrice(order.body_id, order.commodity);
    if (!(mid > 0)) return false;
    return Math.abs(order.price - tons(exchangeSurplusBidPrice(mid))) <= 1e-6;
  }

  private exchangeQuoteFields(bodyId: string, purseCredits: number): {
    bidFactor: number;
    richBidFactor: number;
    surplusBidFactor: number;
    surplusBidShare: number;
    surplusStockCap: number;
  } {
    return {
      bidFactor: exchangeWealthBidFactor(purseCredits, siteCapsFor(bodyId).sites),
      richBidFactor: EXCHANGE_RICH_BID_FACTOR,
      surplusBidFactor: EXCHANGE_SURPLUS_BID_FACTOR,
      surplusBidShare: EXCHANGE_SURPLUS_BID_SHARE,
      surplusStockCap: EXCHANGE_SURPLUS_STOCK_CAP,
    };
  }

  private surplusBidStats(bodyId: string, commodity: string): { tons: number; count: number } {
    const mid = this.midPrice(bodyId, commodity);
    const price = tons(exchangeSurplusBidPrice(mid));
    const rows = all<{ qty_remaining: number; price: number; exchange: number }>(
      this.db,
      "SELECT qty_remaining, price, exchange FROM orders WHERE body_id = ? AND commodity = ? AND side = 'buy' AND status = 'open' AND qty_remaining > 1e-8",
      bodyId,
      commodity,
    );
    let sum = 0;
    let count = 0;
    for (const row of rows) {
      if (row.exchange !== 1 || Math.abs(row.price - price) > 1e-6) continue;
      sum += row.qty_remaining;
      count += 1;
    }
    return { tons: tons(sum), count };
  }

  private bookLevel(order: Order): { id: string; qty: number; price: number; corpId: string | null; marketMaker: boolean; ownerName: string; surplus: boolean } {
    const marketMaker = this.isExchange(order);
    const ownerName = marketMaker ? LOCAL_EXCHANGE_NAME : this.requireCorp(order.corp_id!).name;
    return {
      id: order.id,
      qty: order.qty_remaining,
      price: order.price,
      corpId: marketMaker ? null : order.corp_id,
      marketMaker,
      ownerName,
      surplus: this.isSurplusBid(order),
    };
  }

  private historySampledDay(): number | null {
    const row = get<{ value: string }>(this.db, "SELECT value FROM meta WHERE key = 'history_sampled_day'");
    if (!row) return null;
    const day = Number(row.value);
    return Number.isFinite(day) ? Math.floor(day) : null;
  }

  private setHistorySampledDay(day: number): void {
    const value = String(day);
    const existing = get<{ key: string }>(this.db, "SELECT key FROM meta WHERE key = 'history_sampled_day'");
    if (existing) run(this.db, "UPDATE meta SET value = ? WHERE key = 'history_sampled_day'", value);
    else run(this.db, "INSERT INTO meta (key, value) VALUES ('history_sampled_day', ?)", value);
  }

  /** A baseline is missing when market history is empty, or corporations exist and have no points yet. */
  private historyNeedsBaseline(): boolean {
    const market = get<{ n: number }>(this.db, "SELECT 1 AS n FROM market_history LIMIT 1");
    if (!market) return true;
    const corp = get<{ id: string }>(this.db, "SELECT id FROM corporations LIMIT 1");
    if (!corp) return false;
    const history = get<{ n: number }>(this.db, "SELECT 1 AS n FROM corp_history LIMIT 1");
    return !history;
  }

  private markedPrice(cache: Map<string, number>, bodyId: string, commodity: string): number {
    const hit = cache.get(`${bodyId}\0${commodity}`);
    if (hit != null && Number.isFinite(hit)) return hit;
    return REFERENCE_PRICES[commodity as Commodity] ?? 0;
  }

  /** One row per exchange commodity and one row per corporation, stamped at the current sim time. */
  private writeHistorySnapshot(): void {
    const at = this.simTime;
    const prices = new Map<string, number>();
    for (const row of all<{ body_id: string; commodity: string; mid_price: number }>(this.db, "SELECT body_id, commodity, mid_price FROM body_mids")) {
      if (Number.isFinite(row.mid_price)) prices.set(`${row.body_id}\0${row.commodity}`, row.mid_price);
    }
    const purses = new Map<string, number>();
    for (const row of all<{ body_id: string; credits: number }>(this.db, "SELECT body_id, credits FROM body_purses")) {
      purses.set(row.body_id, Number(row.credits) || 0);
    }
    const stock = new Map<string, number>();
    for (const row of all<{ body_id: string; commodity: string; tons: number }>(this.db, "SELECT body_id, commodity, tons FROM body_stock")) {
      stock.set(`${row.body_id}\0${row.commodity}`, Number(row.tons) || 0);
    }
    for (const bodyId of exchangeBodyIds()) {
      const purse = purses.get(bodyId) ?? 0;
      for (const commodity of COMMODITIES) {
        const key = `${bodyId}\0${commodity}`;
        run(
          this.db,
          `INSERT OR REPLACE INTO market_history (sim_time, body_id, commodity, mid_price, exchange_stock, purse_credits)
           VALUES (?, ?, ?, ?, ?, ?)`,
          at,
          bodyId,
          commodity,
          this.markedPrice(prices, bodyId, commodity),
          stock.get(key) ?? 0,
          purse,
        );
      }
    }
    const lots = all<{ owner: string; body_id: string; commodity: string; tons: number }>(
      this.db,
      `SELECT c.owner_corp_id AS owner, c.body_id AS body_id, l.commodity AS commodity, SUM(l.tons) AS tons
       FROM lots l JOIN containers c ON c.id = l.container_id
       GROUP BY c.owner_corp_id, c.body_id, l.commodity`,
    );
    const inventory = new Map<string, number>();
    for (const row of lots) {
      const price = this.markedPrice(prices, row.body_id, row.commodity);
      inventory.set(row.owner, (inventory.get(row.owner) ?? 0) + Number(row.tons) * price);
    }
    for (const corp of all<Corp>(this.db, "SELECT * FROM corporations")) {
      const ships = Number(get<{ n: number }>(this.db, "SELECT COUNT(*) AS n FROM ships WHERE owner_corp_id = ?", corp.id)?.n ?? 0);
      const facilities = Number(get<{ n: number }>(this.db, "SELECT COUNT(*) AS n FROM facilities WHERE owner_corp_id = ?", corp.id)?.n ?? 0);
      const warehouses = Number(get<{ n: number }>(this.db, "SELECT COUNT(*) AS n FROM warehouses WHERE owner_corp_id = ?", corp.id)?.n ?? 0);
      run(
        this.db,
        `INSERT OR REPLACE INTO corp_history
          (sim_time, corp_id, credits, net_worth, population, ships, facilities, warehouses)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        at,
        corp.id,
        corp.credits,
        tons(corp.credits + (inventory.get(corp.id) ?? 0)),
        this.population(corp.id),
        ships,
        facilities,
        warehouses,
      );
    }
  }

  private pruneHistory(): void {
    const cutoff = this.simTime - 365 * 86400;
    run(this.db, "DELETE FROM market_history WHERE sim_time < ?", cutoff);
    run(this.db, "DELETE FROM corp_history WHERE sim_time < ?", cutoff);
  }

  /**
   * One snapshot per sim day, plus a baseline the first time the tables are empty
   * so a database from before history existed still has a point.
   */
  private sampleHistory(): void {
    const day = Math.floor(this.simTime / 86400);
    let last = this.historySampledDay();
    if (!this.historySeen) {
      if (this.historyNeedsBaseline()) {
        this.writeHistorySnapshot();
        this.setHistorySampledDay(day);
        this.historySeen = true;
        return;
      }
      if (last == null) {
        const newest = get<{ t: number | null }>(this.db, "SELECT MAX(sim_time) AS t FROM market_history");
        last = newest?.t == null ? day : Math.floor(Number(newest.t) / 86400);
        this.setHistorySampledDay(last);
      }
      this.historySeen = true;
    }
    if (last != null && day <= last) return;
    this.writeHistorySnapshot();
    this.setHistorySampledDay(day);
    this.pruneHistory();
  }

  marketsOverview(): {
    simTime: number;
    fee: number;
    worldSeed: number;
    markets: Array<{
      bodyId: string;
      name: string;
      depot: boolean;
      localExchange: {
        name: string;
        active: boolean;
        inactiveReason: "no_sites_in_use" | null;
        purse: number;
        bidFactor: number;
        richBidFactor: number;
        surplusBidFactor: number;
        surplusBidShare: number;
        surplusStockCap: number;
        tastes: Record<string, number>;
        demandEvent: ReturnType<Simulation["demandEventView"]>;
      };
      commodities: Array<{
        commodity: string;
        referencePrice: number;
        midPrice: number | null;
        taste: number | null;
        targetStock: number | null;
        exchangeStock: number;
        bestBid: number | null;
        bestAsk: number | null;
        spread: number | null;
        bidDepth: number;
        askDepth: number;
      }>;
    }>;
  } {
    const depthRows = all<{ body_id: string; commodity: string; side: string; tons: number; max_price: number | null; min_price: number | null }>(
      this.db,
      `SELECT body_id, commodity, side,
              SUM(qty_remaining) AS tons,
              MAX(price) AS max_price,
              MIN(price) AS min_price
       FROM orders
       WHERE status = 'open' AND qty_remaining > 1e-8
       GROUP BY body_id, commodity, side`,
    );
    const depth = new Map<string, { bidTons: number; bid: number | null; askTons: number; ask: number | null }>();
    for (const row of depthRows) {
      const key = `${row.body_id}\0${row.commodity}`;
      const slot = depth.get(key) ?? { bidTons: 0, bid: null, askTons: 0, ask: null };
      if (row.side === "buy") {
        slot.bidTons = Number(row.tons) || 0;
        slot.bid = row.max_price == null ? null : Number(row.max_price);
      } else if (row.side === "sell") {
        slot.askTons = Number(row.tons) || 0;
        slot.ask = row.min_price == null ? null : Number(row.min_price);
      }
      depth.set(key, slot);
    }
    const mids = new Map<string, number>();
    for (const row of all<{ body_id: string; commodity: string; mid_price: number }>(this.db, "SELECT body_id, commodity, mid_price FROM body_mids")) {
      if (Number.isFinite(row.mid_price)) mids.set(`${row.body_id}\0${row.commodity}`, row.mid_price);
    }
    const stock = new Map<string, number>();
    for (const row of all<{ body_id: string; commodity: string; tons: number }>(this.db, "SELECT body_id, commodity, tons FROM body_stock")) {
      stock.set(`${row.body_id}\0${row.commodity}`, Number(row.tons) || 0);
    }
    const purses = new Map<string, number>();
    for (const row of all<{ body_id: string; credits: number }>(this.db, "SELECT body_id, credits FROM body_purses")) {
      purses.set(row.body_id, Number(row.credits) || 0);
    }
    const markets = exchangeBodyIds().map((bodyId) => {
      const caps = siteCapsFor(bodyId);
      const state = this.exchangeState(bodyId);
      const tastes = this.tasteMap(bodyId);
      const demandEvent = state.active ? this.demandEventView(bodyId) : null;
      return {
        bodyId,
        name: tryBody(bodyId)?.name ?? bodyId,
        depot: isDepotBody(bodyId),
        localExchange: {
          name: LOCAL_EXCHANGE_NAME,
          active: state.active,
          inactiveReason: state.inactiveReason,
          purse: purses.get(bodyId) ?? 0,
          ...this.exchangeQuoteFields(bodyId, purses.get(bodyId) ?? 0),
          tastes,
          demandEvent,
        },
        commodities: COMMODITIES.map((commodity) => {
          const key = `${bodyId}\0${commodity}`;
          const book = depth.get(key);
          const bestBid = book && book.bidTons > 1e-8 && book.bid != null ? book.bid : null;
          const bestAsk = book && book.askTons > 1e-8 && book.ask != null ? book.ask : null;
          const midHit = mids.get(key);
          const taste = tastes[commodity] ?? null;
          return {
            commodity,
            referencePrice: REFERENCE_PRICES[commodity],
            midPrice: caps.sites > 0 ? (midHit ?? REFERENCE_PRICES[commodity]) : null,
            taste,
            targetStock: caps.sites > 0 ? tons(this.stockTarget(bodyId, commodity)) : null,
            exchangeStock: stock.get(key) ?? 0,
            bestBid,
            bestAsk,
            spread: bestBid != null && bestAsk != null ? tons(bestAsk - bestBid) : null,
            bidDepth: tons(book?.bidTons ?? 0),
            askDepth: tons(book?.askTons ?? 0),
          };
        }),
      };
    });
    return { simTime: this.simTime, fee: FEE, worldSeed: this.worldSeed(), markets };
  }

  publicTrades(filter: { bodyId: string | null; commodity: string | null; corpId: string | null; since: number | null; limit: number }): { trades: unknown[] } {
    if (filter.bodyId) this.body(filter.bodyId);
    if (filter.commodity) this.commodity(filter.commodity);
    if (filter.corpId) this.requireCorp(filter.corpId);
    const clauses = ["public = 1", "type = 'trade'"];
    const params: Array<string | number> = [];
    if (filter.bodyId) {
      clauses.push("json_extract(payload_json, '$.bodyId') = ?");
      params.push(filter.bodyId);
    }
    if (filter.commodity) {
      clauses.push("json_extract(payload_json, '$.commodity') = ?");
      params.push(filter.commodity);
    }
    if (filter.corpId) {
      clauses.push(
        "(json_extract(payload_json, '$.buyerId') = ? OR json_extract(payload_json, '$.sellerId') = ? OR EXISTS (SELECT 1 FROM json_each(participants_json) WHERE value = ?))",
      );
      params.push(filter.corpId, filter.corpId, filter.corpId);
    }
    if (filter.since != null) {
      clauses.push("sim_time >= ?");
      params.push(filter.since);
    }
    params.push(filter.limit);
    const eventRows = all<{ id: number; sim_time: number; message: string; payload_json: string }>(
      this.db,
      `SELECT id, sim_time, message, payload_json
       FROM events
       WHERE ${clauses.join(" AND ")}
       ORDER BY sim_time DESC, id DESC
       LIMIT ?`,
      ...params,
    ).map((row) => this.tradeView(row) as TradeTape);
    const tapeClauses = ["1 = 1"];
    const tapeParams: Array<string | number> = [];
    if (filter.bodyId) {
      tapeClauses.push("body_id = ?");
      tapeParams.push(filter.bodyId);
    }
    if (filter.commodity) {
      tapeClauses.push("commodity = ?");
      tapeParams.push(filter.commodity);
    }
    if (filter.corpId) {
      tapeClauses.push("(buyer_id = ? OR seller_id = ?)");
      tapeParams.push(filter.corpId, filter.corpId);
    }
    if (filter.since != null) {
      tapeClauses.push("sim_time >= ?");
      tapeParams.push(filter.since);
    }
    tapeParams.push(filter.limit);
    const tapeRows = all<{
      id: number;
      sim_time: number;
      message: string;
      body_id: string;
      commodity: string;
      tons: number;
      price: number;
      notional: number;
      fee: number;
      buyer_id: string | null;
      seller_id: string | null;
      buyer_name: string;
      seller_name: string;
    }>(
      this.db,
      `SELECT id, sim_time, message, body_id, commodity, tons, price, notional, fee, buyer_id, seller_id, buyer_name, seller_name
       FROM trades
       WHERE ${tapeClauses.join(" AND ")}
       ORDER BY sim_time DESC, id DESC
       LIMIT ?`,
      ...tapeParams,
    ).map((row) => this.tradeTapeView(row));
    const seen = new Set(tapeRows.map((row) => this.tradeKey(row)));
    const merged = [...tapeRows];
    for (const row of eventRows) {
      const key = this.tradeKey(row);
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(row);
    }
    merged.sort((a, b) => b.simTime - a.simTime || b.id - a.id);
    return { trades: merged.slice(0, filter.limit) };
  }

  private tradeView(row: { id: number; sim_time: number; message: string; payload_json: string }): unknown {
    let payload: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(row.payload_json) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) payload = parsed as Record<string, unknown>;
    } catch {
      payload = {};
    }
    const numOrNull = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);
    const strOrNull = (value: unknown): string | null => (typeof value === "string" && value !== "" ? value : null);
    const names = new Map<string, string>();
    const buyerId = strOrNull(payload.buyerId);
    const sellerId = strOrNull(payload.sellerId);
    const bodyId = strOrNull(payload.bodyId);
    return {
      id: row.id,
      simTime: row.sim_time,
      iso: simTimeToIso(row.sim_time),
      message: row.message,
      bodyId,
      bodyName: bodyId ? this.bodyName(bodyId) : null,
      commodity: strOrNull(payload.commodity),
      tons: numOrNull(payload.tons),
      price: numOrNull(payload.price),
      notional: numOrNull(payload.notional),
      fee: numOrNull(payload.fee),
      buyerId,
      sellerId,
      buyerName: buyerId ? this.corpName(buyerId, names) : strOrNull(payload.buyerName),
      sellerName: sellerId ? this.corpName(sellerId, names) : strOrNull(payload.sellerName),
    };
  }

  marketHistory(filter: { bodyId: string | null; commodity: string | null; since: number | null; limit: number }): { points: unknown[] } {
    if (filter.bodyId) this.body(filter.bodyId);
    if (filter.commodity) this.commodity(filter.commodity);
    const clauses = ["1 = 1"];
    const params: Array<string | number> = [];
    if (filter.bodyId) {
      clauses.push("body_id = ?");
      params.push(filter.bodyId);
    }
    if (filter.commodity) {
      clauses.push("commodity = ?");
      params.push(filter.commodity);
    }
    if (filter.since != null) {
      clauses.push("sim_time >= ?");
      params.push(filter.since);
    }
    params.push(filter.limit);
    const rows = all<{ sim_time: number; body_id: string; commodity: string; mid_price: number; exchange_stock: number; purse_credits: number }>(
      this.db,
      `SELECT sim_time, body_id, commodity, mid_price, exchange_stock, purse_credits FROM (
         SELECT sim_time, body_id, commodity, mid_price, exchange_stock, purse_credits
         FROM market_history
         WHERE ${clauses.join(" AND ")}
         ORDER BY sim_time DESC, body_id ASC, commodity ASC
         LIMIT ?
       ) ORDER BY sim_time ASC, body_id ASC, commodity ASC`,
      ...params,
    );
    return {
      points: rows.map((row) => ({
        simTime: row.sim_time,
        iso: simTimeToIso(row.sim_time),
        bodyId: row.body_id,
        commodity: row.commodity,
        midPrice: row.mid_price,
        exchangeStock: row.exchange_stock,
        purseCredits: row.purse_credits,
      })),
    };
  }

  corpHistory(filter: { corpId: string | null; since: number | null; limit: number }): { points: unknown[] } {
    if (filter.corpId) this.requireCorp(filter.corpId);
    const clauses = ["1 = 1"];
    const params: Array<string | number> = [];
    if (filter.corpId) {
      clauses.push("h.corp_id = ?");
      params.push(filter.corpId);
    }
    if (filter.since != null) {
      clauses.push("h.sim_time >= ?");
      params.push(filter.since);
    }
    params.push(filter.limit);
    const rows = all<{
      sim_time: number;
      corp_id: string;
      name: string | null;
      credits: number;
      net_worth: number;
      population: number;
      ships: number;
      facilities: number;
      warehouses: number;
    }>(
      this.db,
      `SELECT sim_time, corp_id, name, credits, net_worth, population, ships, facilities, warehouses FROM (
         SELECT h.sim_time AS sim_time, h.corp_id AS corp_id, c.name AS name, h.credits AS credits, h.net_worth AS net_worth,
                h.population AS population, h.ships AS ships, h.facilities AS facilities, h.warehouses AS warehouses
         FROM corp_history h
         LEFT JOIN corporations c ON c.id = h.corp_id
         WHERE ${clauses.join(" AND ")}
         ORDER BY h.sim_time DESC, h.corp_id ASC
         LIMIT ?
       ) ORDER BY sim_time ASC, corp_id ASC`,
      ...params,
    );
    return {
      points: rows.map((row) => ({
        simTime: row.sim_time,
        iso: simTimeToIso(row.sim_time),
        corpId: row.corp_id,
        name: row.name,
        credits: row.credits,
        netWorth: row.net_worth,
        population: Number(row.population),
        ships: Number(row.ships),
        facilities: Number(row.facilities),
        warehouses: Number(row.warehouses),
      })),
    };
  }

  market(bodyIdRaw: string): unknown {
    const bodyId = this.body(bodyIdRaw);
    const caps = siteCapsFor(bodyId);
    const state = this.exchangeState(bodyId);
    const purse = this.readPurse(bodyId);
    const commodities: Record<string, unknown> = {};
    for (const commodity of COMMODITIES) {
      const bids = all<Order>(this.db, "SELECT * FROM orders WHERE body_id = ? AND commodity = ? AND side = 'buy' AND status = 'open' ORDER BY price DESC LIMIT 8", bodyId, commodity);
      const asks = all<Order>(this.db, "SELECT * FROM orders WHERE body_id = ? AND commodity = ? AND side = 'sell' AND status = 'open' ORDER BY price ASC LIMIT 8", bodyId, commodity);
      const bidDepth = get<{ tons: number; best: number | null; n: number }>(
        this.db,
        "SELECT COALESCE(SUM(qty_remaining), 0) AS tons, MAX(price) AS best, COUNT(*) AS n FROM orders WHERE body_id = ? AND commodity = ? AND side = 'buy' AND status = 'open' AND qty_remaining > 1e-8",
        bodyId,
        commodity,
      );
      const askDepth = get<{ tons: number; best: number | null; n: number }>(
        this.db,
        "SELECT COALESCE(SUM(qty_remaining), 0) AS tons, MIN(price) AS best, COUNT(*) AS n FROM orders WHERE body_id = ? AND commodity = ? AND side = 'sell' AND status = 'open' AND qty_remaining > 1e-8",
        bodyId,
        commodity,
      );
      const bidCount = Number(bidDepth?.n ?? 0);
      const askCount = Number(askDepth?.n ?? 0);
      const surplus = caps.sites > 0 ? this.surplusBidStats(bodyId, commodity) : { tons: 0, count: 0 };
      commodities[commodity] = {
        referencePrice: REFERENCE_PRICES[commodity],
        midPrice: caps.sites > 0 ? this.midPrice(bodyId, commodity) : null,
        taste: caps.sites > 0 ? this.tasteOf(bodyId, commodity) : null,
        targetStock: caps.sites > 0 ? tons(this.stockTarget(bodyId, commodity)) : null,
        exchangeStock: this.readStock(bodyId, commodity).tons,
        bids: bids.map((order) => this.bookLevel(order)),
        asks: asks.map((order) => this.bookLevel(order)),
        depth: {
          totalBidTons: tons(bidDepth?.tons ?? 0),
          bestBid: bidCount > 0 ? bidDepth?.best ?? null : null,
          bidCount,
          surplusBidTons: surplus.tons,
          surplusBidCount: surplus.count,
          totalAskTons: tons(askDepth?.tons ?? 0),
          bestAsk: askCount > 0 ? askDepth?.best ?? null : null,
          askCount,
        },
      };
    }
    const asks = all<Warehouse>(this.db, "SELECT * FROM warehouses WHERE body_id = ? AND listed_tons > 0 AND listed_rate IS NOT NULL", bodyId);
    const bids = all<{ id: string; corp_id: string; tons: number; max_rate: number }>(
      this.db,
      "SELECT id, corp_id, tons, max_rate FROM space_bids WHERE body_id = ? AND status = 'open'",
      bodyId,
    );
    return {
      bodyId,
      depot: isDepotBody(bodyId),
      simTime: this.simTime,
      fee: FEE,
      feeNote: "The buyer pays this fraction of the notional on top of the trade price. The fee is destroyed. The resting order sets the price. Asset purchases use the same fraction on the ask price.",
      localExchange: {
        name: LOCAL_EXCHANGE_NAME,
        active: state.active,
        inactiveReason: state.inactiveReason,
        purse: purse.credits,
        reservedCredits: purse.reserved_credits,
        ...this.exchangeQuoteFields(bodyId, purse.credits),
        worldSeed: this.worldSeed(),
        tastes: caps.sites > 0 ? this.tasteMap(bodyId) : {},
        demandEvent: state.active ? this.demandEventView(bodyId) : null,
      },
      commodities,
      space: {
        asks: asks.map((w) => ({ warehouseId: w.id, name: w.name, tons: w.listed_tons, rate: w.listed_rate, ownerCorpId: w.owner_corp_id, capacity: w.capacity_tons })),
        bids: bids.map((bid) => ({ id: bid.id, corpId: bid.corp_id, tons: bid.tons, maxRate: bid.max_rate })),
      },
      assets: this.assetListings(bodyId),
      shipyards: this.shipyardListings(bodyId),
      facilitySites: this.bodyFacilitySites(bodyId),
    };
  }

  snapshot(): unknown {
    const ships = all<Ship>(this.db, "SELECT * FROM ships").map((s) => {
      const owner = this.requireCorp(s.owner_corp_id);
      const plan = this.plan(s);
      return {
        id: s.id,
        name: s.name,
        class: s.class,
        ownerId: owner.id,
        ownerName: owner.name,
        state: s.state,
        bodyId: s.body_id,
        askPrice: s.ask_price,
        crew: s.crew,
        condition: clampShipCondition(s.condition ?? 1),
        flight: plan
          ? {
              fromBodyId: plan.fromBodyId,
              toBodyId: plan.toBodyId,
              departAt: plan.departAt,
              arriveAt: plan.arriveAt,
              frameId: plan.frameId,
              mu: plan.mu,
              r0: plan.r0,
              v0: plan.v0,
              coastRate: plan.coastRate ?? 1,
            }
          : null,
      };
    });
    const facilities = all<Facility>(this.db, "SELECT * FROM facilities").map((f) => ({
      id: f.id,
      name: f.name,
      kind: f.kind,
      bodyId: f.body_id,
      ownerId: f.owner_corp_id,
      ownerName: this.requireCorp(f.owner_corp_id).name,
      askPrice: f.ask_price,
      condition: f.condition,
      active: f.active === 1,
      idleSinceDay: this.idleSinceDay(f),
      ...facilityFeeView(f.kind, f.active === 1),
      ...(f.kind === "city"
        ? {
            residents: this.cityResidents(f),
            ...this.cityLuxuryFields(f),
            ...(this.cityTaxViews(f.body_id).get(f.id) ?? { taxPerDay: 0, amenity: 0 }),
          }
        : {}),
    }));
    const warehouses = all<Warehouse>(this.db, "SELECT * FROM warehouses").map((w) => ({
      id: w.id,
      name: w.name,
      bodyId: w.body_id,
      ownerId: w.owner_corp_id,
      ownerName: this.requireCorp(w.owner_corp_id).name,
      capacity: w.capacity_tons,
      listedTons: w.listed_tons,
      listedRate: w.listed_rate,
      askPrice: w.ask_price,
      storedTons: tons(this.storedTons(this.ownerContainer(w.id).id)),
      leasedTons: tons(this.leasedTons(w.id)),
    }));
    const events = all<{ id: number; sim_time: number; type: string; message: string }>(
      this.db,
      "SELECT id, sim_time, type, message FROM events WHERE public = 1 ORDER BY id DESC LIMIT 40",
    )
      .reverse()
      .map((row) => ({ id: row.id, simTime: row.sim_time, iso: simTimeToIso(row.sim_time), type: row.type, message: row.message }));
    return { clock: this.clockView(), ships, facilities, shipyards: this.shipyardListings(), warehouses, events, leaderboard: this.leaderboard() };
  }

  leaderboard(): unknown[] {
    return all<Corp>(this.db, "SELECT * FROM corporations")
      .map((c) => ({
        id: c.id,
        name: c.name,
        credits: c.credits,
        population: this.population(c.id),
        residentCount: this.residentRows(c.id).reduce((sum, row) => sum + row.count, 0),
        culture: clampCulture(c.culture ?? CULTURE_DEFAULT),
        ...this.payrollView(c.id),
        ships: get<{ n: number }>(this.db, "SELECT COUNT(*) AS n FROM ships WHERE owner_corp_id = ?", c.id)?.n ?? 0,
        facilities: get<{ n: number }>(this.db, "SELECT COUNT(*) AS n FROM facilities WHERE owner_corp_id = ?", c.id)?.n ?? 0,
        legacy: c.legacy === 1,
        lastActiveMs: c.last_active_ms == null ? null : Number(c.last_active_ms),
        color: this.storedColor(c),
        backstory: c.backstory ?? "",
      }))
      .sort((a, b) => b.credits - a.credits);
  }

  profile(corpId: string): unknown {
    const corp = this.requireCorp(corpId);
    const row = this.leaderboard().find((c) => (c as { id: string }).id === corp.id) as
      | {
          id: string;
          name: string;
          credits: number;
          population: number;
          residentCount: number;
          payrollPerPersonDay: number;
          payrollPerDay: number;
          payrollBodies: Array<{ bodyId: string; people: number; residents: number; laborPoolCovered: number; perDay: number }>;
          ships: number;
          facilities: number;
          legacy: boolean;
          lastActiveMs: number | null;
          color: string;
        }
      | undefined;
    if (!row) throw new ApiError(404, "not_found", `No corporation ${corp.id}.`);
    const ships = all<Ship>(this.db, "SELECT * FROM ships WHERE owner_corp_id = ?", corp.id);
    const facilities = all<Facility>(this.db, "SELECT * FROM facilities WHERE owner_corp_id = ?", corp.id);
    return {
      ...row,
      residents: this.residentRows(corp.id),
      cityTaxPerDay: tons(
        this.residentRows(corp.id).reduce((sum, place) => sum + place.cities.reduce((citySum, city) => citySum + city.taxPerDay, 0), 0),
      ),
      shipCount: row.ships,
      facilityCount: row.facilities,
      ships: ships.map((s) => this.shipView(s)),
      facilities: facilities.map((f) => ({ ...this.facilityCard(f), bodyId: f.body_id })),
      locations: this.locationsFor(corp.id, ships),
    };
  }

  /** Public ship list. No tokens, no trajectory samples. */
  shipList(): { ships: ObserverShip[] } {
    const ships = all<Ship>(this.db, "SELECT * FROM ships").map((ship) => this.observerShip(ship));
    ships.sort((a, b) => a.ownerName.localeCompare(b.ownerName) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    return { ships };
  }

  /** Public read of one ship. No authentication and no token. */
  shipDetail(id: string): unknown {
    const row = this.ship(id);
    const owner = this.requireCorp(row.owner_corp_id);
    const view = this.observerShip(row);
    return {
      ...view,
      ownerColor: this.storedColor(owner),
      bodyName: this.bodyName(row.body_id),
      crew: row.crew,
      events: this.recentAssetEvents([row.id], [row.name]),
    };
  }

  /**
   * Corporation actions, newest first. Daily shortage notes stay on the
   * authenticated feed; this list is the trades, flights, sales, and builds.
   */
  corpEvents(corpId: string, limit: number): Array<{ id: number; simTime: number; iso: string; type: string; message: string; payload: unknown }> {
    this.requireCorp(corpId);
    const types = [
      "corp_founded",
      "trade",
      "trade_digest",
      "deal",
      "offer",
      "offer_expired",
      "offer_expiring",
      "asset_sale",
      "asset_delisted",
      "launch",
      "launch_cancelled",
      "departure",
      "arrival",
      "construction",
      "construction_done",
      "construction_cancelled",
      "shipyard_prices",
      "facility_idled",
      "facility_resumed",
      "lease",
      "seizure",
      "credits_negative",
      "credit_squeeze",
      "ship_stranded",
      "payroll",
      "site_fee",
      "action_rejected",
      "order_cancelled",
    ];
    const marks = types.map(() => "?").join(", ");
    const rows = all<EventSql>(
      this.db,
      `SELECT ${EVENT_SQL}
       FROM events
       WHERE (
         corp_id = ?
         OR EXISTS (SELECT 1 FROM json_each(participants_json) WHERE value = ?)
       )
         AND type IN (${marks})
       ORDER BY id DESC
       LIMIT ?`,
      corpId,
      corpId,
      ...types,
      limit,
    );
    const names = new Map<string, string>();
    return this.dedupeEvents(rows.map((row) => this.eventView(row, names)));
  }

  /** Public facility read. No authentication and no token. */
  facilityDetail(id: string): unknown {
    const fac = this.facility(id);
    const owner = this.requireCorp(fac.owner_corp_id);
    const production = this.facilityProduction(fac);
    return {
      id: fac.id,
      assetType: "facility",
      name: fac.name,
      kind: fac.kind,
      ownerId: owner.id,
      ownerName: owner.name,
      bodyId: fac.body_id,
      bodyName: this.bodyName(fac.body_id),
      capacity: fac.capacity,
      condition: fac.condition,
      active: fac.active === 1,
      idleSinceDay: this.idleSinceDay(fac),
      ...facilityFeeView(fac.kind, fac.active === 1),
      output: production.output,
      inputs: production.inputs,
      nominalTonnesPerDay: production.nominalTonnesPerDay,
      productionNote: production.note,
      ...(fac.kind === "city"
        ? {
            residents: this.cityResidents(fac),
            ...this.cityLuxuryFields(fac),
            ...(this.cityTaxViews(fac.body_id).get(fac.id) ?? { taxPerDay: 0, amenity: 0 }),
          }
        : {}),
      inventory: null,
      askPrice: fac.ask_price,
      forSale: fac.ask_price == null ? null : { askPrice: fac.ask_price },
      ...(fac.kind === "shipyard" ? { prices: this.priceView(fac), busy: this.yardJob(fac.id) != null } : {}),
      events: this.recentAssetEvents([fac.id], [fac.name]),
    };
  }

  /** Public station read. Warehouses are the stations on a body. */
  warehouseDetail(id: string): unknown {
    const wh = this.warehouse(id);
    const owner = this.requireCorp(wh.owner_corp_id);
    const box = this.ownerContainer(wh.id);
    return {
      id: wh.id,
      assetType: "warehouse",
      name: wh.name,
      kind: "warehouse",
      ownerId: owner.id,
      ownerName: owner.name,
      bodyId: wh.body_id,
      bodyName: this.bodyName(wh.body_id),
      capacity: wh.capacity_tons,
      storedTons: tons(this.storedTons(box.id)),
      leasedTons: tons(this.leasedTons(wh.id)),
      listedTons: wh.listed_tons,
      listedRate: wh.listed_rate,
      condition: null,
      active: null,
      output: null,
      inputs: {},
      nominalTonnesPerDay: null,
      productionNote: null,
      inventory: this.zeroFill(this.holdInventory(box.id)),
      askPrice: wh.ask_price,
      forSale: wh.ask_price == null ? null : { askPrice: wh.ask_price },
      leases: this.warehouseLeases(wh.id),
      events: this.recentAssetEvents([wh.id], [wh.name]),
    };
  }

  /** Public read of a rented bay. The owner is the tenant. */
  leaseDetail(id: string): unknown {
    const lease = this.lease(id);
    const wh = this.warehouse(lease.warehouse_id);
    const tenant = this.requireCorp(lease.tenant_corp_id);
    const landlord = this.requireCorp(wh.owner_corp_id);
    const bay = get<Container>(this.db, "SELECT * FROM containers WHERE lease_id = ?", lease.id);
    return {
      id: lease.id,
      assetType: "bay",
      name: `${wh.name} bay`,
      kind: "bay",
      ownerId: tenant.id,
      ownerName: tenant.name,
      landlordId: landlord.id,
      landlordName: landlord.name,
      warehouseId: wh.id,
      warehouseName: wh.name,
      bodyId: wh.body_id,
      bodyName: this.bodyName(wh.body_id),
      capacity: lease.tons,
      rate: lease.rate_per_ton_day,
      unpaid: lease.accrued_unpaid,
      storedTons: bay ? tons(this.storedTons(bay.id)) : 0,
      seizable: this.leaseSeizable(lease),
      status: lease.status,
      condition: null,
      active: lease.status === "active",
      output: null,
      inputs: {},
      nominalTonnesPerDay: null,
      productionNote: null,
      inventory: this.zeroFill(bay ? this.holdInventory(bay.id) : {}),
      askPrice: null,
      forSale: null,
      events: this.recentAssetEvents([lease.id], [wh.name]),
    };
  }

  bodiesPayload(): unknown[] {
    const t = this.simTime;
    return BODIES.map((b) => ({
      id: b.id,
      name: b.name,
      kind: b.kind,
      parentId: b.parentId,
      radiusKm: b.radiusKm,
      color: b.color,
      systemView: b.systemView,
      description: b.description,
      grokipediaUrl: b.grokipediaUrl,
      sunDistanceAu: sunDistanceAu(b.id, t),
      semiMajorAxisAu: semiMajorAxisAu(b.id, t),
      deposits: DEPOSITS[b.id] ?? {},
      depositsDeplete: false,
      facilitySites: this.bodyFacilitySites(b.id),
      depositNote: `Deposits do not deplete. Richness multiplies mine capacity: tonnes per day ≈ capacity × richness × max(${OUTPUT_FLOOR}, condition × efficiency). Richness 0 means that mine cannot be built here.`,
    }));
  }

  // --- helpers -----------------------------------------------------------------

  private body(id: string): string {
    const body = tryBody(str(id, "bodyId"));
    if (!body) {
      throw new ApiError(400, "unknown_body", `Unknown body "${id}". Call GET /api/world/bodies for ids such as earth, moon, mars, ceres, europa.`);
    }
    return body.id;
  }

  private commodity(id: string): Commodity {
    const value = str(id, "commodity");
    if (!isCommodity(value)) {
      throw new ApiError(400, "unknown_commodity", `Unknown commodity "${value}". Use one of: ${COMMODITIES.join(", ")}.`);
    }
    return value;
  }

  private goods(lines: GoodLine[]): GoodLine[] {
    if (!Array.isArray(lines)) throw new ApiError(400, "bad_goods", "goods must be an array of {commodity, tons}.");
    return lines.map((line) => ({ commodity: this.commodity(line.commodity), tons: pos(line.tons, "tons") }));
  }

  private ship(id: string): Ship {
    const row = get<Ship>(this.db, "SELECT * FROM ships WHERE id = ?", id);
    if (!row) throw new ApiError(404, "not_found", `No ship ${id}.`);
    return row;
  }

  private ownShip(corpId: string, id: string): Ship {
    const row = this.ship(id);
    if (row.owner_corp_id !== corpId) throw new ApiError(403, "not_owner", "You do not own that ship.");
    return row;
  }

  private facility(id: string): Facility {
    const row = get<Facility>(this.db, "SELECT * FROM facilities WHERE id = ?", id);
    if (!row) throw new ApiError(404, "not_found", `No facility ${id}.`);
    return row;
  }

  private warehouse(id: string): Warehouse {
    const row = get<Warehouse>(this.db, "SELECT * FROM warehouses WHERE id = ?", id);
    if (!row) throw new ApiError(404, "not_found", `No warehouse ${id}. Market listings include warehouseId.`);
    return row;
  }

  private lease(id: string): Lease {
    const row = get<Lease>(this.db, "SELECT * FROM leases WHERE id = ?", id);
    if (!row) throw new ApiError(404, "not_found", `No lease ${id}. Your leases are listed in GET /api/me/briefing.`);
    return row;
  }

  private offer(id: string): OfferRow {
    const row = get<OfferRow>(this.db, "SELECT * FROM offers WHERE id = ?", id);
    if (!row) throw new ApiError(404, "not_found", `No offer ${id}.`);
    this.expireOne(row);
    return row;
  }

  private hold(shipId: string): Container {
    const row = get<Container>(this.db, "SELECT * FROM containers WHERE ship_id = ? AND kind = 'hold'", shipId);
    if (!row) throw new ApiError(500, "corrupt", `Ship ${shipId} has no cargo hold.`);
    return row;
  }

  private assertDocked(ship: Ship): void {
    if (ship.state !== "orbiting" || ship.flight_json) {
      const plan = this.plan(ship);
      throw new ApiError(
        400,
        "ship_not_docked",
        ship.state === "in_transit"
          ? `${ship.name} is in transit to ${plan?.toBodyId ? this.bodyName(plan.toBodyId) : "its destination"} and cannot load, unload, or be redirected. It arrives at sim time ${plan?.arriveAt}.`
          : `${ship.name} has a filed departure. Cancel it with POST /api/ships/${ship.id}/cancel-launch before changing cargo.`,
      );
    }
  }

  private plan(ship: Ship): FlightPlan | null {
    if (!ship.flight_json) return null;
    return JSON.parse(ship.flight_json) as FlightPlan;
  }

  private locationsFor(corpId: string, ships: Ship[]): CorpLocation[] {
    const facilities = all<Facility>(this.db, "SELECT * FROM facilities WHERE owner_corp_id = ?", corpId);
    const warehouses = all<Warehouse>(this.db, "SELECT * FROM warehouses WHERE owner_corp_id = ?", corpId);
    const leases = all<Lease>(this.db, "SELECT * FROM leases WHERE tenant_corp_id = ? AND status = 'active'", corpId);
    const bodyIds = new Set<string>();
    for (const row of facilities) bodyIds.add(row.body_id);
    for (const row of warehouses) bodyIds.add(row.body_id);
    for (const row of ships) if (row.state !== "in_transit") bodyIds.add(row.body_id);
    for (const lease of leases) bodyIds.add(this.warehouse(lease.warehouse_id).body_id);
    for (const row of this.residentRows(corpId)) bodyIds.add(row.bodyId);
    this.addSeizedBayBodies(corpId, bodyIds);

    const locations: CorpLocation[] = [...bodyIds].map((bodyId) => {
      const atBody = ships
        .filter((ship) => ship.state !== "in_transit" && ship.body_id === bodyId)
        .map((ship) => this.observerShip(ship))
        .sort((a, b) => a.name.localeCompare(b.name));
      const facs = facilities
        .filter((row) => row.body_id === bodyId)
        .map((row) => this.facilityCard(row))
        .sort((a, b) => a.name.localeCompare(b.name));
      const whs = warehouses
        .filter((row) => row.body_id === bodyId)
        .map((row) => ({
          id: row.id,
          name: row.name,
          capacity: row.capacity_tons,
          listedTons: row.listed_tons,
          listedRate: row.listed_rate,
          askPrice: row.ask_price,
          inventory: this.holdInventory(this.ownerContainer(row.id).id),
        }))
        .sort((a, b) => a.name.localeCompare(b.name));
      const bays = leases
        .filter((lease) => this.warehouse(lease.warehouse_id).body_id === bodyId)
        .map((lease) => {
          const wh = this.warehouse(lease.warehouse_id);
          const bay = get<Container>(this.db, "SELECT * FROM containers WHERE lease_id = ?", lease.id);
          return {
            id: lease.id,
            warehouseId: wh.id,
            warehouseName: wh.name,
            landlordName: this.requireCorp(wh.owner_corp_id).name,
            tons: lease.tons,
            rate: lease.rate_per_ton_day,
            unpaid: lease.accrued_unpaid,
            inventory: bay ? this.holdInventory(bay.id) : {},
          };
        })
        .sort((a, b) => a.warehouseName.localeCompare(b.warehouseName));
      return {
        key: bodyId,
        kind: "body" as const,
        bodyId,
        name: tryBody(bodyId)?.name ?? bodyId,
        facilities: facs,
        warehouses: whs,
        bays,
        ships: atBody,
        inventory: this.inventoryMap(corpId, bodyId),
        residents: this.residentCount(corpId, bodyId),
        people: this.people(corpId, bodyId),
      };
    });
    locations.sort((a, b) => a.name.localeCompare(b.name));

    const flying = ships.filter((ship) => ship.state === "in_transit");
    const transit = flying
      .map((ship) => this.observerShip(ship))
      .sort((a, b) => (a.flight?.arriveAt ?? 0) - (b.flight?.arriveAt ?? 0) || a.name.localeCompare(b.name));
    if (transit.length > 0) {
      locations.push({
        key: "in_transit",
        kind: "in_transit",
        bodyId: null,
        name: "In transit",
        facilities: [],
        warehouses: [],
        bays: [],
        ships: transit,
        inventory: {},
        residents: 0,
        people: flying.reduce((sum, ship) => sum + ship.crew, 0),
      });
    }
    return locations;
  }

  private observerShip(ship: Ship): ObserverShip {
    const owner = this.requireCorp(ship.owner_corp_id);
    const plan = this.plan(ship);
    const status = ship.state === "in_transit" ? "in_transit" : plan ? "departing" : "orbiting";
    return {
      id: ship.id,
      name: ship.name,
      class: ship.class,
      ownerId: owner.id,
      ownerName: owner.name,
      state: ship.state,
      status,
      bodyId: ship.body_id,
      dryMassTons: ship.dry_mass_tons,
      ispS: ship.isp_s,
      tank: ship.tank_tons,
      tankTons: ship.tank_tons,
      tankCapacity: ship.tank_capacity,
      fuelCapacity: ship.tank_capacity,
      cargoCapacity: ship.cargo_capacity,
      cargo: this.zeroFill(this.holdInventory(this.hold(ship.id).id)),
      condition: clampShipCondition(ship.condition ?? 1),
      upkeep: this.shipUpkeepView(ship),
      role: SHIP_CLASSES[ship.class]?.role ?? null,
      askPrice: ship.ask_price,
      forSale: ship.ask_price == null ? null : { askPrice: ship.ask_price },
      flight: this.flightFields(ship, plan),
    };
  }

  /**
   * One day's upkeep against stock on hand, and how fast that rate reaches the floor.
   * Orbiting ships count the hold plus owner storage. Transit ships count the hold only.
   */
  private shipUpkeepView(ship: Ship): ShipUpkeepView {
    const inTransit = ship.state === "in_transit";
    const lifePerDay = Math.max(0, ship.crew) * LIFE_PER_PERSON_DAY;
    const partsPerDay = inTransit ? PARTS_PER_SHIP_DAY : SHIP_DOCKED_PARTS_PER_DAY;
    const lifeOnHand = this.shipUpkeepOnHand(ship, "life_support", !inTransit);
    const partsOnHand = this.shipUpkeepOnHand(ship, "machinery_parts", !inTransit);
    const lifeFulfill = this.upkeepCover(lifePerDay, lifeOnHand);
    const partsFulfill = this.upkeepCover(partsPerDay, partsOnHand);
    const fulfillment = Math.min(lifeFulfill, partsFulfill);
    const condition = clampShipCondition(ship.condition ?? 1);
    return {
      lifeSupportTonnesPerDay: tons(lifePerDay),
      machineryPartsTonnesPerDay: tons(partsPerDay),
      lifeSupportFulfillment: tons(lifeFulfill),
      machineryPartsFulfillment: tons(partsFulfill),
      fulfillment: tons(fulfillment),
      shortfall: {
        lifeSupportTonnesPerDay: tons(Math.max(0, lifePerDay - lifeOnHand)),
        machineryPartsTonnesPerDay: tons(Math.max(0, partsPerDay - partsOnHand)),
      },
      daysToFloor: this.daysToConditionFloor(ship, condition, fulfillment, lifeFulfill, partsFulfill, partsOnHand, partsPerDay),
    };
  }

  /** Unreserved tonnes the next upkeep draw can see. Storage excludes this ship's hold. */
  private shipUpkeepOnHand(ship: Ship, commodity: string, includeStorage: boolean): number {
    const hold = get<Container>(this.db, "SELECT * FROM containers WHERE ship_id = ? AND kind = 'hold'", ship.id);
    const holdTons = hold ? this.unreservedTons(hold.id, commodity) : 0;
    const storage = includeStorage ? this.available(ship.owner_corp_id, ship.body_id, commodity, ship.id) : 0;
    return holdTons + storage;
  }

  private upkeepCover(need: number, onHand: number): number {
    if (!(need > 0)) return 1;
    return quantumFraction(need, Math.min(need, Math.max(0, onHand)));
  }

  /**
   * Days from `condition` to the floor at the rate stock on hand would produce.
   * Orbiting: decay only below the repair threshold. Transit: wear plus the upkeep drop,
   * with spare hold parts (after the rest of the filed coast) cancelling the wear.
   */
  private daysToConditionFloor(
    ship: Ship,
    condition: number,
    fulfillment: number,
    lifeFulfill: number,
    partsFulfill: number,
    partsOnHand: number,
    partsPerDay: number,
  ): number | null {
    const gap = condition - SHIP_CONDITION_FLOOR;
    if (gap <= 1e-9) return 0;
    let drop = 0;
    if (ship.state === "in_transit") {
      const neglect = Math.max(0, 1 - Math.min(lifeFulfill, partsFulfill));
      let wear = SHIP_TRANSIT_WEAR_PER_DAY;
      if (lifeFulfill >= 1 && partsFulfill >= 1) {
        const plan = this.plan(ship);
        const coastDays = plan && Number.isFinite(plan.arriveAt) ? Math.max(0, (plan.arriveAt - this.simTime) / 86400) : 0;
        const spare = Math.max(0, partsOnHand - partsPerDay * coastDays);
        const wearCost = SHIP_TRANSIT_WEAR_PER_DAY * SHIP_REPAIR_PARTS_PER_CONDITION;
        if (!(wearCost > 1e-15) || spare >= wearCost - 1e-12) wear = 0;
        else wear *= 1 - spare / wearCost;
      }
      drop = wear + (neglect > 1e-9 ? SHIP_CONDITION_DROP_PER_DAY * neglect : 0);
    } else if (fulfillment < CONDITION_REPAIR_THRESHOLD) {
      drop = SHIP_CONDITION_DROP_PER_DAY * (1 - fulfillment);
    }
    if (!(drop > 1e-15)) return null;
    return tons(gap / drop);
  }

  private shipView(ship: Ship): unknown {
    const plan = this.plan(ship);
    const hold = this.hold(ship.id);
    return {
      id: ship.id,
      name: ship.name,
      class: ship.class,
      state: ship.state,
      bodyId: ship.body_id,
      dryMassTons: ship.dry_mass_tons,
      ispS: ship.isp_s,
      condition: clampShipCondition(ship.condition ?? 1),
      upkeep: this.shipUpkeepView(ship),
      tank: ship.tank_tons,
      tankTons: ship.tank_tons,
      tankCapacity: ship.tank_capacity,
      fuelCapacity: ship.tank_capacity,
      cargo: this.zeroFill(this.holdInventory(hold.id)),
      cargoContainerId: hold.id,
      cargoCountedInSiteInventory: ship.state === "orbiting" && !ship.flight_json,
      cargoCapacity: ship.cargo_capacity,
      askPrice: ship.ask_price,
      forSale: ship.ask_price == null ? null : { askPrice: ship.ask_price },
      flight: this.flightFields(ship, plan),
    };
  }

  private holdInventory(holdId: string): Record<string, number> {
    const map: Record<string, number> = {};
    for (const lot of all<Lot>(this.db, "SELECT * FROM lots WHERE container_id = ?", holdId)) map[lot.commodity] = lot.tons;
    return map;
  }

  private offerView(o: OfferRow, cache = new Map<string, string>()): unknown {
    const goodsOffered = JSON.parse(o.goods_offered_json) as GoodLine[];
    const goodsRequested = JSON.parse(o.goods_requested_json) as GoodLine[];
    const open = o.status === "open";
    const expiresAt = o.expires_at ?? null;
    return {
      id: o.id,
      fromCorpId: o.from_corp_id,
      fromCorpName: this.corpName(o.from_corp_id, cache),
      toCorpId: o.to_corp_id,
      toCorpName: this.corpName(o.to_corp_id, cache),
      bodyId: o.body_id,
      bodyName: this.bodyName(o.body_id),
      creditsOffered: o.credits_offered,
      creditsRequested: o.credits_requested,
      goodsOffered,
      goodsRequested,
      reservedCredits: open ? o.credits_offered : 0,
      reservedGoods: open ? goodsOffered : [],
      note: o.note,
      status: o.status,
      expiresAt,
      expiresIso: expiresAt == null ? null : simTimeToIso(expiresAt),
    };
  }

  private assetListings(bodyId: string): unknown[] {
    const ships = all<Ship>(this.db, "SELECT * FROM ships WHERE body_id = ? AND ask_price IS NOT NULL AND state = 'orbiting'", bodyId).map((s) => ({
      assetType: "ship",
      assetId: s.id,
      name: s.name,
      kind: s.class,
      price: s.ask_price,
      ownerCorpId: s.owner_corp_id,
      feeRate: FEE,
      buyerPays: s.ask_price == null ? null : tons(s.ask_price * (1 + FEE)),
      conveys: this.shipConveyance(s),
    }));
    const facilities = all<Facility>(this.db, "SELECT * FROM facilities WHERE body_id = ? AND ask_price IS NOT NULL", bodyId).map((f) => ({
      assetType: "facility",
      assetId: f.id,
      name: f.name,
      kind: f.kind,
      price: f.ask_price,
      ownerCorpId: f.owner_corp_id,
      feeRate: FEE,
      buyerPays: f.ask_price == null ? null : tons(f.ask_price * (1 + FEE)),
      conveys: null,
    }));
    const warehouses = all<Warehouse>(this.db, "SELECT * FROM warehouses WHERE body_id = ? AND ask_price IS NOT NULL", bodyId).map((w) => ({
      assetType: "warehouse",
      assetId: w.id,
      name: w.name,
      kind: "warehouse",
      price: w.ask_price,
      ownerCorpId: w.owner_corp_id,
      feeRate: FEE,
      buyerPays: w.ask_price == null ? null : tons(w.ask_price * (1 + FEE)),
      conveys: null,
    }));
    const plots = all<SiteRow>(this.db, "SELECT * FROM sites WHERE body_id = ? AND ask_price IS NOT NULL AND facility_id IS NULL", bodyId).map((site) => ({
      assetType: "site",
      assetId: site.id,
      name: `site ${site.id}`,
      kind: "site",
      price: site.ask_price,
      ownerCorpId: site.owner_corp_id,
      mineRight: site.mine_right,
      feeRate: FEE,
      buyerPays: site.ask_price == null ? null : tons(site.ask_price * (1 + FEE)),
      conveys: null,
    }));
    return [...ships, ...facilities, ...warehouses, ...plots];
  }

  private sweepExpired(): void {
    const due = get<{ id: string }>(
      this.db,
      `SELECT id FROM offers WHERE status = 'open' AND expires_at IS NOT NULL AND (
         expires_at <= ? OR (expiry_warned = 0 AND expires_at <= ?)
       ) LIMIT 1`,
      this.simTime,
      this.simTime + OFFER_EXPIRING_SOON_S,
    );
    const contractDue = get<{ id: string }>(
      this.db,
      "SELECT id FROM contracts WHERE status = 'open' AND deadline_at <= ? LIMIT 1",
      this.simTime,
    );
    if (!due && !contractDue) return;
    this.tx(() => {
      this.expireOffers();
      this.expireContracts();
    });
  }

  private siteContainers(corpId: string, bodyId: string): unknown[] {
    return this.groundContainers(corpId, bodyId).map((container) => {
      const inventory = this.zeroFill(this.holdInventory(container.id));
      const reservations = this.containerReservations(container.id);
      if (container.kind === "warehouse_owner" && container.warehouse_id) {
        const wh = this.warehouse(container.warehouse_id);
        return {
          id: container.id,
          kind: "warehouse",
          name: wh.name,
          warehouseId: wh.id,
          shipId: null,
          leaseId: null,
          capacityTons: container.capacity_tons,
          inventory,
          reservations,
        };
      }
      if (container.kind === "bay") {
        const wh = container.warehouse_id ? this.warehouse(container.warehouse_id) : null;
        return {
          id: container.id,
          kind: "bay",
          name: wh?.name ?? null,
          warehouseId: container.warehouse_id,
          shipId: null,
          leaseId: container.lease_id,
          capacityTons: container.capacity_tons,
          inventory,
          reservations,
        };
      }
      const ship = container.ship_id ? get<Ship>(this.db, "SELECT * FROM ships WHERE id = ?", container.ship_id) : undefined;
      return {
        id: container.id,
        kind: "hold",
        name: ship?.name ?? null,
        warehouseId: null,
        shipId: container.ship_id,
        leaseId: null,
        capacityTons: container.capacity_tons,
        inventory,
        reservations,
      };
    });
  }

  private spendingView(corp: Corp):
    | { blocked: false }
    | {
        blocked: true;
        reason: "credits_negative";
        credits: number;
        neededToUnblock: number;
        blockedActions: SpendAction[];
        allowedActions: SpendAction[];
      } {
    if (!creditsAreNegative(corp.credits)) return { blocked: false };
    return {
      blocked: true,
      reason: "credits_negative",
      credits: corp.credits,
      neededToUnblock: neededToUnblock(corp.credits),
      blockedActions: spendActions("blocked"),
      allowedActions: spendActions("allowed"),
    };
  }

  private standingView(row: StandingRow): unknown {
    const have = this.available(row.corp_id, row.body_id, row.commodity);
    const open = get<Order>(this.db, "SELECT * FROM orders WHERE standing_id = ? AND status = 'open'", row.id);
    let fillableNow = false;
    let reason: string;
    if (row.side === "buy") {
      if (have >= row.target_tons - 1e-6) {
        reason = "inventory is already at or above targetTons";
      } else if (!open && creditsAreNegative(this.requireCorp(row.corp_id).credits)) {
        reason = creditsNegativeMessage(this.requireCorp(row.corp_id).credits);
      } else {
        const ask = get<Order>(
          this.db,
          "SELECT * FROM orders WHERE body_id = ? AND commodity = ? AND side = 'sell' AND status = 'open' AND qty_remaining > 1e-8 AND (exchange = 1 OR corp_id != ?) ORDER BY price ASC LIMIT 1",
          row.body_id,
          row.commodity,
          row.corp_id,
        );
        if (!ask) reason = "no counterparty asks";
        else if (ask.price > row.limit_price + 1e-9) reason = `best ask ${ask.price} is above limitPrice ${row.limit_price}`;
        else {
          fillableNow = true;
          reason = `best ask ${ask.price} is at or below limitPrice ${row.limit_price}`;
        }
      }
    } else if (have <= row.target_tons + 1e-6) {
      reason = "inventory is already at or below targetTons";
    } else {
      const bid = get<Order>(
        this.db,
        "SELECT * FROM orders WHERE body_id = ? AND commodity = ? AND side = 'buy' AND status = 'open' AND qty_remaining > 1e-8 AND (exchange = 1 OR corp_id != ?) ORDER BY price DESC LIMIT 1",
        row.body_id,
        row.commodity,
        row.corp_id,
      );
      if (!bid) reason = "no counterparty bids";
      else if (bid.price + 1e-9 < row.limit_price) reason = `best bid ${bid.price} is below limitPrice ${row.limit_price}`;
      else {
        fillableNow = true;
        reason = `best bid ${bid.price} is at or above limitPrice ${row.limit_price}`;
      }
    }
    return {
      id: row.id,
      bodyId: row.body_id,
      commodity: row.commodity,
      side: row.side,
      targetTons: row.target_tons,
      limitPrice: row.limit_price,
      batchTons: row.batch_tons,
      openOrderId: open?.id ?? null,
      fillableNow,
      reason,
    };
  }

  private creditReservations(corpId: string): unknown[] {
    const orders = all<Order>(this.db, "SELECT * FROM orders WHERE corp_id = ? AND status = 'open' AND side = 'buy'", corpId);
    const lines: unknown[] = orders.map((order) => ({
      kind: "order",
      id: order.id,
      amount: tons(order.qty_remaining * order.price * (1 + FEE)),
      bodyId: order.body_id,
      commodity: order.commodity,
    }));
    const offers = all<OfferRow>(this.db, "SELECT * FROM offers WHERE from_corp_id = ? AND status = 'open' AND credits_offered > 0", corpId);
    for (const offer of offers) {
      lines.push({
        kind: "offer",
        id: offer.id,
        amount: tons(offer.credits_offered),
        bodyId: offer.body_id,
        commodity: null,
      });
    }
    const contracts = all<ContractRow>(
      this.db,
      "SELECT * FROM contracts WHERE poster_corp_id = ? AND status = 'open' AND escrow_credits > 0",
      corpId,
    );
    for (const contract of contracts) {
      lines.push({
        kind: "contract",
        id: contract.id,
        amount: tons(contract.escrow_credits),
        bodyId: contract.to_body_id,
        commodity: contract.commodity,
      });
    }
    return lines;
  }

  private goodsReservations(corpId: string): unknown[] {
    const rows = all<{ order_id: string | null; offer_id: string | null; commodity: string; tons: number }>(
      this.db,
      "SELECT order_id, offer_id, commodity, SUM(tons) AS tons FROM reservations WHERE corp_id = ? GROUP BY order_id, offer_id, commodity",
      corpId,
    );
    return rows.map((row) => {
      const order = row.order_id ? get<Order>(this.db, "SELECT * FROM orders WHERE id = ?", row.order_id) : undefined;
      const offer = row.offer_id ? get<OfferRow>(this.db, "SELECT * FROM offers WHERE id = ?", row.offer_id) : undefined;
      return {
        kind: row.offer_id ? "offer" : "order",
        id: row.offer_id ?? row.order_id,
        commodity: row.commodity,
        tons: tons(row.tons),
        bodyId: offer?.body_id ?? order?.body_id ?? null,
      };
    });
  }

  private bodyName(id: string): string {
    return tryBody(id)?.name ?? id;
  }

  /** Current corporation name. Looked up on read so a later rename stays correct. An unknown id is returned as itself. */
  private corpName(id: string, cache: Map<string, string>): string {
    const hit = cache.get(id);
    if (hit !== undefined) return hit;
    const row = get<{ name: string }>(this.db, "SELECT name FROM corporations WHERE id = ?", id);
    const name = row?.name ?? id;
    cache.set(id, name);
    return name;
  }

  private nameKeyFor(idKey: string): string {
    return idKey.endsWith("Id") ? `${idKey.slice(0, -2)}Name` : `${idKey}Name`;
  }

  /**
   * Copy a payload and add the readable name beside each corp id and body id.
   * Names are not written back to the database.
   */
  private annotateNames(value: unknown, cache: Map<string, string>): unknown {
    if (Array.isArray(value)) return value.map((item) => this.annotateNames(item, cache));
    if (!value || typeof value !== "object") return value;
    const src = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(src)) out[key] = this.annotateNames(item, cache);
    for (const key of Object.keys(src)) {
      const nameKey = this.nameKeyFor(key);
      const id = src[key];
      if (CORP_ID_KEYS.has(key)) {
        if (typeof id === "string" && id !== "") out[nameKey] = this.corpName(id, cache);
        else if (typeof out[nameKey] !== "string") out[nameKey] = null;
      } else if (BODY_ID_KEYS.has(key)) {
        if (typeof id === "string" && id !== "") out[nameKey] = this.bodyName(id);
        else out[nameKey] = null;
      }
    }
    return out;
  }

  /** Top-level corp and body ids, with the names annotateNames already attached. */
  private idNamePairs(payload: unknown): Partial<FeedAlert> {
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) return {};
    const record = payload as Record<string, unknown>;
    const out: Partial<FeedAlert> = {};
    const bag = out as Record<string, string | null>;
    for (const key of Object.keys(record)) {
      if (!CORP_ID_KEYS.has(key) && !BODY_ID_KEYS.has(key)) continue;
      const nameKey = this.nameKeyFor(key);
      const id = record[key];
      const name = record[nameKey];
      bag[key] = typeof id === "string" && id !== "" ? id : null;
      bag[nameKey] = typeof name === "string" && name !== "" ? name : null;
    }
    return out;
  }

  private facilityProduction(fac: Facility): { output: string | null; inputs: Record<string, number>; nominalTonnesPerDay: number | null; note: string } {
    const nominal = this.runningFacilityProduction(fac);
    if (fac.active === 1) return nominal;
    const frozen = " This plant is idle. It has no output and draws no inputs, and its condition is frozen until it is resumed.";
    if (nominal.nominalTonnesPerDay == null) return { ...nominal, note: `${nominal.note}${frozen}` };
    return {
      ...nominal,
      nominalTonnesPerDay: 0,
      note: `This plant is idle and produces nothing until it is resumed. Nominal output at this condition would be ${nominal.nominalTonnesPerDay} t/day. ${nominal.note}`,
    };
  }

  private runningFacilityProduction(fac: Facility): { output: string | null; inputs: Record<string, number>; nominalTonnesPerDay: number | null; note: string } {
    const mine = MINE_OUTPUT[fac.kind];
    if (mine) {
      const richness = depositOf(fac.body_id, mine);
      const rate = tons(fac.capacity * richness * fac.condition);
      return {
        output: mine,
        inputs: {},
        nominalTonnesPerDay: rate,
        note: `Mine output before population efficiency is capacity × richness × condition (${fac.capacity} × ${richness} × ${fac.condition}), ${rate} t/day of ${mine}. The sim uses capacity × richness × max(${OUTPUT_FLOOR}, condition × efficiency). That floor is ${OUTPUT_FLOOR} of capacity × richness. An efficiency above 1 is kept. Deposits do not deplete.`,
      };
    }
    const recipe = TRANSFORMS[fac.kind];
    if (recipe) {
      const inputs: Record<string, number> = {};
      for (const [commodity, per] of Object.entries(recipe.inputs)) {
        if (per) inputs[commodity] = per;
      }
      const rate = tons(fac.capacity * fac.condition);
      return {
        output: recipe.out,
        inputs,
        nominalTonnesPerDay: rate,
        note: `Nominal output before population efficiency is capacity × condition (${fac.capacity} × ${fac.condition}), ${rate} t/day of ${recipe.out}. The sim uses capacity × max(${OUTPUT_FLOOR}, condition × efficiency). Inputs and free storage can still limit it. An efficiency above 1 is kept.`,
      };
    }
    if (fac.kind === "city") {
      const housing = cityHousing(fac.capacity, fac.condition);
      const residents = this.cityResidents(fac);
      return {
        output: null,
        inputs: {},
        nominalTonnesPerDay: null,
        note: `A city does not produce a commodity. Residents are ${residents}, capped at maintained housing round(capacity × condition) = round(${fac.capacity} × ${fac.condition}) = ${housing}. Residents are not on the payroll. They consume life_support, biotech, and electronics. Condition follows life_support and machinery_parts, the same gate as any other plant, and is repaired with machinery_parts. A shortage of biotech or electronics does not change condition. It scales the resident mint and the city tax. They also draw luxury_goods. A shortage of luxury goods does not change condition. luxuryNeedPerDay, luxuryFulfillment, amenity, and taxPerDay are on this facility.`,
      };
    }
    return {
      output: null,
      inputs: {},
      nominalTonnesPerDay: null,
      note: "A shipyard does not produce a commodity. It is required to build a ship.",
    };
  }

  /** Public events whose payload quotes an id, or whose message names the asset. */
  private recentAssetEvents(ids: string[], names: string[]): Array<{ id: number; simTime: number; iso: string; type: string; message: string }> {
    const clauses: string[] = [];
    const params: string[] = [];
    for (const id of ids) {
      if (!id) continue;
      clauses.push("instr(payload_json, ?) > 0");
      params.push(`"${id}"`);
    }
    for (const name of names) {
      const trimmed = name.trim();
      if (trimmed.length < 3) continue;
      clauses.push("instr(message, ?) > 0");
      params.push(trimmed);
    }
    if (clauses.length === 0) return [];
    return all<{ id: number; sim_time: number; type: string; message: string; payload: string; public: number; participants_json: string }>(
      this.db,
      `SELECT id, sim_time, type, message, payload_json AS payload, public, participants_json
       FROM events
       WHERE public = 1 AND (${clauses.join(" OR ")})
       ORDER BY id DESC
       LIMIT 8`,
      ...params,
    ).map((row) => {
      const view = this.eventView(row);
      return { id: view.id, simTime: view.simTime, iso: view.iso, type: view.type, message: view.message };
    });
  }

  private eventView(row: EventSql, cache = new Map<string, string>()): {
    id: number;
    simTime: number;
    iso: string;
    type: string;
    message: string;
    payload: unknown;
    public: boolean;
    participants: string[];
    participantNames: string[];
    severity: Severity;
    count: number;
    eventKey: string | null;
    firstSeen: number | null;
    lastSeen: number | null;
    open: boolean;
  } {
    let stored: unknown = {};
    try {
      stored = JSON.parse(row.payload);
    } catch {
      stored = {};
    }
    const payload = this.annotateNames(stored, cache);
    let participants: string[] = [];
    try {
      const parsed = JSON.parse(row.participants_json) as unknown;
      if (Array.isArray(parsed)) participants = parsed.filter((id): id is string => typeof id === "string");
    } catch {
      participants = [];
    }
    const severity = row.severity === "error" || row.severity === "warning" || row.severity === "info" ? row.severity : this.severityFor(row.type);
    return {
      id: row.id,
      simTime: row.sim_time,
      iso: simTimeToIso(row.sim_time),
      type: row.type,
      message: row.message,
      payload,
      public: row.public === 1,
      participants,
      participantNames: participants.map((id) => this.corpName(id, cache)),
      severity,
      count: row.count ?? 1,
      eventKey: row.event_key ?? null,
      firstSeen: row.first_seen ?? null,
      lastSeen: row.last_seen ?? null,
      open: row.open === 1,
    };
  }

  private tradeTapeView(row: {
    id: number;
    sim_time: number;
    message: string;
    body_id: string;
    commodity: string;
    tons: number;
    price: number;
    notional: number;
    fee: number;
    buyer_id: string | null;
    seller_id: string | null;
    buyer_name: string;
    seller_name: string;
  }): TradeTape {
    const names = new Map<string, string>();
    return {
      id: row.id,
      simTime: row.sim_time,
      iso: simTimeToIso(row.sim_time),
      message: row.message,
      bodyId: row.body_id,
      bodyName: row.body_id ? this.bodyName(row.body_id) : null,
      commodity: row.commodity,
      tons: row.tons,
      price: row.price,
      notional: row.notional,
      fee: row.fee,
      buyerId: row.buyer_id,
      sellerId: row.seller_id,
      buyerName: row.buyer_id ? this.corpName(row.buyer_id, names) : row.buyer_name,
      sellerName: row.seller_id ? this.corpName(row.seller_id, names) : row.seller_name,
    };
  }

  private tradeKey(row: TradeTape): string {
    return [row.simTime, row.bodyId, row.commodity, row.tons, row.price, row.buyerId, row.sellerId].join("|");
  }

  private dedupeEvents<T extends { id: number; type: string; simTime: number; message: string; payload: unknown }>(rows: T[]): T[] {
    const seen = new Set<string>();
    const out: T[] = [];
    for (const row of rows) {
      const payload = row.payload && typeof row.payload === "object" ? (row.payload as Record<string, unknown>) : {};
      const keys: string[] = [];
      if (row.type === "trade" && typeof payload.buyOrderId === "string") {
        keys.push(`trade|${payload.buyOrderId}|${payload.sellOrderId ?? ""}|${payload.tons ?? ""}`);
      } else if (row.type === "trade") {
        keys.push(`trade-msg|${row.simTime}|${row.message}`);
      } else if (typeof payload.assetId === "string") {
        keys.push(`asset|${row.simTime}|${payload.assetId}|${payload.price ?? ""}`);
      } else if (typeof payload.offerId === "string") {
        keys.push(`offer|${row.simTime}|${payload.offerId}`);
      } else if (typeof payload.leaseId === "string") {
        keys.push(`lease|${row.simTime}|${payload.leaseId}`);
      } else {
        keys.push(`row|${row.id}`);
      }
      if (keys.some((key) => seen.has(key))) continue;
      for (const key of keys) seen.add(key);
      out.push(row);
    }
    return out;
  }

  private cargoMove(kind: "loaded" | "unloaded", amount: number, requested: number, commodity: string, ship: Ship, tankTons: number): CargoMove {
    const moved = tons(amount);
    const shared = {
      requested: tons(requested),
      clamped: moved + 1e-6 < requested,
      commodity,
      tankTons: tons(tankTons),
      tankCapacity: ship.tank_capacity,
      fuelCapacity: ship.tank_capacity,
      cargoCapacity: ship.cargo_capacity,
    };
    return kind === "loaded" ? { loaded: moved, ...shared } : { unloaded: moved, ...shared };
  }

  /**
   * Propellant to fly home empty on the min_delta_v route, plus whether the
   * arrival tank and the destination's fuel for sale cover that return.
   * Isp uses the arrival condition, including transit wear and spare hold parts.
   */
  private flightOutlook(ship: Ship, originBodyId: string, toBodyId: string, leg: FlightLeg): FlightOutlook {
    const destinationFuel = this.destinationFuel(toBodyId);
    const returnLeg = this.returnPropellantTons(ship, toBodyId, originBodyId, leg.arriveAt, leg.arrivalConditionWithParts);
    const tankAfterArrival = leg.tankAfter;
    const gap = returnLeg - tankAfterArrival;
    const buyable = destinationFuel.exchangeActive ? tons(destinationFuel.exchangeStock + destinationFuel.corpAsks) : 0;
    const oneWay = tankAfterArrival + 1e-9 < returnLeg && buyable + 1e-9 < gap;
    return {
      tankAfterArrival,
      returnLeg,
      destinationFuel,
      oneWay,
      inactiveDestination: !destinationFuel.exchangeActive,
    };
  }

  /** Exchange pile, listed asks, propellant refineries, and the depot flag at one body. */
  private destinationFuel(bodyId: string): DestinationFuel {
    const held = this.readStock(bodyId, "propellant");
    const exchangeAsk = get<{ n: number }>(
      this.db,
      `SELECT COALESCE(SUM(qty_remaining), 0) AS n
       FROM orders
       WHERE body_id = ? AND commodity = 'propellant' AND side = 'sell' AND status = 'open' AND exchange = 1 AND qty_remaining > 1e-8`,
      bodyId,
    );
    const corpAsks = get<{ n: number }>(
      this.db,
      `SELECT COALESCE(SUM(qty_remaining), 0) AS n
       FROM orders
       WHERE body_id = ? AND commodity = 'propellant' AND side = 'sell' AND status = 'open' AND exchange = 0 AND qty_remaining > 1e-8`,
      bodyId,
    );
    const refineries = get<{ n: number }>(
      this.db,
      "SELECT COUNT(*) AS n FROM facilities WHERE body_id = ? AND kind = 'refinery_propellant'",
      bodyId,
    );
    return {
      exchangeActive: this.exchangeState(bodyId).active,
      exchangeStock: tons(Math.max(0, held.tons)),
      exchangeAsk: tons(Math.max(0, exchangeAsk?.n ?? 0)),
      corpAsks: tons(Math.max(0, corpAsks?.n ?? 0)),
      refineries: Number(refineries?.n ?? 0),
      depot: isDepotBody(bodyId),
    };
  }

  /** Empty min_delta_v burn home, at the arrival condition. Cargo stays behind. */
  private returnPropellantTons(ship: Ship, toBodyId: string, originBodyId: string, departAt: number, condition: number): number {
    let options: RouteOption[];
    try {
      options = planRoutes(toBodyId, originBodyId, departAt);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Route solver failed.";
      throw new ApiError(400, "no_route", `No return route from ${this.bodyName(toBodyId)} to ${this.bodyName(originBodyId)}. ${message}`);
    }
    const back = options.find((row) => row.kind === "min_delta_v") ?? options[0];
    if (!back) {
      throw new ApiError(400, "no_route", `No return route from ${this.bodyName(toBodyId)} to ${this.bodyName(originBodyId)}.`);
    }
    const spec = SHIP_CLASSES[ship.class];
    const isp = effectiveIsp(spec?.isp ?? ship.isp_s, condition);
    return tons(propellantForDeltaV(ship.dry_mass_tons, back.deltaV, isp).propellantTons);
  }

  private oneWayMessage(toBodyId: string, outlook: FlightOutlook): string {
    return oneWayFlightMessage(this.bodyName(toBodyId), outlook);
  }

  private solveFlight(ship: Ship, toBodyIdRaw: string, preference?: string): { toBodyId: string; pref: string; options: RouteOption[]; cargo: number; dry: number } {
    const toBodyId = this.body(toBodyIdRaw);
    if (toBodyId === ship.body_id) {
      throw new ApiError(400, "same_body", `The ship is already at ${this.bodyName(toBodyId)}. Pick a different destination.`);
    }
    if (toBodyId === "sun") throw new ApiError(400, "bad_destination", "Ships cannot orbit the Sun. Pick a planet, moon, or minor body.");
    const pref = preference === "faster" ? "faster" : "min_delta_v";
    let options: RouteOption[];
    try {
      options = planRoutes(ship.body_id, toBodyId, this.simTime);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Route solver failed.";
      throw new ApiError(400, "no_route", message);
    }
    const cargo = this.holdMass(ship.id);
    return { toBodyId, pref, options, cargo, dry: ship.dry_mass_tons + cargo };
  }

  private flightLeg(ship: Ship, dry: number, option: RouteOption): FlightLeg {
    const perf = this.shipPerformance(ship);
    const fuel = propellantForLoadedTank(dry, ship.tank_tons, option.deltaV, perf.effectiveIsp);
    const fullSpeed = perf.coastRate >= 1 - 1e-12;
    const arriveAt = fullSpeed ? option.arriveAt : option.departAt + option.tofSeconds / perf.coastRate;
    const projection = this.arrivalProjection(ship, arriveAt - option.departAt);
    return {
      kind: option.kind,
      deltaV: option.deltaV,
      deltaVDepart: option.deltaVDepart,
      deltaVArrive: option.deltaVArrive,
      propellantBurn: tons(fuel.propellantTons),
      tankAfter: tons(fuel.tankAfter),
      shortfall: tons(fuel.shortfall),
      feasible: fuel.feasible,
      departAt: option.departAt,
      arriveAt,
      departIso: simTimeToIso(option.departAt),
      arriveIso: simTimeToIso(arriveAt),
      tofSeconds: arriveAt - option.departAt,
      effectiveIspS: perf.effectiveIsp,
      effectiveAccel: perf.effectiveAccel,
      coastRate: fullSpeed ? 1 : perf.coastRate,
      arrivalConditionWithParts: projection.withParts,
      arrivalConditionWithoutParts: projection.withoutParts,
    };
  }

  /** Nameplate ratings scaled by the hull's condition. Coast rate is 1 on a fresh ship. */
  private shipPerformance(ship: Ship): {
    condition: number;
    isp: number;
    accel: number;
    effectiveIsp: number;
    effectiveAccel: number;
    coastRate: number;
  } {
    const spec = SHIP_CLASSES[ship.class];
    const condition = clampShipCondition(ship.condition ?? 1);
    const isp = spec?.isp ?? ship.isp_s;
    const accel = spec?.accel ?? 1;
    return {
      condition,
      isp,
      accel,
      effectiveIsp: effectiveIsp(isp, condition),
      effectiveAccel: effectiveAccel(accel, condition),
      coastRate: shipCoastRate(condition),
    };
  }

  /** Arrival condition for a coast of `tofSeconds`, from the hold's unreserved stocks. */
  private arrivalProjection(ship: Ship, tofSeconds: number): { withParts: number; withoutParts: number } {
    const hold = get<Container>(this.db, "SELECT * FROM containers WHERE ship_id = ? AND kind = 'hold'", ship.id);
    return projectTransitArrival({
      condition: clampShipCondition(ship.condition ?? 1),
      days: Math.max(0, tofSeconds) / 86400,
      crew: ship.crew,
      lifeSupportTons: hold ? this.unreservedTons(hold.id, "life_support") : 0,
      machineryPartsTons: hold ? this.unreservedTons(hold.id, "machinery_parts") : 0,
    });
  }

  /**
   * Docked and orbiting hulls draw crew life support and docked parts before facilities.
   * Hold first, then the owner's storage at this body, excluding that hold so it is not taken twice.
   * Ships share scarce storage in id order. The returned gate is min(life, parts) for each hull.
   */
  private drawOrbitingShipUpkeep(ships: Ship[], days: number): Map<string, number> {
    const out = new Map<string, number>();
    if (ships.length === 0 || !(days > 0)) return out;
    const ordered = [...ships].sort((a, b) => a.id.localeCompare(b.id));
    for (const ship of ordered) {
      const lifeNeed = Math.max(0, ship.crew) * LIFE_PER_PERSON_DAY * days;
      const partsNeed = SHIP_DOCKED_PARTS_PER_DAY * days;
      const lifeGot = this.drawShipCommodity(ship, "life_support", lifeNeed);
      const partsGot = this.drawShipCommodity(ship, "machinery_parts", partsNeed);
      out.set(ship.id, Math.min(quantumFraction(lifeNeed, lifeGot), quantumFraction(partsNeed, partsGot)));
    }
    return out;
  }

  /** One orbiting ship's upkeep commodity: its hold, then owner storage that is not that hold. */
  private drawShipCommodity(ship: Ship, commodity: string, want: number): number {
    if (!(want > 0)) return 0;
    const hold = get<Container>(this.db, "SELECT * FROM containers WHERE ship_id = ? AND kind = 'hold'", ship.id);
    const holdAvail = hold ? this.unreservedTons(hold.id, commodity) : 0;
    const storageAvail = this.available(ship.owner_corp_id, ship.body_id, commodity, ship.id);
    const got = this.drawMetered(`ship-upkeep:${ship.id}:${commodity}`, want, holdAvail + storageAvail, (qty) => {
      const fromHold = this.drawHold(ship.id, commodity, qty);
      const rest = qty - fromHold;
      if (rest <= 1e-12) return fromHold;
      return fromHold + this.draw(ship.owner_corp_id, ship.body_id, commodity, rest, ship.id);
    });
    this.noteShipGoods(commodity, got);
    return got;
  }

  private noteShipGoods(commodity: string, amount: number): void {
    if (!(amount > 0)) return;
    if (commodity === "life_support") this.shipLifeSupportConsumed += amount;
    else if (commodity === "machinery_parts") this.shipMachineryPartsConsumed += amount;
  }

  /**
   * Orbiting hulls decay when their own upkeep is below CONDITION_REPAIR_THRESHOLD
   * and recover above it. The pace is maintenanceRepairPace, and the spare
   * machinery_parts draw scales with that pace. Any active shipyard on the body,
   * whoever owns it, doubles the repair rate and the parts draw.
   * The body's facility gate is not an input.
   */
  private applyOrbitingShipCondition(
    corpId: string,
    bodyId: string,
    ships: Ship[],
    days: number,
    fulfillment: Map<string, number>,
  ): void {
    if (ships.length === 0 || days <= 0) return;
    const yard = get<{ id: string }>(
      this.db,
      "SELECT id FROM facilities WHERE body_id = ? AND kind = 'shipyard' AND active = 1 LIMIT 1",
      bodyId,
    );
    const factor = yard ? SHIPYARD_REPAIR_FACTOR : 1;
    const ordered = [...ships].sort((a, b) => a.id.localeCompare(b.id));
    for (const ship of ordered) {
      const maintFulfill = fulfillment.get(ship.id) ?? 0;
      const pace = maintenanceRepairPace(maintFulfill);
      let condition = clampShipCondition(ship.condition ?? 1);
      if (pace <= 0) {
        if (maintFulfill < CONDITION_REPAIR_THRESHOLD) {
          condition = Math.max(SHIP_CONDITION_FLOOR, condition - SHIP_CONDITION_DROP_PER_DAY * days * (1 - maintFulfill));
        }
      } else if (condition < 1 - 1e-9) {
        const repairNeed = SHIP_REPAIR_PARTS_PER_CONDITION * SHIP_RECOVER_PER_DAY * factor * days * pace;
        const repairGot = this.drawMetered(
          `repair:ship:${ship.id}`,
          repairNeed,
          this.available(corpId, bodyId, "machinery_parts"),
          (qty) => this.draw(corpId, bodyId, "machinery_parts", qty),
        );
        this.noteShipGoods("machinery_parts", repairGot);
        const fraction = quantumFraction(repairNeed, repairGot);
        condition = Math.min(1, condition + SHIP_RECOVER_PER_DAY * factor * days * pace * fraction);
      }
      if (Math.abs(condition - ship.condition) > CONDITION_EPSILON) {
        run(this.db, "UPDATE ships SET condition = ? WHERE id = ?", condition, ship.id);
        ship.condition = condition;
      }
    }
  }

  private shipConveyance(ship: Ship): ShipConveyance {
    return {
      tankTons: tons(ship.tank_tons),
      cargo: this.zeroFill(this.holdInventory(this.hold(ship.id).id)),
      fuelCapacity: ship.tank_capacity,
      cargoCapacity: ship.cargo_capacity,
      dryMassTons: ship.dry_mass_tons,
      ispS: ship.isp_s,
    };
  }

  private flightFields(ship: Ship, plan: FlightPlan | null): ObserverFlight | null {
    if (!plan) return null;
    return {
      fromBodyId: plan.fromBodyId,
      toBodyId: plan.toBodyId,
      kind: plan.preference,
      deltaV: plan.deltaV,
      deltaVDepart: plan.deltaVDepart,
      deltaVArrive: plan.deltaVArrive,
      propellantBurn: plan.burnedTons,
      tankAfter: tons(ship.tank_tons),
      shortfall: 0,
      feasible: true,
      departAt: plan.departAt,
      arriveAt: plan.arriveAt,
      departIso: simTimeToIso(plan.departAt),
      arriveIso: simTimeToIso(plan.arriveAt),
      tofSeconds: plan.arriveAt - plan.departAt,
    };
  }

  private fleetRow(ship: Ship): {
    id: string;
    name: string;
    state: string;
    bodyId: string | null;
    from: string | null;
    to: string | null;
    tank: number;
    cargo: number;
    capacity: number;
    dryMass: number;
    condition: number;
    upkeep: ShipUpkeepView;
  } {
    const plan = this.plan(ship);
    return {
      id: ship.id,
      name: ship.name,
      state: ship.state,
      bodyId: ship.state === "in_transit" ? null : ship.body_id,
      from: plan?.fromBodyId ?? null,
      to: plan?.toBodyId ?? null,
      tank: tons(ship.tank_tons),
      cargo: tons(this.holdMass(ship.id)),
      capacity: ship.cargo_capacity,
      dryMass: ship.dry_mass_tons,
      condition: clampShipCondition(ship.condition ?? 1),
      upkeep: this.shipUpkeepView(ship),
    };
  }

  private facilityCard(fac: Facility): {
    id: string;
    name: string;
    kind: string;
    condition: number;
    active: boolean;
    idleSinceDay: number | null;
    dailyFee: number;
    idleDailyFee: number;
    runningDailyFee: number;
    askPrice: number | null;
    forSale: { askPrice: number } | null;
    capacity: number;
    nominalTonnesPerDay: number | null;
    output: string | null;
    residents?: number;
    luxuryNeedPerDay?: number;
    luxuryFulfillment?: number;
    amenity?: number;
    taxPerDay?: number;
    prices?: Record<string, number | null>;
    busy?: boolean;
  } {
    const production = this.facilityProduction(fac);
    const shipyard = fac.kind === "shipyard";
    const city = fac.kind === "city";
    return {
      id: fac.id,
      name: fac.name,
      kind: fac.kind,
      condition: fac.condition,
      active: fac.active === 1,
      idleSinceDay: this.idleSinceDay(fac),
      ...facilityFeeView(fac.kind, fac.active === 1),
      askPrice: fac.ask_price,
      forSale: fac.ask_price == null ? null : { askPrice: fac.ask_price },
      capacity: fac.capacity,
      nominalTonnesPerDay: production.nominalTonnesPerDay,
      output: production.output,
      ...(city
        ? {
            residents: this.cityResidents(fac),
            ...this.cityLuxuryFields(fac),
            ...(this.cityTaxViews(fac.body_id).get(fac.id) ?? { taxPerDay: 0, amenity: 0 }),
          }
        : {}),
      ...(shipyard ? { prices: this.priceView(fac), busy: this.yardJob(fac.id) != null } : {}),
    };
  }

  private optionalName(name: string | undefined): string | null {
    if (name === undefined || name.trim() === "") return null;
    const trimmed = name.trim();
    if (trimmed.length > 48 || !/^[A-Za-z0-9][A-Za-z0-9 .'\-]*$/.test(trimmed)) {
      throw new ApiError(
        400,
        "bad_name",
        "Construction name must be 1–48 characters and start with a letter or number (letters, numbers, spaces, apostrophes, dots, hyphens). Omit it to use the default name.",
      );
    }
    return trimmed;
  }

  private noteDelist(corpId: string, assetType: string, assetId: string, name: string, previous: number | null, price: number | null): void {
    if (price != null || previous == null) return;
    const corp = this.requireCorp(corpId);
    this.log("asset_delisted", `${corp.name} delisted ${assetType} ${name}.`, {
      public: true,
      corpId,
      payload: { assetType, assetId, name },
    });
  }

  private drawTransitUpkeep(ship: Ship, days: number): void {
    const lines: Array<{ commodity: Commodity; need: number }> = [
      { commodity: "life_support", need: ship.crew * LIFE_PER_PERSON_DAY * days },
      { commodity: "electronics", need: ship.crew * ELEC_PER_PERSON_DAY * days },
      { commodity: "machinery_parts", need: PARTS_PER_SHIP_DAY * days },
    ];
    const drawn = new Map<Commodity, number>();
    const short: string[] = [];
    const hold = get<Container>(this.db, "SELECT * FROM containers WHERE ship_id = ? AND kind = 'hold'", ship.id);
    for (const line of lines) {
      if (line.need <= 1e-12) {
        drawn.set(line.commodity, 0);
        continue;
      }
      const avail = hold ? this.unreservedTons(hold.id, line.commodity) : 0;
      const got = this.drawMetered(`transit:${ship.id}:${line.commodity}`, line.need, avail, (qty) => this.drawHold(ship.id, line.commodity, qty));
      drawn.set(line.commodity, got);
      this.noteShipGoods(line.commodity, got);
      if (quantumFraction(line.need, got) < 1) short.push(line.commodity);
    }
    const lifeNeed = ship.crew * LIFE_PER_PERSON_DAY * days;
    const partsNeed = PARTS_PER_SHIP_DAY * days;
    const lifeFulfill = quantumFraction(lifeNeed, drawn.get("life_support") ?? 0);
    const partsFulfill = quantumFraction(partsNeed, drawn.get("machinery_parts") ?? 0);
    const neglect = 1 - Math.min(lifeFulfill, partsFulfill);
    const start = clampShipCondition(ship.condition ?? 1);
    const wear = SHIP_TRANSIT_WEAR_PER_DAY * days;
    let uncovered = wear;
    // Spare is what remains after this tick's routine draw and after the routine
    // machinery_parts the rest of the filed coast still needs. Early ticks must
    // not spend that reserve, or a coast stocked only for routine upkeep would
    // repair for a while and then miss upkeep.
    if (lifeFulfill >= 1 && partsFulfill >= 1 && wear > 1e-15 && start > SHIP_CONDITION_FLOOR + 1e-12) {
      const repairNeed = wear * SHIP_REPAIR_PARTS_PER_CONDITION;
      const avail = hold ? this.unreservedTons(hold.id, "machinery_parts") : 0;
      const plan = this.plan(ship);
      const futureDays = plan && Number.isFinite(plan.arriveAt) ? Math.max(0, (plan.arriveAt - this.simTime) / 86400) : 0;
      const budget = Math.max(0, avail - PARTS_PER_SHIP_DAY * futureDays);
      if (budget > 1e-15) {
        const repairGot = this.drawMetered(
          `transit-repair:${ship.id}`,
          repairNeed,
          Math.min(avail, budget),
          (qty) => this.drawHold(ship.id, "machinery_parts", qty),
        );
        uncovered = wear * (1 - quantumFraction(repairNeed, repairGot));
        this.noteShipGoods("machinery_parts", repairGot);
      }
    }
    const storedDeparture = this.plan(ship)?.conditionAtDeparture;
    const departure = storedDeparture != null && Number.isFinite(storedDeparture) ? clampShipCondition(storedDeparture) : start;
    let condition = start - uncovered;
    if (neglect > 1e-9) condition -= SHIP_CONDITION_DROP_PER_DAY * days * neglect;
    condition = Math.max(SHIP_CONDITION_FLOOR, Math.min(departure, condition));
    if (Math.abs(condition - ship.condition) > CONDITION_EPSILON) {
      run(this.db, "UPDATE ships SET condition = ? WHERE id = ?", condition, ship.id);
      ship.condition = condition;
    }
    const toBodyId = this.plan(ship)?.toBodyId ?? null;
    const dest = toBodyId ? this.bodyName(toBodyId) : "its destination";
    const key = `transit_upkeep:${ship.id}:${[...short].sort().join(",")}`;
    this.observeIssue({
      type: "transit_upkeep_short",
      key,
      corpId: ship.owner_corp_id,
      active: short.length > 0,
      refresh: true,
      severity: "warning",
      message: `${ship.name} in transit to ${dest} failed an upkeep draw from its hold: short of ${short.join(", ")}.`,
      payload: { shipId: ship.id, toBodyId, short },
      resolveKeys: this.openKeysLike(ship.owner_corp_id, "transit_upkeep_short", `transit_upkeep:${ship.id}:`),
      resolvedMessage: `${ship.name} in transit to ${dest} covered its hold upkeep.`,
    });
  }

  private transitUpkeepAlert(ship: Ship): string | null {
    if (ship.state !== "in_transit") return null;
    const hold = this.holdInventory(this.hold(ship.id).id);
    const short: string[] = [];
    if ((hold.life_support ?? 0) + 1e-9 < ship.crew * LIFE_PER_PERSON_DAY) short.push("life_support");
    if ((hold.electronics ?? 0) + 1e-9 < ship.crew * ELEC_PER_PERSON_DAY) short.push("electronics");
    if ((hold.machinery_parts ?? 0) + 1e-9 < PARTS_PER_SHIP_DAY) short.push("machinery_parts");
    if (short.length === 0) return null;
    const dest = this.plan(ship)?.toBodyId ?? "its destination";
    return `${ship.name} in transit to ${dest} cannot cover a day of upkeep from its hold: short of ${short.join(", ")}.`;
  }

  private orderFillView(order: Order): {
    id: string;
    bodyId: string;
    commodity: string;
    side: string;
    qty: number;
    price: number;
    fillableNow: boolean;
    reason: string;
    lockedCredits: number;
    lockedGoods: { commodity: string; tons: number } | null;
  } {
    const counter = this.counterparty(order);
    const base = {
      id: order.id,
      bodyId: order.body_id,
      commodity: order.commodity,
      side: order.side,
      qty: tons(order.qty_remaining),
      price: order.price,
    };
    if (order.side === "buy") {
      const lockedCredits = tons(order.qty_remaining * order.price * (1 + FEE));
      if (!counter) return { ...base, fillableNow: false, reason: "no counterparty asks", lockedCredits, lockedGoods: null };
      const fillableNow = counter.price <= order.price + 1e-9;
      return {
        ...base,
        fillableNow,
        reason: fillableNow ? `best ask ${counter.price} is at or below your bid ${order.price}` : `best ask ${counter.price} is above your bid ${order.price}`,
        lockedCredits,
        lockedGoods: null,
      };
    }
    const lockedGoods = { commodity: order.commodity, tons: tons(order.qty_remaining) };
    if (!counter) return { ...base, fillableNow: false, reason: "no counterparty bids", lockedCredits: 0, lockedGoods };
    const fillableNow = counter.price + 1e-9 >= order.price;
    return {
      ...base,
      fillableNow,
      reason: fillableNow ? `best bid ${counter.price} is at or above your ask ${order.price}` : `best bid ${counter.price} is below your ask ${order.price}`,
      lockedCredits: 0,
      lockedGoods,
    };
  }

  private counterparty(order: Order): Order | undefined {
    const side = order.side === "buy" ? "sell" : "buy";
    const direction = order.side === "buy" ? "ASC" : "DESC";
    return get<Order>(
      this.db,
      `SELECT * FROM orders WHERE body_id = ? AND commodity = ? AND side = ? AND status = 'open' AND qty_remaining > 1e-8 AND (exchange = 1 OR corp_id != ?) ORDER BY price ${direction} LIMIT 1`,
      order.body_id,
      order.commodity,
      side,
      order.corp_id,
    );
  }

  private containerReservations(containerId: string): Array<{
    commodity: string;
    tons: number;
    orderId: string | null;
    offerId: string | null;
    side: string | null;
    price: number | null;
    bodyId: string | null;
  }> {
    const rows = all<{ tons: number; commodity: string; order_id: string | null; offer_id: string | null }>(
      this.db,
      `SELECT r.tons AS tons, r.commodity AS commodity, r.order_id AS order_id, r.offer_id AS offer_id
       FROM reservations r JOIN lots l ON l.id = r.lot_id
       WHERE l.container_id = ? AND r.tons > 1e-9
       ORDER BY r.commodity, r.order_id, r.offer_id`,
      containerId,
    );
    return rows.map((row) => {
      const order = row.order_id ? get<Order>(this.db, "SELECT * FROM orders WHERE id = ?", row.order_id) : undefined;
      const offer = row.offer_id ? get<OfferRow>(this.db, "SELECT * FROM offers WHERE id = ?", row.offer_id) : undefined;
      return {
        commodity: row.commodity,
        tons: tons(row.tons),
        orderId: row.order_id,
        offerId: row.offer_id,
        side: order?.side ?? null,
        price: order?.price ?? null,
        bodyId: order?.body_id ?? offer?.body_id ?? null,
      };
    });
  }

  private reservationCauses(corpId: string, bodyId: string, commodity: string): Array<{ tons: number; orderId: string | null; offerId: string | null; side: string | null }> {
    const ids = new Set(this.groundContainers(corpId, bodyId).map((container) => container.id));
    const rows = all<{ tons: number; order_id: string | null; offer_id: string | null; container_id: string }>(
      this.db,
      `SELECT r.tons AS tons, r.order_id AS order_id, r.offer_id AS offer_id, l.container_id AS container_id
       FROM reservations r JOIN lots l ON l.id = r.lot_id
       WHERE r.corp_id = ? AND r.commodity = ? AND r.tons > 1e-9`,
      corpId,
      commodity,
    );
    return rows
      .filter((row) => ids.has(row.container_id))
      .map((row) => {
        const order = row.order_id ? get<Order>(this.db, "SELECT * FROM orders WHERE id = ?", row.order_id) : undefined;
        return { tons: tons(row.tons), orderId: row.order_id, offerId: row.offer_id, side: order?.side ?? null };
      });
  }

  /**
   * Plants that cannot run at their daily rate because reserved stock is what blocks an input.
   * Idle plants are not in this list, so they do not raise "idle" or "short" input alerts.
   */
  private reservationAlertDetails(corpId: string): Array<{ key: string; message: string; payload: Record<string, unknown> }> {
    const alerts: Array<{ key: string; message: string; payload: Record<string, unknown> }> = [];
    const facilities = all<Facility>(this.db, "SELECT * FROM facilities WHERE owner_corp_id = ? AND active = 1", corpId);
    for (const fac of facilities) {
      const recipe = TRANSFORMS[fac.kind];
      if (!recipe) continue;
      const dayOut = fac.capacity * fac.condition;
      if (dayOut <= 1e-9) continue;
      for (const [input, per] of Object.entries(recipe.inputs)) {
        if (!per) continue;
        const need = dayOut * per;
        const have = this.available(corpId, fac.body_id, input);
        if (have + 1e-6 >= need) continue;
        const causes = this.reservationCauses(corpId, fac.body_id, input);
        const reserved = causes.reduce((sum, cause) => sum + cause.tons, 0);
        if (reserved <= 1e-6) continue;
        const verb = have <= 1e-4 ? "idle" : "short";
        for (const cause of causes) {
          const ref = cause.orderId ?? cause.offerId ?? "none";
          const causeText = cause.orderId
            ? `${tons(cause.tons)} t reserved by your ${cause.side === "sell" ? "ask" : "bid"} ${cause.orderId}`
            : `${tons(cause.tons)} t reserved by your offer ${cause.offerId}`;
          alerts.push({
            key: `reserve:${fac.id}:${input}:${ref}`,
            message: `${fac.name} at ${this.bodyName(fac.body_id)} ${verb}: needs ${tons(need)} t ${input}, ${causeText}`,
            payload: { facilityId: fac.id, bodyId: fac.body_id, input, orderId: cause.orderId, offerId: cause.offerId, tons: cause.tons },
          });
        }
      }
    }
    return alerts;
  }

  private formatCargo(cargo: Record<string, number>): string {
    const parts = Object.entries(cargo)
      .filter(([, qty]) => qty > 1e-6)
      .map(([name, qty]) => `${qty} t ${name}`);
    return parts.length ? parts.join(", ") : "no dry cargo";
  }

  private zeroFill(partial: Record<string, number>): Record<string, number> {
    const map: Record<string, number> = {};
    for (const commodity of COMMODITIES) map[commodity] = tons(partial[commodity] ?? 0);
    return map;
  }

  private log(
    type: string,
    message: string,
    opts: {
      corpId?: string | null;
      corpIds?: Array<string | null | undefined>;
      public?: boolean;
      payload?: unknown;
      severity?: Severity;
      eventKey?: string | null;
      open?: boolean;
      coalesce?: boolean;
    },
  ): void {
    const ids = [...new Set([...(opts.corpIds ?? []), opts.corpId].filter((id): id is string => typeof id === "string" && id !== ""))];
    const severity = opts.severity ?? this.severityFor(type);
    const key = opts.eventKey ?? null;
    const coalesce = opts.coalesce ?? key != null;
    const open = opts.open ? 1 : 0;
    const now = this.simTime;
    const payload = JSON.stringify(opts.payload ?? {});
    const participants = JSON.stringify(ids);
    const corpId = ids[0] ?? null;
    const pub = opts.public ? 1 : 0;
    if (coalesce && key) {
      const existing = opts.open
        ? get<EventRow>(this.db, "SELECT * FROM events WHERE event_key = ? AND open = 1 ORDER BY id DESC LIMIT 1", key)
        : get<EventRow>(this.db, "SELECT * FROM events WHERE event_key = ? ORDER BY id DESC LIMIT 1", key);
      if (existing) {
        const refreshedDay = Math.floor(existing.sim_time / 86400);
        const today = Math.floor(now / 86400);
        const count = (existing.count ?? 1) + 1;
        const firstSeen = existing.first_seen ?? existing.sim_time;
        if (today - refreshedDay < ALERT_REFRESH_DAYS) {
          run(
            this.db,
            "UPDATE events SET message = ?, payload_json = ?, count = ?, last_seen = ?, open = ?, severity = ? WHERE id = ?",
            message,
            payload,
            count,
            now,
            open,
            severity,
            existing.id,
          );
          return;
        }
        run(this.db, "DELETE FROM events WHERE id = ?", existing.id);
        this.insertEvent({
          simTime: now,
          type,
          corpId,
          pub,
          message,
          payload,
          participants,
          eventKey: key,
          count,
          firstSeen,
          lastSeen: now,
          severity,
          open,
        });
        return;
      }
    }
    if (this.eventCapHit(corpId, type, key)) {
      this.bumpCappedEvent(corpId, type, key, message, payload, now);
      return;
    }
    this.insertEvent({
      simTime: now,
      type,
      corpId,
      pub,
      message,
      payload,
      participants,
      eventKey: key,
      count: 1,
      firstSeen: now,
      lastSeen: now,
      severity,
      open,
    });
  }

  private severityFor(type: string): Severity {
    if (type.endsWith("_resolved") || type === "standing_resumed" || type === "trade_digest") return "info";
    return SEVERITY_BY_TYPE[type] ?? "info";
  }

  private insertEvent(row: {
    simTime: number;
    type: string;
    corpId: string | null;
    pub: number;
    message: string;
    payload: string;
    participants: string;
    eventKey: string | null;
    count: number;
    firstSeen: number;
    lastSeen: number;
    severity: Severity;
    open: number;
  }): void {
    run(
      this.db,
      `INSERT INTO events (sim_time, type, corp_id, public, message, payload_json, participants_json, event_key, count, first_seen, last_seen, severity, open)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      row.simTime,
      row.type,
      row.corpId,
      row.pub,
      row.message,
      row.payload,
      row.participants,
      row.eventKey,
      row.count,
      row.firstSeen,
      row.lastSeen,
      row.severity,
      row.open,
    );
  }

  private dayWindow(): { start: number; end: number } {
    const day = Math.floor(this.simTime / 86400);
    return { start: day * 86400, end: (day + 1) * 86400 };
  }

  private eventCapHit(corpId: string | null, type: string, eventKey: string | null): boolean {
    const { start, end } = this.dayWindow();
    const corpClause = corpId
      ? "(corp_id = ? OR EXISTS (SELECT 1 FROM json_each(participants_json) WHERE value = ?))"
      : "corp_id IS NULL";
    const params: Array<string | number> = [start, end];
    if (corpId) params.push(corpId, corpId);
    let bucket: string;
    if (eventKey) {
      bucket = "event_key = ?";
      params.push(eventKey);
    } else {
      bucket = "type = ? AND event_key IS NULL";
      params.push(type);
    }
    const row = get<{ n: number }>(
      this.db,
      `SELECT COUNT(*) AS n FROM events WHERE sim_time >= ? AND sim_time < ? AND ${corpClause} AND ${bucket}`,
      ...params,
    );
    return (row?.n ?? 0) >= EVENT_TYPE_CAP_PER_DAY;
  }

  private bumpCappedEvent(corpId: string | null, type: string, eventKey: string | null, message: string, payload: string, now: number): void {
    const { start, end } = this.dayWindow();
    const corpClause = corpId
      ? "(corp_id = ? OR EXISTS (SELECT 1 FROM json_each(participants_json) WHERE value = ?))"
      : "corp_id IS NULL";
    const params: Array<string | number> = [start, end];
    if (corpId) params.push(corpId, corpId);
    const bucket = eventKey ? "event_key = ?" : "type = ? AND event_key IS NULL";
    params.push(eventKey ?? type);
    const existing = get<EventRow>(
      this.db,
      `SELECT * FROM events WHERE sim_time >= ? AND sim_time < ? AND ${corpClause} AND ${bucket} ORDER BY id DESC LIMIT 1`,
      ...params,
    );
    if (!existing) return;
    run(
      this.db,
      "UPDATE events SET count = ?, last_seen = ?, message = ?, payload_json = ? WHERE id = ?",
      (existing.count ?? 1) + 1,
      now,
      message,
      payload,
      existing.id,
    );
  }

  /** Rejected launches and orders show up on the feed, not only as an HTTP error. */
  recordActionRejected(corpId: string, kind: string, code: string, message: string): void {
    if (!REJECTION_CODES.has(code)) return;
    this.log("action_rejected", message, {
      corpId,
      eventKey: `action_rejected:${corpId}:${kind}:${code}`,
      coalesce: true,
      open: false,
      severity: "warning",
      payload: { code, kind },
    });
  }

  private observeIssue(spec: {
    type: string;
    key: string;
    corpId: string;
    active: boolean;
    refresh: boolean;
    severity: Severity;
    message: string;
    payload?: unknown;
    resolvedMessage?: string;
    resolveKeys?: string[];
  }): void {
    if (spec.active) this.stepIssueKeys.add(spec.key);
    const resolved = spec.resolvedMessage ?? `${spec.message} Resolved.`;
    for (const key of spec.resolveKeys ?? []) {
      if (key !== spec.key) this.resolveKey(spec.corpId, key, spec.type, resolved);
    }
    if (!spec.active) {
      this.resolveKey(spec.corpId, spec.key, spec.type, resolved);
      return;
    }
    if (!spec.refresh) {
      const existing = get<EventRow>(this.db, "SELECT * FROM events WHERE event_key = ? AND open = 1 ORDER BY id DESC LIMIT 1", spec.key);
      if (existing) {
        if (existing.message !== spec.message) {
          run(
            this.db,
            "UPDATE events SET message = ?, payload_json = ?, last_seen = ? WHERE id = ?",
            spec.message,
            JSON.stringify(spec.payload ?? {}),
            this.simTime,
            existing.id,
          );
        }
        return;
      }
    }
    // Continuous alerts refresh at most once per sim day. output_lost still
    // accumulates tonnes on the open row through the day.
    if (spec.refresh && spec.type !== "output_lost") {
      const existing = get<EventRow>(this.db, "SELECT * FROM events WHERE event_key = ? AND open = 1 ORDER BY id DESC LIMIT 1", spec.key);
      if (existing) {
        const lastDay = Math.floor((existing.last_seen ?? existing.sim_time) / 86400);
        const today = Math.floor(this.simTime / 86400);
        if (today - lastDay < ALERT_REFRESH_DAYS) return;
      }
    }
    this.log(spec.type, spec.message, {
      corpId: spec.corpId,
      eventKey: spec.key,
      coalesce: spec.refresh,
      open: true,
      severity: spec.severity,
      payload: spec.payload,
    });
  }

  private resolveKey(corpId: string, key: string, type: string, message: string): void {
    const existing = get<EventRow>(this.db, "SELECT * FROM events WHERE event_key = ? AND open = 1 ORDER BY id DESC LIMIT 1", key);
    if (!existing) return;
    run(this.db, "UPDATE events SET open = 0 WHERE id = ?", existing.id);
    const resolvedType = type === "standing_paused" ? "standing_resumed" : `${type}_resolved`;
    this.log(resolvedType, message, {
      corpId,
      severity: "info",
      coalesce: false,
      open: false,
      payload: { eventKey: key },
    });
  }

  private resolveStaleIssues(type: string): void {
    const rows = all<{ event_key: string; corp_id: string | null }>(
      this.db,
      "SELECT event_key, corp_id FROM events WHERE type = ? AND open = 1 AND event_key IS NOT NULL",
      type,
    );
    for (const row of rows) {
      if (!row.event_key || this.stepIssueKeys.has(row.event_key) || !row.corp_id) continue;
      this.resolveKey(row.corp_id, row.event_key, type, `${type.replaceAll("_", " ")} cleared.`);
    }
  }

  private openKeysLike(corpId: string, type: string, prefix: string): string[] {
    return all<{ event_key: string }>(
      this.db,
      "SELECT event_key FROM events WHERE type = ? AND open = 1 AND corp_id = ? AND event_key LIKE ?",
      type,
      corpId,
      `${prefix}%`,
    )
      .map((row) => row.event_key)
      .filter((key) => key != null);
  }

  private syncReservationIssues(corpId: string): void {
    const active = this.reservationAlertDetails(corpId);
    const keys = new Set(active.map((row) => row.key));
    for (const row of active) {
      this.observeIssue({
        type: "reservation_starving_plant",
        key: row.key,
        corpId,
        active: true,
        refresh: true,
        severity: "warning",
        message: row.message,
        payload: row.payload,
      });
    }
    const open = all<{ event_key: string }>(
      this.db,
      "SELECT event_key FROM events WHERE type = 'reservation_starving_plant' AND open = 1 AND corp_id = ? AND event_key IS NOT NULL",
      corpId,
    );
    for (const row of open) {
      if (keys.has(row.event_key)) continue;
      this.resolveKey(corpId, row.event_key, "reservation_starving_plant", "Reserved stock is no longer starving that plant.");
    }
  }

  private syncCreditStates(): void {
    for (const corp of all<Corp>(this.db, "SELECT * FROM corporations")) {
      const blocked = creditsAreNegative(corp.credits);
      this.observeIssue({
        type: "credits_negative",
        key: `credits_negative:${corp.id}`,
        corpId: corp.id,
        active: blocked,
        refresh: false,
        severity: "error",
        message: creditsNegativeMessage(corp.credits),
        resolvedMessage: `${corp.name} credits are ${corp.credits}. Buys, builds, credit offers, and new contracts can spend again.`,
        payload: creditBlockDetails(corp.credits, corp.reserved_credits),
      });
    }
  }

  private syncHullAndPlantStates(): void {
    const day = Math.floor(this.simTime / 86400);
    if (day === this.hullStateDay) return;
    this.hullStateDay = day;
    const facilities = all<Facility>(this.db, "SELECT * FROM facilities WHERE active = 1");
    const groups = new Map<string, { corpId: string; bodyId: string; ids: string[] }>();
    for (const fac of facilities) {
      const key = `${fac.owner_corp_id}\u0000${fac.body_id}`;
      const group = groups.get(key) ?? { corpId: fac.owner_corp_id, bodyId: fac.body_id, ids: [] };
      if (fac.condition <= CONDITION_FLOOR + 1e-6) group.ids.push(fac.id);
      groups.set(key, group);
    }
    const activeFloor = new Set<string>();
    for (const group of groups.values()) {
      const key = `facility_condition_floor:${group.corpId}:${group.bodyId}`;
      const n = group.ids.length;
      if (n <= 0) continue;
      activeFloor.add(key);
      const name = this.bodyName(group.bodyId);
      const noun = n === 1 ? "plant" : "plants";
      this.observeIssue({
        type: "facility_condition_floor",
        key,
        corpId: group.corpId,
        active: true,
        refresh: false,
        severity: "warning",
        message: `${n} ${noun} at floor on ${name}.`,
        payload: { bodyId: group.bodyId, facilityIds: group.ids, count: n },
      });
    }
    const openFloors = all<{ event_key: string; corp_id: string | null }>(
      this.db,
      "SELECT event_key, corp_id FROM events WHERE type = 'facility_condition_floor' AND open = 1 AND event_key IS NOT NULL",
    );
    for (const row of openFloors) {
      if (!row.corp_id || activeFloor.has(row.event_key)) continue;
      this.resolveKey(row.corp_id, row.event_key, "facility_condition_floor", "Plants on that body are above the condition floor.");
    }
    for (const ship of all<Ship>(this.db, "SELECT * FROM ships")) {
      const condition = clampShipCondition(ship.condition ?? 1);
      const atFloor = condition <= SHIP_CONDITION_FLOOR + 1e-6;
      this.observeIssue({
        type: "ship_condition_floor",
        key: `ship_condition_floor:${ship.id}`,
        corpId: ship.owner_corp_id,
        active: atFloor,
        refresh: false,
        severity: "warning",
        message: `${ship.name} is at the condition floor (${condition.toFixed(2)}).`,
        resolvedMessage: `${ship.name} is above the condition floor.`,
        payload: { shipId: ship.id, condition },
      });
      const escape = this.cheapestEscapeTons(ship);
      const stranded = ship.state === "orbiting" && escape != null && ship.tank_tons + 1e-9 < escape;
      this.observeIssue({
        type: "ship_stranded",
        key: `ship_stranded:${ship.id}`,
        corpId: ship.owner_corp_id,
        active: stranded,
        refresh: false,
        severity: "error",
        message: `${ship.name} is stranded at ${this.bodyName(ship.body_id)}. The tank has ${ship.tank_tons.toFixed(2)} t, under the cheapest hop (${escape == null ? "?" : escape.toFixed(2)} t).`,
        resolvedMessage: `${ship.name} can make the cheapest hop again.`,
        payload: { shipId: ship.id, bodyId: ship.body_id, tank: tons(ship.tank_tons), needed: escape },
      });
    }
  }

  private minDeltaV(from: string, to: string): number | null {
    const day = Math.floor(this.simTime / 86400);
    const key = `${day}:${from}:${to}`;
    if (this.routeDeltaV.has(key)) return this.routeDeltaV.get(key) ?? null;
    try {
      const options = planRoutes(from, to, this.simTime);
      const slow = options.find((option) => option.kind === "min_delta_v") ?? options[0];
      const deltaV = slow ? slow.deltaV : null;
      this.routeDeltaV.set(key, deltaV);
      return deltaV;
    } catch {
      this.routeDeltaV.set(key, null);
      return null;
    }
  }

  /** Propellant for the cheapest min_delta_v hop to a stocked exchange or home. Null when no such hop exists. */
  private cheapestEscapeTons(ship: Ship): number | null {
    if (ship.state !== "orbiting") return null;
    const from = ship.body_id;
    const dests = new Set<string>();
    for (const bodyId of exchangeBodyIds()) {
      if (bodyId === from || !this.exchangeHasStock(bodyId)) continue;
      dests.add(bodyId);
    }
    const home = this.homeBody(ship.owner_corp_id);
    if (home && home !== from) dests.add(home);
    if (dests.size === 0) return null;
    const perf = this.shipPerformance(ship);
    const dry = ship.dry_mass_tons + this.holdMass(ship.id);
    let best = Number.POSITIVE_INFINITY;
    for (const to of dests) {
      const deltaV = this.minDeltaV(from, to);
      if (deltaV == null) continue;
      const fuel = propellantForLoadedTank(dry, ship.tank_tons, deltaV, perf.effectiveIsp);
      if (fuel.propellantTons < best) best = fuel.propellantTons;
    }
    return Number.isFinite(best) ? best : null;
  }

  private exchangeHasStock(bodyId: string): boolean {
    if (siteCapsFor(bodyId).sites <= 0 || !this.siteInUse(bodyId)) return false;
    return !!get<{ n: number }>(this.db, "SELECT 1 AS n FROM body_stock WHERE body_id = ? AND tons > 1e-8 LIMIT 1", bodyId);
  }

  private syncStandingPause(corpId: string, paused: boolean): void {
    const key = `standing:${corpId}`;
    const existing = get<EventRow>(this.db, "SELECT * FROM events WHERE event_key = ? AND open = 1 AND type = 'standing_paused' LIMIT 1", key);
    if (paused && existing) return;
    if (!paused && !existing) return;
    const corp = this.requireCorp(corpId);
    const buffer = this.runwayBuffer(corpId);
    if (paused) {
      this.log(
        "standing_paused",
        `${corp.name} standing buys are paused. ${buffer.toFixed(2)} cr is held back for ${FEE_RUNWAY_DAYS} days of fees and payroll.`,
        {
          corpId,
          eventKey: key,
          open: true,
          coalesce: false,
          severity: "warning",
          payload: { buffer, runwayDays: FEE_RUNWAY_DAYS },
        },
      );
      return;
    }
    this.resolveKey(corpId, key, "standing_paused", `${corp.name} standing buys resumed. The fee and payroll buffer is covered.`);
  }

  private noteCreditSqueeze(
    corpId: string,
    charge: "site fees" | "payroll",
    orderIds: string[],
    released: number,
    partial: { offerId: string; creditsOffered: number; releasedCredits: number } | null,
  ): void {
    const day = Math.floor(this.simTime / 86400);
    const key = `squeeze:${corpId}:${day}`;
    const existing = get<EventRow>(this.db, "SELECT * FROM events WHERE event_key = ? ORDER BY id DESC LIMIT 1", key);
    let charges: Array<"site fees" | "payroll"> = [charge];
    let ids = [...orderIds];
    let totalReleased = released;
    let partials: Array<{ offerId: string; creditsOffered: number; releasedCredits: number }> = partial ? [partial] : [];
    if (existing) {
      let prev: {
        charges?: string[];
        orderIds?: string[];
        releasedCredits?: number;
        partials?: Array<{ offerId: string; creditsOffered: number; releasedCredits: number }>;
      } = {};
      try {
        prev = JSON.parse(existing.payload_json) as typeof prev;
      } catch {
        prev = {};
      }
      const prior = (prev.charges ?? []).filter((item): item is "site fees" | "payroll" => item === "site fees" || item === "payroll");
      charges = [...new Set([...prior, charge])];
      ids = [...new Set([...(prev.orderIds ?? []), ...orderIds])];
      totalReleased = tons((prev.releasedCredits ?? 0) + released);
      partials = [...(prev.partials ?? []), ...partials];
    }
    const why = charges.join(" and ");
    const listed = ids.length > 0 ? ids.join(", ") : "nothing further";
    const cut = partials.length
      ? ` ${partials.map((row) => `Offer ${row.offerId} was cut to ${row.creditsOffered.toFixed(2)} cr.`).join(" ")}`
      : "";
    const message = `Credit squeeze after ${why}: cancelled ${listed} and released ${totalReleased.toFixed(2)} cr to restore ${FEE_RUNWAY_DAYS} days of fees and payroll.${cut}`;
    this.log("credit_squeeze", message, {
      corpId,
      eventKey: key,
      coalesce: true,
      open: false,
      severity: "warning",
      payload: { charges, orderIds: ids, releasedCredits: totalReleased, partials },
    });
  }

  private recordFill(
    message: string,
    payload: {
      bodyId: string;
      commodity: string;
      tons: number;
      price: number;
      notional: number;
      fee: number;
      buyerId: string | null;
      sellerId: string | null;
      buyerName: string;
      sellerName: string;
    },
    buyerId: string | null,
    sellerId: string | null,
  ): void {
    run(
      this.db,
      `INSERT INTO trades (sim_time, body_id, commodity, tons, price, notional, fee, buyer_id, seller_id, buyer_name, seller_name, message)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      this.simTime,
      payload.bodyId,
      payload.commodity,
      payload.tons,
      payload.price,
      payload.notional,
      payload.fee,
      payload.buyerId,
      payload.sellerId,
      payload.buyerName,
      payload.sellerName,
      message,
    );
    const dust = payload.notional < TRADE_EVENT_MIN_NOTIONAL - 1e-9 || payload.tons < TRADE_EVENT_MIN_TONS - 1e-12;
    if (!dust) {
      this.log("trade", message, { public: true, corpIds: [buyerId, sellerId], payload, severity: "info" });
      return;
    }
    if (buyerId) this.rollDust(buyerId, payload);
    if (sellerId && sellerId !== buyerId) this.rollDust(sellerId, payload);
  }

  private rollDust(
    corpId: string,
    fill: { bodyId: string; commodity: string; tons: number; price: number; notional: number },
  ): void {
    const day = Math.floor(this.simTime / 86400);
    const key = `trade_digest:${corpId}:${fill.bodyId}:${fill.commodity}:${day}`;
    const existing = get<EventRow>(this.db, "SELECT * FROM events WHERE event_key = ? ORDER BY id DESC LIMIT 1", key);
    let count = 1;
    let tonnes = fill.tons;
    let total = fill.notional;
    if (existing) {
      let prev: { count?: number; tonnes?: number; total?: number } = {};
      try {
        prev = JSON.parse(existing.payload_json) as typeof prev;
      } catch {
        prev = {};
      }
      count = (prev.count ?? existing.count ?? 1) + 1;
      tonnes = (prev.tonnes ?? 0) + fill.tons;
      total = (prev.total ?? 0) + fill.notional;
    }
    const average = tonnes > 1e-12 ? total / tonnes : fill.price;
    const message = `${count} dust fills of ${fill.commodity} at ${this.bodyName(fill.bodyId)}: ${tons(tonnes)} t for ${tons(total)} cr (average ${tons(average)} cr/t).`;
    this.log("trade_digest", message, {
      corpId,
      eventKey: key,
      coalesce: true,
      open: false,
      severity: "info",
      payload: {
        count,
        tonnes: tons(tonnes),
        averagePrice: tons(average),
        total: tons(total),
        bodyId: fill.bodyId,
        commodity: fill.commodity,
      },
    });
  }

  private visibleClause(): string {
    return "(public = 1 OR corp_id = ? OR EXISTS (SELECT 1 FROM json_each(participants_json) WHERE value = ?))";
  }

  private openIssues(corpId: string, cache = new Map<string, string>()): FeedAlert[] {
    const rows = all<EventSql>(
      this.db,
      `SELECT ${EVENT_SQL}
       FROM events
       WHERE open = 1 AND severity IN ('error', 'warning') AND ${this.visibleClause()}
       ORDER BY CASE severity WHEN 'error' THEN 0 WHEN 'warning' THEN 1 ELSE 2 END, id ASC`,
      corpId,
      corpId,
    );
    return rows.map((row) => this.feedAlert(this.eventView(row, cache)));
  }

  private recentSevereEvents(corpId: string, limit: number): FeedAlert[] {
    const rows = all<EventSql>(
      this.db,
      `SELECT ${EVENT_SQL}
       FROM events
       WHERE severity IN ('error', 'warning') AND ${this.visibleClause()}
       ORDER BY id DESC
       LIMIT ?`,
      corpId,
      corpId,
      limit,
    );
    const names = new Map<string, string>();
    return rows.map((row) => this.feedAlert(this.eventView(row, names)));
  }

  private feedAlert(view: {
    severity: Severity;
    type: string;
    eventKey: string | null;
    message: string;
    count: number;
    firstSeen: number | null;
    lastSeen: number | null;
    payload?: unknown;
  }): FeedAlert {
    return {
      severity: view.severity,
      type: view.type,
      key: view.eventKey,
      message: view.message,
      count: view.count,
      firstSeen: view.firstSeen,
      lastSeen: view.lastSeen,
      ...this.idNamePairs(view.payload),
    };
  }

  private briefingAlerts(corpId: string, leases: Lease[], ships: Ship[]): FeedAlert[] {
    const alerts = [...this.openIssues(corpId)];
    const seen = new Set(alerts.map((row) => row.key).filter((key): key is string => key != null));
    for (const detail of this.reservationAlertDetails(corpId)) {
      if (seen.has(detail.key)) continue;
      seen.add(detail.key);
      const payload = this.annotateNames(detail.payload, new Map());
      alerts.push({
        severity: "warning",
        type: "reservation_starving_plant",
        key: detail.key,
        message: detail.message,
        count: 1,
        firstSeen: this.simTime,
        lastSeen: this.simTime,
        ...this.idNamePairs(payload),
      });
    }
    for (const lease of leases) {
      const key = `lease:${lease.id}`;
      if (seen.has(key)) continue;
      const bodyId = this.warehouse(lease.warehouse_id).body_id;
      const bodyName = this.bodyName(bodyId);
      if (this.leaseSeizable(lease)) {
        alerts.push({
          severity: "warning",
          type: "lease",
          key,
          message: `Lease ${lease.id} at ${bodyName} is seizable by the landlord (unpaid ${lease.accrued_unpaid.toFixed(0)} cr).`,
          count: 1,
          firstSeen: this.simTime,
          lastSeen: this.simTime,
          bodyId,
          bodyName,
        });
      } else if (lease.accrued_unpaid > 1) {
        alerts.push({
          severity: "info",
          type: "lease",
          key,
          message: `Lease ${lease.id} at ${bodyName} has unpaid rent of ${lease.accrued_unpaid.toFixed(0)} cr.`,
          count: 1,
          firstSeen: this.simTime,
          lastSeen: this.simTime,
          bodyId,
          bodyName,
        });
      }
    }
    for (const ship of ships) {
      const upkeep = this.transitUpkeepAlert(ship);
      if (upkeep) {
        const key = `transit-live:${ship.id}`;
        const already = alerts.some((row) => row.type === "transit_upkeep_short" && row.message.includes(ship.name));
        if (!already && !seen.has(key)) {
          const toBodyId = this.plan(ship)?.toBodyId ?? null;
          alerts.push({
            severity: "warning",
            type: "transit_upkeep_short",
            key,
            message: upkeep,
            count: 1,
            firstSeen: this.simTime,
            lastSeen: this.simTime,
            toBodyId,
            toBodyName: toBodyId ? this.bodyName(toBodyId) : null,
          });
        }
      }
      const toBodyId = this.plan(ship)?.toBodyId ?? null;
      const toBodyName = toBodyId ? this.bodyName(toBodyId) : null;
      if (ship.state === "in_transit") {
        alerts.push({
          severity: "info",
          type: "transit",
          key: `transit:${ship.id}`,
          message: `${ship.name} is in transit to ${toBodyName ?? "its destination"}.`,
          count: 1,
          firstSeen: this.simTime,
          lastSeen: this.simTime,
          toBodyId,
          toBodyName,
        });
      } else if (ship.flight_json) {
        alerts.push({
          severity: "info",
          type: "transit",
          key: `depart:${ship.id}`,
          message: `${ship.name} is waiting to depart for ${toBodyName ?? "its destination"}.`,
          count: 1,
          firstSeen: this.simTime,
          lastSeen: this.simTime,
          toBodyId,
          toBodyName,
        });
      }
    }
    const rank = (severity: Severity) => (severity === "error" ? 0 : severity === "warning" ? 1 : 2);
    alerts.sort((a, b) => rank(a.severity) - rank(b.severity));
    return alerts;
  }

  private writeYardPrices(facilityId: string, prices: Record<string, number | null>): void {
    const full: Record<string, number | null> = {};
    for (const id of shipClassIds()) full[id] = prices[id] ?? null;
    run(
      this.db,
      "UPDATE facilities SET price_hauler = ?, price_tanker = ?, price_tug = ?, prices_json = ? WHERE id = ?",
      full.hauler ?? null,
      full.tanker ?? null,
      full.tug ?? null,
      JSON.stringify(full),
      facilityId,
    );
  }

  private postYardPrices(facilityId: string, prices: Record<string, number>): void {
    const full: Record<string, number | null> = {};
    for (const id of shipClassIds()) full[id] = prices[id] ?? null;
    this.writeYardPrices(facilityId, full);
  }

  private seedFacility(corpId: string, bodyId: string, kind: string, name: string, capacity: number, ask: number | null, condition = 1): string {
    const residents = kind === "city" ? cityResidentCount(capacity, condition) : null;
    const id = this.insertFacility(corpId, bodyId, kind, name, capacity, ask, condition, residents);
    run(
      this.db,
      "INSERT INTO sites (id, body_id, owner_corp_id, facility_id, mine_right, ask_price, claim_job_id, created_sim_time) VALUES (?, ?, ?, ?, ?, NULL, NULL, ?)",
      nid("site"),
      bodyId,
      corpId,
      id,
      mineDepositForKind(kind),
      this.simTime,
    );
    return id;
  }

  setShipyardPrices(
    corpId: string,
    facilityId: string,
    patch: Partial<Record<string, unknown>>,
  ): { id: string; prices: Record<string, number | null> } {
    const fac = this.facility(facilityId);
    if (fac.owner_corp_id !== corpId) throw new ApiError(403, "not_owner", "You can only set prices on a shipyard you own.");
    if (fac.kind !== "shipyard") throw new ApiError(400, "not_shipyard", `${fac.name} is a ${fac.kind}, not a shipyard.`);
    const keys = shipClassIds();
    const present = keys.filter((key) => Object.prototype.hasOwnProperty.call(patch, key));
    if (present.length === 0) {
      throw new ApiError(400, "bad_price", `Send one or more of ${keys.join(", ")}. A number >= 0 opens that class. null closes it.`);
    }
    const next = this.yardPrices(fac);
    for (const key of present) {
      const value = patch[key];
      if (value === null) {
        next[key] = null;
        continue;
      }
      if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
        throw new ApiError(400, "bad_price", `${key} must be a number >= 0, or null to close that class.`);
      }
      next[key] = tons(value);
    }
    this.writeYardPrices(fac.id, next);
    const owner = this.requireCorp(corpId);
    const posted = keys.map((key) => (next[key] == null ? `${key} closed` : `${key} ${next[key]} cr`)).join(", ");
    this.log("shipyard_prices", `${owner.name} posted customer prices at ${fac.name}: ${posted}.`, {
      corpId,
      public: true,
      payload: { facilityId: fac.id, prices: next },
    });
    return { id: fac.id, prices: next };
  }

  idleFacility(corpId: string, facilityId: string): unknown {
    return this.setFacilityRunning(corpId, facilityId, false);
  }

  resumeFacility(corpId: string, facilityId: string): unknown {
    return this.setFacilityRunning(corpId, facilityId, true);
  }

  /**
   * Idle or resume one plant. Idempotent: the current state is returned and no event is written
   * when the plant is already in the requested state. The economy applies the change on its next step.
   */
  private setFacilityRunning(corpId: string, facilityId: string, running: boolean): unknown {
    const fac = this.facility(facilityId);
    if (fac.owner_corp_id !== corpId) {
      throw new ApiError(
        403,
        "not_owner",
        running ? "You can only resume a facility you own." : "You can only idle a facility you own.",
      );
    }
    if ((fac.active === 1) === running) return this.facilityDetail(fac.id);
    if (!running) {
      if (fac.kind === "city") {
        throw new ApiError(400, "cannot_idle_city", "Cities cannot be idled. Residents stay, and the city keeps drawing upkeep.");
      }
      if (fac.kind === "shipyard") {
        const building = this.yardJob(fac.id);
        if (building) {
          throw new ApiError(400, "yard_busy", `${fac.name} is building ${building.id}. Cancel that ship before idling the yard.`);
        }
      }
    }
    const savings = this.facilityIdleSavings(fac);
    if (running) run(this.db, "UPDATE facilities SET active = 1, idle_since = NULL WHERE id = ?", fac.id);
    else {
      run(this.db, "UPDATE facilities SET active = 0, idle_since = ? WHERE id = ?", this.simTime, fac.id);
      this.clearPlantShortfalls(fac);
    }
    this.burnCache.delete(corpId);
    const corp = this.requireCorp(corpId);
    const body = this.bodyName(fac.body_id);
    const money = `${savings.dailySavings} cr (site fee add-on ${savings.siteFeeAddon} cr plus payroll ${savings.payrollAvoided} cr)`;
    const message = running
      ? `${corp.name} resumed ${fac.name} at ${body}. Daily cost returns: ${money}.`
      : `${corp.name} idled ${fac.name} at ${body}. Daily savings ${money}.`;
    this.log(running ? "facility_resumed" : "facility_idled", message, {
      corpId,
      public: false,
      coalesce: false,
      payload: {
        facilityId: fac.id,
        name: fac.name,
        bodyId: fac.body_id,
        dailySavings: savings.dailySavings,
        siteFeeAddon: savings.siteFeeAddon,
        payrollAvoided: savings.payrollAvoided,
      },
    });
    return this.facilityDetail(fac.id);
  }

  /** Drop open input-shortfall alerts for a plant that is no longer running. */
  private clearPlantShortfalls(fac: Facility): void {
    const open = all<{ event_key: string }>(
      this.db,
      "SELECT event_key FROM events WHERE type = 'reservation_starving_plant' AND open = 1 AND corp_id = ? AND event_key LIKE ?",
      fac.owner_corp_id,
      `reserve:${fac.id}:%`,
    );
    for (const row of open) {
      if (!row.event_key) continue;
      this.resolveKey(fac.owner_corp_id, row.event_key, "reservation_starving_plant", `${fac.name} is idle, so reserved stock is no longer starving it.`);
    }
    this.resolveKey(fac.owner_corp_id, `output_lost:${fac.id}`, "output_lost", `${fac.name} is idle, so it is not losing output.`);
  }

  scrapFacility(corpId: string, facilityId: string): { id: string; siteId: string; mineRight: string | null } {
    const fac = this.facility(facilityId);
    if (fac.owner_corp_id !== corpId) throw new ApiError(403, "not_owner", "You can only scrap a facility you own.");
    if (!facilityScrappable(fac.kind)) {
      throw new ApiError(400, "not_scrappable", scrapRefusalMessage(fac.kind));
    }
    const site = this.siteForFacility(fac.id);
    if (!site || site.owner_corp_id !== corpId) throw new ApiError(500, "corrupt", `Facility ${fac.id} is not on a site you own.`);
    if (fac.kind === "shipyard") {
      const building = this.yardJob(fac.id);
      if (building) {
        throw new ApiError(400, "yard_busy", `${fac.name} is building ${building.id}. Cancel that ship before scrapping the yard.`);
      }
    }
    const job = get<{ id: string }>(this.db, "SELECT id FROM constructions WHERE site_id = ? AND status = 'building'", site.id);
    if (job) {
      throw new ApiError(
        400,
        "site_busy",
        `Construction ${job.id} is already pointed at site ${site.id}. Cancel that job before scrapping the plant.`,
      );
    }
    if (fac.ask_price != null) this.noteDelist(corpId, "facility", fac.id, fac.name, fac.ask_price, null);
    run(this.db, "DELETE FROM facilities WHERE id = ?", fac.id);
    run(this.db, "UPDATE sites SET facility_id = NULL, ask_price = NULL WHERE id = ?", site.id);
    const corp = this.requireCorp(corpId);
    this.log(
      "scrap",
      `${corp.name} scrapped ${fac.name} at ${this.bodyName(fac.body_id)}. Site ${site.id} stays${site.mine_right ? ` with mine right ${site.mine_right}` : ""}. No refund.`,
      { corpId, public: true, payload: { facilityId: fac.id, siteId: site.id, bodyId: fac.body_id, mineRight: site.mine_right } },
    );
    return { id: fac.id, siteId: site.id, mineRight: site.mine_right };
  }

  private insertFacility(
    corpId: string,
    bodyId: string,
    kind: string,
    name: string,
    capacity: number,
    ask: number | null,
    condition = 1,
    residents: number | null = kind === "city" ? newCityResidents(capacity) : null,
  ): string {
    const id = nid("fac");
    run(
      this.db,
      "INSERT INTO facilities (id, body_id, owner_corp_id, kind, name, capacity, active, ask_price, condition, created_sim_time, residents) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)",
      id,
      bodyId,
      corpId,
      kind,
      name,
      capacity,
      ask,
      condition,
      this.simTime,
      residents,
    );
    this.noteHomeBody(corpId, bodyId);
    return id;
  }

  private noteHomeBody(corpId: string, bodyId: string): void {
    const corp = get<{ home_body_id: string | null }>(this.db, "SELECT home_body_id FROM corporations WHERE id = ?", corpId);
    if (!corp || corp.home_body_id) return;
    run(this.db, "UPDATE corporations SET home_body_id = ? WHERE id = ? AND home_body_id IS NULL", bodyId, corpId);
  }

  private insertWarehouse(corpId: string, bodyId: string, name: string, capacity: number, listed: number, rate: number | null, ask: number | null): string {
    const id = nid("wh");
    run(
      this.db,
      "INSERT INTO warehouses (id, body_id, owner_corp_id, name, capacity_tons, listed_tons, listed_rate, ask_price, created_sim_time) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      id,
      bodyId,
      corpId,
      name,
      capacity,
      listed,
      rate,
      ask,
      this.simTime,
    );
    run(
      this.db,
      "INSERT INTO containers (id, kind, body_id, owner_corp_id, capacity_tons, warehouse_id, lease_id, ship_id) VALUES (?, 'warehouse_owner', ?, ?, ?, ?, NULL, NULL)",
      nid("box"),
      bodyId,
      corpId,
      capacity,
      id,
    );
    return id;
  }

  private insertShip(corpId: string, bodyId: string, name: string, cls: string, tank: number, ask: number | null, condition = 1): string {
    const spec = SHIP_CLASSES[cls];
    if (!spec) throw new ApiError(500, "bad_class", `Unknown ship class ${cls}.`);
    const id = nid("ship");
    const hull = clampShipCondition(condition);
    run(
      this.db,
      "INSERT INTO ships (id, owner_corp_id, name, class, state, body_id, dry_mass_tons, isp_s, tank_tons, tank_capacity, cargo_capacity, crew, ask_price, flight_json, condition, created_sim_time) VALUES (?, ?, ?, ?, 'orbiting', ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)",
      id,
      corpId,
      name,
      cls,
      bodyId,
      spec.dry,
      spec.isp,
      Math.min(tank, spec.tank),
      spec.tank,
      spec.cargo,
      spec.crew,
      ask,
      hull,
      this.simTime,
    );
    run(
      this.db,
      "INSERT INTO containers (id, kind, body_id, owner_corp_id, capacity_tons, warehouse_id, lease_id, ship_id) VALUES (?, 'hold', ?, ?, ?, NULL, NULL, ?)",
      nid("box"),
      bodyId,
      corpId,
      spec.cargo,
      id,
    );
    return id;
  }

  private stock(corpId: string, bodyId: string, commodity: string, amount: number): void {
    const boxes = this.groundContainers(corpId, bodyId);
    const box = boxes.find((c) => c.kind === "warehouse_owner") ?? boxes[0];
    if (!box) return;
    this.addCommodity(box.id, commodity, amount);
  }

  private foundLegacy(name: string): string {
    const id = nid("corp");
    const token = newToken();
    const color = this.assignColor(name);
    const backstory = LEGACY_BACKSTORIES[name] ?? "";
    run(
      this.db,
      "INSERT INTO corporations (id, name, token_hash, token, credits, reserved_credits, legacy, created_sim_time, last_active_ms, color, backstory, culture, home_body_id) VALUES (?, ?, ?, ?, ?, 0, 1, ?, NULL, ?, ?, ?, ?)",
      id,
      name,
      hashToken(token),
      token,
      name.startsWith("Terra") ? 5_000_000 : 2_000_000,
      this.simTime,
      color,
      backstory,
      CULTURE_DEFAULT,
      name.startsWith("Terra") ? "earth" : name.startsWith("Luna") ? "moon" : "mars",
    );
    return id;
  }

  private seed(): void {
    const terra = this.foundLegacy("Terra Directorate");
    const luna = this.foundLegacy("Luna Compact");
    const mars = this.foundLegacy("Mars Authority");

    const whTerra = this.insertWarehouse(terra, "earth", "Quito Depot", 12000, 3000, 2, null);
    this.insertWarehouse(luna, "moon", "Shackleton Vault", 6000, 1500, 1.5, null);
    this.insertWarehouse(mars, "mars", "Hellas Stores", 8000, 2000, 1.5, null);
    void whTerra;

    const earthCondition = LEGACY_FACILITY_CONDITION["Terra Directorate"] ?? 1;
    const moonCondition = LEGACY_FACILITY_CONDITION["Luna Compact"] ?? 1;
    const marsCondition = LEGACY_FACILITY_CONDITION["Mars Authority"] ?? 1;
    this.seedFacility(terra, "earth", "mine_metal", "Atacama Open Pit", 18, null, earthCondition);
    this.seedFacility(terra, "earth", "extractor_organics", "Amazon Biomass", 10, null, earthCondition);
    this.seedFacility(terra, "earth", "refinery_metals", "Escondida Metals", 8, null, earthCondition);
    this.seedFacility(terra, "earth", "factory_parts", "Quito Machine Works", 4, null, earthCondition);
    this.seedFacility(terra, "earth", "factory_electronics", "Guayaquil Electronics", 1.2, null, earthCondition);
    this.seedFacility(terra, "earth", "factory_life_support", "Amazon Closed Loop", 5, null, earthCondition);
    this.seedFacility(terra, "earth", "factory_biotech", "Cayenne Biotech", 1.2, null, earthCondition);
    this.seedFacility(terra, "earth", "refinery_propellant", "Kourou Electrolysis", 6, null, earthCondition);
    this.seedFacility(terra, "earth", "mine_water", "Patagonia Ice", 10, null, earthCondition);
    this.seedFacility(terra, "earth", "factory_life_support", "Kourou Greenhouse", 5, null, earthCondition);
    this.postYardPrices(this.seedFacility(terra, "earth", "shipyard", "Kourou Yard", 1, null, earthCondition), SEEDED_YARD_PRICES);
    this.seedFacility(terra, "earth_l5", "shipyard", "Lagrange Slipway 1", 1, 45000, CONDITION_FLOOR);

    this.seedFacility(luna, "moon", "mine_water", "Shackleton Ice", 10, null, moonCondition);
    this.seedFacility(luna, "moon", "mine_metal", "Mare Regolith", 8, null, moonCondition);
    this.seedFacility(luna, "moon", "mine_rare", "Aitken Prospect", 3, null, moonCondition);
    this.seedFacility(luna, "moon", "refinery_propellant", "Peak Electrolysis", 6, null, moonCondition);
    this.seedFacility(luna, "moon", "refinery_metals", "Luna Metals", 4, null, moonCondition);
    this.seedFacility(luna, "moon", "factory_life_support", "Shackleton Greenhouse", 4, null, moonCondition);
    this.seedFacility(luna, "moon", "factory_electronics", "Aitken Electronics", 1.2, null, moonCondition);
    this.seedFacility(luna, "moon", "factory_biotech", "Peak Biotech", 1.2, null, moonCondition);
    this.seedFacility(luna, "moon", "mine_rare", "Retired Prospector", 2, 28000, moonCondition);

    this.seedFacility(mars, "mars", "mine_water", "Korolev Ice", 12, null, marsCondition);
    this.seedFacility(mars, "mars", "mine_metal", "Tharsis Cut", 10, null, marsCondition);
    this.seedFacility(mars, "mars", "refinery_propellant", "Hellas LOX/LH2", 8, null, marsCondition);
    this.seedFacility(mars, "mars", "factory_life_support", "Valles Greenhouse", 4, null, marsCondition);
    this.seedFacility(mars, "mars", "factory_electronics", "Hellas Electronics", 1.2, null, marsCondition);
    this.seedFacility(mars, "mars", "factory_biotech", "Hellas Cultures", 1.2, null, marsCondition);
    this.seedFacility(mars, "mars", "factory_parts", "Tharsis Machine Works", 4, null, marsCondition);
    this.seedFacility(mars, "mars", "refinery_metals", "Tharsis Metals", 8, null, marsCondition);
    this.postYardPrices(this.seedFacility(mars, "mars", "shipyard", "Mariner Yard", 1, null, marsCondition), SEEDED_YARD_PRICES);

    this.stock(terra, "earth", "metal_ore", 400);
    this.stock(terra, "earth", "refined_metals", 350);
    this.stock(terra, "earth", "machinery_parts", 180);
    this.stock(terra, "earth", "electronics", 40);
    this.stock(terra, "earth", "life_support", 250);
    this.stock(terra, "earth", "propellant", 220);
    this.stock(terra, "earth", "water_ice", 80);
    this.stock(terra, "earth", "rare_minerals", 15);
    this.stock(terra, "earth", "organics", 180);
    this.stock(terra, "earth", "biotech", 1);

    this.stock(luna, "moon", "water_ice", 300);
    this.stock(luna, "moon", "metal_ore", 120);
    this.stock(luna, "moon", "rare_minerals", 40);
    this.stock(luna, "moon", "propellant", 260);
    this.stock(luna, "moon", "refined_metals", 80);
    this.stock(luna, "moon", "life_support", 60);
    this.stock(luna, "moon", "machinery_parts", 40);
    this.stock(luna, "moon", "electronics", 1);
    this.stock(luna, "moon", "organics", 60);
    this.stock(luna, "moon", "biotech", 0.25);

    this.stock(mars, "mars", "water_ice", 280);
    this.stock(mars, "mars", "metal_ore", 160);
    this.stock(mars, "mars", "propellant", 300);
    this.stock(mars, "mars", "life_support", 120);
    this.stock(mars, "mars", "refined_metals", 70);
    this.stock(mars, "mars", "machinery_parts", 30);
    this.stock(mars, "mars", "electronics", 1);
    this.stock(mars, "mars", "organics", 80);
    this.stock(mars, "mars", "biotech", 0.5);

    const terraHull = LEGACY_SHIP_CONDITION["Terra Directorate"] ?? 1;
    const lunaHull = LEGACY_SHIP_CONDITION["Luna Compact"] ?? 1;
    const marsHull = LEGACY_SHIP_CONDITION["Mars Authority"] ?? 1;
    this.insertShip(terra, "earth", "Surplus Hauler", "hauler", SHIP_CLASSES.hauler!.tank, 35000, terraHull);
    this.insertShip(terra, "earth", "Directorate Runner", "hauler", 80, null, terraHull);
    this.insertShip(luna, "moon", "Compact Tanker", "tanker", SHIP_CLASSES.tanker!.tank, 48000, lunaHull);
    this.insertShip(mars, "mars", "Authority Hauler", "hauler", SHIP_CLASSES.hauler!.tank, 36000, marsHull);
    this.insertShip(mars, "mars", "Tharsis Tug", "tug", SHIP_CLASSES.tug!.tank, null, marsHull);

    const legacyIds: Record<string, string> = {
      "Terra Directorate": terra,
      "Mars Authority": mars,
      "Luna Compact": luna,
    };
    for (const row of SEEDED_HOPPERS) {
      const corpId = legacyIds[row.corp];
      if (!corpId) throw new Error(`No seeded corporation for hopper ${row.name}.`);
      const hull = LEGACY_SHIP_CONDITION[row.corp] ?? 1;
      this.insertShip(corpId, row.bodyId, row.name, "hopper", SHIP_CLASSES.hopper!.tank, null, hull);
    }
    for (const row of SEEDED_CITIES) {
      const corpId = legacyIds[row.corp];
      if (!corpId) throw new Error(`No seeded corporation for cities of ${row.corp}.`);
      const condition = LEGACY_FACILITY_CONDITION[row.corp] ?? 1;
      this.seedFacility(corpId, row.bodyId, "city", row.name, CITY_RESIDENT_CAPACITY, null, condition);
    }

    this.ensureHomeBodyPlants();
    this.seedExchange();

    this.log("world", "Legacy agencies Terra Directorate, Luna Compact, and Mars Authority are on the books. The local exchange quotes from its own stock.", { public: true });
    run(this.db, "INSERT INTO meta (key, value) VALUES ('seeded', '1')");
  }
}

interface StandingRow {
  id: string;
  corp_id: string;
  body_id: string;
  commodity: string;
  side: string;
  target_tons: number;
  limit_price: number;
  batch_tons: number;
  active: number;
}

interface ContractRow {
  id: string;
  poster_corp_id: string;
  commodity: string;
  tons: number;
  filled_tons: number;
  from_body_id: string;
  to_body_id: string;
  credits_per_ton: number;
  escrow_credits: number;
  deadline_days: number;
  deadline_at: number;
  trip_days: number;
  status: string;
  created_sim_time: number;
}

interface OfferRow {
  id: string;
  from_corp_id: string;
  to_corp_id: string;
  body_id: string;
  credits_offered: number;
  credits_requested: number;
  goods_offered_json: string;
  goods_requested_json: string;
  note: string | null;
  status: string;
  expires_at: number | null;
  expiry_warned: number;
}

interface ConstructionRow {
  id: string;
  corp_id: string;
  body_id: string;
  recipe: string;
  completes_at: number;
  status: string;
  credits_paid: number;
  payee_corp_id: string | null;
  site_id: string | null;
  yard_id: string | null;
}

interface SiteRow {
  id: string;
  body_id: string;
  owner_corp_id: string;
  facility_id: string | null;
  mine_right: string | null;
  ask_price: number | null;
  claim_job_id: string | null;
  created_sim_time: number;
}

interface TradeFill {
  buyId: string;
  sellId: string;
  tons: number;
  price: number;
  notional: number;
  fee: number;
}

interface ShipConveyance {
  tankTons: number;
  cargo: Record<string, number>;
  fuelCapacity: number;
  cargoCapacity: number;
  dryMassTons: number;
  ispS: number;
}

interface CargoMove {
  loaded?: number;
  unloaded?: number;
  requested: number;
  clamped: boolean;
  commodity: string;
  tankTons: number;
  tankCapacity: number;
  fuelCapacity: number;
  cargoCapacity: number;
}

interface FlightLeg {
  kind: string;
  deltaV: number;
  deltaVDepart: number;
  deltaVArrive: number;
  propellantBurn: number;
  tankAfter: number;
  shortfall: number;
  feasible: boolean;
  departAt: number;
  arriveAt: number;
  departIso: string;
  arriveIso: string;
  tofSeconds: number;
  effectiveIspS: number;
  effectiveAccel: number;
  coastRate: number;
  /** Projected condition at arrival if spare hold parts offset transit wear. */
  arrivalConditionWithParts: number;
  /** Projected condition at arrival with no wear offset. */
  arrivalConditionWithoutParts: number;
}

interface DestinationFuel {
  exchangeActive: boolean;
  /** Tonnes in the exchange pile, including tonnes reserved on its own asks. */
  exchangeStock: number;
  /** Tonnes on the exchange's own open propellant asks. That pile is not counted again. */
  exchangeAsk: number;
  /** Tonnes on open corporation propellant asks. */
  corpAsks: number;
  /** Propellant refineries at the body, idle or running. */
  refineries: number;
  depot: boolean;
}

interface FlightOutlook {
  tankAfterArrival: number;
  /** Propellant to fly back empty on the min_delta_v route at the arrival condition. */
  returnLeg: number;
  destinationFuel: DestinationFuel;
  oneWay: boolean;
  inactiveDestination: boolean;
}

interface FlightQuote extends FlightOutlook {
  dryRun: true;
  shipId: string;
  fromBodyId: string;
  toBodyId: string;
  preference: string;
  dryMassTons: number;
  cargoTons: number;
  cargoCapacity: number;
  ispS: number;
  condition: number;
  effectiveIspS: number;
  effectiveAccel: number;
  tankTons: number;
  tankCapacity: number;
  fuelCapacity: number;
  feasible: boolean;
  selected: FlightLeg;
  options: FlightLeg[];
}
