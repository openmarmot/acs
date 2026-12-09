import { useEffect, useId, useState } from "react";
import { BODIES } from "@acs/astro";
import { bodyChoiceLabel, bodyLabel, formatTons, formatWhen } from "./format";
import {
  CANCEL_LAUNCH_NOTE,
  COMMODITIES,
  FLIGHT_COST_NOTE,
  LIST_SHIP_NOTE,
  TokenRejected,
  cargoResultNote,
  cargoRoute,
  cancelShipLaunch,
  flightKindLabel,
  formatAmount,
  launchShip,
  listShipForSale,
  loadCommodityLabel,
  moveShipCargo,
  orderQuoteLegs,
  parsePositive,
  parseShipAction,
  publicMessage,
  quoteShip,
  shipActionMode,
  siteStockLine,
  unloadChoices,
  unloadCommodityLabel,
  unlistShip,
  type FlightLegView,
  type FlightQuoteView,
  type ShipActionView,
  type SiteView,
} from "./control";

/**
 * Actions for a ship the controlled corporation owns.
 * Quote and launch figures are copied from the server response.
 * Propellant is the tank. Every other commodity is the hold.
 */

type Panel = "load" | "unload" | "quote" | "list" | "unlist" | "cancel";

function destinations(bodyId: string): Array<{ id: string; label: string }> {
  return BODIES.filter((body) => body.kind !== "star" && body.id !== bodyId)
    .map((body) => ({ id: body.id, label: bodyChoiceLabel(body) }))
    .sort((a, b) => a.label.localeCompare(b.label) || a.id.localeCompare(b.id));
}

function stockAt(sites: readonly SiteView[], bodyId: string, commodity: string): { tons: number; reservedTons: number } | null {
  const site = sites.find((row) => row.bodyId === bodyId);
  const stock = site?.stock.find((row) => row.commodity === commodity);
  return stock ? { tons: stock.tons, reservedTons: stock.reservedTons } : null;
}

function RouteLines(props: { route: { commodity: string; quantity: string; source: string; destination: string } }) {
  return (
    <div className="route" data-cargo-route>
      <div>
        <b>Commodity.</b> {props.route.commodity}
      </div>
      <div>
        <b>Quantity.</b> {props.route.quantity}
      </div>
      <div>
        <b>Source.</b> {props.route.source}
      </div>
      <div>
        <b>Destination.</b> {props.route.destination}
      </div>
    </div>
  );
}

/** One decimal, so a short coast's spare-parts offset does not round away. */
function arrivalPercent(condition: number): string {
  if (!Number.isFinite(condition)) return "0.0";
  const pct = Math.min(100, Math.max(0, condition * 100));
  return (Math.round(pct * 10) / 10).toFixed(1);
}

function arrivalNote(leg: FlightLegView): string {
  if (leg.arrivalConditionWithParts == null || leg.arrivalConditionWithoutParts == null) return "";
  return ` Arrival condition ${arrivalPercent(leg.arrivalConditionWithParts)}% with the parts aboard, ${arrivalPercent(leg.arrivalConditionWithoutParts)}% without spare parts.`;
}

function LegFigures(props: { leg: FlightLegView }) {
  const leg = props.leg;
  return (
    <dl className="leg-figures">
      <dt>Burn</dt>
      <dd>{formatAmount(leg.propellantBurn)} t</dd>
      <dt>Tank after</dt>
      <dd>{formatAmount(leg.tankAfter)} t</dd>
      <dt>Departs</dt>
      <dd>{formatWhen(leg.departIso)}</dd>
      <dt>Arrives</dt>
      <dd>{formatWhen(leg.arriveIso)}</dd>
      {leg.deltaV != null && (
        <>
          <dt>Δv</dt>
          <dd>{formatAmount(leg.deltaV)} km/s</dd>
        </>
      )}
      {leg.shortfall != null && leg.shortfall > 1e-6 && (
        <>
          <dt>Shortfall</dt>
          <dd>{formatAmount(leg.shortfall)} t</dd>
        </>
      )}
      {leg.arrivalConditionWithParts != null && leg.arrivalConditionWithoutParts != null && (
        <>
          <dt>Arrival with parts</dt>
          <dd data-arrival="with-parts">{arrivalPercent(leg.arrivalConditionWithParts)}%</dd>
          <dt>Arrival without spare parts</dt>
          <dd data-arrival="without-parts">{arrivalPercent(leg.arrivalConditionWithoutParts)}%</dd>
        </>
      )}
    </dl>
  );
}

function useAuth(props: { getToken: () => string | null; onRejected: () => void }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: (token: string) => Promise<void>) => {
    const token = props.getToken();
    if (!token) {
      props.onRejected();
      return;
    }
    setPending(true);
    setError(null);
    try {
      await fn(token);
    } catch (err) {
      if (err instanceof TokenRejected) {
        props.onRejected();
        return;
      }
      const message = err instanceof Error ? err.message : "Request failed.";
      setError(publicMessage(message, token));
    } finally {
      setPending(false);
    }
  };
  return { pending, error, setError, run };
}

function CargoTicket(props: {
  ship: ShipActionView;
  direction: "load" | "unload";
  sites: readonly SiteView[];
  getToken: () => string | null;
  onRejected: () => void;
  onDone: (note: string) => void;
  onDismiss: () => void;
}) {
  const uid = useId();
  const choices = unloadChoices(props.ship);
  const [commodity, setCommodity] = useState(props.direction === "unload" ? (choices[0]?.commodity ?? "") : "propellant");
  const [quantity, setQuantity] = useState("");
  const [phase, setPhase] = useState<"edit" | "review">("edit");
  const { pending, error, setError, run } = useAuth(props);
  const place = props.ship.bodyName || bodyLabel(props.ship.bodyId);
  const parsed = parsePositive(quantity, "Quantity");
  const route =
    parsed.ok && commodity
      ? cargoRoute({
          direction: props.direction,
          commodity,
          tons: parsed.value,
          shipName: props.ship.name,
          placeLabel: place,
        })
      : null;
  const siteLine = commodity ? siteStockLine(stockAt(props.sites, props.ship.bodyId, commodity), commodity, place) : null;
  const holdPropellant = (props.ship.cargo.propellant ?? 0) > 1e-4;
  const title = props.direction === "load" ? "Load" : "Unload";

  const review = () => {
    if (props.direction === "unload" && choices.length === 0) {
      setError("The tank is empty and the hold has no cargo to unload.");
      return;
    }
    if (!commodity) {
      setError("Choose a commodity.");
      return;
    }
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }
    setError(null);
    setPhase("review");
  };

  const confirm = () => {
    if (!parsed.ok || !commodity) return;
    const tons = parsed.value;
    void run(async (token) => {
      const result = await moveShipCargo(token, props.ship.id, props.direction, commodity, tons);
      setPhase("edit");
      props.onDone(cargoResultNote(result));
    });
  };

  return (
    <form
      className="ticket"
      data-ticket={props.direction}
      onSubmit={(event) => {
        event.preventDefault();
        if (phase === "review") confirm();
        else review();
      }}
    >
      <h3>{title}</h3>
      {phase === "edit" ? (
        <>
          <p className="muted">
            Tank {formatTons(props.ship.tankTons)} / {formatTons(props.ship.fuelCapacity)} t · hold {formatTons(props.ship.cargoCapacity)} t
          </p>
          {props.direction === "unload" && choices.length === 0 ? (
            <p className="muted">The tank is empty and the hold has no cargo.</p>
          ) : (
            <label htmlFor={`${uid}-commodity`}>
              Commodity
              <select
                id={`${uid}-commodity`}
                value={commodity}
                disabled={pending}
                onChange={(event) => {
                  setCommodity(event.target.value);
                  setPhase("edit");
                }}
              >
                {props.direction === "load"
                  ? COMMODITIES.map((name) => (
                      <option key={name} value={name}>
                        {loadCommodityLabel(name)}
                      </option>
                    ))
                  : choices.map((choice) => (
                      <option key={choice.commodity} value={choice.commodity}>
                        {unloadCommodityLabel(choice)}
                      </option>
                    ))}
              </select>
            </label>
          )}
          <label htmlFor={`${uid}-tons`}>
            Quantity (tonnes)
            <input
              id={`${uid}-tons`}
              value={quantity}
              inputMode="decimal"
              autoComplete="off"
              disabled={pending}
              onChange={(event) => setQuantity(event.target.value)}
            />
          </label>
          {siteLine && <p className="muted">{siteLine}</p>}
          {holdPropellant && commodity === "propellant" && (
            <p className="warn">
              This hold lists propellant, but the API moves propellant only through the tank. It cannot put propellant in the hold or take it out of the hold.
            </p>
          )}
          {error && (
            <p className="warn" role="alert">
              {error}
            </p>
          )}
          <div className="ticket-actions">
            <button type="button" className="textbtn" onClick={props.onDismiss} disabled={pending}>
              Close
            </button>
            <button type="submit" className="textbtn primary" data-action={`review-${props.direction}`} disabled={pending || (props.direction === "unload" && choices.length === 0)}>
              Review
            </button>
          </div>
          {route && <RouteLines route={route} />}
        </>
      ) : (
        route && (
          <>
            <RouteLines route={route} />
            <p>Confirm to send this move. The server clamps it to what fits and what is free.</p>
            {error && (
              <p className="warn" role="alert">
                {error}
              </p>
            )}
            <div className="ticket-actions">
              <button type="button" className="textbtn" disabled={pending} onClick={() => { setPhase("edit"); setError(null); }}>
                Back
              </button>
              <button type="submit" className="textbtn primary" data-action={`confirm-${props.direction}`} disabled={pending}>
                {pending ? "Sending…" : `Confirm ${title.toLowerCase()}`}
              </button>
            </div>
          </>
        )
      )}
    </form>
  );
}

function ReturnOutlook(props: { quote: FlightQuoteView }) {
  const quote = props.quote;
  const fuel = quote.destinationFuel;
  if (quote.returnLeg == null && quote.tankAfterArrival == null && !fuel) return null;
  return (
    <div
      data-return-outlook
      data-one-way={quote.oneWay ? "true" : "false"}
      data-inactive-destination={quote.inactiveDestination ? "true" : "false"}
    >
      {quote.tankAfterArrival != null && quote.returnLeg != null && (
        <p>
          Tank on arrival {formatAmount(quote.tankAfterArrival)} t. Return fuel {formatAmount(quote.returnLeg)} t.
        </p>
      )}
      {quote.oneWay && (
        <p className="warn" data-one-way>
          One-way flight. The arrival tank and the propellant for sale at the destination do not cover the return.
        </p>
      )}
      {quote.inactiveDestination && (
        <p className="warn" data-inactive-destination>
          The destination exchange is inactive.
        </p>
      )}
      {fuel && (
        <p className="muted" data-destination-fuel data-depot={fuel.depot ? "true" : "false"} data-refineries={String(fuel.refineries)}>
          Destination fuel: exchange {fuel.exchangeActive ? "active" : "inactive"}, stock {formatAmount(fuel.exchangeStock)} t, exchange ask{" "}
          {formatAmount(fuel.exchangeAsk)} t, corporation asks {formatAmount(fuel.corpAsks)} t, {formatAmount(fuel.refineries)} propellant{" "}
          {fuel.refineries === 1 ? "refinery" : "refineries"}, depot {fuel.depot ? "yes" : "no"}.
        </p>
      )}
    </div>
  );
}

function QuoteTicket(props: {
  ship: ShipActionView;
  getToken: () => string | null;
  onRejected: () => void;
  onDone: (note: string) => void;
  onDismiss: () => void;
}) {
  const uid = useId();
  const places = destinations(props.ship.bodyId);
  const [toBodyId, setToBodyId] = useState(places.find((row) => row.id === "moon")?.id ?? places[0]?.id ?? "");
  const [quote, setQuote] = useState<FlightQuoteView | null>(null);
  const [pendingLaunch, setPendingLaunch] = useState<FlightQuoteView | null>(null);
  const [acceptOneWay, setAcceptOneWay] = useState(false);
  const { pending, error, setError, run } = useAuth(props);

  const fetchQuote = () => {
    if (!toBodyId) {
      setError("Choose a destination.");
      return;
    }
    setPendingLaunch(null);
    void run(async (token) => {
      const next = await quoteShip(token, props.ship.id, toBodyId);
      setQuote(next);
    });
  };

  const reviewLaunch = (kind: string) => {
    if (!quote) return;
    void run(async (token) => {
      const fresh = await quoteShip(token, props.ship.id, quote.toBodyId, kind);
      if (fresh.selected.kind !== kind) {
        setError("The server selected a different option than the one you chose. Quote again.");
        setPendingLaunch(null);
        return;
      }
      setAcceptOneWay(false);
      setPendingLaunch(fresh);
    });
  };

  const confirmLaunch = () => {
    if (!pendingLaunch) return;
    if (pendingLaunch.oneWay && !acceptOneWay) {
      setError("This flight is one-way. Check that you accept it before launching.");
      return;
    }
    const filed = pendingLaunch;
    void run(async (token) => {
      const result = await launchShip(token, props.ship.id, filed.toBodyId, filed.selected.kind, filed.oneWay && acceptOneWay);
      const dest = result.toBodyId ? bodyLabel(result.toBodyId) : bodyLabel(filed.toBodyId);
      props.onDone(
        `Filed the ${flightKindLabel(result.kind)} flight to ${dest}. Burn ${formatAmount(result.propellantBurn)} t. Tank after ${formatAmount(result.tankAfter)} t. Departs ${formatWhen(result.departIso)}. Arrives ${formatWhen(result.arriveIso)}.${arrivalNote(result)}`,
      );
    });
  };

  const legs = quote ? orderQuoteLegs(quote.options) : [];
  const fasterMissing = quote != null && !quote.options.some((leg) => leg.kind === "faster");

  return (
    <form
      className="ticket"
      data-ticket="quote"
      onSubmit={(event) => {
        event.preventDefault();
        if (pendingLaunch) confirmLaunch();
        else fetchQuote();
      }}
    >
      <h3>Quote flight</h3>
      {pendingLaunch ? (
        <>
          <p>
            Launch {props.ship.name} from {bodyLabel(pendingLaunch.fromBodyId)} to {bodyLabel(pendingLaunch.toBodyId)} on the{" "}
            {flightKindLabel(pendingLaunch.selected.kind)} option.
          </p>
          <LegFigures leg={pendingLaunch.selected} />
          <ReturnOutlook quote={pendingLaunch} />
          {pendingLaunch.oneWay && (
            <label className="one-way-accept">
              <input
                type="checkbox"
                data-action="accept-one-way"
                checked={acceptOneWay}
                disabled={pending}
                onChange={(event) => {
                  setAcceptOneWay(event.target.checked);
                  setError(null);
                }}
              />
              Launch one way. The arrival tank and the fuel for sale do not cover the return.
            </label>
          )}
          <p className="warn" data-flight-cost>
            {FLIGHT_COST_NOTE}
          </p>
          <p className="muted">These figures are the quote the server just returned. Launch files this option and burns at filing time.</p>
          {error && (
            <p className="warn" role="alert">
              {error}
            </p>
          )}
          <div className="ticket-actions">
            <button type="button" className="textbtn" disabled={pending} onClick={() => { setPendingLaunch(null); setError(null); }}>
              Back
            </button>
            <button
              type="submit"
              className="textbtn primary"
              data-action="confirm-launch"
              data-preference={pendingLaunch.selected.kind}
              disabled={pending || (pendingLaunch.oneWay && !acceptOneWay)}
            >
              {pending ? "Sending…" : "Confirm launch"}
            </button>
          </div>
        </>
      ) : (
        <>
          <label htmlFor={`${uid}-to`}>
            Destination
            <select
              id={`${uid}-to`}
              value={toBodyId}
              disabled={pending}
              onChange={(event) => {
                setToBodyId(event.target.value);
                setQuote(null);
                setError(null);
              }}
            >
              {places.map((place) => (
                <option key={place.id} value={place.id}>
                  {place.label}
                </option>
              ))}
            </select>
          </label>
          <div className="ticket-actions">
            <button type="button" className="textbtn" onClick={props.onDismiss} disabled={pending}>
              Close
            </button>
            <button type="submit" className="textbtn primary" data-action="quote-flight" disabled={pending || !toBodyId}>
              {pending ? "Quoting…" : "Get quote"}
            </button>
          </div>
          {error && (
            <p className="warn" role="alert">
              {error}
            </p>
          )}
          {quote && (
            <>
              <p className="warn" data-flight-cost>
                {FLIGHT_COST_NOTE}
              </p>
              {quote.tankTons != null && quote.tankCapacity != null && (
                <p className="muted">
                  Quote tank {formatTons(quote.tankTons)} / {formatTons(quote.tankCapacity)} t. Cargo in the quote is the hold the server weighed.
                </p>
              )}
              <ReturnOutlook quote={quote} />
              {legs.map((leg) => (
                <article key={leg.kind} className="leg" data-flight-kind={leg.kind} data-feasible={leg.feasible ? "true" : "false"}>
                  <h4>
                    {flightKindLabel(leg.kind)}
                    {leg.kind === quote.selected.kind ? " · server selection" : ""}
                  </h4>
                  <LegFigures leg={leg} />
                  {!leg.feasible && <p className="warn">Not feasible. The server will not file this option.</p>}
                  {leg.feasible && (
                    <button type="button" className="textbtn" data-action="review-launch" data-preference={leg.kind} disabled={pending} onClick={() => reviewLaunch(leg.kind)}>
                      {pending ? "Quoting…" : "Review launch"}
                    </button>
                  )}
                </article>
              ))}
              {fasterMissing && <p className="muted">The server did not return a separate faster option.</p>}
            </>
          )}
        </>
      )}
    </form>
  );
}

function ListTicket(props: {
  ship: ShipActionView;
  getToken: () => string | null;
  onRejected: () => void;
  onDone: (note: string) => void;
  onDismiss: () => void;
}) {
  const uid = useId();
  const [price, setPrice] = useState(props.ship.askPrice != null ? String(props.ship.askPrice) : "");
  const [phase, setPhase] = useState<"edit" | "review">("edit");
  const { pending, error, setError, run } = useAuth(props);
  const parsed = parsePositive(price, "Price");

  return (
    <form
      className="ticket"
      data-ticket="list"
      onSubmit={(event) => {
        event.preventDefault();
        if (phase === "review") {
          if (!parsed.ok) return;
          const ask = parsed.value;
          void run(async (token) => {
            await listShipForSale(token, props.ship.id, ask);
            props.onDone(`Listed at ${ask.toLocaleString()} cr.`);
          });
          return;
        }
        if (!parsed.ok) {
          setError(parsed.error);
          return;
        }
        setError(null);
        setPhase("review");
      }}
    >
      <h3>List for sale</h3>
      {phase === "edit" ? (
        <>
          {props.ship.askPrice != null && <p className="muted">Listed now at {Math.round(props.ship.askPrice).toLocaleString()} cr. A new price replaces it.</p>}
          <label htmlFor={`${uid}-price`}>
            Price (credits)
            <input id={`${uid}-price`} value={price} inputMode="decimal" autoComplete="off" disabled={pending} onChange={(event) => setPrice(event.target.value)} />
          </label>
          <p className="muted">{LIST_SHIP_NOTE}</p>
          {error && (
            <p className="warn" role="alert">
              {error}
            </p>
          )}
          <div className="ticket-actions">
            <button type="button" className="textbtn" onClick={props.onDismiss} disabled={pending}>
              Close
            </button>
            <button type="submit" className="textbtn primary" data-action="review-list" disabled={pending}>
              Review
            </button>
          </div>
        </>
      ) : (
        parsed.ok && (
          <>
            <p>
              List {props.ship.name} at {parsed.value.toLocaleString()} cr.
            </p>
            <p>{LIST_SHIP_NOTE}</p>
            {error && (
              <p className="warn" role="alert">
                {error}
              </p>
            )}
            <div className="ticket-actions">
              <button type="button" className="textbtn" disabled={pending} onClick={() => { setPhase("edit"); setError(null); }}>
                Back
              </button>
              <button type="submit" className="textbtn primary" data-action="confirm-list" disabled={pending}>
                {pending ? "Sending…" : "Confirm list"}
              </button>
            </div>
          </>
        )
      )}
    </form>
  );
}

function UnlistTicket(props: {
  ship: ShipActionView;
  getToken: () => string | null;
  onRejected: () => void;
  onDone: (note: string) => void;
  onDismiss: () => void;
}) {
  const { pending, error, run } = useAuth(props);
  return (
    <form
      className="ticket"
      data-ticket="unlist"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async (token) => {
          await unlistShip(token, props.ship.id);
          props.onDone(`${props.ship.name} is no longer listed.`);
        });
      }}
    >
      <h3>Unlist</h3>
      <p>
        Take {props.ship.name} off the market
        {props.ship.askPrice != null ? ` at ${Math.round(props.ship.askPrice).toLocaleString()} cr` : ""}? The ship stays yours.
      </p>
      {error && (
        <p className="warn" role="alert">
          {error}
        </p>
      )}
      <div className="ticket-actions">
        <button type="button" className="textbtn" onClick={props.onDismiss} disabled={pending}>
          Back
        </button>
        <button type="submit" className="textbtn primary" data-action="confirm-unlist" disabled={pending}>
          {pending ? "Sending…" : "Confirm unlist"}
        </button>
      </div>
    </form>
  );
}

function CancelTicket(props: {
  ship: ShipActionView;
  getToken: () => string | null;
  onRejected: () => void;
  onDone: (note: string) => void;
  onDismiss: () => void;
}) {
  const { pending, error, run } = useAuth(props);
  const flight = props.ship.flight;
  return (
    <form
      className="ticket"
      data-ticket="cancel-launch"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async (token) => {
          await cancelShipLaunch(token, props.ship.id);
          props.onDone(`Cancelled ${props.ship.name}'s departure. The tank reloads from the server.`);
        });
      }}
    >
      <h3>Cancel launch</h3>
      <p>
        Cancel {props.ship.name}'s departure
        {flight ? ` to ${bodyLabel(flight.toBodyId)}` : ""}?
      </p>
      {flight && (
        <p className="muted">
          Departs {formatWhen(flight.departIso)}. Arrives {formatWhen(flight.arriveIso)}.
          {flight.propellantBurn != null ? ` Filed burn ${formatAmount(flight.propellantBurn)} t.` : ""}
          {flight.tankAfter != null ? ` Tank on the ship record ${formatAmount(flight.tankAfter)} t.` : ""}
        </p>
      )}
      <p>{CANCEL_LAUNCH_NOTE}</p>
      {error && (
        <p className="warn" role="alert">
          {error}
        </p>
      )}
      <div className="ticket-actions">
        <button type="button" className="textbtn" onClick={props.onDismiss} disabled={pending}>
          Back
        </button>
        <button type="submit" className="textbtn primary" data-action="confirm-cancel-launch" disabled={pending}>
          {pending ? "Sending…" : "Confirm cancel"}
        </button>
      </div>
    </form>
  );
}

export function ShipOps(props: {
  ship: ShipActionView;
  sites: readonly SiteView[];
  getToken: () => string | null;
  onRejected: () => void;
  onChanged: () => void;
  onReload: () => void;
}) {
  const [open, setOpen] = useState<Panel | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const mode = shipActionMode(props.ship);

  useEffect(() => {
    setOpen(null);
    setNote(null);
  }, [props.ship.id]);

  useEffect(() => {
    setOpen(null);
  }, [props.ship.status]);

  const finish = (next: string) => {
    setNote(next);
    props.onChanged();
    props.onReload();
    queueMicrotask(() => setOpen(null));
  };

  const toggle = (panel: Panel) => {
    setNote(null);
    setOpen((current) => (current === panel ? null : panel));
  };

  const auth = {
    getToken: props.getToken,
    onRejected: props.onRejected,
    onDone: finish,
    onDismiss: () => setOpen(null),
  };

  return (
    <div data-ship-actions={props.ship.id}>
      {note && (
        <p className="ok" role="status">
          {note}
        </p>
      )}
      {mode === "transit" && <p className="muted">In transit. It cannot load, unload, turn around, or be listed until it arrives.</p>}
      {mode === "departing" && (
        <>
          <p className="muted">A departure is filed. Cancel it before loading, unloading, quoting, or listing.</p>
          <div className="ship-actions">
            <button type="button" className="textbtn" data-action="open-cancel-launch" onClick={() => toggle("cancel")}>
              Cancel launch
            </button>
          </div>
          {open === "cancel" && <CancelTicket ship={props.ship} {...auth} />}
        </>
      )}
      {mode === "docked" && (
        <>
          <div className="ship-actions">
            <button type="button" className="textbtn" data-action="open-load" onClick={() => toggle("load")}>
              Load
            </button>
            <button type="button" className="textbtn" data-action="open-unload" onClick={() => toggle("unload")}>
              Unload
            </button>
            <button type="button" className="textbtn" data-action="open-quote" onClick={() => toggle("quote")}>
              Quote flight
            </button>
            <button type="button" className="textbtn" data-action="open-list" onClick={() => toggle("list")}>
              List for sale
            </button>
            {props.ship.askPrice != null && (
              <button type="button" className="textbtn" data-action="open-unlist" onClick={() => toggle("unlist")}>
                Unlist
              </button>
            )}
          </div>
          {open === "load" && <CargoTicket ship={props.ship} direction="load" sites={props.sites} {...auth} />}
          {open === "unload" && <CargoTicket ship={props.ship} direction="unload" sites={props.sites} {...auth} />}
          {open === "quote" && <QuoteTicket ship={props.ship} {...auth} />}
          {open === "list" && <ListTicket ship={props.ship} {...auth} />}
          {open === "unlist" && <UnlistTicket ship={props.ship} {...auth} />}
        </>
      )}
    </div>
  );
}

export function FleetShipOps(props: {
  shipId: string;
  hint: string;
  revision: number;
  sites: readonly SiteView[];
  getToken: () => string | null;
  onRejected: () => void;
  onChanged: () => void;
}) {
  const [ship, setShip] = useState<ShipActionView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let cancel = false;
    const load = async () => {
      try {
        const res = await fetch(`/api/ships/${encodeURIComponent(props.shipId)}`);
        const body = (await res.json().catch(() => null)) as { message?: string } | null;
        if (cancel) return;
        const parsed = parseShipAction(body);
        if (!res.ok || !parsed) {
          setError(body?.message ?? "Could not load this ship.");
          return;
        }
        setShip(parsed);
        setError(null);
      } catch (err) {
        if (cancel) return;
        setError(err instanceof Error ? err.message : "Could not load this ship.");
      }
    };
    void load();
    return () => {
      cancel = true;
    };
  }, [props.shipId, props.hint, props.revision, reload]);

  return (
    <div className="fleet-ops">
      {error && <p className="warn">{error}</p>}
      {!ship && !error && <p className="muted">Loading ship…</p>}
      {ship && (
        <ShipOps
          ship={ship}
          sites={props.sites}
          getToken={props.getToken}
          onRejected={props.onRejected}
          onChanged={props.onChanged}
          onReload={() => setReload((n) => n + 1)}
        />
      )}
    </div>
  );
}
