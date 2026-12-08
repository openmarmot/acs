import assert from "node:assert/strict";
import { test } from "node:test";
import { DAY_S, simTimeToIso } from "@acs/astro";
import {
  TokenRejected,
  acceptOffer,
  cancelOffer,
  createOffer,
  expiringOffersFrom,
  goodsPhrase,
  messagePayload,
  messagePreview,
  offerPayload,
  offerReleaseLines,
  offerReservePreview,
  offerSettleLines,
  parseBriefing,
  parseMessageDraft,
  parseOfferDraft,
  postedOfferNote,
  rejectOffer,
  sendMessage,
  type OfferDraft,
  type OfferView,
} from "../src/control.ts";

const SIM = 820454400;

function draft(over: Partial<Parameters<typeof parseOfferDraft>[0]> = {}) {
  return parseOfferDraft({
    toCorpId: "corp_luna",
    bodyId: "earth",
    creditsOffered: "",
    creditsRequested: "",
    goodsOffered: [],
    goodsRequested: [],
    note: "",
    expiryDays: null,
    simTime: SIM,
    ...over,
  });
}

test("a message keeps toCorpId, bodyId, and text, and omits a blank body", () => {
  const parsed = parseMessageDraft({ toCorpId: "corp_luna", bodyId: "earth", text: "  Propellant is on the pad.  " });
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.deepEqual(messagePayload(parsed.draft), { toCorpId: "corp_luna", bodyId: "earth", text: "Propellant is on the pad." });
  assert.match(messagePreview(parsed.draft, "Luna Compact"), /Message to Luna Compact/);
  assert.match(messagePreview(parsed.draft, "Luna Compact"), /bodyId earth/);
  const noBody = parseMessageDraft({ toCorpId: "corp_luna", bodyId: "  ", text: "still good" });
  assert.equal(noBody.ok, true);
  if (!noBody.ok) return;
  assert.deepEqual(messagePayload(noBody.draft), { toCorpId: "corp_luna", text: "still good" });
  assert.equal(parseMessageDraft({ toCorpId: "", bodyId: "", text: "x" }).ok, false);
  assert.equal(parseMessageDraft({ toCorpId: "corp_luna", bodyId: "", text: "   " }).ok, false);
});

test("an offer posts the real fields and omits the ones left blank", () => {
  const purchase = draft({ creditsOffered: "2000", goodsRequested: [{ commodity: "propellant", tons: "5" }] });
  assert.equal(purchase.ok, true);
  if (!purchase.ok) return;
  assert.deepEqual(offerPayload(purchase.draft), {
    toCorpId: "corp_luna",
    bodyId: "earth",
    creditsOffered: 2000,
    goodsRequested: [{ commodity: "propellant", tons: 5 }],
  });
  assert.match(offerReservePreview(purchase.draft, "Luna Compact"), /reserves 2,000 cr and no goods at Earth/);
  assert.match(offerReservePreview(purchase.draft, "Luna Compact"), /expiresAt omitted/);

  const sale = draft({
    creditsRequested: "1500",
    goodsOffered: [{ commodity: "propellant", tons: "4" }],
    note: "four tonnes",
    expiryDays: "10",
  });
  assert.equal(sale.ok, true);
  if (!sale.ok) return;
  const expiresAt = SIM + 10 * DAY_S;
  assert.deepEqual(offerPayload(sale.draft), {
    toCorpId: "corp_luna",
    bodyId: "earth",
    creditsRequested: 1500,
    goodsOffered: [{ commodity: "propellant", tons: 4 }],
    note: "four tonnes",
    expiresAt,
  });
  assert.equal(sale.draft.expiresAt, expiresAt);
  assert.match(offerReservePreview(sale.draft, "Luna Compact"), /reserves 0 cr and 4 t propellant/);
  assert.match(offerReservePreview(sale.draft, "Luna Compact"), /expiresAt /);
  assert.match(offerReservePreview(sale.draft, "Luna Compact"), new RegExp(simTimeToIso(expiresAt).slice(0, 10)));

  assert.equal(draft().ok, false);
  assert.equal(draft({ expiryDays: "731" }).ok, false);
  assert.equal(draft({ creditsOffered: "1", expiryDays: "1", simTime: null }).ok, false);
  assert.equal(draft({ goodsOffered: [{ commodity: "propellant", tons: "" }, { commodity: "water_ice", tons: "2" }] }).ok, true);
});

test("accept, reject, and cancel describe the offer the server returned", () => {
  const offer: OfferView = {
    id: "offer_x",
    fromCorpId: "corp_luna",
    toCorpId: "corp_terra",
    bodyId: "earth",
    creditsOffered: 2000,
    creditsRequested: 0,
    goodsOffered: [],
    goodsRequested: [{ commodity: "propellant", tons: 5 }],
    reservedCredits: 2000,
    reservedGoods: [],
    note: null,
    status: "open",
    expiresAt: 820886400,
    expiresIso: "2026-01-06T00:00:00.000Z",
  };
  const names = { corp_luna: "Luna Compact", corp_terra: "Terra Directorate" };
  const lines = offerSettleLines(offer, names);
  assert.match(lines[0] ?? "", /Accept offer_x at Earth/);
  assert.match(lines[1] ?? "", /creditsOffered 2,000 cr and goodsOffered \(no goods\) settle from Luna Compact to Terra Directorate/);
  assert.match(lines[2] ?? "", /goodsRequested \(5 t propellant\) settle from Terra Directorate to Luna Compact/);
  assert.match(lines[3] ?? "", /Escrow on the offer: 2,000 cr and no goods/);
  assert.match(lines[4] ?? "", /2026-01-06/);
  assert.match(offerReleaseLines(offer, "cancel")[1] ?? "", /releases the escrow: 2,000 cr and no goods/);
  assert.match(offerReleaseLines(offer, "reject")[0] ?? "", /^Reject offer_x/);
  assert.equal(goodsPhrase([{ commodity: "water_ice", tons: 1 }, { commodity: "propellant", tons: 2 }]), "1 t water ice, 2 t propellant");
  const named = offerSettleLines(
    { ...offer, fromCorpName: "Luna Compact", toCorpName: "Terra Directorate", bodyName: "Earth" },
    {},
  );
  assert.match(named[0] ?? "", /at Earth/);
  assert.match(named[1] ?? "", /from Luna Compact to Terra Directorate/);
  assert.equal(named.join(" ").includes("corp_luna"), false);
  assert.equal(named.join(" ").includes("corp_terra"), false);
});

test("the line after an offer uses the response, and an expiring event stays with its offer", () => {
  assert.equal(
    postedOfferNote({
      id: "offer_x",
      status: "open",
      expiresAt: 820886400,
      expiresIso: "2026-01-06T00:00:00.000Z",
      reservedCredits: 2000,
      reservedGoods: [],
    }),
    "Offer offer_x is open. Reserved 2,000 cr and no goods. Expires 2026-01-06 00:00:00 UTC.",
  );
  const notices = expiringOffersFrom([
    { id: 1, type: "offer", message: "sent", iso: "", offerId: "offer_x" },
    { id: 2, type: "offer_expiring", message: "Offer offer_x at earth expires soon.", iso: "2026-01-05T00:00:00.000Z", offerId: "offer_x" },
    { id: 3, type: "offer_expiring", message: "later", iso: "", offerId: null },
  ]);
  assert.deepEqual(notices, [{ offerId: "offer_x", message: "Offer offer_x at earth expires soon.", iso: "2026-01-05T00:00:00.000Z" }]);
});

test("briefing drops an offer that has no body and keeps a complete one", () => {
  const view = parseBriefing({
    corp: { id: "corp_terra", name: "Terra Directorate", credits: 1, reservedCredits: 0 },
    offers: { incoming: [{ id: "offer_bare" }], outgoing: [{ id: "offer_out", fromCorpId: "corp_terra", toCorpId: "corp_luna", bodyId: "moon", creditsOffered: 0, creditsRequested: 10, goodsOffered: [{ commodity: "metal_ore", tons: 3 }], goodsRequested: [], reservedCredits: 0, reservedGoods: [{ commodity: "metal_ore", tons: 3 }], status: "open" }] },
  });
  assert.ok(view);
  assert.deepEqual(view.offerCounts, { incoming: 0, outgoing: 1 });
  assert.equal(view.offers.outgoing[0]?.reservedGoods[0]?.commodity, "metal_ore");
});

test("message and offer calls use the routes and surface the server error text", async () => {
  const secret = `acs_${"ab".repeat(24)}`;
  const previous = globalThis.fetch;
  const seen: Array<{ url: string; method: string; body: string }> = [];
  globalThis.fetch = async (input, init) => {
    seen.push({ url: String(input), method: init?.method ?? "GET", body: typeof init?.body === "string" ? init.body : "" });
    const url = String(input);
    if (url === "/api/messages") return new Response(JSON.stringify({ error: "bad_recipient", message: "Send messages to a different corporation. ids are on the leaderboard." }), { status: 400 });
    if (url === "/api/offers") {
      return new Response(
        JSON.stringify({ id: "offer_new", status: "open", expiresAt: SIM + 5 * DAY_S, expiresIso: simTimeToIso(SIM + 5 * DAY_S), reservedCredits: 10, reservedGoods: [] }),
        { status: 200 },
      );
    }
    if (url.endsWith("/accept")) return new Response(JSON.stringify({ error: "not_recipient", message: "Only the corporation named in the offer can accept it." }), { status: 403 });
    if (url.endsWith("/reject")) return new Response(JSON.stringify({ ok: true }), { status: 200 });
    if (url.endsWith("/cancel")) return new Response(JSON.stringify({ error: "unauthorized", message: `no match for ${secret}` }), { status: 401 });
    return new Response("no", { status: 500 });
  };
  try {
    const message: Parameters<typeof sendMessage>[1] = { toCorpId: "corp_luna", bodyId: null, text: "still good" };
    await assert.rejects(
      () => sendMessage(secret, message),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.equal(err.message, "Send messages to a different corporation. ids are on the leaderboard.");
        assert.equal(err.message.includes(secret), false);
        return true;
      },
    );
    assert.deepEqual(JSON.parse(seen[0]?.body ?? ""), { toCorpId: "corp_luna", text: "still good" });
    const offer: OfferDraft = {
      toCorpId: "corp_luna",
      bodyId: "earth",
      creditsOffered: 10,
      creditsRequested: 0,
      goodsOffered: [],
      goodsRequested: [],
      note: null,
      expiresAt: null,
    };
    const posted = await createOffer(secret, offer);
    assert.equal(posted.id, "offer_new");
    assert.equal(posted.reservedCredits, 10);
    assert.equal(posted.status, "open");
    await assert.rejects(() => acceptOffer(secret, "offer_new"), /Only the corporation named/);
    await rejectOffer(secret, "offer_new");
    await assert.rejects(() => cancelOffer(secret, "offer_new"), (err: unknown) => err instanceof TokenRejected);
    assert.equal(seen[2]?.url, "/api/offers/offer_new/accept");
    assert.equal(seen[3]?.url, "/api/offers/offer_new/reject");
    assert.equal(seen[4]?.url, "/api/offers/offer_new/cancel");
    assert.equal(seen[2]?.body, "{}");
  } finally {
    globalThis.fetch = previous;
  }
});
