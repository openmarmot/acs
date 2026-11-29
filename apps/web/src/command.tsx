import { useEffect, useRef, useState, type ReactNode } from "react";
import { bodyLabel, formatTons, formatWhen } from "./format";
import { displayColor } from "./shipShape";
import {
  TokenRejected,
  commodityLabel,
  formatCredits,
  freeCredits,
  loadCommand,
  lockSummary,
  publicMessage,
  type BriefingView,
  type CommandSnapshot,
  type FleetView,
  type ReservationView,
} from "./control";

/**
 * Each section's `data-section-actions` slot is empty in this PR.
 * Later controls attach there: orders, launch and load, construction, offers and messages.
 */
function Section(props: { id: string; title: string; children: ReactNode }) {
  return (
    <section className="command-section" data-section={props.id}>
      <div className="section-head">
        <h3>{props.title}</h3>
        <div className="section-actions" data-section-actions={props.id} />
      </div>
      {props.children}
    </section>
  );
}

function ReservationLine(props: { line: ReservationView }) {
  const line = props.line;
  const where = line.bodyId ? bodyLabel(line.bodyId) : null;
  return (
    <p className="reserve">
      {formatTons(line.tons)} t reserved
      {line.orderId ? (
        <>
          {" "}
          · {line.side ?? "order"} · <span className="mono">{line.orderId}</span>
          {line.price != null ? ` · ${formatCredits(line.price)} cr` : ""}
          {where ? ` · ${where}` : ""}
        </>
      ) : line.offerId ? (
        <>
          {" "}
          · offer · <span className="mono">{line.offerId}</span>
          {where ? ` · ${where}` : ""}
        </>
      ) : where ? (
        <> · {where}</>
      ) : null}
    </p>
  );
}

function fleetPlace(ship: FleetView): string {
  if (ship.state === "in_transit") {
    const from = ship.from ? bodyLabel(ship.from) : "unknown";
    const to = ship.to ? bodyLabel(ship.to) : "unknown";
    return `In transit, ${from} → ${to}`;
  }
  if (ship.to) {
    const at = ship.bodyId ? bodyLabel(ship.bodyId) : ship.from ? bodyLabel(ship.from) : "orbit";
    return `At ${at}, waiting to depart for ${bodyLabel(ship.to)}`;
  }
  return ship.bodyId ? `Orbiting ${bodyLabel(ship.bodyId)}` : "Orbiting";
}

function corpLabel(names: Record<string, string>, id: string): string {
  return names[id] ?? id;
}

export function CommandCenter(props: {
  corpId: string;
  fallback: { name: string; color: string };
  names: Record<string, string>;
  getToken: () => string | null;
  onClose: () => void;
  onRelease: () => void;
  onRejected: () => void;
  onIdentity: (corp: { id: string; name: string; color: string }) => void;
  onSelectShip: (ship: { id: string; state: string; bodyId: string }) => void;
}) {
  const [snap, setSnap] = useState<CommandSnapshot | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const getTokenRef = useRef(props.getToken);
  const onRejectedRef = useRef(props.onRejected);
  const onIdentityRef = useRef(props.onIdentity);
  getTokenRef.current = props.getToken;
  onRejectedRef.current = props.onRejected;
  onIdentityRef.current = props.onIdentity;

  useEffect(() => {
    let cancel = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      const token = getTokenRef.current();
      if (!token) return;
      try {
        const next = await loadCommand(token);
        if (cancel) return;
        setSnap(next);
        setProblem(null);
        setLoading(false);
        onIdentityRef.current(next.briefing.corp);
      } catch (err) {
        if (cancel) return;
        if (err instanceof TokenRejected) {
          onRejectedRef.current();
          return;
        }
        const message = err instanceof Error ? err.message : "Could not load the briefing.";
        setProblem(publicMessage(message, token));
        setLoading(false);
      }
      if (!cancel) timer = setTimeout(() => void tick(), 3000);
    };
    setSnap(null);
    setProblem(null);
    setLoading(true);
    void tick();
    return () => {
      cancel = true;
      if (timer) clearTimeout(timer);
    };
  }, [props.corpId]);

  const briefing: BriefingView | null = snap?.briefing ?? null;
  const name = briefing?.corp.name ?? props.fallback.name;
  const color = displayColor(briefing?.corp.color || props.fallback.color);
  const orders = [...(briefing?.orders ?? [])].sort((a, b) => Number(a.fillableNow) - Number(b.fillableNow));

  return (
    <div className="sheet-back command" onClick={props.onClose}>
      <div
        className="sheet command"
        data-panel="command"
        role="dialog"
        aria-label={`You are ${name}`}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="sheet-head">
          <div>
            <p className="kicker">Command center</p>
            <h2 className="corptitle" data-you-are={name} style={{ color }}>
              <span className="swatch" data-corp-color={color} style={{ background: color }} />
              You are {name}
            </h2>
            {briefing && (
              <p className="stats">
                <b>{formatCredits(briefing.corp.credits)}</b> credits · <b>{formatCredits(briefing.corp.reservedCredits)}</b> reserved ·{" "}
                <b>{formatCredits(freeCredits(briefing.corp.credits, briefing.corp.reservedCredits))}</b> free
              </p>
            )}
          </div>
          <div className="head-actions">
            <button type="button" className="textbtn" data-action="release-control" onClick={props.onRelease}>
              Release
            </button>
            <button type="button" className="textbtn" onClick={props.onClose}>
              Close
            </button>
          </div>
        </div>
        {loading && !briefing && <p className="muted">Loading the briefing…</p>}
        {problem && <p className="warn">{problem}</p>}
        {briefing && (
          <>
            <Section id="alerts" title="Alerts">
              {briefing.alerts.length === 0 && <p className="muted">No alerts.</p>}
              <ul className="feed">
                {briefing.alerts.map((alert, index) => (
                  <li key={`${alert}-${index}`} className="warn">
                    {alert}
                  </li>
                ))}
              </ul>
            </Section>
            <div className="command-grid">
              <div>
                <Section id="inventory" title="Inventory">
                  {briefing.sites.length === 0 && <p className="muted">Nothing stored yet.</p>}
                  {briefing.sites.map((site) => (
                    <section key={site.bodyId} className="loc" data-site={site.bodyId}>
                      <h4>
                        {bodyLabel(site.bodyId)}
                        <span className="muted"> · {formatTons(site.freeStorageTons)} t free</span>
                      </h4>
                      {site.stock.length === 0 && <p className="muted">Nothing stored.</p>}
                      {site.stock.map((item) => (
                        <div key={item.commodity} className="stock" data-commodity={item.commodity}>
                          <div>
                            <b>{commodityLabel(item.commodity)}</b> {formatTons(item.tons)} t
                            {item.reservedTons > 1e-6 ? <span className="muted"> · {formatTons(item.reservedTons)} t reserved</span> : null}
                          </div>
                          {item.reservations.map((line, index) => (
                            <ReservationLine key={`${line.orderId ?? line.offerId ?? "lock"}-${index}`} line={line} />
                          ))}
                        </div>
                      ))}
                    </section>
                  ))}
                </Section>
                <Section id="construction" title="Construction">
                  {briefing.constructions.length === 0 && <p className="muted">Nothing under construction.</p>}
                  {briefing.constructions.map((job) => (
                    <p key={job.id} className="asset">
                      <b>{job.name ?? job.recipe.replaceAll("_", " ")}</b>
                      <span className="muted">
                        {" "}
                        · {job.recipe.replaceAll("_", " ")}
                        {job.bodyId ? ` · ${bodyLabel(job.bodyId)}` : ""}
                        {job.completesIso ? ` · completes ${formatWhen(job.completesIso)}` : ""}
                      </span>
                      <span className="id">{job.id}</span>
                    </p>
                  ))}
                </Section>
                <Section id="orders" title="Orders">
                  {orders.length === 0 && <p className="muted">No open orders.</p>}
                  {orders.map((order) => (
                    <article key={order.id} className={order.fillableNow ? "order" : "order blocked"} data-order-id={order.id}>
                      <div>
                        <b>{commodityLabel(order.commodity)}</b>
                        <span className="muted">
                          {" "}
                          · {order.side} · {formatTons(order.qty)} t · {formatCredits(order.price)} cr
                          {order.bodyId ? ` · ${bodyLabel(order.bodyId)}` : ""}
                        </span>
                      </div>
                      <span className="id">{order.id}</span>
                      {!order.fillableNow && (
                        <p className="warn">
                          {order.reason || "Cannot fill right now"}. Locks {lockSummary(order)}.
                        </p>
                      )}
                    </article>
                  ))}
                  {briefing.standingOrderCount > 0 && (
                    <p className="muted">
                      {briefing.standingOrderCount} standing {briefing.standingOrderCount === 1 ? "order is" : "orders are"} also running.
                    </p>
                  )}
                </Section>
              </div>
              <div>
                <Section id="fleet" title="Fleet">
                  {briefing.fleet.length === 0 && <p className="muted">No ships.</p>}
                  {briefing.fleet.map((ship) => (
                    <button
                      key={ship.id}
                      type="button"
                      className="shipbtn"
                      data-ship-id={ship.id}
                      onClick={() =>
                        props.onSelectShip({
                          id: ship.id,
                          state: ship.state,
                          bodyId: ship.bodyId ?? ship.from ?? "",
                        })
                      }
                    >
                      <b>{ship.name}</b>
                      <span className="muted"> · {fleetPlace(ship)}</span>
                      <div className="muted">
                        Tank {formatTons(ship.tank)} t · cargo {formatTons(ship.cargo)} / {formatTons(ship.capacity)} t
                      </div>
                    </button>
                  ))}
                </Section>
                <Section id="messages" title="Messages">
                  <div data-section="offers">
                    <h4>Offers</h4>
                    <p className="muted">
                      {briefing.offerCounts.incoming} incoming, {briefing.offerCounts.outgoing} outgoing.
                    </p>
                  </div>
                  {snap?.mailError && <p className="warn">{snap.mailError}</p>}
                  <h4>Inbox</h4>
                  {snap && snap.inbox.length === 0 && <p className="muted">Inbox is empty.</p>}
                  <ul className="feed">
                    {(snap?.inbox ?? []).map((message) => (
                      <li key={message.id}>
                        <time>
                          From {corpLabel(props.names, message.fromCorpId)}
                          {message.bodyId ? ` · ${bodyLabel(message.bodyId)}` : ""}
                          {message.iso ? ` · ${formatWhen(message.iso)}` : ""}
                        </time>
                        {message.text}
                      </li>
                    ))}
                  </ul>
                  <h4>Sent</h4>
                  {snap && snap.sent.length === 0 && <p className="muted">Nothing sent.</p>}
                  <ul className="feed">
                    {(snap?.sent ?? []).map((message) => (
                      <li key={message.id}>
                        <time>
                          To {corpLabel(props.names, message.toCorpId)}
                          {message.bodyId ? ` · ${bodyLabel(message.bodyId)}` : ""}
                          {message.iso ? ` · ${formatWhen(message.iso)}` : ""}
                        </time>
                        {message.text}
                      </li>
                    ))}
                  </ul>
                </Section>
                <Section id="events" title="Recent events">
                  {snap?.eventsError && <p className="warn">{snap.eventsError}</p>}
                  {snap && snap.events.length === 0 && !snap.eventsError && <p className="muted">No events yet.</p>}
                  <ul className="feed">
                    {(snap?.events ?? []).map((event) => (
                      <li key={event.id}>
                        <time>
                          {event.iso ? `${formatWhen(event.iso)} · ` : ""}
                          {event.type.replaceAll("_", " ")}
                        </time>
                        {event.message}
                      </li>
                    ))}
                  </ul>
                </Section>
              </div>
            </div>
            <p className="muted command-note">This browser holds the token. Keep port 8787 off the public internet.</p>
          </>
        )}
      </div>
    </div>
  );
}
