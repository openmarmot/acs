import assert from "node:assert/strict";
import { test } from "node:test";
import { BODIES, DEFAULT_EPOCH_S, semiMajorAxisAu, sunDistanceAu } from "@acs/astro";
import {
  BODY_GROUPS,
  BODY_SORTS,
  OPEN_BODY_FILTER,
  assembleBodyCards,
  assembleRows,
  bodyGroup,
  childrenContext,
  depositLine,
  exchangeLine,
  facilityLine,
  formatSunDistance,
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
    description: null,
    grokipediaUrl: null,
    sunDistanceAu: null,
    semiMajorAxisAu: null,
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
  assert.equal(seen.size, 36);
  assert.equal(BODIES.length, 36);
  for (const body of BODIES) {
    assert.equal(bodyGroup(body.id), seen.get(body.id));
    assert.equal(seen.has(body.id), true);
  }
  assert.equal(bodyGroup("pluto"), "kuiper");
  assert.equal(bodyGroup("eris"), "kuiper");
  assert.equal(bodyGroup("ceres"), "belt");
  assert.equal(bodyGroup("moon"), "inner");
  assert.equal(bodyGroup("didymos"), "nea");
  assert.equal(bodyGroup("dimorphos"), "nea");
  assert.throws(() => bodyGroup("nibiru"), /No solar-system group/);
});

test("rows order sun-parented bodies by distance and keep moons beside their parent", () => {
  const cards = assembleBodyCards({ bodies: null, markets: null, snapshot: null });
  assert.equal(cards.length, 36);
  const rows = assembleRows(cards, OPEN_BODY_FILTER);
  assert.deepEqual(
    rows.map((row) => row.head.id),
    [
      "sun", "mercury", "venus", "earth", "bennu", "eros", "mars", "didymos", "vesta", "ceres", "pallas", "psyche",
      "jupiter", "hektor", "saturn", "chariklo", "uranus", "neptune", "pluto", "eris",
    ],
  );
  const byKey = new Map(rows.map((row) => [row.key, row]));
  const children = (headId: string) => byKey.get(headId)?.children.map((card) => card.id);
  assert.deepEqual(children("earth"), ["moon", "earth_l5"]);
  assert.deepEqual(children("mars"), ["phobos", "deimos"]);
  assert.deepEqual(children("didymos"), ["dimorphos"]);
  assert.deepEqual(children("jupiter"), ["io", "europa", "ganymede", "callisto"]);
  assert.deepEqual(children("saturn"), ["enceladus", "rhea", "titan", "iapetus"]);
  assert.deepEqual(children("uranus"), ["titania", "oberon"]);
  assert.deepEqual(children("neptune"), ["triton"]);
  assert.deepEqual(children("sun"), []);
  assert.deepEqual(children("pluto"), []);
  // 20 heads + 16 children = 36 cards.
  assert.equal(rows.reduce((sum, row) => sum + (row.headVisible ? 1 : 0) + row.children.length, 0), 36);
});

test("filtered-out heads leave their moons visible beside the parent's slot", () => {
  const cards = assembleBodyCards({ bodies: null, markets: null, snapshot: null });
  const rows = assembleRows(cards, filter({ kind: "moon" }));
  assert.deepEqual(
    rows.map((row) => row.key),
    ["earth", "mars", "didymos", "jupiter", "saturn", "uranus", "neptune"],
  );
  for (const row of rows) assert.equal(row.headVisible, false);
  const byKey = new Map(rows.map((row) => [row.key, row]));
  assert.deepEqual(byKey.get("earth")?.children.map((card) => card.id), ["moon"]);
  assert.deepEqual(byKey.get("mars")?.children.map((card) => card.id), ["phobos", "deimos"]);
  assert.deepEqual(byKey.get("didymos")?.children.map((card) => card.id), ["dimorphos"]);
  assert.deepEqual(byKey.get("jupiter")?.children.map((card) => card.id), ["io", "europa", "ganymede", "callisto"]);
  assert.deepEqual(byKey.get("saturn")?.children.map((card) => card.id), ["enceladus", "rhea", "titan", "iapetus"]);
  assert.deepEqual(byKey.get("uranus")?.children.map((card) => card.id), ["titania", "oberon"]);
  assert.deepEqual(byKey.get("neptune")?.children.map((card) => card.id), ["triton"]);
});

test("children context line names the parent's moons and stations", () => {
  const cards = assembleBodyCards({ bodies: null, markets: null, snapshot: null });
  const moon = cards.find((card) => card.id === "moon")!;
  const l5 = cards.find((card) => card.id === "earth_l5")!;
  const phobos = cards.find((card) => card.id === "phobos")!;
  assert.equal(childrenContext([moon], "earth"), "Moons of Earth");
  assert.equal(childrenContext([l5], "earth"), "Stations of Earth");
  assert.equal(childrenContext([moon, l5], "earth"), "Bodies orbiting Earth");
  assert.equal(childrenContext([phobos], "mars"), "Moons of Mars");
  assert.equal(childrenContext([phobos], null), "Moons of the Sun");
});

test("Sort dropdown reorders rows, keeping moons beside their parent", () => {
  const cards = assembleBodyCards({ bodies: null, markets: null, snapshot: null });
  const rows = assembleRows(cards, filter({ sort: "name" }));
  assert.deepEqual(
    rows.map((row) => row.head.id),
    ["bennu", "ceres", "chariklo", "didymos", "earth", "eris", "eros", "hektor", "jupiter", "mars", "mercury", "neptune", "pallas", "pluto", "psyche", "saturn", "sun", "uranus", "venus", "vesta"],
  );
  // Earth and Jupiter rows keep their moons beside the parent.
  const byKey = new Map(rows.map((row) => [row.key, row]));
  assert.deepEqual(byKey.get("earth")?.children.map((card) => card.id), ["moon", "earth_l5"]);
  assert.deepEqual(byKey.get("jupiter")?.children.map((card) => card.id), ["io", "europa", "ganymede", "callisto"]);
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
  assert.deepEqual(ids(selectBodyCards(cards, filter({ kind: "asteroid" }))), ["bennu", "eros", "didymos", "vesta", "pallas", "psyche", "hektor", "chariklo"]);
  assert.deepEqual(ids(selectBodyCards(cards, filter({ kind: "station" }))), ["earth_l5"]);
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
  assert.equal(selectBodyCards(cards, filter({ exchangeOnly: true })).length, 36);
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
  assert.equal(cards.length, 36);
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
  assert.equal(
    exchangeLine({ ...earth, exchangeActive: false }, (value) => value.toFixed(0)),
    "Exchange inactive, no sites in use · purse 8400",
  );
  assert.equal(
    exchangeLine({ ...earth, exchangeEvent: { commodity: "luxury_goods", kind: "shortage" } }, (value) => value.toFixed(0)),
    "Exchange open · purse 8400 · luxury goods shortage",
  );
  assert.equal(exchangeLine(sun, String), "No local exchange");
  assert.equal(placeLine("moon", "jupiter"), "Moon of Jupiter");
  assert.equal(placeLine("station", "earth"), "Station of Earth");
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
        sunDistanceAu: 0.983,
        semiMajorAxisAu: 1,
        deposits: { metal_ore: 0.55, water_ice: 0 },
        facilitySites: { cap: 16, occupied: 3 },
      },
      { id: "mars", name: "Mars", sunDistanceAu: "1.5", semiMajorAxisAu: Number.NaN },
    ],
  });
  assert.equal(bodies?.length, 2);
  assert.equal(bodies?.[0]?.siteOccupied, 3);
  assert.equal(bodies?.[0]?.sunDistanceAu, 0.983);
  assert.equal(bodies?.[0]?.semiMajorAxisAu, 1);
  assert.equal(bodies?.[0]?.description, null);
  assert.equal(bodies?.[1]?.sunDistanceAu, null);
  assert.equal(bodies?.[1]?.description, null);
  assert.equal(bodies?.[1]?.semiMajorAxisAu, null);
  assert.deepEqual(bodies?.[0]?.deposits, { metal_ore: 0.55 });
  const markets = parseMarketsPayload({
    markets: [{ bodyId: "earth", localExchange: { active: true, purse: 12 } }, { name: "missing id" }],
  });
  assert.deepEqual(markets, [{ bodyId: "earth", active: true, purse: 12, demandEvent: null }]);
  const snapshot = parseSnapshotPayload({
    ships: [{ bodyId: "io", state: "orbiting" }, { state: "orbiting" }],
    facilities: [{ bodyId: "io" }, { name: "orphan" }],
  });
  assert.deepEqual(snapshot, {
    ships: [{ bodyId: "io", state: "orbiting" }],
    facilities: [{ bodyId: "io" }],
  });
});

test("AU lines keep a single value when live and average match, and show both when they do not", () => {
  assert.equal(formatSunDistance(1, 1), "1.00 AU");
  assert.equal(formatSunDistance(1.001, 1.004), "1.00 AU");
  assert.equal(formatSunDistance(0.983, 1), "0.98 AU");
  assert.equal(formatSunDistance(1.44, 1.5234), "1.44 AU (1.52 AU avg)");
  assert.equal(formatSunDistance(1.429, 1.524), "1.43 AU (1.52 AU avg)");
  assert.equal(formatSunDistance(5.203, 5.202), "5.20 AU");
  assert.equal(formatSunDistance(0, 0), null);
  assert.equal(formatSunDistance(0.001, 0), null);
  assert.equal(formatSunDistance(Number.NaN, 1), null);

  const t = DEFAULT_EPOCH_S;
  assert.equal(formatSunDistance(sunDistanceAu("sun", t), semiMajorAxisAu("sun", t)), null);

  for (const id of ["venus", "earth"]) {
    const line = formatSunDistance(sunDistanceAu(id, t), semiMajorAxisAu(id, t));
    assert.equal(line, `${sunDistanceAu(id, t).toFixed(2)} AU`);
    assert.equal(line?.includes("avg"), false);
  }

  for (const id of ["mercury", "mars", "ceres", "pallas", "psyche", "pluto"]) {
    const live = sunDistanceAu(id, t);
    const mean = semiMajorAxisAu(id, t);
    assert.equal(formatSunDistance(live, mean), `${live.toFixed(2)} AU (${mean.toFixed(2)} AU avg)`);
  }

  const moonLine = formatSunDistance(sunDistanceAu("moon", t), semiMajorAxisAu("moon", t));
  assert.equal(semiMajorAxisAu("moon", t).toFixed(2), semiMajorAxisAu("earth", t).toFixed(2));
  assert.ok(Math.abs(sunDistanceAu("moon", t) - sunDistanceAu("earth", t)) < 0.01);
  assert.equal(moonLine, `${sunDistanceAu("moon", t).toFixed(2)} AU`);

  const phobosLine = formatSunDistance(sunDistanceAu("phobos", t), semiMajorAxisAu("phobos", t));
  assert.equal(semiMajorAxisAu("phobos", t).toFixed(2), semiMajorAxisAu("mars", t).toFixed(2));
  assert.equal(
    phobosLine,
    `${sunDistanceAu("phobos", t).toFixed(2)} AU (${semiMajorAxisAu("phobos", t).toFixed(2)} AU avg)`,
  );
});

test("Distance from Sun sort places nearer bodies first", () => {
  assert.equal(
    BODY_SORTS.some((sort) => sort.id === "distance" && sort.label === "Distance from Sun"),
    true,
  );
  const cards = assembleBodyCards({
    bodies: [
      live({ id: "sun", name: "Sun", kind: "star", parentId: null, sunDistanceAu: 0, semiMajorAxisAu: 0 }),
      live({ id: "mercury", name: "Mercury", sunDistanceAu: 0.387, semiMajorAxisAu: 0.387 }),
      live({ id: "venus", name: "Venus", sunDistanceAu: 0.72, semiMajorAxisAu: 0.723 }),
      live({ id: "earth", name: "Earth", sunDistanceAu: 1.016, semiMajorAxisAu: 1 }),
      live({ id: "moon", name: "Moon", kind: "moon", parentId: "earth", sunDistanceAu: 1.017, semiMajorAxisAu: 1 }),
      live({ id: "ceres", name: "Ceres", kind: "dwarf", sunDistanceAu: 2.55, semiMajorAxisAu: 2.766 }),
      live({ id: "pluto", name: "Pluto", kind: "dwarf", sunDistanceAu: 34.2, semiMajorAxisAu: 39.482 }),
    ],
    markets: null,
    snapshot: null,
  });
  const order = selectBodyCards(cards, filter({ sort: "distance" })).map((card) => card.id);
  const at = (id: string) => order.indexOf(id);
  assert.ok(at("sun") < at("mercury"));
  assert.ok(at("mercury") < at("venus"));
  assert.ok(at("venus") < at("earth"));
  assert.ok(at("earth") < at("moon"));
  assert.ok(at("moon") < at("ceres"));
  assert.ok(at("ceres") < at("pluto"));
  assert.ok(at("pluto") < at("jupiter"));
  const tied = selectBodyCards(
    assembleBodyCards({
      bodies: [
        live({ id: "venus", sunDistanceAu: 1, semiMajorAxisAu: 0.723 }),
        live({ id: "earth", sunDistanceAu: 1, semiMajorAxisAu: 1 }),
      ],
      markets: null,
      snapshot: null,
    }),
    filter({ sort: "distance", group: "inner" }),
  ).map((card) => card.id);
  assert.ok(tied.indexOf("venus") < tied.indexOf("earth"));
});

function sentenceCount(text: string): number {
  return text.split(/[.!?](?=\s|$)/).filter((part) => part.trim() !== "").length;
}

test("every body card carries a concise description, with the catalog filling a blank payload", () => {
  const cards = assembleBodyCards({ bodies: null, markets: null, snapshot: null });
  assert.equal(cards.length, BODIES.length);
  const seen = new Set<string>();
  for (const body of BODIES) {
    const card = cards.find((row) => row.id === body.id);
    assert.ok(card, body.id);
    assert.equal(card.description, body.description);
    assert.equal(card.grokipediaUrl, body.grokipediaUrl);
    assert.match(card.grokipediaUrl, /^https:\/\/grokipedia\.com\/page\/[A-Za-z0-9_()]+$/);
    assert.equal(seen.has(card.description), false, body.id);
    seen.add(card.description);
    assert.ok(card.description.length >= 80 && card.description.length <= 320, `${body.id} ${card.description.length}`);
    const sentences = sentenceCount(card.description);
    assert.ok(sentences >= 1 && sentences <= 2, body.id);
  }
  const custom = "A custom note from the bodies payload, still one sentence.";
  const overridden = assembleBodyCards({
    bodies: [live({ id: "europa", description: `  ${custom}  ` })],
    markets: null,
    snapshot: null,
  });
  assert.equal(overridden.find((card) => card.id === "europa")?.description, custom);
  assert.equal(
    overridden.find((card) => card.id === "io")?.description,
    BODIES.find((body) => body.id === "io")?.description,
  );
  const parsed = parseBodiesPayload([
    { id: "titan", description: "  Thick air and methane seas.  " },
    { id: "rhea", description: "   " },
    { id: "dione", description: 12 },
  ]);
  assert.equal(parsed?.[0]?.description, "Thick air and methane seas.");
  assert.equal(parsed?.[1]?.description, null);
  assert.equal(parsed?.[2]?.description, null);
  const linked = parseBodiesPayload([
    { id: "mars", grokipediaUrl: "  https://grokipedia.com/page/Mars  " },
    { id: "venus", grokipediaUrl: "https://example.com/Venus" },
    { id: "earth", grokipediaUrl: "https://grokipedia.com/page/Earth extra" },
  ]);
  assert.equal(linked?.[0]?.grokipediaUrl, "https://grokipedia.com/page/Mars");
  assert.equal(linked?.[1]?.grokipediaUrl, null);
  assert.equal(linked?.[2]?.grokipediaUrl, null);
  const fromCatalog = assembleBodyCards({
    bodies: linked?.filter((row) => row.id === "venus") ?? [],
    markets: null,
    snapshot: null,
  });
  assert.equal(
    fromCatalog.find((card) => card.id === "venus")?.grokipediaUrl,
    BODIES.find((body) => body.id === "venus")?.grokipediaUrl,
  );
  const fallback = assembleBodyCards({
    bodies: parsed?.filter((row) => row.id === "rhea") ?? [],
    markets: null,
    snapshot: null,
  });
  assert.equal(fallback.find((card) => card.id === "rhea")?.description, BODIES.find((body) => body.id === "rhea")?.description);
});

test("preview spin keeps retrograde bodies turning the other way and gas giants faster", () => {
  assert.equal(previewSpinRadians("earth", 0), 0);
  const at = 2500;
  assert.ok(previewSpinRadians("earth", at) > 0);
  assert.ok(previewSpinRadians("venus", at) < 0);
  assert.ok(previewSpinRadians("uranus", at) < 0);
  assert.ok(Math.abs(previewSpinRadians("jupiter", at)) > Math.abs(previewSpinRadians("venus", at)));
});
