import assert from "node:assert/strict";
import { test } from "node:test";
import { BODIES } from "@acs/astro";
import {
  BODY_GROUPS,
  OPEN_BODY_FILTER,
  assembleBodyCards,
  bodyGroup,
  depositLine,
  exchangeLine,
  facilityLine,
  groupSelected,
  parseBodiesPayload,
  parseMarketsPayload,
  parseSnapshotPayload,
  placeLine,
  previewSpinRadians,
  selectBodyCards,
  shipLine,
  siteLine,
  type BodyCard,
  type BodyFilter,
  type LiveBody,
  type MarketBrief,
  type SnapshotCounts,
} from "../src/solarSystem.ts";

function filter(partial: Partial<BodyFilter> = {}): BodyFilter {
  return { ...OPEN_BODY_FILTER, ...partial };
}

function live(partial: Partial<LiveBody> & { id: string }): LiveBody {
  return {
    name: partial.id,
    kind: "planet",
    parentId: "sun",
    radiusKm: 100,
    deposits: {},
    siteCap: 0,
    siteOccupied: 0,
    ...partial,
  };
}

test("every catalog body is in exactly one scan group", () => {
  const seen = new Map<string, string>();
  for (const group of BODY_GROUPS) {
    for (const id of group.ids) {
      assert.equal(seen.has(id), false, id);
      seen.set(id, group.id);
    }
  }
  assert.equal(seen.size, 28);
  assert.equal(BODIES.length, 28);
  for (const body of BODIES) {
    assert.equal(bodyGroup(body.id), seen.get(body.id));
    assert.equal(seen.has(body.id), true);
  }
  assert.equal(bodyGroup("pluto"), "outer");
  assert.equal(bodyGroup("ceres"), "belt");
  assert.equal(bodyGroup("moon"), "inner");
  assert.throws(() => bodyGroup("nibiru"), /No solar-system group/);
});

test("catalog order keeps each planet with its moons", () => {
  const cards = assembleBodyCards({ bodies: null, markets: null, snapshot: null });
  assert.equal(cards.length, 28);
  const inner = groupSelected(selectBodyCards(cards, filter({ group: "inner" })));
  assert.deepEqual(
    inner[0]?.cards.map((card) => card.id),
    ["sun", "mercury", "venus", "earth", "moon", "mars", "phobos", "deimos"],
  );
  const outer = groupSelected(selectBodyCards(cards, filter({ group: "outer" })))[0]?.cards.map((card) => card.id);
  assert.deepEqual(outer?.slice(0, 5), ["jupiter", "io", "europa", "ganymede", "callisto"]);
  assert.equal(outer?.at(-1), "pluto");
});

test("search, kind, group, and exchange filters narrow the grid", () => {
  const cards = assembleBodyCards({
    bodies: [
      live({ id: "earth", name: "Earth", kind: "planet", deposits: { water_ice: 0.15, metal_ore: 0.55 }, siteCap: 16, siteOccupied: 4 }),
      live({ id: "europa", name: "Europa", kind: "moon", parentId: "jupiter", deposits: { water_ice: 0.9 }, siteCap: 6, siteOccupied: 1 }),
      live({ id: "vesta", name: "Vesta", kind: "asteroid", deposits: { metal_ore: 0.85 }, siteCap: 4, siteOccupied: 0 }),
      live({ id: "jupiter", name: "Jupiter", kind: "planet", siteCap: 0 }),
    ],
    markets: [
      { bodyId: "earth", active: true, purse: 1200 },
      { bodyId: "europa", active: false, purse: 40 },
      { bodyId: "vesta", active: true, purse: 10 },
    ],
    snapshot: { ships: [], facilities: [] },
  });
  const ids = (rows: BodyCard[]) => rows.map((card) => card.id);
  assert.deepEqual(ids(selectBodyCards(cards, filter({ search: "eur" }))), ["europa"]);
  assert.deepEqual(ids(selectBodyCards(cards, filter({ search: "jupiter" }))).sort(), ["callisto", "europa", "ganymede", "io", "jupiter"]);
  assert.ok(ids(selectBodyCards(cards, filter({ search: "ice" }))).includes("earth"));
  assert.ok(ids(selectBodyCards(cards, filter({ search: "ice" }))).includes("europa"));
  assert.equal(ids(selectBodyCards(cards, filter({ search: "ice" }))).includes("vesta"), false);
  assert.deepEqual(ids(selectBodyCards(cards, filter({ kind: "asteroid" }))), ["vesta", "pallas", "psyche"]);
  assert.deepEqual(ids(selectBodyCards(cards, filter({ group: "belt" }))), ["ceres", "vesta", "pallas", "psyche"]);
  const exchanges = ids(selectBodyCards(cards, filter({ exchangeOnly: true })));
  assert.equal(exchanges.includes("earth"), true);
  assert.equal(exchanges.includes("vesta"), true);
  assert.equal(exchanges.includes("europa"), false);
  assert.equal(exchanges.includes("jupiter"), false);
  assert.equal(selectBodyCards(cards, filter({ search: "no-such-body" })).length, 0);
});

test("exchange filter stays open until the market list has loaded", () => {
  const cards = assembleBodyCards({ bodies: null, markets: null, snapshot: null });
  assert.equal(selectBodyCards(cards, filter({ exchangeOnly: true })).length, 28);
});

test("stats count deposits, sites, facilities, orbiting ships, and purses", () => {
  const bodies: LiveBody[] = [
    live({
      id: "earth",
      name: "Earth",
      kind: "planet",
      radiusKm: 6371,
      deposits: { water_ice: 0.15, metal_ore: 0.55, rare_minerals: 0 },
      siteCap: 16,
      siteOccupied: 6,
    }),
    live({ id: "mars", name: "Mars", kind: "planet", radiusKm: 3389.5, deposits: { water_ice: 0.55 }, siteCap: 12, siteOccupied: 2 }),
    live({ id: "sun", name: "Sun", kind: "star", parentId: null, radiusKm: 695700 }),
  ];
  const markets: MarketBrief[] = [
    { bodyId: "earth", active: true, purse: 8400.4 },
    { bodyId: "mars", active: true, purse: 100 },
  ];
  const snapshot: SnapshotCounts = {
    ships: [
      { bodyId: "earth", state: "orbiting" },
      { bodyId: "earth", state: "orbiting" },
      { bodyId: "earth", state: "in_transit" },
      { bodyId: "mars", state: "departing" },
      { bodyId: "mars", state: "orbiting" },
    ],
    facilities: [
      { bodyId: "earth" },
      { bodyId: "earth" },
      { bodyId: "earth" },
      { bodyId: "mars" },
    ],
  };
  const cards = assembleBodyCards({ bodies, markets, snapshot });
  assert.equal(cards.length, 28);
  assert.equal(cards.some((card) => card.id === "nibiru"), false);
  const earth = cards.find((card) => card.id === "earth");
  const mars = cards.find((card) => card.id === "mars");
  const sun = cards.find((card) => card.id === "sun");
  assert.ok(earth && mars && sun);
  assert.deepEqual(
    earth.deposits.map((row) => row.commodity),
    ["metal_ore", "water_ice"],
  );
  assert.equal(earth.siteOccupied, 6);
  assert.equal(earth.siteCap, 16);
  assert.equal(earth.facilityCount, 3);
  assert.equal(earth.orbitingShips, 2);
  assert.equal(earth.exchangeActive, true);
  assert.equal(earth.exchangePurse, 8400.4);
  assert.equal(mars.orbitingShips, 1);
  assert.equal(mars.facilityCount, 1);
  assert.equal(sun.exchangePurse, null);
  assert.equal(sun.facilityCount, 0);
  assert.equal(depositLine(earth.deposits, true), "metal ore 0.55, water ice 0.15");
  assert.equal(depositLine([], true), "No surface deposits");
  assert.equal(depositLine([], false), "Deposits …");
  assert.equal(siteLine(6, 16, true), "Sites 6/16");
  assert.equal(siteLine(0, 0, true), "No facility sites");
  assert.equal(facilityLine(1, true), "1 facility");
  assert.equal(facilityLine(3, true), "3 facilities");
  assert.equal(shipLine(0, true), "No ships orbiting");
  assert.equal(shipLine(2, true), "2 ships orbiting");
  assert.equal(exchangeLine(earth, (value) => value.toFixed(0)), "Exchange open · purse 8400");
  assert.equal(exchangeLine(sun, String), "No local exchange");
  assert.equal(placeLine("moon", "jupiter"), "Moon of Jupiter");
  assert.equal(placeLine("planet", "sun"), "Planet");

  const byRadius = selectBodyCards(cards, filter({ sort: "radius", group: "inner" })).map((card) => card.id);
  assert.equal(byRadius[0], "sun");
  assert.ok(byRadius.indexOf("earth") < byRadius.indexOf("mars"));
  const byShips = selectBodyCards(cards, filter({ sort: "ships" }));
  assert.equal(byShips[0]?.id, "earth");
  assert.equal(byShips[1]?.id, "mars");
  const byPurse = selectBodyCards(cards, filter({ sort: "purse" }));
  assert.equal(byPurse[0]?.id, "earth");
  assert.equal(byPurse[1]?.id, "mars");
  assert.equal(byPurse.at(-1)?.exchangePurse ?? null, null);
});

test("payload parsers accept the live endpoints and skip broken rows", () => {
  assert.equal(parseBodiesPayload(null), null);
  assert.equal(parseMarketsPayload({ fee: 0.01 }), null);
  assert.equal(parseSnapshotPayload({ ships: [] }), null);
  const bodies = parseBodiesPayload({
    bodies: [
      { id: "", name: "Nope" },
      {
        id: "earth",
        name: "Earth",
        kind: "planet",
        parentId: "sun",
        radiusKm: 6371,
        deposits: { metal_ore: 0.55, water_ice: 0 },
        facilitySites: { cap: 16, occupied: 3 },
      },
    ],
  });
  assert.equal(bodies?.length, 1);
  assert.equal(bodies?.[0]?.siteOccupied, 3);
  assert.deepEqual(bodies?.[0]?.deposits, { metal_ore: 0.55 });
  const markets = parseMarketsPayload({
    markets: [{ bodyId: "earth", localExchange: { active: true, purse: 12 } }, { name: "missing id" }],
  });
  assert.deepEqual(markets, [{ bodyId: "earth", active: true, purse: 12 }]);
  const snapshot = parseSnapshotPayload({
    ships: [{ bodyId: "io", state: "orbiting" }, { state: "orbiting" }],
    facilities: [{ bodyId: "io" }, { name: "orphan" }],
  });
  assert.deepEqual(snapshot, {
    ships: [{ bodyId: "io", state: "orbiting" }],
    facilities: [{ bodyId: "io" }],
  });
});

test("preview spin keeps retrograde bodies turning the other way and gas giants faster", () => {
  assert.equal(previewSpinRadians("earth", 0), 0);
  const at = 2500;
  assert.ok(previewSpinRadians("earth", at) > 0);
  assert.ok(previewSpinRadians("venus", at) < 0);
  assert.ok(previewSpinRadians("uranus", at) < 0);
  assert.ok(Math.abs(previewSpinRadians("jupiter", at)) > Math.abs(previewSpinRadians("venus", at)));
});
