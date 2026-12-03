import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BackstoryBlock, visibleBackstory } from "../src/backstory.ts";

const terra =
  "Terra Directorate is the corporate receiver of Old Earth—the bloated, prestigious conglomerate that absorbed the last sovereign ministries after the nation-states went insolvent. It still sits on deep cash reserves, Kourou Yard, and Earth's biosphere (`organics`).";

test("the corporation dossier renders a backstory and omits a blank one", () => {
  const html = renderToStaticMarkup(createElement(BackstoryBlock, { backstory: `  ${terra}  ` }));
  assert.match(html, /data-backstory="set"/);
  assert.match(html, /class="kicker"/);
  assert.match(html, />Backstory</);
  assert.match(html, /class="backstory-text"/);
  assert.match(html, /Terra Directorate is the corporate receiver of Old Earth/);
  assert.match(html, /Kourou Yard/);
  assert.match(html, /organics/);
  assert.equal(html.includes("Edit backstory"), false);
  assert.equal(renderToStaticMarkup(createElement(BackstoryBlock, { backstory: "   " })), "");
  assert.equal(renderToStaticMarkup(createElement(BackstoryBlock, { backstory: null })), "");
  assert.equal(renderToStaticMarkup(createElement(BackstoryBlock, {})), "");
  assert.equal(visibleBackstory(undefined), "");
  assert.equal(visibleBackstory(4), "");
});

test("a corporation this browser controls can edit the backstory on the dossier", () => {
  const html = renderToStaticMarkup(createElement(BackstoryBlock, { backstory: terra, onSave: async () => {} }));
  assert.match(html, /data-action="edit-backstory"/);
  assert.match(html, />Edit backstory</);
  assert.match(html, /Terra Directorate is the corporate receiver of Old Earth/);
  assert.match(html, /organics/);
  const empty = renderToStaticMarkup(createElement(BackstoryBlock, { backstory: "", onSave: async () => {} }));
  assert.match(empty, /data-backstory="empty"/);
  assert.match(empty, />Add backstory</);
  assert.equal(empty.includes("backstory-text"), false);
});
