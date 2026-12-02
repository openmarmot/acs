import assert from "node:assert/strict";
import { test } from "node:test";
import {
  areaPath,
  barSlots,
  cumulativeBook,
  dataExtent,
  formatChartNumber,
  linePath,
  nearestIndex,
  paddedExtent,
  scaleLinear,
  seriesColor,
  sparklineLayout,
  tickValues,
} from "../src/chartMath.ts";

test("linear scale maps the domain onto the range and sits in the middle when the domain is flat", () => {
  const scale = scaleLinear(10, 30, 0, 100);
  assert.equal(scale(10), 0);
  assert.equal(scale(30), 100);
  assert.equal(scale(20), 50);
  const flipped = scaleLinear(0, 10, 40, 0);
  assert.equal(flipped(0), 40);
  assert.equal(flipped(10), 0);
  const flat = scaleLinear(5, 5, 0, 20);
  assert.equal(flat(5), 10);
  assert.equal(flat(99), 10);
});

test("sparkline uses exact min and max, with SVG y growing downward", () => {
  const layout = sparklineLayout([10, 30, 20], 100, 40);
  assert.equal(layout.min, 10);
  assert.equal(layout.max, 30);
  assert.equal(layout.points[0]?.x, 0);
  assert.equal(layout.points[2]?.x, 100);
  assert.equal(layout.points[0]?.y, 40);
  assert.equal(layout.points[1]?.y, 0);
  assert.equal(layout.points[2]?.y, 20);
  const flat = sparklineLayout([5, 5], 80, 20);
  assert.equal(flat.points[0]?.y, 10);
  assert.equal(flat.points[1]?.y, 10);
  assert.deepEqual(sparklineLayout([], 10, 10).points, []);
  assert.equal(linePath(layout.points).startsWith("M0,40"), true);
  assert.match(areaPath(layout.points, 40), /Z$/);
});

test("padded extent keeps a flat series from collapsing, and ticks stay inside a wide domain", () => {
  assert.deepEqual(dataExtent([4, 1, 4]), { min: 1, max: 4 });
  assert.deepEqual(dataExtent([]), { min: 0, max: 1 });
  const flat = paddedExtent([8, 8]);
  assert.ok(flat.min < 8 && flat.max > 8);
  const padded = paddedExtent([0, 100], 0.1);
  assert.equal(padded.min, -10);
  assert.equal(padded.max, 110);
  const ticks = tickValues(0, 100, 4);
  assert.ok(ticks.length >= 2);
  assert.ok(ticks[0]! >= 0);
  assert.ok(ticks[ticks.length - 1]! <= 100);
  assert.equal(formatChartNumber(12.34), "12.3");
  assert.equal(formatChartNumber(2400), "2400");
});

test("nearest index, bar slots, and cumulative depth follow the book", () => {
  assert.equal(nearestIndex([0, 10, 30], 12), 1);
  assert.equal(nearestIndex([], 1), -1);
  const vertical = barSlots([10, 20], 100, 40, "vertical");
  assert.equal(vertical.length, 2);
  assert.ok((vertical[1]?.height ?? 0) > (vertical[0]?.height ?? 0));
  assert.equal(vertical[1]?.y, 0);
  const horizontal = barSlots([5, 0], 80, 40, "horizontal");
  assert.equal(horizontal[0]?.width, 80);
  assert.equal(horizontal[1]?.width, 0);
  assert.deepEqual(cumulativeBook([{ price: 10, qty: 1 }, { price: 12, qty: 2 }, { price: 9, qty: 0 }], "bid"), [
    { price: 12, cumulative: 2, side: "bid" },
    { price: 10, cumulative: 3, side: "bid" },
  ]);
  assert.deepEqual(cumulativeBook([{ price: 14, qty: 4 }, { price: 11, qty: 1 }], "ask"), [
    { price: 11, cumulative: 1, side: "ask" },
    { price: 14, cumulative: 5, side: "ask" },
  ]);
  assert.equal(seriesColor(0), "#e6b15a");
  assert.equal(seriesColor(8, "#fff"), "#fff");
});
