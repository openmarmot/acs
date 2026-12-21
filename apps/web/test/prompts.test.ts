import assert from "node:assert/strict";
import { test } from "node:test";
import { connectPrompt, createCorpPrompt } from "../src/prompts.ts";

const baseInput = {
  name: "Helios Mining",
  id: "corp_helios",
  base: "http://10.11.0.10:8787/",
  token: "acs_secret",
};

function words(text: string): number {
  return text.trim().split(/\s+/).filter((word) => word.length > 0).length;
}

test("connectPrompt names this corporation and does not tell the agent to register", () => {
  const prompt = connectPrompt(baseInput);
  assert.match(prompt, /corp_helios/);
  assert.match(prompt, /acs_secret/);
  assert.match(prompt, /http:\/\/10\.11\.0\.10:8787\/play\.md/);
  assert.equal(prompt.includes("127.0.0.1"), false);
  assert.equal(prompt.includes("Where an example uses"), false);
  assert.equal(prompt.includes("POST /api/corporations"), false);
  assert.equal(/register/i.test(prompt), false);
  assert.match(prompt, /Do not stop after a single action\./);
  assert.match(prompt, /follow Getting started/);
  assert.match(prompt, /Use ids the API returns/);
  assert.match(prompt, /read message and details/);
  assert.match(prompt, /Do not call the clock or token routes/);
  assert.equal(prompt.includes("Rules, in short"), false);
  assert.equal(prompt.includes("exact load"), false);
  assert.equal(prompt.includes("Persona and backstory"), false);
  assert.match(prompt, /^You control Helios Mining in ACS, a live solar-system economy\./);
  assert.equal(prompt.includes("already control"), false);
  assert.equal(prompt.includes("create a new one"), false);
  assert.equal(prompt.includes("You are this corporation"), false);
  assert.ok(words(prompt) < 250, `connectPrompt is ${words(prompt)} words`);
});

test("connectPrompt includes a persona when the corporation has one and omits a blank persona", () => {
  const story =
    "Terra Directorate is the corporate receiver of Old Earth—the bloated, prestigious conglomerate that absorbed the last sovereign ministries after the nation-states went insolvent.";
  const withStory = connectPrompt({ ...baseInput, backstory: `  ${story}  ` });
  const without = connectPrompt(baseInput);
  assert.equal(connectPrompt({ ...baseInput, backstory: "" }), without);
  assert.equal(connectPrompt({ ...baseInput, backstory: "   " }), without);
  assert.equal(connectPrompt({ ...baseInput, backstory: null }), without);
  assert.match(withStory, /Persona and backstory:\nTerra Directorate is the corporate receiver of Old Earth—the bloated, prestigious conglomerate/);
  assert.ok(withStory.includes(story));
  assert.ok(withStory.indexOf("Persona and backstory:") < withStory.indexOf("Send these headers"));
  assert.equal(withStory.includes("POST /api/corporations"), false);
  const create = createCorpPrompt("http://10.11.0.10:8787/");
  assert.match(create, /"backstory":"<optional persona>"/);
  assert.match(create, /2000 characters/);
  assert.match(create, /startingCredits is optional/);
  assert.match(create, /whole number from 0 to 10000000/);
  assert.match(create, /http:\/\/10\.11\.0\.10:8787\/play\.md/);
  assert.equal(create.includes("127.0.0.1"), false);
  assert.equal(create.includes("Where an example uses"), false);
  assert.match(create, /follow Getting started/);
  assert.match(create, /Use ids the API returns/);
  assert.match(create, /read message and details/);
  assert.match(create, /Do not call the clock or token routes/);
  assert.equal(create.includes("Rules, in short"), false);
  assert.ok(words(create) < 250, `createCorpPrompt is ${words(create)} words`);
  assert.equal(withStory.includes("startingCredits"), false);
  assert.equal(without.includes("startingCredits"), false);
});
