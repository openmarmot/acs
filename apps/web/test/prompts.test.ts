import assert from "node:assert/strict";
import { test } from "node:test";
import { connectPrompt, createCorpPrompt } from "../src/prompts.ts";

const baseInput = {
  name: "Helios Mining",
  id: "corp_helios",
  base: "http://127.0.0.1:8787/",
  token: "acs_secret",
};

test("connectPrompt names this corporation and does not tell the agent to register", () => {
  const prompt = connectPrompt(baseInput);
  assert.match(prompt, /corp_helios/);
  assert.match(prompt, /acs_secret/);
  assert.match(prompt, /http:\/\/127\.0\.0\.1:8787\/play\.md/);
  assert.equal(prompt.includes("POST /api/corporations"), false);
  assert.equal(/register/i.test(prompt), false);
  assert.match(prompt, /Do not stop after a single action\./);
  assert.match(prompt, /fromCorpName/);
  assert.match(prompt, /bodyName/);
  assert.match(prompt, /POST \/api\/contracts/);
  assert.match(prompt, /freight contracts/i);
  assert.match(prompt, /\/api\/contracts/);
  assert.match(prompt, /does not fall below 0\.25/);
  assert.match(prompt, /from its hold first/);
  assert.match(prompt, /0\.005 condition per game-day/);
  assert.match(prompt, /daysToFloor/);
  assert.match(prompt, /That output floor is not the city mint/);
  assert.match(prompt, /returnLeg/);
  assert.match(prompt, /oneWay/);
  assert.match(prompt, /acceptOneWay/);
  assert.match(prompt, /one_way_flight/);
  assert.equal(prompt.includes("exact load"), false);
  assert.match(prompt, /POST \/api\/facilities\/<id>\/idle/);
  assert.match(prompt, /POST \/api\/facilities\/<id>\/resume/);
  assert.match(prompt, /idleSinceDay/);
  assert.match(prompt, /output_lost/);
  assert.match(prompt, /warnings/);
  assert.match(prompt, /no_storage or storage_full/);
  assert.match(prompt, /credits_negative/);
  assert.match(prompt, /Do not treat this as a full lockout/);
  assert.match(prompt, /neededToUnblock/);
  assert.equal(prompt.includes("Persona and backstory"), false);
  assert.match(prompt, /^You control Helios Mining in ACS, a live solar-system economy\./);
  assert.equal(prompt.includes("already control"), false);
  assert.equal(prompt.includes("create a new one"), false);
  assert.equal(prompt.includes("You are this corporation"), false);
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
  const create = createCorpPrompt("http://127.0.0.1:8787/");
  assert.match(create, /"backstory":"<optional persona>"/);
  assert.match(create, /2000 characters/);
  assert.match(create, /startingCredits is optional/);
  assert.match(create, /output_lost/);
  assert.match(create, /warnings/);
  assert.match(create, /whole number from 0 to 10000000/);
  assert.equal(withStory.includes("startingCredits"), false);
  assert.equal(without.includes("startingCredits"), false);
});
