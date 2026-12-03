import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BODIES } from "@acs/astro";
import {
  GROKIPEDIA_LINK_SELECTOR,
  GrokipediaLink,
  grokipediaAnchor,
  shouldFocusCard,
  stopCardFocus,
} from "../src/grokipediaLink.ts";

test("both surfaces render a new-tab Grokipedia link for every body", () => {
  const panel = readFileSync(new URL("../src/solarSystemPanel.tsx", import.meta.url), "utf8");
  const inspector = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
  assert.match(panel, /<GrokipediaLink url=\{card\.grokipediaUrl\} \/>/);
  assert.match(panel, /shouldFocusCard\(event\.target\)/);
  assert.match(inspector, /<GrokipediaLink url=\{getBody\(selected\)\.grokipediaUrl\} \/>/);
  const seen = new Set<string>();
  for (const body of BODIES) {
    const anchor = grokipediaAnchor(body.grokipediaUrl);
    assert.equal(anchor.href, body.grokipediaUrl);
    assert.equal(anchor.target, "_blank");
    assert.equal(anchor.rel, "noopener noreferrer");
    const html = renderToStaticMarkup(createElement(GrokipediaLink, { url: body.grokipediaUrl }));
    assert.ok(html.includes(`href="${body.grokipediaUrl}"`), body.id);
    assert.match(html, /target="_blank"/);
    assert.match(html, /rel="noopener noreferrer"/);
    assert.match(html, /data-grokipedia-link="true"/);
    assert.match(html, /Grokipedia ↗/);
    assert.equal(seen.has(body.grokipediaUrl), false, body.id);
    seen.add(body.grokipediaUrl);
  }
  assert.equal(seen.size, BODIES.length);
});

test("clicking the Grokipedia link does not run the card focus handler", () => {
  const link = {
    closest(selector: string) {
      return selector === GROKIPEDIA_LINK_SELECTOR ? link : null;
    },
  };
  let stopped = false;
  let focused: string | null = null;
  const event = {
    target: link,
    stopPropagation() {
      stopped = true;
    },
  };
  stopCardFocus(event);
  if (!stopped && shouldFocusCard(event.target)) focused = "mars";
  assert.equal(stopped, true);
  assert.equal(focused, null);
  assert.equal(shouldFocusCard(event.target), false);
  const text = { parentElement: link };
  assert.equal(shouldFocusCard(text), false);

  focused = null;
  const card = { closest: () => null };
  if (shouldFocusCard(card)) focused = "mars";
  assert.equal(focused, "mars");
});
