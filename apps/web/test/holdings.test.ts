import assert from "node:assert/strict";
import { test } from "node:test";
import {
  TokenRejected,
  buyAsset,
  buyPreview,
  buyResultNote,
  cancelConstructNote,
  cancelConstruction,
  constructionGate,
  constructionNameError,
  shipBuildCharge,
  shipCostLine,
  endLease,
  endLeaseNote,
  listOwnedAsset,
  listWarehouseSpace,
  materialLines,
  parseAssetListings,
  parseBriefing,
  parseCancelConstruct,
  parseRecipes,
  parseSpaceBook,
  parseSpaceListing,
  placeSpaceBid,
  seizeLease,
  seizeLeaseNote,
  startConstruction,
  takeLease,
  type AssetListing,
  type RecipeView,
  type SiteView,
} from "../src/control.ts";

const hauler: AssetListing = {
  assetType: "ship",
  assetId: "ship_surplus",
  name: "Surplus Hauler",
  kind: "hauler",
  price: 35000,
  ownerCorpId: "corp_terra",
  feeRate: 0.01,
  buyerPays: 35350,
  conveys: {
    tankTons: 160,
    cargo: { propellant: 0, water_ice: 2 },
    fuelCapacity: 160,
    cargoCapacity: 50,
    dryMassTons: 40,
    ispS: 900,
  },
};

const mine: RecipeView = {
  id: "mine_water",
  kind: "facility",
  days: 4,
  credits: 8000,
  materials: [
    { commodity: "machinery_parts", tons: 4 },
    { commodity: "refined_metals", tons: 8 },
  ],
  requiresDeposit: "water_ice",
  requiresShipyard: false,
};

const yard: RecipeView = {
  id: "hauler",
  kind: "ship",
  days: 5,
  credits: 20000,
  materials: [{ commodity: "refined_metals", tons: 25 }],
  requiresDeposit: null,
  requiresShipyard: true,
};

const shed: RecipeView = {
  id: "warehouse_small",
  kind: "warehouse",
  days: 3,
  credits: 6000,
  materials: [{ commodity: "refined_metals", tons: 12 }],
  requiresDeposit: null,
  requiresShipyard: false,
};

const earth: SiteView = {
  bodyId: "earth",
  freeStorageTons: 4000,
  stock: [{ commodity: "refined_metals", tons: 350, reservedTons: 20, reservations: [] }],
  leases: [],
  warehousesOwned: [],
};

test("a ship listing shows the ask, the buyer fee, and what conveys with the hull", () => {
  const text = buyPreview(hauler);
  assert.match(text, /Ask 35,000 cr/);
  assert.match(text, /Buyer fee 1% \(350 cr\)/);
  assert.match(text, /Buyer pays 35,350 cr/);
  assert.match(text, /Seller receives 35,000 cr/);
  assert.match(text, /160 t propellant in the tank/);
  assert.match(text, /cargo 2 t water ice/);
  assert.match(text, /Tank capacity 160 t/);
  assert.match(text, /Hold capacity 50 t/);
  assert.doesNotMatch(text, /The ship transferred/);
});

test("a facility listing has no conveyance, and a missing fee is not invented", () => {
  const facility: AssetListing = { ...hauler, assetType: "facility", kind: "mine_rare", conveys: null, feeRate: null, buyerPays: null };
  const text = buyPreview(facility);
  assert.match(text, /did not include a buyer fee/);
  assert.doesNotMatch(text, /conveys/);
  assert.doesNotMatch(text, /1%/);
});

test("the sale line uses the response, including a transferred hull", () => {
  const note = buyResultNote({
    price: 35000,
    fee: 350,
    feeRate: 0.01,
    buyerPaid: 35350,
    sellerReceived: 35000,
    conveyed: { tankTons: 160, cargo: {}, fuelCapacity: 160, cargoCapacity: 50, dryMassTons: 40, ispS: 900 },
  });
  assert.match(note, /Bought for 35,000 cr/);
  assert.match(note, /Fee 350 cr \(1%\)/);
  assert.match(note, /Buyer paid 35,350 cr/);
  assert.match(note, /Seller received 35,000 cr/);
  assert.match(note, /The ship transferred with 160 t propellant in the tank and cargo no dry cargo/);
});

test("materials name what is on site and what is reserved", () => {
  const lines = materialLines(shed, earth, "Earth");
  assert.match(lines[0] ?? "", /refined metals: needs 12 t/);
  assert.match(lines[0] ?? "", /On site at Earth: 350 t, 20 t reserved, 330 t unreserved/);
  const missing = materialLines(shed, null, "Ceres");
  assert.match(missing[0] ?? "", /Not in the briefing at Ceres: 0 t, 0 t reserved, 0 t unreserved/);
});

test("gates follow the recipe: deposit, shipyard, or materials on site", () => {
  assert.match(constructionGate({ recipe: mine, place: "Earth", deposits: { metal_ore: 0.55 }, shipyards: [] }), /no water ice deposit/);
  assert.match(constructionGate({ recipe: mine, place: "Ceres", deposits: { water_ice: 0.4 }, shipyards: [] }), /richness 0\.4/);
  assert.match(constructionGate({ recipe: mine, place: "Ceres", deposits: null, shipyards: [] }), /has not loaded/);
  assert.match(
    constructionGate({
      recipe: yard,
      place: "Earth",
      deposits: {},
      shipyards: [
        {
          id: "fac_kourou",
          name: "Kourou Yard",
          ownerId: "corp_terra",
          ownerName: "Terra Directorate",
          active: true,
          busy: false,
          prices: { hauler: 25000, tanker: 35000, tug: 17500 },
        },
      ],
    }),
    /Kourou Yard \(Terra Directorate, free\)/,
  );
  assert.match(
    constructionGate({
      recipe: yard,
      place: "Earth",
      deposits: {},
      shipyards: [
        {
          id: "fac_kourou",
          name: "Kourou Yard",
          ownerId: "corp_terra",
          ownerName: "Terra Directorate",
          active: true,
          busy: false,
          prices: { hauler: 25000, tanker: 35000, tug: 17500 },
        },
      ],
    }),
    /hauler 25,000 cr/,
  );
  const kourou = {
    id: "fac_kourou",
    name: "Kourou Yard",
    ownerId: "corp_terra",
    ownerName: "Terra Directorate",
    active: true,
    busy: false,
    prices: { hauler: 25000, tanker: null, tug: 17500 },
  };
  assert.equal(shipBuildCharge(yard, kourou, "corp_terra"), 20000);
  assert.equal(shipBuildCharge(yard, kourou, "corp_other"), 25000);
  assert.equal(shipBuildCharge({ ...yard, id: "tanker" }, kourou, "corp_other"), null);
  assert.match(shipCostLine(yard, kourou, "corp_terra"), /fixed build cost 20,000 cr/);
  assert.match(shipCostLine(yard, kourou, "corp_other"), /posted price 25,000 cr/);
  assert.match(constructionGate({ recipe: yard, place: "Ceres", deposits: {}, shipyards: [] }), /has none in the snapshot/);
  assert.match(constructionGate({ recipe: shed, place: "Earth", deposits: {}, shipyards: [] }), /does not require a deposit or a shipyard/);
});

test("construction names follow the server rule, and a blank name is omitted", () => {
  assert.equal(constructionNameError(""), null);
  assert.equal(constructionNameError("  "), null);
  assert.equal(constructionNameError("Ceres Ice"), null);
  assert.equal(constructionNameError("Bad_Name"), "Construction name must be 1–48 characters and start with a letter or number (letters, numbers, spaces, apostrophes, dots, hyphens). Leave it blank to omit the name.");
});

test("cancel, end, and seize notes use the response and do not invent cargo fate", () => {
  const cancelled = parseCancelConstruct({ id: "job_1", refundedCredits: 6000, materials: { refined_metals: 12, machinery_parts: 3 } });
  assert.ok(cancelled);
  assert.match(cancelConstructNote(cancelled), /Refunded 6,000 cr and 3 t machinery parts, 12 t refined metals/);
  assert.equal(endLeaseNote(), "The server ended the lease. The response was ok and did not describe cargo.");
  assert.equal(seizeLeaseNote(4), "The server seized 4 t.");
  assert.match(seizeLeaseNote(4), /^(The server seized 4 t\.)$/);
});

test("listings and space books keep the ids the market returned", () => {
  const listings = parseAssetListings([
    hauler,
    { assetType: "facility", name: "No id", price: 1, ownerCorpId: "corp_x" },
    { assetType: "note", assetId: "x", name: "Nope", price: 1, ownerCorpId: "corp_x" },
  ]);
  assert.equal(listings.length, 1);
  assert.equal(listings[0]?.assetId, "ship_surplus");
  const space = parseSpaceBook({
    asks: [{ warehouseId: "wh_quito", name: "Quito Depot", tons: 3000, rate: 2, ownerCorpId: "corp_terra", capacity: 12000 }],
    bids: [{ id: "sbid_1", corpId: "corp_luna", tons: 30, maxRate: 3 }],
  });
  assert.equal(space.asks[0]?.warehouseId, "wh_quito");
  assert.equal(space.bids[0]?.id, "sbid_1");
  const delist = parseSpaceListing("0", "");
  assert.equal(delist.ok, true);
  if (delist.ok) assert.deepEqual({ tons: delist.tons, rate: delist.rate }, { tons: 0, rate: 0 });
});

test("recipes keep deposit and shipyard flags", () => {
  const recipes = parseRecipes({
    build: [
      { id: "mine_water", kind: "facility", days: 4, credits: 8000, materials: { refined_metals: 8, machinery_parts: 4 }, requiresDeposit: "water_ice" },
      { id: "hauler", kind: "ship", days: 5, credits: 20000, materials: { refined_metals: 25 }, requiresShipyard: true },
    ],
  });
  assert.equal(recipes[0]?.requiresDeposit, "water_ice");
  assert.equal(recipes[1]?.requiresShipyard, true);
  assert.equal(recipes[0]?.materials[0]?.commodity, "machinery_parts");
});

test("briefing sites keep owned stations and tenant leases", () => {
  const view = parseBriefing({
    corp: { id: "corp_terra", name: "Terra Directorate", credits: 1, reservedCredits: 0 },
    sites: [
      {
        bodyId: "earth",
        freeStorageTons: 100,
        inventory: {},
        containers: [],
        leases: [{ id: "lease_bay", warehouseId: "wh_luna", warehouseName: "Shackleton Vault", tons: 40, rate: 1.5, unpaid: 0, seizable: false, storedTons: 0 }],
        warehousesOwned: [
          {
            id: "wh_quito",
            name: "Quito Depot",
            capacity: 12000,
            listedTons: 3000,
            listedRate: 2,
            storedTons: 800,
            leasedTons: 40,
            askPrice: null,
            leases: [{ id: "lease_x", tenantId: "corp_luna", tenantName: "Luna Compact", tons: 40, rate: 2, unpaid: 12, seizable: false, storedTons: 3 }],
          },
        ],
      },
    ],
    fleet: [],
    orders: [],
    standingOrders: [],
    constructions: [],
    offers: { incoming: [], outgoing: [] },
  });
  assert.ok(view);
  assert.equal(view.sites[0]?.leases[0]?.warehouseName, "Shackleton Vault");
  assert.equal(view.sites[0]?.warehousesOwned[0]?.storedTons, 800);
  assert.equal(view.sites[0]?.warehousesOwned[0]?.leases[0]?.tenantName, "Luna Compact");
  assert.equal(view.sites[0]?.warehousesOwned[0]?.leases[0]?.seizable, false);
});

test("asset, construction, and warehouse calls hit the existing endpoints", async () => {
  const seen: Array<{ url: string; method: string; body: unknown }> = [];
  const previous = globalThis.fetch;
  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    seen.push({ url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null });
    if (url.endsWith("/api/assets/buy")) {
      return new Response(JSON.stringify({ price: 28000, fee: 280, feeRate: 0.01, buyerPaid: 28280, sellerReceived: 28000, conveyed: null }), { status: 200 });
    }
    if (url.endsWith("/api/construction") && init?.method === "POST") {
      return new Response(JSON.stringify({ id: "job_x", completesAt: 821145600, creditsPaid: 6000, name: "Test Shed" }), { status: 200 });
    }
    if (url.includes("/api/construction/")) {
      return new Response(JSON.stringify({ id: "job_x", refundedCredits: 6000, materials: { refined_metals: 12 } }), { status: 200 });
    }
    if (url.endsWith("/api/space-bids")) return new Response(JSON.stringify({ id: "sbid_x" }), { status: 200 });
    if (url.endsWith("/api/leases")) return new Response(JSON.stringify({ leaseId: "lease_x" }), { status: 200 });
    if (url.endsWith("/seize")) return new Response(JSON.stringify({ seizedTons: 0 }), { status: 200 });
    if (url.endsWith("/end")) return new Response(JSON.stringify({ ok: true }), { status: 200 });
    return new Response(JSON.stringify({ ok: true, message: "no" }), { status: 200 });
  };
  try {
    const bought = await buyAsset("acs_ok", "facility", "fac_prospector");
    assert.equal(bought.buyerPaid, 28280);
    assert.equal(bought.conveyed, null);
    await listOwnedAsset("acs_ok", "facility", "fac_pit", 1000);
    const job = await startConstruction("acs_ok", "earth", "warehouse_small", "  ");
    assert.equal(job.creditsPaid, 6000);
    assert.deepEqual(seen.find((call) => call.url.endsWith("/api/construction"))?.body, { bodyId: "earth", recipe: "warehouse_small" });
    await startConstruction("acs_ok", "deimos", "mine_water", "", "site_x");
    assert.deepEqual(seen.filter((call) => call.url.endsWith("/api/construction")).at(-1)?.body, {
      bodyId: "deimos",
      recipe: "mine_water",
      siteId: "site_x",
    });
    const named = await startConstruction("acs_ok", "earth", "warehouse_small", " Test Shed ");
    assert.equal(named.name, "Test Shed");
    const posts = seen.filter((call) => call.method === "POST" && call.url.endsWith("/api/construction"));
    assert.deepEqual(posts[2]?.body, { bodyId: "earth", recipe: "warehouse_small", name: "Test Shed" });
    const refund = await cancelConstruction("acs_ok", "job_x");
    assert.equal(refund.refundedCredits, 6000);
    await listWarehouseSpace("acs_ok", "wh_quito", 0, 0);
    const bid = await placeSpaceBid("acs_ok", "earth", 30, 3);
    assert.equal(bid.id, "sbid_x");
    const lease = await takeLease("acs_ok", "wh_quito", 40);
    assert.equal(lease.leaseId, "lease_x");
    await endLease("acs_ok", "lease_x");
    const seized = await seizeLease("acs_ok", "lease_x");
    assert.equal(seized.seizedTons, 0);
    assert.deepEqual(
      seen.map((call) => `${call.method} ${call.url}`),
      [
        "POST /api/assets/buy",
        "POST /api/assets/list",
        "POST /api/construction",
        "POST /api/construction",
        "POST /api/construction",
        "DELETE /api/construction/job_x",
        "POST /api/warehouses/wh_quito/list",
        "POST /api/space-bids",
        "POST /api/leases",
        "POST /api/leases/lease_x/end",
        "POST /api/leases/lease_x/seize",
      ],
    );
    const list = seen.find((call) => call.url === "/api/assets/list");
    assert.deepEqual(list?.body, { assetType: "facility", assetId: "fac_pit", price: 1000 });
  } finally {
    globalThis.fetch = previous;
  }
});

test("a rejected buy throws TokenRejected and keeps the error text otherwise", async () => {
  const previous = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ message: "You already own that." }), { status: 400 });
  try {
    await assert.rejects(() => buyAsset("acs_ok", "ship", "ship_mine"), /You already own that/);
  } finally {
    globalThis.fetch = previous;
  }
  globalThis.fetch = async () => new Response(JSON.stringify({ message: "no" }), { status: 401 });
  try {
    await assert.rejects(() => buyAsset("acs_ok", "ship", "ship_mine"), (err: unknown) => err instanceof TokenRejected);
  } finally {
    globalThis.fetch = previous;
  }
});
