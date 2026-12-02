import { useState } from "react";

export interface PublicEvent {
  id: number;
  type: string;
  message: string;
}

const SHOWN = 12;

/** Compact public-event list over the map. Collapsed shows the newest line. */
export function EventTicker(props: { events: readonly PublicEvent[] }) {
  const [open, setOpen] = useState(false);
  const newest = props.events.slice(-SHOWN).reverse();
  const latest = newest[0];
  return (
    <aside className={open ? "ticker open" : "ticker"} data-ticker="events" data-open={open ? "true" : "false"}>
      <button type="button" className="ticker-toggle" aria-expanded={open} onClick={() => setOpen((current) => !current)}>
        <span>Events</span>
        <span className="ticker-state">{open ? "Hide" : "Show"}</span>
      </button>
      {open ? (
        <ul className="feed">
          {newest.length === 0 && <li>No public events yet.</li>}
          {newest.map((event) => (
            <li key={event.id}>
              <time>{event.type.replaceAll("_", " ")}</time>
              {event.message}
            </li>
          ))}
        </ul>
      ) : (
        <p className="ticker-latest">{latest ? latest.message : "No public events yet."}</p>
      )}
    </aside>
  );
}
