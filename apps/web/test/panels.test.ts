import assert from "node:assert/strict";
import { test } from "node:test";
import { activePanel, closedPanels, openCorpDossier, openPanel, showCorpList, toggleCorp, toggleTopPanel, type PanelFlags } from "../src/panels.ts";

function flags(partial: Partial<PanelFlags>): PanelFlags {
  return { ...closedPanels(), ...partial };
}

test("opening one panel closes the others, including command, corp, ship, and asset", () => {
  const busy = flags({ ships: true, corpId: "corp_a", shipId: "ship_a", asset: true, command: true });
  const markets = openPanel("markets");
  assert.equal(activePanel(markets), "markets");
  assert.equal(markets.ships, false);
  assert.equal(markets.command, false);
  assert.equal(markets.corpId, null);
  assert.equal(markets.shipId, null);
  assert.equal(markets.asset, false);
  assert.equal(activePanel(openPanel("ship", "ship_b")), "ship");
  assert.equal(openPanel("ship", "ship_b").shipId, "ship_b");
  assert.equal(openPanel("asset").asset, true);
  assert.equal(openPanel("command").command, true);
  assert.equal(openPanel("corp", "corp_b").corpId, "corp_b");
  assert.equal(activePanel(busy), "ships");
});

test("a top-bar button toggles closed when it is already open", () => {
  const open = toggleTopPanel(closedPanels(), "corporations");
  assert.equal(open.corporations, true);
  assert.deepEqual(toggleTopPanel(open, "corporations"), closedPanels());
  const ships = toggleTopPanel(open, "ships");
  assert.equal(ships.ships, true);
  assert.equal(ships.corporations, false);
  const system = toggleTopPanel(ships, "system");
  assert.equal(activePanel(system), "system");
  assert.equal(system.ships, false);
});

test("the same corporation closes, and a different one replaces whatever else is open", () => {
  const first = toggleCorp(openPanel("markets"), "corp_a");
  assert.equal(first.corpId, "corp_a");
  assert.equal(first.markets, false);
  assert.deepEqual(toggleCorp(first, "corp_a"), closedPanels());
  const second = toggleCorp(first, "corp_b");
  assert.equal(second.corpId, "corp_b");
  assert.equal(activePanel(second), "corp");
  assert.equal(activePanel(closedPanels()), null);
});

test("a corporation dossier opens inside the Corporations panel and the list stays on that panel", () => {
  const dossier = openCorpDossier("corp_a");
  assert.equal(dossier.corporations, true);
  assert.equal(dossier.corpId, "corp_a");
  assert.equal(dossier.markets, false);
  assert.equal(dossier.shipId, null);
  assert.equal(activePanel(dossier), "corporations");
  assert.deepEqual(showCorpList(), openPanel("corporations"));
  assert.equal(showCorpList().corpId, null);
  assert.deepEqual(toggleTopPanel(dossier, "corporations"), closedPanels());
  const switched = toggleTopPanel(dossier, "markets");
  assert.equal(activePanel(switched), "markets");
  assert.equal(switched.corpId, null);
});
