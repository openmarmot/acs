import assert from "node:assert/strict";
import { test } from "node:test";
import { connectPrompt } from "../src/prompts.ts";

test("connectPrompt names this corporation and does not tell the agent to register", () => {
  const prompt = connectPrompt({
    name: "Helios Mining",
    id: "corp_helios",
    base: "http://127.0.0.1:8787/",
    token: "acs_secret",
  });
  assert.match(prompt, /corp_helios/);
  assert.match(prompt, /acs_secret/);
  assert.match(prompt, /http:\/\/127\.0\.0\.1:8787\/play\.md/);
  assert.equal(prompt.includes("POST /api/corporations"), false);
  assert.equal(/register/i.test(prompt), false);
  assert.match(prompt, /Do not stop after a single action\./);
});
