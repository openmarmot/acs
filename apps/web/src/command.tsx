import { useEffect, useRef, useState, type ReactNode } from "react";
import { DepotMark } from "./kindBadge";
import { bodyLabel, formatTons, formatWhen } from "./format";
import { displayColor } from "./shipShape";
import {
  TokenRejected,
  cancelOrder,
  cancelStanding,
  commodityChoices,
  commodityLabel,
  formatCredits,
  freeCredits,
  loadCommand,
  publicMessage,
  quantityInput,
  standingParent,
  type BriefingView,
  type CommandSnapshot,
  type FleetView,
  type ReservationView,
} from "./control";
import { OrderTicket, RestingOrder, StandingOrderRow, StandingTicket, tradeBodies } from "./orders";
import { ConstructionDesk, FacilitySitesDesk, WarehouseDesk, type YardOnBody } from "./holdings";
import { FleetShipOps } from "./shipOps";
import { DealDesk, OfferDecision } from "./deals";

/**
 * `data-section-actions` is where a section's controls live.
 * Commodity orders and standing orders attach to Orders. Inventory rows bid and ask in place.
 * Fleet rows load, quote, launch, and list that ship.
 * Construction starts and cancels jobs. Warehouse rows list spare space, end a lease, or seize one.
 * Messages send mail and post offers. An offer row accepts, rejects, or cancels it.
 * An inventory reservation for an outgoing offer cancels that offer.
 */
function Section(props: { id: string; title: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="command-section" data-section={props.id}>
      <div className="section-head">
        <h3>{props.title}</h3>
        <div className="section-actions" data-section-actions={props.id}>
          {props.actions}
        </div>
      </div>
      {props.children}
    </section>
  );
}

function ReservationLine(props: { line: ReservationView; onCancel?: () => void; onCancelOffer?: () => void; busy?: boolean }) {
  const line = props.line;
  const where = line.bodyId ? bodyLabel(line.bodyId) : null;
  return (
    <div className="reserve">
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
      {props.onCancel && (
        <button type="button" className="textbtn" data-action="cancel-order" data-order-id={line.orderId ?? ""} disabled={props.busy} onClick={props.onCancel}>
          {props.busy ? "Cancelling…" : "Cancel"}
        </button>
      )}
      {props.onCancelOffer && (
        <button type="button" className="textbtn" data-action="cancel-offer" data-offer-id={line.offerId ?? ""} disabled={props.busy} onClick={props.onCancelOffer}>
          Cancel
        </button>
      )}
    </div>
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

function corpLabel(names: Record<string, string>, id: string, inline?: string | null): string {
  const named = inline?.trim();
  if (named) return named;
  return names[id] ?? id;
}

type Composer =
  | null
  | { where: "orders" }
  | { where: "standing" }
  | { where: "row"; bodyId: string; commodity: string; side: "buy" | "sell"; quantity: string };

export function CommandCenter(props: {
  corpId: string;
  fallback: { name: string; color: string };
  names: Record<string, string>;
  revision: number;
  focusBodyId: string;
  yards: readonly YardOnBody[];
  feeRate: number;
  simTime: number | null;
  getToken: () => string | null;
  onClose: () => void;
  onRelease: () => void;
  onRejected: () => void;
  onChanged: () => void;
  onIdentity: (corp: { id: string; name: string; color: string }) => void;
  onBriefing?: (briefing: BriefingView) => void;
  onSelectShip: (ship: { id: string; state: string; bodyId: string }) => void;
}) {
  const [snap, setSnap] = useState<CommandSnapshot | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [composer, setComposer] = useState<Composer>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [offerCancelId, setOfferCancelId] = useState<string | null>(null);
  const getTokenRef = useRef(props.getToken);
  const onRejectedRef = useRef(props.onRejected);
  const onIdentityRef = useRef(props.onIdentity);
  const onBriefingRef = useRef(props.onBriefing);
  getTokenRef.current = props.getToken;
  onRejectedRef.current = props.onRejected;
  onIdentityRef.current = props.onIdentity;
  onBriefingRef.current = props.onBriefing;

  useEffect(() => {
    setSnap(null);
    setProblem(null);
    setLoading(true);
    setComposer(null);
    setActionError(null);
    setBusyId(null);
    setOfferCancelId(null);
  }, [props.corpId]);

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
        onBriefingRef.current?.(next.briefing);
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
    void tick();
    return () => {
      cancel = true;
      if (timer) clearTimeout(timer);
    };
  }, [props.corpId, props.revision]);

  const briefing: BriefingView | null = snap?.briefing ?? null;
  const name = briefing?.corp.name ?? props.fallback.name;
  const color = displayColor(briefing?.corp.color || props.fallback.color);
  const orders = [...(briefing?.orders ?? [])].sort((a, b) => Number(a.fillableNow) - Number(b.fillableNow));
  const standing = [...(briefing?.standingOrders ?? [])].sort((a, b) => Number(a.fillableNow) - Number(b.fillableNow));
  const bodies = tradeBodies(briefing?.sites.map((site) => site.bodyId) ?? [], props.focusBodyId);
  const commodities = commodityChoices([
    ...(briefing?.sites.flatMap((site) => site.stock.map((item) => item.commodity)) ?? []),
    ...orders.map((order) => order.commodity),
    ...standing.map((order) => order.commodity),
  ]);

  const runCancel = async (kind: "order" | "standing", id: string) => {
    const token = props.getToken();
    if (!token) {
      props.onRejected();
      return;
    }
    setBusyId(id);
    setActionError(null);
    try {
      if (kind === "order") await cancelOrder(token, id);
      else await cancelStanding(token, id);
      props.onChanged();
    } catch (err) {
      if (err instanceof TokenRejected) {
        props.onRejected();
        return;
      }
      const message = err instanceof Error ? err.message : "Request failed.";
      setActionError(publicMessage(message, token));
    } finally {
      setBusyId(null);
    }
  };

  const openRow = (bodyId: string, commodity: string, side: "buy" | "sell", quantity: string) => {
    setActionError(null);
    setComposer((current) => {
      if (current?.where === "row" && current.bodyId === bodyId && current.commodity === commodity && current.side === side) return null;
      return { where: "row", bodyId, commodity, side, quantity };
    });
  };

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
                <b>{formatCredits(freeCredits(briefing.corp.credits, briefing.corp.reservedCredits))}</b> free ·{" "}
                <b data-unpaid-fees={briefing.corp.unpaidFees}>{formatCredits(briefing.corp.unpaidFees)}</b> unpaid fees ·{" "}
                <b data-residents={briefing.corp.residentCount}>{briefing.corp.residentCount.toLocaleString()}</b> residents ·{" "}
                <b data-payroll={briefing.corp.payrollPerDay}>{formatCredits(briefing.corp.payrollPerDay)}</b> cr/day payroll ·{" "}
                <b data-city-tax={briefing.corp.cityTaxPerDay}>{formatCredits(briefing.corp.cityTaxPerDay)}</b> cr/day city tax
                {briefing.corp.spendingBlocked ? <span className="warn"> · can't spend (sell and cancel still work)</span> : null}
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
        {actionError && (
          <p className="warn" role="alert">
            {actionError}
          </p>
        )}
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
                        {site.depot ? <DepotMark /> : null}
                        <span className="muted"> · {formatTons(site.freeStorageTons)} t free</span>
                      </h4>
                      {site.stock.length === 0 && <p className="muted">Nothing stored.</p>}
                      {site.stock.map((item) => {
                        const rowTicket =
                          composer?.where === "row" && composer.bodyId === site.bodyId && composer.commodity === item.commodity ? composer : null;
                        return (
                          <div key={item.commodity} className="stock" data-commodity={item.commodity}>
                            <div className="stock-head">
                              <div>
                                <b>{commodityLabel(item.commodity)}</b> {formatTons(item.tons)} t
                                {item.reservedTons > 1e-6 ? <span className="muted"> · {formatTons(item.reservedTons)} t reserved</span> : null}
                              </div>
                              <span className="inline-actions">
                                <button
                                  type="button"
                                  className="textbtn"
                                  data-action="bid"
                                  data-commodity={item.commodity}
                                  data-body={site.bodyId}
                                  onClick={() => openRow(site.bodyId, item.commodity, "buy", "")}
                                >
                                  Bid
                                </button>
                                <button
                                  type="button"
                                  className="textbtn"
                                  data-action="ask"
                                  data-commodity={item.commodity}
                                  data-body={site.bodyId}
                                  onClick={() => openRow(site.bodyId, item.commodity, "sell", quantityInput(item.tons - item.reservedTons))}
                                >
                                  Ask
                                </button>
                              </span>
                            </div>
                            {item.reservations.map((line, index) => {
                              const owned = line.orderId ? briefing.orders.some((order) => order.id === line.orderId) : false;
                              const offer = line.offerId ? briefing.offers.outgoing.find((row) => row.id === line.offerId) ?? null : null;
                              return (
                                <div key={`${line.orderId ?? line.offerId ?? "lock"}-${index}`}>
                                  <ReservationLine
                                    line={line}
                                    busy={line.orderId != null && busyId === line.orderId}
                                    onCancel={owned && line.orderId ? () => void runCancel("order", line.orderId as string) : undefined}
                                    onCancelOffer={offer ? () => setOfferCancelId((current) => (current === offer.id ? null : offer.id)) : undefined}
                                  />
                                  {offer && offerCancelId === offer.id && (
                                    <OfferDecision
                                      offer={offer}
                                      action="cancel"
                                      names={props.names}
                                      getToken={props.getToken}
                                      onChanged={props.onChanged}
                                      onRejected={props.onRejected}
                                      onDismiss={() => setOfferCancelId(null)}
                                    />
                                  )}
                                </div>
                              );
                            })}
                            {rowTicket && (
                              <OrderTicket
                                key={`${rowTicket.side}:${rowTicket.commodity}`}
                                ticket="inventory"
                                bodies={[{ id: site.bodyId, label: bodyLabel(site.bodyId) }]}
                                fixedBodyId={site.bodyId}
                                lock={{ commodity: item.commodity, side: rowTicket.side }}
                                initialQuantity={rowTicket.quantity}
                                commodities={commodities}
                                feeRate={props.feeRate}
                                getToken={props.getToken}
                                onChanged={props.onChanged}
                                onRejected={props.onRejected}
                                onDismiss={() => setComposer(null)}
                              />
                            )}
                          </div>
                        );
                      })}
                    </section>
                  ))}
                </Section>
                <Section id="facility-sites" title="Facility sites">
                  <FacilitySitesDesk
                    bodies={briefing.facilitySites}
                    yards={props.yards}
                    getToken={props.getToken}
                    onRejected={props.onRejected}
                    onChanged={props.onChanged}
                  />
                </Section>
                <Section id="construction" title="Construction">
                  <ConstructionDesk
                    corpId={props.corpId}
                    jobs={briefing.constructions}
                    sites={briefing.sites}
                    plots={briefing.facilitySites.flatMap((body) => body.sites)}
                    yards={props.yards}
                    focusBodyId={props.focusBodyId}
                    getToken={props.getToken}
                    onRejected={props.onRejected}
                    onChanged={props.onChanged}
                  />
                </Section>
                <Section id="warehouse" title="Warehouse space">
                  <WarehouseDesk sites={briefing.sites} getToken={props.getToken} onRejected={props.onRejected} onChanged={props.onChanged} />
                </Section>
                <Section
                  id="orders"
                  title="Orders"
                  actions={
                    <>
                      <button
                        type="button"
                        className="textbtn"
                        data-action="place-order"
                        data-place="orders"
                        onClick={() => {
                          setActionError(null);
                          setComposer((current) => (current?.where === "orders" ? null : { where: "orders" }));
                        }}
                      >
                        Place order
                      </button>
                      <button
                        type="button"
                        className="textbtn"
                        data-action="place-standing"
                        onClick={() => {
                          setActionError(null);
                          setComposer((current) => (current?.where === "standing" ? null : { where: "standing" }));
                        }}
                      >
                        Standing order
                      </button>
                    </>
                  }
                >
                  {composer?.where === "orders" && (
                    <OrderTicket
                      ticket="orders"
                      bodies={bodies}
                      commodities={commodities}
                      feeRate={props.feeRate}
                      getToken={props.getToken}
                      onChanged={props.onChanged}
                      onRejected={props.onRejected}
                      onDismiss={() => setComposer(null)}
                    />
                  )}
                  {composer?.where === "standing" && (
                    <StandingTicket
                      bodies={bodies}
                      commodities={commodities}
                      getToken={props.getToken}
                      onChanged={props.onChanged}
                      onRejected={props.onRejected}
                      onDismiss={() => setComposer(null)}
                    />
                  )}
                  {orders.length === 0 && <p className="muted">No open orders.</p>}
                  {orders.map((order) => (
                    <RestingOrder
                      key={order.id}
                      order={order}
                      detail
                      alerts={briefing.alerts}
                      parent={standingParent(order.id, standing)}
                      busy={busyId === order.id}
                      onCancel={() => void runCancel("order", order.id)}
                    />
                  ))}
                  <h4>Standing</h4>
                  {standing.length === 0 && <p className="muted">No standing orders.</p>}
                  {standing.map((order) => (
                    <StandingOrderRow key={order.id} order={order} busy={busyId === order.id} onDelete={() => void runCancel("standing", order.id)} />
                  ))}
                </Section>
              </div>
              <div>
                <Section id="fleet" title="Fleet">
                  {briefing.fleet.length === 0 && <p className="muted">No ships.</p>}
                  {briefing.fleet.map((ship) => (
                    <div key={ship.id} className="fleet-ship" data-ship-id={ship.id}>
                      <button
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
                      <FleetShipOps
                        shipId={ship.id}
                        hint={`${ship.state}|${ship.bodyId ?? ""}|${ship.from ?? ""}|${ship.to ?? ""}|${ship.tank}|${ship.cargo}`}
                        revision={props.revision}
                        sites={briefing.sites}
                        getToken={props.getToken}
                        onRejected={props.onRejected}
                        onChanged={props.onChanged}
                      />
                    </div>
                  ))}
                </Section>
                <Section id="messages" title="Messages">
                  <DealDesk
                    selfId={briefing.corp.id}
                    names={props.names}
                    simTime={props.simTime}
                    focusBodyId={props.focusBodyId}
                    sites={briefing.sites}
                    incoming={briefing.offers.incoming}
                    outgoing={briefing.offers.outgoing}
                    expiring={snap?.expiringOffers ?? []}
                    showOffers
                    getToken={props.getToken}
                    onChanged={props.onChanged}
                    onRejected={props.onRejected}
                  />
                  {snap?.mailError && <p className="warn">{snap.mailError}</p>}
                  <h4>Inbox</h4>
                  {snap && snap.inbox.length === 0 && <p className="muted">Inbox is empty.</p>}
                  <ul className="feed">
                    {(snap?.inbox ?? []).map((message) => (
                      <li key={message.id}>
                        <time>
                          From {corpLabel(props.names, message.fromCorpId, message.fromCorpName)}
                          {message.bodyId ? ` · ${message.bodyName?.trim() || bodyLabel(message.bodyId)}` : ""}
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
                          To {corpLabel(props.names, message.toCorpId, message.toCorpName)}
                          {message.bodyId ? ` · ${message.bodyName?.trim() || bodyLabel(message.bodyId)}` : ""}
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
