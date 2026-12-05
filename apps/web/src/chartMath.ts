/** Shared chart geometry. Components in charts.tsx draw these numbers; tests cover the math. */

export const SERIES_COLORS = ["#e6b15a", "#8fd0a6", "#7ec8e3", "#e58b7a", "#d2b4f0", "#f0e2b6"] as const;

export interface ChartPoint {
  x: number;
  y: number;
}

export interface Extent {
  min: number;
  max: number;
}

export function seriesColor(index: number, explicit?: string): string {
  if (explicit && explicit.trim() !== "") return explicit;
  return SERIES_COLORS[index % SERIES_COLORS.length] ?? SERIES_COLORS[0];
}

export function finiteNumbers(values: readonly number[]): number[] {
  return values.filter((value) => Number.isFinite(value));
}

/** Min and max of the finite values. An empty list spans 0 to 1. A flat list stays flat. */
export function dataExtent(values: readonly number[]): Extent {
  const finite = finiteNumbers(values);
  if (finite.length === 0) return { min: 0, max: 1 };
  return { min: Math.min(...finite), max: Math.max(...finite) };
}

/** Pad a domain so a line does not sit on the frame. A flat series gets a small band around it. */
export function paddedExtent(values: readonly number[], ratio = 0.08): Extent {
  const ext = dataExtent(values);
  if (!(ext.max > ext.min)) {
    const delta = Math.abs(ext.min) > 1e-9 ? Math.abs(ext.min) * 0.05 : 0.5;
    return { min: ext.min - delta, max: ext.max + delta };
  }
  const pad = (ext.max - ext.min) * ratio;
  return { min: ext.min - pad, max: ext.max + pad };
}

/** Map a domain onto a range. A zero-width domain sits at the middle of the range. */
export function scaleLinear(domainMin: number, domainMax: number, rangeMin: number, rangeMax: number): (value: number) => number {
  const span = domainMax - domainMin;
  if (!Number.isFinite(span) || span === 0) {
    const mid = (rangeMin + rangeMax) / 2;
    return () => mid;
  }
  const slope = (rangeMax - rangeMin) / span;
  return (value) => rangeMin + (value - domainMin) * slope;
}

export function formatChartNumber(value: number): string {
  if (!Number.isFinite(value)) return "—";
  const abs = Math.abs(value);
  const digits = abs >= 100 ? 0 : abs >= 10 ? 1 : 2;
  const factor = 10 ** digits;
  const rounded = Math.round(value * factor) / factor;
  return Object.is(rounded, -0) ? "0" : String(rounded);
}

/** Roughly `count` ticks inside the domain, on a 1/2/5 step. */
export function tickValues(min: number, max: number, count = 4): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max) || count < 1) return [];
  if (max < min) return tickValues(max, min, count);
  if (max === min) return [min];
  const raw = (max - min) / count;
  if (!(raw > 0)) return [min, max];
  const mag = 10 ** Math.floor(Math.log10(raw));
  const residual = raw / mag;
  const step = (residual >= 5 ? 5 : residual >= 2 ? 2 : 1) * mag;
  if (!(step > 0)) return [min, max];
  const start = Math.ceil((min - step * 1e-9) / step) * step;
  const ticks: number[] = [];
  for (let value = start; value <= max + step * 1e-6 && ticks.length < count + 3; value += step) {
    const rounded = Number(value.toPrecision(12));
    if (rounded + step * 1e-6 < min) continue;
    ticks.push(rounded);
  }
  return ticks.length > 0 ? ticks : [min, max];
}

export function sparklineLayout(values: readonly number[], width: number, height: number): { points: ChartPoint[]; min: number; max: number } {
  const finite = finiteNumbers(values);
  if (finite.length === 0 || !(width > 0) || !(height > 0)) return { points: [], min: 0, max: 1 };
  const min = Math.min(...finite);
  const max = Math.max(...finite);
  const yOf = scaleLinear(min, max, height, 0);
  const last = values.length - 1;
  const points = values.map((value, index) => ({
    x: last <= 0 ? width / 2 : (index / last) * width,
    y: yOf(Number.isFinite(value) ? value : min),
  }));
  return { points, min, max };
}

function coord(value: number): string {
  if (!Number.isFinite(value)) return "0";
  const rounded = Math.round(value * 100) / 100;
  return Object.is(rounded, -0) ? "0" : String(rounded);
}

export function linePath(points: readonly ChartPoint[]): string {
  if (points.length === 0) return "";
  return points.map((point, index) => `${index === 0 ? "M" : "L"}${coord(point.x)},${coord(point.y)}`).join(" ");
}

export function areaPath(points: readonly ChartPoint[], baseline: number): string {
  if (points.length === 0) return "";
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last) return "";
  return `${linePath(points)} L${coord(last.x)},${coord(baseline)} L${coord(first.x)},${coord(baseline)} Z`;
}

export function nearestIndex(xs: readonly number[], x: number): number {
  if (xs.length === 0 || !Number.isFinite(x)) return -1;
  let best = 0;
  let bestDist = Infinity;
  for (let index = 0; index < xs.length; index++) {
    const value = xs[index];
    if (value == null || !Number.isFinite(value)) continue;
    const dist = Math.abs(value - x);
    if (dist < bestDist) {
      best = index;
      bestDist = dist;
    }
  }
  return best;
}

export interface BarSlot {
  x: number;
  y: number;
  width: number;
  height: number;
  value: number;
}

/** Bars grow from zero. Vertical bars sit on the bottom; horizontal bars grow to the right. */
export function barSlots(values: readonly number[], width: number, height: number, orientation: "horizontal" | "vertical"): BarSlot[] {
  if (!(width > 0) || !(height > 0) || values.length === 0) return [];
  const finite = values.map((value) => (Number.isFinite(value) ? Math.max(0, value) : 0));
  const peak = Math.max(...finite, 0);
  const gap = Math.min(8, (orientation === "vertical" ? width : height) / Math.max(finite.length * 4, 1));
  if (orientation === "vertical") {
    const slot = width / finite.length;
    const inner = Math.max(1, slot - gap);
    return finite.map((value, index) => {
      const bar = peak > 0 ? (value / peak) * height : 0;
      return { x: index * slot + (slot - inner) / 2, y: height - bar, width: inner, height: bar, value };
    });
  }
  const slot = height / finite.length;
  const inner = Math.max(1, slot - gap);
  return finite.map((value, index) => {
    const bar = peak > 0 ? (value / peak) * width : 0;
    return { x: 0, y: index * slot + (slot - inner) / 2, width: bar, height: inner, value };
  });
}

export interface DepthLevel {
  price: number;
  qty: number;
  surplus?: boolean;
}

export interface DepthPoint {
  price: number;
  cumulative: number;
  side: "bid" | "ask";
}

/** Bids accumulate from the best bid downward. Asks accumulate from the best ask upward. */
export function cumulativeBook(levels: readonly DepthLevel[], side: "bid" | "ask"): DepthPoint[] {
  const rows = levels.filter((level) => Number.isFinite(level.price) && Number.isFinite(level.qty) && level.qty > 0);
  rows.sort((a, b) => (side === "bid" ? b.price - a.price : a.price - b.price));
  let cumulative = 0;
  return rows.map((level) => {
    cumulative += level.qty;
    return { price: level.price, cumulative, side };
  });
}
