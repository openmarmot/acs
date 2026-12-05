import { useId, useState, type MouseEvent, type ReactNode } from "react";
import {
  areaPath,
  barSlots,
  cumulativeBook,
  formatChartNumber,
  linePath,
  nearestIndex,
  paddedExtent,
  scaleLinear,
  seriesColor,
  sparklineLayout,
  tickValues,
  type ChartPoint,
  type DepthLevel,
} from "./chartMath";

export {
  SERIES_COLORS,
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
} from "./chartMath";

function chartId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, "");
}

export function Sparkline(props: {
  values: number[];
  width?: number;
  height?: number;
  color?: string;
  fill?: boolean;
  title?: string;
}) {
  const width = props.width ?? 120;
  const height = props.height ?? 32;
  const color = props.color ?? "#e6b15a";
  const layout = sparklineLayout(props.values, width, height);
  const rawId = useId();
  const fillId = `spark-${chartId(rawId)}`;
  if (layout.points.length === 0) {
    return <svg className="spark" viewBox={`0 0 ${width} ${height}`} width={width} height={height} role="img" aria-label={props.title ?? "No trend"} />;
  }
  const path = linePath(layout.points);
  const area = areaPath(layout.points, height);
  return (
    <svg className="spark" viewBox={`0 0 ${width} ${height}`} width={width} height={height} role="img" aria-label={props.title ?? "Trend"}>
      {props.fill !== false && layout.points.length > 1 && (
        <>
          <defs>
            <linearGradient id={fillId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity="0.35" />
              <stop offset="100%" stopColor={color} stopOpacity="0" />
            </linearGradient>
          </defs>
          <path d={area} fill={`url(#${fillId})`} stroke="none" />
        </>
      )}
      {layout.points.length > 1 ? (
        <path d={path} fill="none" stroke={color} strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
      ) : (
        <circle cx={layout.points[0]?.x ?? width / 2} cy={layout.points[0]?.y ?? height / 2} r="2.5" fill={color} />
      )}
    </svg>
  );
}

export interface LineSeries {
  id: string;
  label: string;
  color?: string;
  fill?: boolean;
  points: Array<{ x: number; y: number }>;
}

const LINE_PAD = { top: 16, right: 16, bottom: 28, left: 52 };

export function LineChart(props: {
  series: LineSeries[];
  width?: number;
  height?: number;
  xFormat?: (value: number) => string;
  yFormat?: (value: number) => string;
  ariaLabel?: string;
}) {
  const width = props.width ?? 640;
  const height = props.height ?? 240;
  const yFormat = props.yFormat ?? formatChartNumber;
  const xFormat = props.xFormat ?? formatChartNumber;
  const [hover, setHover] = useState<number | null>(null);
  const plotW = width - LINE_PAD.left - LINE_PAD.right;
  const plotH = height - LINE_PAD.top - LINE_PAD.bottom;
  const ys = props.series.flatMap((series) => series.points.map((point) => point.y));
  const xs = props.series.flatMap((series) => series.points.map((point) => point.x));
  const xExtent = paddedExtent(xs, 0);
  const yExtent = paddedExtent(ys, 0.1);
  const xOf = scaleLinear(xExtent.min, xExtent.max, 0, plotW);
  const yOf = scaleLinear(yExtent.min, yExtent.max, plotH, 0);
  const yTicks = tickValues(yExtent.min, yExtent.max, 4);
  const guide = props.series.find((series) => series.points.length > 0)?.points ?? [];
  const hoverPoint = hover != null ? guide[hover] : undefined;

  const move = (event: MouseEvent<SVGSVGElement>) => {
    if (guide.length === 0) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const local = ((event.clientX - rect.left) / rect.width) * width - LINE_PAD.left;
    const domain = scaleLinear(0, plotW, xExtent.min, xExtent.max)(local);
    const index = nearestIndex(guide.map((point) => point.x), domain);
    setHover(index >= 0 ? index : null);
  };

  return (
    <div className="chart">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={props.ariaLabel ?? "Line chart"}
        onMouseMove={move}
        onMouseLeave={() => setHover(null)}
      >
        {yTicks.map((tick) => {
          const y = LINE_PAD.top + yOf(tick);
          return (
            <g key={tick}>
              <line x1={LINE_PAD.left} x2={width - LINE_PAD.right} y1={y} y2={y} stroke="rgba(231,236,243,0.12)" />
              <text x={LINE_PAD.left - 8} y={y + 4} textAnchor="end" fill="#8b97a8" fontSize="11">
                {yFormat(tick)}
              </text>
            </g>
          );
        })}
        {props.series.map((series, index) => {
          const color = seriesColor(index, series.color);
          const drawn: ChartPoint[] = series.points.map((point) => ({ x: LINE_PAD.left + xOf(point.x), y: LINE_PAD.top + yOf(point.y) }));
          return (
            <g key={series.id}>
              {series.fill && <path d={areaPath(drawn, LINE_PAD.top + plotH)} fill={color} opacity="0.16" />}
              <path d={linePath(drawn)} fill="none" stroke={color} strokeWidth="1.75" strokeLinejoin="round" strokeLinecap="round" />
              {drawn.length === 1 && drawn[0] && <circle cx={drawn[0].x} cy={drawn[0].y} r="3" fill={color} />}
            </g>
          );
        })}
        {hoverPoint && (
          <line
            x1={LINE_PAD.left + xOf(hoverPoint.x)}
            x2={LINE_PAD.left + xOf(hoverPoint.x)}
            y1={LINE_PAD.top}
            y2={LINE_PAD.top + plotH}
            stroke="rgba(231,236,243,0.35)"
          />
        )}
        <text x={LINE_PAD.left} y={height - 8} fill="#8b97a8" fontSize="11">
          {guide.length > 0 ? xFormat(guide[0]?.x ?? xExtent.min) : ""}
        </text>
        <text x={width - LINE_PAD.right} y={height - 8} textAnchor="end" fill="#8b97a8" fontSize="11">
          {guide.length > 0 ? xFormat(guide[guide.length - 1]?.x ?? xExtent.max) : ""}
        </text>
        {ys.length === 0 && (
          <text x={width / 2} y={height / 2} textAnchor="middle" fill="#8b97a8" fontSize="13">
            No points yet
          </text>
        )}
      </svg>
        {hoverPoint && hover != null && (
          <div className="chart-tip" style={{ left: `${Math.min(82, Math.max(8, ((LINE_PAD.left + xOf(hoverPoint.x)) / width) * 100))}%` }}>
            <div>{xFormat(hoverPoint.x)}</div>
            {props.series.map((series, index) => {
              const point = nearestPoint(series.points, hoverPoint.x);
              if (!point) return null;
              return (
                <div key={series.id}>
                  <i style={{ background: seriesColor(index, series.color) }} />
                  {series.label} {yFormat(point.y)}
                </div>
              );
            })}
          </div>
        )}
      <div className="chart-legend">
        {props.series.map((series, index) => (
          <span key={series.id}>
            <i style={{ background: seriesColor(index, series.color) }} />
            {series.label}
          </span>
        ))}
      </div>
    </div>
  );
}

function nearestPoint(points: Array<{ x: number; y: number }>, x: number): { x: number; y: number } | null {
  const index = nearestIndex(points.map((point) => point.x), x);
  return index >= 0 ? points[index] ?? null : null;
}

export interface BarDatum {
  id: string;
  label: string;
  value: number;
  color?: string;
}

export function BarChart(props: {
  bars: BarDatum[];
  orientation?: "horizontal" | "vertical";
  width?: number;
  height?: number;
  valueFormat?: (value: number) => string;
  ariaLabel?: string;
}) {
  const orientation = props.orientation ?? "vertical";
  const width = props.width ?? 640;
  const height = props.height ?? (orientation === "horizontal" ? Math.max(160, props.bars.length * 28 + 24) : 220);
  const format = props.valueFormat ?? formatChartNumber;
  const pad = orientation === "horizontal" ? { top: 8, right: 56, bottom: 8, left: 108 } : { top: 12, right: 12, bottom: 48, left: 12 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const slots = barSlots(props.bars.map((bar) => bar.value), plotW, plotH, orientation);
  return (
    <div className="chart">
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={props.ariaLabel ?? "Bar chart"}>
        {props.bars.length === 0 && (
          <text x={width / 2} y={height / 2} textAnchor="middle" fill="#8b97a8" fontSize="13">
            Nothing to compare
          </text>
        )}
        {props.bars.map((bar, index) => {
          const slot = slots[index];
          if (!slot) return null;
          const color = seriesColor(index, bar.color);
          const x = pad.left + slot.x;
          const y = pad.top + slot.y;
          return (
            <g key={bar.id}>
              <rect x={x} y={y} width={slot.width} height={slot.height} fill={color} rx="3" />
              {orientation === "horizontal" ? (
                <>
                  <text x={pad.left - 8} y={y + slot.height / 2 + 4} textAnchor="end" fill="#8b97a8" fontSize="11">
                    {bar.label}
                  </text>
                  <text x={x + slot.width + 6} y={y + slot.height / 2 + 4} fill="#e7ecf3" fontSize="11">
                    {format(bar.value)}
                  </text>
                </>
              ) : (
                <text x={x + slot.width / 2} y={height - 16} textAnchor="middle" fill="#8b97a8" fontSize="11">
                  {bar.label}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export function DepthChart(props: {
  bids: DepthLevel[];
  asks: DepthLevel[];
  width?: number;
  height?: number;
  ariaLabel?: string;
}) {
  const width = props.width ?? 640;
  const height = props.height ?? 220;
  const bids = cumulativeBook(props.bids, "bid");
  const asks = cumulativeBook(props.asks, "ask");
  const pad = { top: 16, right: 16, bottom: 28, left: 48 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const prices = [...bids.map((point) => point.price), ...asks.map((point) => point.price)];
  const qty = [...bids.map((point) => point.cumulative), ...asks.map((point) => point.cumulative)];
  const xExtent = paddedExtent(prices, 0.04);
  const yExtent = paddedExtent(qty, 0.08);
  const xOf = scaleLinear(xExtent.min, xExtent.max, 0, plotW);
  const yOf = scaleLinear(yExtent.min, yExtent.max, plotH, 0);
  const toPath = (points: typeof bids): ChartPoint[] => points.map((point) => ({ x: pad.left + xOf(point.price), y: pad.top + yOf(point.cumulative) }));
  const bidPath = toPath(bids);
  const askPath = toPath(asks);
  const yTicks = tickValues(0, yExtent.max, 3);
  const empty = bids.length === 0 && asks.length === 0;
  return (
    <div className="chart">
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={props.ariaLabel ?? "Order book depth"}>
        {yTicks.map((tick) => {
          const y = pad.top + yOf(tick);
          return (
            <g key={tick}>
              <line x1={pad.left} x2={width - pad.right} y1={y} y2={y} stroke="rgba(231,236,243,0.12)" />
              <text x={pad.left - 8} y={y + 4} textAnchor="end" fill="#8b97a8" fontSize="11">
                {formatChartNumber(tick)}
              </text>
            </g>
          );
        })}
        {bidPath.length > 0 && (
          <>
            <path d={areaPath(bidPath, pad.top + plotH)} fill="#8fd0a6" opacity="0.2" />
            <path d={linePath(bidPath)} fill="none" stroke="#8fd0a6" strokeWidth="1.75" />
          </>
        )}
        {props.bids.map((level, index) => {
          if (level.surplus !== true) return null;
          const point = bids.find((row) => row.price === level.price);
          if (!point) return null;
          return (
            <circle
              key={`surplus-${index}`}
              cx={pad.left + xOf(point.price)}
              cy={pad.top + yOf(point.cumulative)}
              r="4"
              fill="#ffd48a"
              stroke="#07080c"
              strokeWidth="1"
              data-surplus-bid="true"
            >
              <title>Surplus bid</title>
            </circle>
          );
        })}
        {askPath.length > 0 && (
          <>
            <path d={areaPath(askPath, pad.top + plotH)} fill="#e58b7a" opacity="0.2" />
            <path d={linePath(askPath)} fill="none" stroke="#e58b7a" strokeWidth="1.75" />
          </>
        )}
        {empty && (
          <text x={width / 2} y={height / 2} textAnchor="middle" fill="#8b97a8" fontSize="13">
            No open orders
          </text>
        )}
        {!empty && (
          <>
            <text x={pad.left} y={height - 8} fill="#8b97a8" fontSize="11">
              {formatChartNumber(xExtent.min)}
            </text>
            <text x={width - pad.right} y={height - 8} textAnchor="end" fill="#8b97a8" fontSize="11">
              {formatChartNumber(xExtent.max)}
            </text>
          </>
        )}
      </svg>
      <div className="chart-legend">
        <span>
          <i style={{ background: "#8fd0a6" }} />
          Bids
        </span>
        <span>
          <i style={{ background: "#e58b7a" }} />
          Asks
        </span>
      </div>
    </div>
  );
}

export function ChartFrame(props: { title: string; children: ReactNode; note?: string }) {
  return (
    <section className="chart-card">
      <h3>{props.title}</h3>
      {props.note && <p className="muted">{props.note}</p>}
      {props.children}
    </section>
  );
}
