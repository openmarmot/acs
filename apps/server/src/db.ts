import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import path from "node:path";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS clock (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  sim_time REAL NOT NULL,
  speed REAL NOT NULL,
  paused INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS corporations (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  token_hash TEXT NOT NULL UNIQUE,
  token TEXT,
  credits REAL NOT NULL,
  reserved_credits REAL NOT NULL DEFAULT 0,
  unpaid_fees REAL NOT NULL DEFAULT 0,
  legacy INTEGER NOT NULL DEFAULT 0,
  created_sim_time REAL NOT NULL,
  last_active_ms INTEGER,
  color TEXT,
  backstory TEXT NOT NULL DEFAULT '',
  culture REAL NOT NULL DEFAULT 50,
  home_body_id TEXT
);
CREATE TABLE IF NOT EXISTS warehouses (
  id TEXT PRIMARY KEY,
  body_id TEXT NOT NULL,
  owner_corp_id TEXT NOT NULL,
  name TEXT NOT NULL,
  capacity_tons REAL NOT NULL,
  listed_tons REAL NOT NULL DEFAULT 0,
  listed_rate REAL,
  ask_price REAL,
  created_sim_time REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS leases (
  id TEXT PRIMARY KEY,
  warehouse_id TEXT NOT NULL,
  tenant_corp_id TEXT NOT NULL,
  tons REAL NOT NULL,
  rate_per_ton_day REAL NOT NULL,
  accrued_unpaid REAL NOT NULL DEFAULT 0,
  unpaid_since REAL,
  status TEXT NOT NULL,
  created_sim_time REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS containers (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  body_id TEXT NOT NULL,
  owner_corp_id TEXT NOT NULL,
  capacity_tons REAL NOT NULL,
  warehouse_id TEXT,
  lease_id TEXT,
  ship_id TEXT
);
CREATE TABLE IF NOT EXISTS lots (
  id TEXT PRIMARY KEY,
  container_id TEXT NOT NULL,
  commodity TEXT NOT NULL,
  tons REAL NOT NULL,
  reserved_tons REAL NOT NULL DEFAULT 0,
  UNIQUE(container_id, commodity)
);
CREATE TABLE IF NOT EXISTS facilities (
  id TEXT PRIMARY KEY,
  body_id TEXT NOT NULL,
  owner_corp_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  capacity REAL NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  idle_since REAL,
  ask_price REAL,
  condition REAL NOT NULL DEFAULT 1,
  created_sim_time REAL NOT NULL,
  price_hauler REAL,
  price_tanker REAL,
  price_tug REAL,
  prices_json TEXT,
  residents REAL
);
CREATE TABLE IF NOT EXISTS ships (
  id TEXT PRIMARY KEY,
  owner_corp_id TEXT NOT NULL,
  name TEXT NOT NULL,
  class TEXT NOT NULL,
  state TEXT NOT NULL,
  body_id TEXT NOT NULL,
  dry_mass_tons REAL NOT NULL,
  isp_s REAL NOT NULL,
  tank_tons REAL NOT NULL,
  tank_capacity REAL NOT NULL,
  cargo_capacity REAL NOT NULL,
  crew INTEGER NOT NULL,
  ask_price REAL,
  flight_json TEXT,
  condition REAL NOT NULL DEFAULT 1,
  created_sim_time REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  body_id TEXT NOT NULL,
  corp_id TEXT,
  commodity TEXT NOT NULL,
  side TEXT NOT NULL,
  qty_remaining REAL NOT NULL,
  price REAL NOT NULL,
  status TEXT NOT NULL,
  standing_id TEXT,
  created_sim_time REAL NOT NULL,
  exchange INTEGER NOT NULL DEFAULT 0,
  CHECK ((exchange = 0 AND corp_id IS NOT NULL) OR (exchange = 1 AND corp_id IS NULL))
);
CREATE TABLE IF NOT EXISTS body_purses (
  body_id TEXT PRIMARY KEY,
  credits REAL NOT NULL DEFAULT 0,
  reserved_credits REAL NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS body_stock (
  body_id TEXT NOT NULL,
  commodity TEXT NOT NULL,
  tons REAL NOT NULL DEFAULT 0,
  reserved_tons REAL NOT NULL DEFAULT 0,
  PRIMARY KEY (body_id, commodity)
);
CREATE TABLE IF NOT EXISTS body_mids (
  body_id TEXT NOT NULL,
  commodity TEXT NOT NULL,
  mid_price REAL NOT NULL,
  PRIMARY KEY (body_id, commodity)
);
CREATE TABLE IF NOT EXISTS body_tastes (
  body_id TEXT NOT NULL,
  commodity TEXT NOT NULL,
  taste REAL NOT NULL,
  PRIMARY KEY (body_id, commodity)
);
CREATE TABLE IF NOT EXISTS demand_events (
  body_id TEXT PRIMARY KEY,
  commodity TEXT NOT NULL,
  kind TEXT NOT NULL,
  started_at REAL NOT NULL,
  ends_at REAL NOT NULL,
  days INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS unpaid_by_body (
  corp_id TEXT NOT NULL,
  body_id TEXT NOT NULL,
  amount REAL NOT NULL,
  PRIMARY KEY (corp_id, body_id)
);
CREATE TABLE IF NOT EXISTS standing_orders (
  id TEXT PRIMARY KEY,
  corp_id TEXT NOT NULL,
  body_id TEXT NOT NULL,
  commodity TEXT NOT NULL,
  side TEXT NOT NULL,
  target_tons REAL NOT NULL,
  limit_price REAL NOT NULL,
  batch_tons REAL NOT NULL,
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS reservations (
  id TEXT PRIMARY KEY,
  order_id TEXT,
  offer_id TEXT,
  lot_id TEXT,
  corp_id TEXT NOT NULL,
  tons REAL NOT NULL DEFAULT 0,
  credits REAL NOT NULL DEFAULT 0,
  commodity TEXT
);
CREATE TABLE IF NOT EXISTS offers (
  id TEXT PRIMARY KEY,
  from_corp_id TEXT NOT NULL,
  to_corp_id TEXT NOT NULL,
  body_id TEXT NOT NULL,
  credits_offered REAL NOT NULL,
  credits_requested REAL NOT NULL,
  goods_offered_json TEXT NOT NULL,
  goods_requested_json TEXT NOT NULL,
  note TEXT,
  status TEXT NOT NULL,
  created_sim_time REAL NOT NULL,
  expires_at REAL,
  expiry_warned INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  from_corp_id TEXT NOT NULL,
  to_corp_id TEXT NOT NULL,
  body_id TEXT,
  content TEXT NOT NULL,
  sim_time REAL NOT NULL,
  read_flag INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS constructions (
  id TEXT PRIMARY KEY,
  corp_id TEXT NOT NULL,
  body_id TEXT NOT NULL,
  recipe TEXT NOT NULL,
  completes_at REAL NOT NULL,
  status TEXT NOT NULL,
  created_sim_time REAL NOT NULL,
  credits_paid REAL NOT NULL DEFAULT 0,
  payee_corp_id TEXT,
  name TEXT,
  site_id TEXT,
  yard_id TEXT
);
CREATE TABLE IF NOT EXISTS sites (
  id TEXT PRIMARY KEY,
  body_id TEXT NOT NULL,
  owner_corp_id TEXT NOT NULL,
  facility_id TEXT,
  mine_right TEXT,
  ask_price REAL,
  claim_job_id TEXT,
  created_sim_time REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS space_bids (
  id TEXT PRIMARY KEY,
  corp_id TEXT NOT NULL,
  body_id TEXT NOT NULL,
  tons REAL NOT NULL,
  max_rate REAL NOT NULL,
  status TEXT NOT NULL,
  created_sim_time REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sim_time REAL NOT NULL,
  type TEXT NOT NULL,
  corp_id TEXT,
  public INTEGER NOT NULL,
  message TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  participants_json TEXT NOT NULL DEFAULT '[]',
  event_key TEXT,
  count INTEGER NOT NULL DEFAULT 1,
  first_seen REAL,
  last_seen REAL,
  severity TEXT NOT NULL DEFAULT 'info',
  open INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS trades (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sim_time REAL NOT NULL,
  body_id TEXT NOT NULL,
  commodity TEXT NOT NULL,
  tons REAL NOT NULL,
  price REAL NOT NULL,
  notional REAL NOT NULL,
  fee REAL NOT NULL,
  buyer_id TEXT,
  seller_id TEXT,
  buyer_name TEXT NOT NULL,
  seller_name TEXT NOT NULL,
  message TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS market_history (
  sim_time REAL NOT NULL,
  body_id TEXT NOT NULL,
  commodity TEXT NOT NULL,
  mid_price REAL NOT NULL,
  exchange_stock REAL NOT NULL,
  purse_credits REAL NOT NULL,
  PRIMARY KEY (sim_time, body_id, commodity)
);
CREATE TABLE IF NOT EXISTS contracts (
  id TEXT PRIMARY KEY,
  poster_corp_id TEXT NOT NULL,
  commodity TEXT NOT NULL,
  tons REAL NOT NULL,
  filled_tons REAL NOT NULL DEFAULT 0,
  from_body_id TEXT NOT NULL,
  to_body_id TEXT NOT NULL,
  credits_per_ton REAL NOT NULL,
  escrow_credits REAL NOT NULL,
  deadline_days REAL NOT NULL,
  deadline_at REAL NOT NULL,
  trip_days REAL NOT NULL,
  status TEXT NOT NULL,
  created_sim_time REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS corp_history (
  sim_time REAL NOT NULL,
  corp_id TEXT NOT NULL,
  credits REAL NOT NULL,
  net_worth REAL NOT NULL,
  population INTEGER NOT NULL,
  ships INTEGER NOT NULL,
  facilities INTEGER NOT NULL,
  warehouses INTEGER NOT NULL,
  PRIMARY KEY (sim_time, corp_id)
);
CREATE INDEX IF NOT EXISTS idx_sites_body ON sites(body_id);
CREATE INDEX IF NOT EXISTS idx_sites_owner ON sites(owner_corp_id);
CREATE INDEX IF NOT EXISTS idx_sites_facility ON sites(facility_id);
CREATE INDEX IF NOT EXISTS idx_orders_book ON orders(body_id, commodity, status);
CREATE INDEX IF NOT EXISTS idx_lots_container ON lots(container_id);
CREATE INDEX IF NOT EXISTS idx_events_corp ON events(corp_id, id);
CREATE INDEX IF NOT EXISTS idx_events_type_time ON events (type, sim_time, id);
CREATE INDEX IF NOT EXISTS idx_events_key ON events(event_key);
CREATE INDEX IF NOT EXISTS idx_trades_time ON trades(sim_time, id);
CREATE INDEX IF NOT EXISTS idx_market_history_lookup ON market_history (body_id, commodity, sim_time);
CREATE INDEX IF NOT EXISTS idx_corp_history_lookup ON corp_history (corp_id, sim_time);
CREATE INDEX IF NOT EXISTS idx_contracts_open ON contracts (status, deadline_at);
CREATE INDEX IF NOT EXISTS idx_contracts_poster ON contracts (poster_corp_id, status);
`;

function hasColumn(db: DatabaseSync, table: string, column: string): boolean {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  return rows.some((row) => row.name === column);
}

export function openDatabase(dbPath: string): DatabaseSync {
  if (dbPath !== ":memory:") mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec("PRAGMA busy_timeout = 5000;");
  db.exec("PRAGMA synchronous = NORMAL;");
  db.exec(SCHEMA);
  // Databases created before tokens and last-active were stored still open.
  if (!hasColumn(db, "corporations", "token")) db.exec("ALTER TABLE corporations ADD COLUMN token TEXT");
  if (!hasColumn(db, "corporations", "last_active_ms")) db.exec("ALTER TABLE corporations ADD COLUMN last_active_ms INTEGER");
  if (!hasColumn(db, "corporations", "color")) db.exec("ALTER TABLE corporations ADD COLUMN color TEXT");
  if (!hasColumn(db, "corporations", "backstory")) db.exec("ALTER TABLE corporations ADD COLUMN backstory TEXT NOT NULL DEFAULT ''");
  if (!hasColumn(db, "events", "participants_json")) {
    db.exec("ALTER TABLE events ADD COLUMN participants_json TEXT NOT NULL DEFAULT '[]'");
  }
  // Feed columns are not migrated. A world from before this schema has to be deleted.
  if (!hasColumn(db, "events", "event_key") || !hasColumn(db, "events", "severity") || !hasColumn(db, "events", "open")) {
    db.close();
    throw new Error(
      "This database's events table is missing event_key, count, first_seen, last_seen, severity, or open. Delete the database and start a fresh world.",
    );
  }
  if (!hasColumn(db, "offers", "expires_at")) db.exec("ALTER TABLE offers ADD COLUMN expires_at REAL");
  if (!hasColumn(db, "offers", "expiry_warned")) db.exec("ALTER TABLE offers ADD COLUMN expiry_warned INTEGER NOT NULL DEFAULT 0");
  if (!hasColumn(db, "constructions", "credits_paid")) {
    db.exec("ALTER TABLE constructions ADD COLUMN credits_paid REAL NOT NULL DEFAULT 0");
  }
  if (!hasColumn(db, "constructions", "payee_corp_id")) db.exec("ALTER TABLE constructions ADD COLUMN payee_corp_id TEXT");
  if (!hasColumn(db, "constructions", "name")) db.exec("ALTER TABLE constructions ADD COLUMN name TEXT");
  if (!hasColumn(db, "constructions", "site_id")) db.exec("ALTER TABLE constructions ADD COLUMN site_id TEXT");
  if (!hasColumn(db, "constructions", "yard_id")) db.exec("ALTER TABLE constructions ADD COLUMN yard_id TEXT");
  if (!hasColumn(db, "facilities", "price_hauler")) db.exec("ALTER TABLE facilities ADD COLUMN price_hauler REAL");
  if (!hasColumn(db, "facilities", "price_tanker")) db.exec("ALTER TABLE facilities ADD COLUMN price_tanker REAL");
  if (!hasColumn(db, "facilities", "price_tug")) db.exec("ALTER TABLE facilities ADD COLUMN price_tug REAL");
  if (!hasColumn(db, "facilities", "prices_json")) db.exec("ALTER TABLE facilities ADD COLUMN prices_json TEXT");
  // When the plant was idled, as sim time. Null while it is running. Existing worlds gain the column.
  if (!hasColumn(db, "facilities", "idle_since")) db.exec("ALTER TABLE facilities ADD COLUMN idle_since REAL");
  db.exec("CREATE INDEX IF NOT EXISTS idx_constructions_yard ON constructions(yard_id, status)");
  if (!hasColumn(db, "corporations", "unpaid_fees")) {
    db.exec("ALTER TABLE corporations ADD COLUMN unpaid_fees REAL NOT NULL DEFAULT 0");
  }
  if (!hasColumn(db, "ships", "condition")) {
    db.exec("ALTER TABLE ships ADD COLUMN condition REAL NOT NULL DEFAULT 1");
  }
  if (!hasColumn(db, "corporations", "culture")) {
    db.exec("ALTER TABLE corporations ADD COLUMN culture REAL NOT NULL DEFAULT 50");
  }
  if (!hasColumn(db, "corporations", "home_body_id")) {
    db.exec("ALTER TABLE corporations ADD COLUMN home_body_id TEXT");
  }
  if (!hasColumn(db, "facilities", "residents")) {
    db.exec("ALTER TABLE facilities ADD COLUMN residents REAL");
  }
  const legacyResidents = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'residents'").get();
  if (legacyResidents) {
    db.close();
    throw new Error(
      "This database still has the residents table. Cities replaced static residents, and an existing world is not migrated. Delete the database and start a fresh world.",
    );
  }
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_corporations_token ON corporations(token)");
  installStatementCache(db);
  // Events written before participants existed still name one corporation in corp_id.
  db.exec(
    `UPDATE events SET participants_json = json_array(corp_id)
     WHERE corp_id IS NOT NULL AND (participants_json IS NULL OR participants_json = '[]')`,
  );
  return db;
}

/** Reuse prepared statements. Live ticks compile the same SQL hundreds of times otherwise. */
function installStatementCache(db: DatabaseSync): void {
  const cache = new Map<string, ReturnType<DatabaseSync["prepare"]>>();
  const original = db.prepare.bind(db);
  db.prepare = ((sql: string) => {
    let stmt = cache.get(sql);
    if (!stmt) {
      stmt = original(sql);
      cache.set(sql, stmt);
    }
    return stmt;
  }) as typeof db.prepare;
}

type SQLValue = string | number | bigint | null | Uint8Array;

export function all<T>(db: DatabaseSync, sql: string, ...params: SQLValue[]): T[] {
  return db.prepare(sql).all(...params) as T[];
}

export function get<T>(db: DatabaseSync, sql: string, ...params: SQLValue[]): T | undefined {
  return db.prepare(sql).get(...params) as T | undefined;
}

export function run(db: DatabaseSync, sql: string, ...params: SQLValue[]): { changes: number; lastInsertRowid: number } {
  const result = db.prepare(sql).run(...params);
  return { changes: Number(result.changes), lastInsertRowid: Number(result.lastInsertRowid) };
}
