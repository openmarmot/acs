import { useMemo, useState } from "react";
import { bodyLabel, flightBlurb, statusLabel } from "./format";
import { displayColor } from "./shipShape";

export interface ShipListRow {
  id: string;
  name: string;
  class: string;
  ownerId: string;
  ownerName: string;
  state: string;
  status: string;
  bodyId: string;
  flight: {
    fromBodyId: string;
    toBodyId: string;
    departAt: number;
    arriveAt: number;
    departIso: string;
    arriveIso: string;
  } | null;
}

type SortKey = "owner" | "name" | "status" | "place";

const STATUS_RANK: Record<string, number> = { in_transit: 0, departing: 1, orbiting: 2 };

function placeKey(ship: ShipListRow): string {
  if (ship.flight) return `${bodyLabel(ship.flight.fromBodyId)} ${bodyLabel(ship.flight.toBodyId)}`;
  return bodyLabel(ship.bodyId);
}

export function ShipsPanel(props: {
  ships: ShipListRow[];
  colors: Record<string, string | undefined>;
  loading: boolean;
  error: string | null;
  highlightId: string | null;
  onClose: () => void;
  onSelect: (ship: ShipListRow) => void;
}) {
  const [owner, setOwner] = useState("all");
  const [sort, setSort] = useState<SortKey>("owner");
  const owners = useMemo(() => [...new Set(props.ships.map((ship) => ship.ownerName))].sort((a, b) => a.localeCompare(b)), [props.ships]);
  const rows = useMemo(() => {
    const filtered = owner === "all" ? props.ships : props.ships.filter((ship) => ship.ownerName === owner);
    const copy = [...filtered];
    copy.sort((a, b) => {
      const byName = a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
      if (sort === "name") return byName;
      if (sort === "status") return (STATUS_RANK[a.status] ?? 9) - (STATUS_RANK[b.status] ?? 9) || byName;
      if (sort === "place") return placeKey(a).localeCompare(placeKey(b)) || byName;
      return a.ownerName.localeCompare(b.ownerName) || byName;
    });
    return copy;
  }, [props.ships, owner, sort]);

  return (
    <div className="sheet-back ships" onClick={props.onClose}>
      <div className="sheet ships" data-panel="ships" onClick={(event) => event.stopPropagation()} role="dialog" aria-label="Ships">
        <div className="sheet-head">
          <div>
            <h2>Ships</h2>
            <p className="muted">Every hull in the system. Choose one to frame it and open its card.</p>
          </div>
          <button type="button" className="textbtn" onClick={props.onClose}>
            Close
          </button>
        </div>
        <div className="toolbar">
          <label>
            Owner{" "}
            <select value={owner} aria-label="Filter by owner" onChange={(event) => setOwner(event.target.value)}>
              <option value="all">All</option>
              {owners.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <span className="muted">{rows.length} shown</span>
        </div>
        {props.loading && props.ships.length === 0 && <p className="muted">Loading ships…</p>}
        {props.error && <p className="warn">{props.error}</p>}
        {!props.loading && rows.length === 0 && !props.error && <p className="muted">No ships match.</p>}
        {rows.length > 0 && (
          <table className="ship-table">
            <thead>
              <tr>
                <th>
                  <button type="button" className={sort === "name" ? "sortbtn on" : "sortbtn"} onClick={() => setSort("name")}>
                    Ship
                  </button>
                </th>
                <th>
                  <button type="button" className={sort === "owner" ? "sortbtn on" : "sortbtn"} onClick={() => setSort("owner")}>
                    Owner
                  </button>
                </th>
                <th>
                  <button type="button" className={sort === "status" ? "sortbtn on" : "sortbtn"} onClick={() => setSort("status")}>
                    Status
                  </button>
                </th>
                <th>
                  <button type="button" className={sort === "place" ? "sortbtn on" : "sortbtn"} onClick={() => setSort("place")}>
                    Place
                  </button>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((ship) => (
                <tr key={ship.id} className={ship.id === props.highlightId ? "pick on" : "pick"} data-ship-id={ship.id}>
                  <td>
                    <button type="button" className="shipbtn" onClick={() => props.onSelect(ship)}>
                      <span>{ship.name}</span>
                      <span className="id">{ship.id}</span>
                    </button>
                  </td>
                  <td>
                    <span className="owner">
                      <span className="swatch" style={{ background: displayColor(props.colors[ship.ownerId]) }} />
                      {ship.ownerName}
                    </span>
                  </td>
                  <td>{statusLabel(ship.status)}</td>
                  <td>{flightBlurb(ship)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
