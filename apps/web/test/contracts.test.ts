import assert from "node:assert/strict";
import { test } from "node:test";
import { parseContracts } from "../src/contracts.ts";

test("parseContracts keeps an open freight row and drops a broken payload", () => {
  const parsed = parseContracts({
    contracts: [
      {
        id: "ctr_x",
        posterCorpId: "corp_x",
        posterName: "Luna Compact",
        commodity: "machinery_parts",
        remainingTons: 15,
        fromBodyId: "mars",
        fromBodyName: "Mars",
        toBodyId: "moon",
        toBodyName: "Moon",
        creditsPerTon: 400,
        deadlineIso: "2027-02-05T00:00:00.000Z",
        daysRemaining: 120.5,
        tripDays: 282.4,
      },
      { id: "ctr_bad" },
    ],
  });
  assert.ok(parsed);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0]?.posterName, "Luna Compact");
  assert.equal(parsed[0]?.remainingTons, 15);
  assert.equal(parsed[0]?.fromBodyName, "Mars");
  assert.equal(parsed[0]?.toBodyName, "Moon");
  assert.equal(parseContracts({}), null);
  assert.deepEqual(parseContracts({ contracts: [] }), []);
});
