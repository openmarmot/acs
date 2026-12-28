import assert from "node:assert/strict";
import { test } from "node:test";
import {
  OPEN_COMPARISON,
  assetsByBody,
  assetsFromLocations,
  buildComparison,
  corpInteractions,
  corpRoles,
  countOwned,
  formatAxisCredits,
  formatShare,
  historySeries,
  nextCorpSort,
  parseCorpDetail,
  parseCorpEvents,
  parseCorpHistory,
  parseCorpTrades,
  roleLabel,
  selectCorps,
  tradeNotional,
  tradeShares,
  type ComparisonQuery,
  type CorpBoardRow,
  type CorpTrade,
} from "../src/corporations.ts";
import { clampCulture, culturePayrollScale, cultureTone, formatCulture, formatCulturePayroll } from "../src/format.ts";

function corp(partial: Partial<CorpBoardRow> & Pick<CorpBoardRow, "id" | "name">): CorpBoardRow {
  return {
    credits: 0,
    population: 0,
    residentCount: 0,
    payrollPerDay: 0,
    culture: 50,
    ships: 0,
    facilities: 0,
    legacy: false,
    lastActiveMs: null,
    ...partial,
  };
}

function query(partial: Partial<ComparisonQuery> = {}): ComparisonQuery {
  return { ...OPEN_COMPARISON, ...partial };
}

function trade(partial: Partial<CorpTrade> & Pick<CorpTrade, "id">): CorpTrade {
  return {
    simTime: partial.id,
    iso: null,
    message: "",
    bodyId: null,
    commodity: null,
    tons: null,
    price: null,
    notional: null,
    fee: null,
    buyerId: null,
    sellerId: null,
    buyerName: null,
    sellerName: null,
    ...partial,
  };
}

test("roles mark legacy agencies, the controlled player, and unsupervised founded corporations", () => {
  assert.deepEqual(corpRoles(true, false), ["legacy"]);
  assert.deepEqual(corpRoles(true, true), ["legacy", "player"]);
  assert.deepEqual(corpRoles(false, true), ["player"]);
  assert.deepEqual(corpRoles(false, false), ["ai"]);
  assert.equal(roleLabel(["legacy", "player"]), "legacy · player");
});

test("history and trade payloads keep complete rows and reject a missing list", () => {
  const history = parseCorpHistory({
    points: [
      { simTime: 10, corpId: "corp_a", name: "Alpha", credits: 5, netWorth: 9, population: 2, ships: 1, facilities: 0, warehouses: 3 },
      { simTime: "nope", corpId: "corp_a", credits: 1, netWorth: 1 },
      { simTime: 11, credits: 1, netWorth: 1 },
      null,
      { simTime: 12, corpId: "corp_b", credits: 4, netWorth: 4, population: -3, warehouses: "x" },
    ],
  });
  assert.equal(history?.length, 2);
  assert.equal(history?.[0]?.warehouses, 3);
  assert.equal(history?.[1]?.population, 0);
  assert.equal(history?.[1]?.warehouses, 0);
  assert.equal(parseCorpHistory({}), null);
  assert.equal(parseCorpHistory(null), null);

  const trades = parseCorpTrades({
    trades: [
      { id: 7, simTime: 3, buyerId: "corp_a", sellerId: "corp_b", buyerName: "Alpha", sellerName: "Beta", notional: 80, tons: 2, price: 40, commodity: "water_ice" },
      { id: "bad", simTime: 3 },
      { simTime: 4, buyerId: "corp_a" },
    ],
  });
  assert.equal(trades?.length, 1);
  assert.equal(trades?.[0]?.buyerId, "corp_a");
  assert.equal(trades?.[0]?.notional, 80);
  assert.equal(parseCorpTrades({ trades: "nope" }), null);
  assert.equal(tradeNotional(trade({ id: 1, notional: 12 })), 12);
  assert.equal(tradeNotional(trade({ id: 1, tons: 2, price: 5 })), 10);
  assert.equal(tradeNotional(trade({ id: 1, notional: 0, tons: 2, price: 5 })), 10);
  assert.equal(tradeNotional(trade({ id: 1 })), 0);
});

test("detail and event payloads drop broken rows and still return the corporation", () => {
  const detail = parseCorpDetail({
    id: "corp_a",
    name: "Alpha",
    credits: 40,
    legacy: true,
    locations: [
      {
        key: "earth",
        kind: "body",
        bodyId: "earth",
        name: "Earth",
        facilities: [{ id: "fac_a" }],
        warehouses: [],
        ships: [],
        bays: [{ id: "bay_a" }],
        inventory: { water_ice: 2 },
      },
      { key: "broken", kind: "body", name: "Nope" },
      { key: "flight", kind: "in_transit", bodyId: null, name: "In transit", facilities: [], warehouses: [], ships: [{ id: "ship_a" }] },
    ],
  });
  assert.equal(detail?.id, "corp_a");
  assert.equal(detail?.legacy, true);
  assert.equal(detail?.locations.length, 2);
  assert.equal(detail?.locations[0]?.bays.length, 1);
  assert.equal(detail?.locations[0]?.inventory.water_ice, 2);
  assert.equal(detail?.locations[1]?.kind, "in_transit");
  assert.equal(detail?.locations[1]?.bodyId, null);
  assert.equal(detail?.residentCount, 0);
  assert.equal(detail?.payrollPerDay, 0);
  assert.equal(detail?.culture, 50);
  assert.equal(detail?.backstory, "");

  const settled = parseCorpDetail({
    id: "corp_terra",
    name: "Terra Directorate",
    credits: 5_000_000,
    population: 4314,
    residentCount: 4000,
    residents: [{ bodyId: "earth", count: 4000 }, { bodyId: "nope" }],
    payrollPerDay: 16072.2384,
    payrollPerPersonDay: 3.7256,
    culture: 68.4,
    payrollBodies: [{ bodyId: "earth", people: 4314, perDay: 16072.2384 }],
    locations: [],
  });
  assert.equal(settled?.residents.length, 1);
  assert.equal(settled?.residents[0]?.count, 4000);
  assert.equal(settled?.payrollPerDay, 16072.2384);
  assert.equal(settled?.culture, 68.4);
  assert.equal(settled?.payrollBodies[0]?.people, 4314);
  assert.equal(settled?.backstory, "");
  assert.equal(parseCorpDetail({ id: "corp_a", name: "Alpha", culture: 140, locations: [] })?.culture, 100);
  assert.equal(parseCorpDetail({ id: "corp_a", name: "Alpha", culture: -4, locations: [] })?.culture, 0);
  assert.equal(parseCorpDetail({ id: "corp_a", name: "Alpha", culture: "nope", locations: [] })?.culture, 50);

  const voiced = parseCorpDetail({
    id: "corp_terra",
    name: "Terra Directorate",
    backstory: "  Terra Directorate is the corporate receiver of Old Earth.  ",
    locations: [],
  });
  assert.equal(voiced?.backstory, "Terra Directorate is the corporate receiver of Old Earth.");
  assert.equal(parseCorpDetail({ id: "corp_a", name: "Alpha", backstory: 4, locations: [] })?.backstory, "");
  assert.equal(parseCorpDetail({ name: "Alpha", locations: [] }), null);
  assert.equal(parseCorpDetail({ id: "corp_a", name: "Alpha" }), null);

  const events = parseCorpEvents({
    events: [
      { id: 3, simTime: 9, iso: "2026-01-01T00:00:00.000Z", type: "trade", message: "Bought ice." },
      { id: 4, simTime: 10 },
      { simTime: 11, type: "launch" },
    ],
  });
  assert.equal(events?.length, 2);
  assert.equal(events?.[0]?.message, "Bought ice.");
  assert.equal(events?.[1]?.type, "event");
  assert.equal(parseCorpEvents({}), null);
});

test("comparison rows take the latest mark, count warehouses, and filter by name, id, and role", () => {
  const history = parseCorpHistory({
    points: [
      { simTime: 2, corpId: "corp_a", credits: 10, netWorth: 30 },
      { simTime: 1, corpId: "corp_a", credits: 10, netWorth: 15 },
      { simTime: 2, corpId: "corp_a", credits: 10, netWorth: 32 },
      { simTime: 4, corpId: "corp_b", credits: 80, netWorth: 80 },
    ],
  });
  assert.deepEqual(historySeries(history ?? [], "corp_a", "netWorth"), [
    { x: 1, y: 15 },
    { x: 2, y: 32 },
  ]);
  const rows = buildComparison({
    corps: [
      corp({ id: "corp_a", name: "Alpha Yard", credits: 50, population: 4, culture: 82, ships: 1, facilities: 2, legacy: true, lastActiveMs: 1_000, color: "#112233" }),
      corp({ id: "corp_b", name: "Beta Haul", credits: 80, population: 1, culture: 50, ships: 3, facilities: 0, lastActiveMs: 9_000 }),
      corp({ id: "corp_c", name: "Cinder", credits: 10, population: 0, culture: 28.4, ships: 0, facilities: 1, lastActiveMs: null }),
    ],
    history: history ?? [],
    warehouses: countOwned([{ ownerId: "corp_a" }, { ownerId: "corp_a" }, { ownerId: "" }, { ownerId: "corp_c" }]),
    controlId: "corp_b",
  });
  const alpha = rows.find((row) => row.id === "corp_a");
  const beta = rows.find((row) => row.id === "corp_b");
  const cinder = rows.find((row) => row.id === "corp_c");
  assert.equal(alpha?.netWorth, 32);
  assert.equal(alpha?.marked, true);
  assert.deepEqual(alpha?.spark, [15, 32]);
  assert.equal(alpha?.warehouses, 2);
  assert.equal(alpha?.culture, 82);
  assert.equal(beta?.culture, 50);
  assert.equal(cinder?.culture, 28.4);
  assert.deepEqual(alpha?.roles, ["legacy"]);
  assert.equal(beta?.you, true);
  assert.deepEqual(beta?.roles, ["player"]);
  assert.equal(beta?.marked, true);
  assert.equal(cinder?.marked, false);
  assert.equal(cinder?.netWorth, 10);
  assert.deepEqual(cinder?.roles, ["ai"]);
  assert.equal(cinder?.warehouses, 1);

  const byCredits = selectCorps(rows, query());
  assert.deepEqual(
    byCredits.map((row) => row.id),
    ["corp_b", "corp_a", "corp_c"],
  );
  const byName = selectCorps(rows, query({ sort: "name", direction: "asc" }));
  assert.deepEqual(
    byName.map((row) => row.name),
    ["Alpha Yard", "Beta Haul", "Cinder"],
  );
  assert.deepEqual(
    selectCorps(rows, query({ sort: "name", direction: "desc" })).map((row) => row.id),
    ["corp_c", "corp_b", "corp_a"],
  );
  assert.deepEqual(
    selectCorps(rows, query({ text: "yard" })).map((row) => row.id),
    ["corp_a"],
  );
  assert.deepEqual(
    selectCorps(rows, query({ text: "CORP_C" })).map((row) => row.id),
    ["corp_c"],
  );
  assert.deepEqual(
    selectCorps(rows, query({ role: "legacy" })).map((row) => row.id),
    ["corp_a"],
  );
  assert.deepEqual(
    selectCorps(rows, query({ role: "player", sort: "population", direction: "asc" })).map((row) => row.id),
    ["corp_b"],
  );
  assert.deepEqual(
    selectCorps(rows, query({ role: "ai" })).map((row) => row.id),
    ["corp_c"],
  );
  assert.deepEqual(
    selectCorps(rows, query({ text: "missing" })),
    [],
  );

  const quietLast = selectCorps(rows, query({ sort: "activity", direction: "desc" }));
  assert.equal(quietLast[quietLast.length - 1]?.id, "corp_c");
  const quietStillLast = selectCorps(rows, query({ sort: "activity", direction: "asc" }));
  assert.equal(quietStillLast[quietStillLast.length - 1]?.id, "corp_c");
  assert.equal(quietStillLast[0]?.id, "corp_a");

  const flipped = nextCorpSort(query(), "credits");
  assert.equal(flipped.direction, "asc");
  const named = nextCorpSort(query(), "name");
  assert.equal(named.sort, "name");
  assert.equal(named.direction, "asc");
  const worth = nextCorpSort(named, "netWorth");
  assert.equal(worth.sort, "netWorth");
  assert.equal(worth.direction, "desc");
  assert.deepEqual(
    selectCorps(rows, worth).map((row) => row.id),
    ["corp_b", "corp_a", "corp_c"],
  );
  const byCulture = nextCorpSort(query(), "culture");
  assert.equal(byCulture.sort, "culture");
  assert.equal(byCulture.direction, "desc");
  assert.deepEqual(
    selectCorps(rows, byCulture).map((row) => row.id),
    ["corp_a", "corp_b", "corp_c"],
  );
  assert.deepEqual(
    selectCorps(rows, query({ sort: "culture", direction: "asc" })).map((row) => row.id),
    ["corp_c", "corp_b", "corp_a"],
  );
});

test("culture formats as a 0–100 score and maps onto payroll scale and tone", () => {
  assert.equal(clampCulture(Number.NaN), 50);
  assert.equal(clampCulture(140), 100);
  assert.equal(clampCulture(-2), 0);
  assert.equal(formatCulture(50), "50");
  assert.equal(formatCulture(68.4), "68.4");
  assert.equal(formatCulture(68.44), "68.4");
  assert.equal(formatCulture(100), "100");
  assert.equal(formatCulture(0), "0");
  assert.equal(cultureTone(34.9), "low");
  assert.equal(cultureTone(35), "mid");
  assert.equal(cultureTone(74.9), "mid");
  assert.equal(cultureTone(75), "high");
  assert.equal(culturePayrollScale(100), 0.8);
  assert.equal(culturePayrollScale(50), 1);
  assert.equal(culturePayrollScale(0), 1.4);
  assert.equal(culturePayrollScale(75), 0.9);
  assert.equal(culturePayrollScale(25), 1.2);
  assert.equal(formatCulturePayroll(culturePayrollScale(50)), "1.00× payroll");
  assert.equal(formatCulturePayroll(culturePayrollScale(100)), "0.80× payroll");
  assert.equal(formatCulturePayroll(culturePayrollScale(0)), "1.40× payroll");
  assert.equal(formatCulturePayroll(culturePayrollScale(68.4)), "0.93× payroll");
});

test("trade share splits corp-to-corp prints and interactions keep each direction", () => {
  const trades = [
    trade({ id: 1, buyerId: "corp_a", sellerId: "corp_b", buyerName: "Alpha", sellerName: "Beta", notional: 100 }),
    trade({ id: 2, buyerId: "corp_a", sellerId: null, buyerName: "Alpha", sellerName: "Local Exchange", notional: 40 }),
    trade({ id: 3, buyerId: "corp_c", sellerId: "corp_a", buyerName: "Cinder", sellerName: "Alpha", tons: 2, price: 10 }),
    trade({ id: 4, buyerId: "corp_a", sellerId: "corp_a", notional: 8 }),
    trade({ id: 5, buyerId: null, sellerId: null, notional: 12 }),
    trade({ id: 6, buyerId: "corp_b", sellerId: "corp_a", notional: 0 }),
  ];
  const names = new Map([
    ["corp_a", "Alpha"],
    ["corp_b", "Beta"],
  ]);
  const report = tradeShares(trades, names);
  assert.equal(report.total, 180);
  assert.equal(report.unattributed, 12);
  const alpha = report.rows.find((row) => row.corpId === "corp_a");
  const beta = report.rows.find((row) => row.corpId === "corp_b");
  const cinder = report.rows.find((row) => row.corpId === "corp_c");
  assert.equal(alpha?.notional, 50 + 40 + 10 + 8);
  assert.equal(alpha?.count, 4);
  assert.equal(beta?.notional, 50);
  assert.equal(beta?.count, 1);
  assert.equal(cinder?.notional, 10);
  assert.equal(cinder?.name, "Cinder");
  assert.equal(formatShare(alpha?.share ?? 0), "60.0%");
  assert.equal(formatAxisCredits(5_324_880), "5.3M");
  assert.equal(formatAxisCredits(12_000_000), "12M");
  assert.equal(formatAxisCredits(2_135_400), "2.1M");
  assert.equal(formatAxisCredits(12_400), "12.4k");
  assert.equal(formatAxisCredits(284), "284");
  assert.equal(formatAxisCredits(0), "0");
  assert.equal(formatAxisCredits(-2_500_000), "-2.5M");
  const attributed = report.rows.reduce((sum, row) => sum + row.notional, 0) + report.unattributed;
  assert.equal(attributed, report.total);

  const pairs = corpInteractions(trades, names);
  assert.equal(pairs.length, 2);
  assert.equal(pairs[0]?.leftId, "corp_a");
  assert.equal(pairs[0]?.rightId, "corp_b");
  assert.equal(pairs[0]?.notional, 100);
  assert.equal(pairs[0]?.count, 1);
  assert.equal(pairs[0]?.leftBought, 100);
  assert.equal(pairs[0]?.rightBought, 0);
  assert.equal(pairs[1]?.leftId, "corp_a");
  assert.equal(pairs[1]?.rightId, "corp_c");
  assert.equal(pairs[1]?.notional, 20);
  assert.equal(pairs[1]?.rightBought, 20);
  assert.equal(pairs[1]?.leftBought, 0);
});

test("asset distribution counts facilities, warehouses, and ships by body", () => {
  const holdings = assetsByBody({
    facilities: [
      { ownerId: "corp_a", bodyId: "earth" },
      { ownerId: "corp_a", bodyId: "earth" },
      { ownerId: "corp_a", bodyId: "mars" },
      { ownerId: "corp_b", bodyId: "earth" },
    ],
    warehouses: [
      { ownerId: "corp_a", bodyId: "earth" },
      { ownerId: "corp_b", bodyId: "mars" },
    ],
    ships: [
      { ownerId: "corp_a", bodyId: "moon", state: "orbiting" },
      { ownerId: "corp_a", bodyId: "earth", state: "in_transit" },
      { ownerId: "corp_b", bodyId: "earth", state: "orbiting" },
    ],
    nameOf: (id) => (id === "in_transit" ? "In transit" : id),
    corpIds: new Set(["corp_a"]),
  });
  assert.deepEqual(
    holdings.map((row) => [row.bodyId, row.facilities, row.warehouses, row.ships, row.total]),
    [
      ["earth", 2, 1, 0, 3],
      ["in_transit", 0, 0, 1, 1],
      ["mars", 1, 0, 0, 1],
      ["moon", 0, 0, 1, 1],
    ],
  );
  const everyone = assetsByBody({
    facilities: [{ ownerId: "corp_b", bodyId: "mars" }],
    warehouses: [],
    ships: [],
    nameOf: (id) => id.toUpperCase(),
  });
  assert.equal(everyone[0]?.name, "MARS");
  assert.deepEqual(
    assetsByBody({
      facilities: [{ ownerId: "corp_a", bodyId: "earth" }],
      warehouses: [],
      ships: [],
      nameOf: (id) => id,
      corpIds: new Set(),
    }),
    [],
  );

  const fromDetail = assetsFromLocations([
    { kind: "body", bodyId: "earth", name: "Earth", facilities: [{}, {}], warehouses: [{}], ships: [] },
    { kind: "in_transit", bodyId: null, name: "In transit", facilities: [], warehouses: [], ships: [{}, {}] },
    { kind: "body", bodyId: "mars", name: "Mars", facilities: [], warehouses: [], ships: [] },
  ]);
  assert.deepEqual(
    fromDetail.map((row) => [row.bodyId, row.name, row.total]),
    [
      ["earth", "Earth", 3],
      ["in_transit", "In transit", 2],
    ],
  );
});
