import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { contractDeadlineMessage } from "../src/content.js";
import { apiSchema } from "../src/schema.js";
import {
  creditsNegativeMessage,
  formatTonnes,
  insufficientPropellantMessage,
  oneWayFlightMessage,
  outputLostMessage,
  spendActions,
} from "../src/sim.js";

describe("player-facing error hints", () => {
  it("credits_negative lists asset purchases with the other paused spends", () => {
    expect(creditsNegativeMessage(-12)).toBe(
      "Can't spend: credits are -12. Buys, builds, asset purchases, credit offers, and new contracts are paused until credits are above 0. Selling, cancelling orders, and all market and briefing reads still work.",
    );
    expect(spendActions("blocked")).toEqual(["buy", "build", "buy_asset", "credit_offer", "post_contract"]);
  });

  it("formats a propellant shortfall without trailing zeros or raw float noise", () => {
    expect(formatTonnes(12)).toBe("12");
    expect(formatTonnes(100)).toBe("100");
    expect(formatTonnes(12.5)).toBe("12.5");
    expect(formatTonnes(12.3400001)).toBe("12.34");
    expect(formatTonnes(0.0000012)).toBe("0.000001");
  });

  it("insufficient_propellant names how many tonnes the tank is short", () => {
    const message = insufficientPropellantMessage({
      kind: "min_delta_v",
      fromName: "Earth",
      toName: "Mars",
      propellantBurn: 40.5,
      deltaV: 6.2,
      hullTons: 40,
      cargoTons: 2,
      effectiveIspS: 320,
      condition: 1,
      classIsp: 320,
      returnLeg: 18.25,
      tankTons: 10,
      tankCapacity: 80,
      shortfall: 30.5,
      shipId: "ship_x",
    });
    expect(message).toContain("short 30.5 t");
    expect(message).toContain("This leg burns 40.50 t");
    expect(message).toContain("`returnLeg`");
    expect(message).toContain("GET /api/ships/ship_x/quote");
  });

  it("one_way_flight shows the JSON key and the alternatives", () => {
    const inactive = oneWayFlightMessage("Vesta", {
      tankAfterArrival: 4.2,
      returnLeg: 19,
      destinationFuel: { exchangeActive: false, exchangeStock: 0, corpAsks: 0, refineries: 0, depot: false },
    });
    expect(inactive).toContain('"acceptOneWay": true');
    expect(inactive).toContain("load more propellant");
    expect(inactive).toContain("pick a nearer body");
    expect(inactive).toContain("no active exchange");

    const stocked = oneWayFlightMessage("Moon", {
      tankAfterArrival: 1,
      returnLeg: 23.5,
      destinationFuel: { exchangeActive: true, exchangeStock: 12, corpAsks: 3, refineries: 1, depot: false },
    });
    expect(stocked).toContain("The Moon exchange has 12.00 t for sale");
    expect(stocked).toContain("corporations list 3.00 t");
    expect(stocked).toContain("1 propellant refinery is");
    expect(stocked).toContain('"acceptOneWay": true');
  });

  it("output_lost distinguishes a full warehouse from no storage", () => {
    const full = outputLostMessage("Ceres Still", "Ceres", 1.25, "propellant", "storage_full");
    const none = outputLostMessage("Ceres Pit", "Ceres", 2.85, "water_ice", "no_storage");
    expect(full).toBe(
      "Ceres Still at Ceres lost 1.25 t of propellant today: storage is full. Build a warehouse, rent a bay, or idle the facility.",
    );
    expect(none).toBe("Ceres Pit at Ceres lost 2.85 t of water_ice today: no storage. Build a warehouse, rent a bay, or idle the facility.");
    expect(full).not.toContain("#133");
    expect(none).not.toContain("#133");
    expect(full).not.toContain("no storage");
    expect(none).not.toContain("storage is full");
  });

  it("names the deadline route min_delta_v", () => {
    expect(contractDeadlineMessage("Earth", "Mars", 180.2)).toBe(
      "Earth→Mars is about 181 days by the min_delta_v route; deadlineDays must be 241–606.",
    );
  });

  it("schema examples use the same sentences and the renamed output field", () => {
    const routes = apiSchema().routes;
    const events = routes.find((route) => route.path === "/api/me/events")?.exampleResponse as {
      openIssues: Array<{ type: string; message: string }>;
    };
    expect(events.openIssues.find((row) => row.type === "credits_negative")?.message).toBe(creditsNegativeMessage(-12));
    const briefing = routes.find((route) => route.path === "/api/me/briefing")?.exampleResponse as {
      alerts: Array<{ type: string; message: string }>;
    };
    expect(briefing.alerts.find((row) => row.type === "output_lost")?.message).toBe(
      outputLostMessage("Ceres Pit", "Ceres", 2.85, "water_ice", "no_storage"),
    );
    const facility = routes.find((route) => route.path === "/api/facilities/:id")?.exampleResponse as {
      nominalTonnesPerDay?: number;
      tonnesPerDay?: number;
    };
    expect(facility.nominalTonnesPerDay).toBe(3);
    expect(facility.tonnesPerDay).toBeUndefined();
  });

  it("PLAY.md uses nominalTonnesPerDay and does not call the deadline route the slowest", () => {
    const play = readFileSync(new URL("../../../PLAY.md", import.meta.url), "utf8");
    expect(play).toContain("nominalTonnesPerDay");
    expect(play.replaceAll("nominalTonnesPerDay", "")).not.toContain("tonnesPerDay");
    expect(play.toLowerCase()).not.toContain("slowest route");
    expect(play).toContain('"acceptOneWay": true');
    expect(play).toContain("storage is full");
    expect(play).toContain("no storage");
  });
});
