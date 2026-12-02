import { useEffect, useMemo, useState } from "react";
import { activityBand, activityPhrase } from "./activity";
import { Sparkline } from "./charts";
import { formatCredits } from "./control";
import { FullPanel } from "./FullPanel";
import { displayColor } from "./shipShape";

export { MarketsOverview } from "./marketsPanel";
export { SystemOverview } from "./solarSystemPanel";

interface LeaderRow {
  id: string;
  name: string;
  credits: number;
  population: number;
  ships: number;
  facilities: number;
  color?: string;
  lastActiveMs: number | null;
}

interface CorpHistoryPoint {
  simTime: number;
  corpId: string;
  credits: number;
  netWorth: number;
}

function usePoll<T>(url: string | null, parse: (body: unknown) => T | null, deps: readonly unknown[]): { data: T | null; error: string | null } {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!url) return;
    let cancel = false;
    const load = async () => {
      try {
        const res = await fetch(url);
        const body: unknown = await res.json().catch(() => null);
        if (cancel) return;
        const next = res.ok ? parse(body) : null;
        if (!next) {
          setError("Could not load this view.");
          return;
        }
        setData(next);
        setError(null);
      } catch {
        if (!cancel) setError("Could not load this view.");
      }
    };
    void load();
    const timer = setInterval(() => void load(), 5000);
    return () => {
      cancel = true;
      clearInterval(timer);
    };
    // The caller passes a fresh parser; the url and deps decide when to resubscribe.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, ...deps]);
  return { data, error };
}

export function CorporationsOverview(props: { rows: LeaderRow[]; now: number; esc: boolean; onClose: () => void; onOpen: (id: string) => void }) {
  const history = usePoll(
    "/api/history/corporations?limit=5000",
    (body) => {
      const points = (body as { points?: CorpHistoryPoint[] } | null)?.points;
      return Array.isArray(points) ? points : null;
    },
    [],
  );
  const series = useMemo(() => {
    const grouped = new Map<string, number[]>();
    for (const point of history.data ?? []) {
      const list = grouped.get(point.corpId) ?? [];
      list.push(point.netWorth);
      grouped.set(point.corpId, list);
    }
    return grouped;
  }, [history.data]);
  const rows = [...props.rows].sort((a, b) => b.credits - a.credits || a.name.localeCompare(b.name));
  return (
    <FullPanel
      title="Corporations"
      kicker="Leaderboard"
      lede={`${rows.length} ${rows.length === 1 ? "corporation" : "corporations"}. Credits are live. The line is marked-to-mid net worth, sampled once a sim day.`}
      esc={props.esc}
      onClose={props.onClose}
    >
      {history.error && <p className="warn">{history.error}</p>}
      {rows.length === 0 && <p className="muted">No corporations yet.</p>}
      {rows.length > 0 && (
        <table className="summary-table">
          <thead>
            <tr>
              <th>Corporation</th>
              <th>Credits</th>
              <th>Net worth</th>
              <th>People</th>
              <th>Ships</th>
              <th>Plants</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const band = activityBand(row.lastActiveMs, props.now);
              const worth = series.get(row.id);
              return (
                <tr key={row.id}>
                  <td>
                    <button type="button" className="rowbtn namebtn" data-corp-id={row.id} onClick={() => props.onOpen(row.id)}>
                      <span className="swatch" style={{ background: displayColor(row.color) }} />
                      <span className={`dot ${band}`} title={activityPhrase(row.lastActiveMs, props.now)} />
                      <span>{row.name}</span>
                    </button>
                  </td>
                  <td className="num">{formatCredits(row.credits)}</td>
                  <td>{worth && worth.length > 0 ? <Sparkline values={worth} title={`${row.name} net worth`} /> : <span className="muted">—</span>}</td>
                  <td className="num">{row.population}</td>
                  <td className="num">{row.ships}</td>
                  <td className="num">{row.facilities}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </FullPanel>
  );
}
