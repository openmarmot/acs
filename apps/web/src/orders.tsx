import { useEffect, useId, useState } from "react";
import { bodyLabel, formatTons } from "./format";
import { OwnerChip, SurplusMark } from "./ownerChip";
import {
  alertsForOrder,
  bookLevels,
  cancelOrder,
  bookOwnerLabel,
  commodityChoices,
  commodityLabel,
  formatAmount,
  formatCredits,
  lockSummary,
  parseOrderDraft,
  parseStandingDraft,
  placeOrder,
  placeResultNote,
  placeStanding,
  publicMessage,
  reservePreview,
  sideLabel,
  standingParent,
  TokenRejected,
  type BookLevel,
  type OrderDraft,
  type OrderView,
  type StandingOrderView,
} from "./control";

export interface MarketLevel {
  id?: string;
  qty: number;
  price: number;
  corpId?: string | null;
  marketMaker?: boolean;
  ownerName?: string | null;
  surplus?: boolean;
}

export interface MarketDemandEvent {
  commodity: string;
  kind: "shortage" | "glut";
  daysRemaining?: number;
  consumptionMultiplier?: number;
  targetMultiplier?: number;
}

export interface MarketView {
  bodyId?: string;
  fee?: number;
  localExchange?: {
    name?: string;
    purse?: number;
    active?: boolean;
    inactiveReason?: "no_sites_in_use" | null;
    tastes?: Record<string, number>;
    demandEvent?: MarketDemandEvent | null;
  } | null;
  commodities: Record<
    string,
    {
      referencePrice?: number;
      midPrice?: number | null;
      taste?: number | null;
      targetStock?: number | null;
      bids: MarketLevel[];
      asks: MarketLevel[];
      depth?: {
        totalBidTons: number;
        bestBid: number | null;
        bidCount: number;
        surplusBidTons?: number;
        surplusBidCount?: number;
        totalAskTons: number;
        bestAsk: number | null;
        askCount: number;
      };
    }
  >;
  space: { asks: Array<{ name: string; tons: number; rate: number; ownerCorpId: string }> };
  assets: Array<{ name: string; kind: string; price: number; assetType: string }>;
}

export function tradeBodies(siteIds: readonly string[], extraId: string | null): Array<{ id: string; label: string }> {
  const ids: string[] = [];
  for (const id of siteIds) {
    if (id && !ids.includes(id)) ids.push(id);
  }
  if (extraId && !ids.includes(extraId)) ids.push(extraId);
  return ids.map((id) => ({ id, label: bodyLabel(id) }));
}

function BookSide(props: {
  levels: MarketLevel[];
  best: number | null | undefined;
  total: number | undefined;
  colors: Record<string, string | undefined>;
  onOpenCorp?: (corpId: string) => void;
}) {
  if (props.levels.length === 0) {
    return <>{props.best != null ? `${formatAmount(props.best)} · ${formatTons(props.total ?? 0)} t` : "—"}</>;
  }
  return (
    <>
      {props.levels.map((level) => (
        <div key={level.id ?? `${level.price}:${level.qty}`} data-market-maker={level.marketMaker ? "true" : "false"} data-surplus-bid={level.surplus ? "true" : "false"}>
          {formatAmount(level.price)} · {formatTons(level.qty)} t ·{" "}
          <OwnerChip
            name={bookOwnerLabel(level)}
            corpId={level.corpId}
            marketMaker={level.marketMaker}
            color={level.corpId ? props.colors[level.corpId] : null}
            onOpen={props.onOpenCorp}
          />
          <SurplusMark surplus={level.surplus} />
        </div>
      ))}
    </>
  );
}

export function bookHint(commodities: MarketView["commodities"] | undefined, commodity: string): string | null {
  const book = commodities?.[commodity];
  if (!book) return null;
  const parts: string[] = [];
  if (book.depth?.bestBid != null) parts.push(`best bid ${formatCredits(book.depth.bestBid)}`);
  if (book.depth?.bestAsk != null) parts.push(`best ask ${formatCredits(book.depth.bestAsk)}`);
  if (parts.length === 0) return "Nothing resting in this commodity.";
  return parts.join(" · ");
}

function orderFromLevel(level: BookLevel, bodyId: string): OrderView {
  return {
    id: level.id,
    bodyId,
    commodity: level.commodity,
    side: level.side,
    qty: level.qty,
    price: level.price,
    fillableNow: false,
    reason: "",
    lockedCredits: 0,
    lockedGoods: null,
  };
}

function placeName(bodies: Array<{ id: string; label: string }>, bodyId: string): string {
  return bodies.find((body) => body.id === bodyId)?.label ?? bodyLabel(bodyId);
}

export function OrderTicket(props: {
  ticket: string;
  bodies: Array<{ id: string; label: string }>;
  fixedBodyId?: string;
  lock?: { commodity: string; side: "buy" | "sell" };
  initialQuantity?: string;
  commodities: string[];
  feeRate: number;
  hintFor?: (commodity: string) => string | null;
  getToken: () => string | null;
  onChanged: () => void;
  onRejected: () => void;
  onDismiss?: () => void;
}) {
  const uid = useId();
  const [bodyId, setBodyId] = useState(props.fixedBodyId ?? props.bodies[0]?.id ?? "");
  const [commodity, setCommodity] = useState(props.lock?.commodity ?? props.commodities[0] ?? "");
  const [side, setSide] = useState<"buy" | "sell">(props.lock?.side ?? "buy");
  const [quantity, setQuantity] = useState(props.initialQuantity ?? "");
  const [price, setPrice] = useState("");
  const [phase, setPhase] = useState<"edit" | "review">("edit");
  const [draft, setDraft] = useState<OrderDraft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  if (!props.fixedBodyId && props.bodies.length === 0) {
    return <p className="muted">No body to trade at yet. Rent a bay or buy a ship, or place the order from a body's market.</p>;
  }

  const chosenCommodity = props.lock?.commodity ?? commodity;
  const hint = props.hintFor?.(chosenCommodity) ?? null;

  const review = () => {
    const parsed = parseOrderDraft({
      bodyId: props.fixedBodyId ?? bodyId,
      commodity: props.lock?.commodity ?? commodity,
      side: props.lock?.side ?? side,
      quantity,
      price,
    });
    if (!parsed.ok) {
      setError(parsed.error);
      setDraft(null);
      setPhase("edit");
      return;
    }
    setError(null);
    setNote(null);
    setDraft(parsed.draft);
    setPhase("review");
  };

  const confirm = async () => {
    if (!draft || pending) return;
    const token = props.getToken();
    if (!token) {
      props.onRejected();
      return;
    }
    setPending(true);
    setError(null);
    try {
      const result = await placeOrder(token, draft);
      setNote(placeResultNote(result, draft.side));
      setPhase("edit");
      setDraft(null);
      setQuantity(props.initialQuantity ?? "");
      setPrice("");
      props.onChanged();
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

  const title = props.lock?.side === "sell" ? "Ask" : props.lock?.side === "buy" ? "Bid" : "Place order";

  return (
    <form
      className="ticket"
      data-ticket={props.ticket}
      onSubmit={(event) => {
        event.preventDefault();
        if (phase === "review") void confirm();
        else review();
      }}
    >
      <h3>{title}</h3>
      {phase === "edit" ? (
        <>
          {props.fixedBodyId ? (
            <p className="muted">{placeName(props.bodies, props.fixedBodyId)}</p>
          ) : (
            <label htmlFor={`${uid}-body`}>
              Body
              <select id={`${uid}-body`} value={bodyId} disabled={pending} onChange={(event) => setBodyId(event.target.value)}>
                {props.bodies.map((body) => (
                  <option key={body.id} value={body.id}>
                    {body.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          {props.lock ? (
            <p className="muted">
              {sideLabel(props.lock.side)} · {commodityLabel(props.lock.commodity)}
            </p>
          ) : (
            <>
              <label htmlFor={`${uid}-commodity`}>
                Commodity
                <select id={`${uid}-commodity`} value={commodity} disabled={pending} onChange={(event) => setCommodity(event.target.value)}>
                  {props.commodities.map((name) => (
                    <option key={name} value={name}>
                      {commodityLabel(name)}
                    </option>
                  ))}
                </select>
              </label>
              <label htmlFor={`${uid}-side`}>
                Side
                <select
                  id={`${uid}-side`}
                  value={side}
                  disabled={pending}
                  onChange={(event) => setSide(event.target.value === "sell" ? "sell" : "buy")}
                >
                  <option value="buy">Bid</option>
                  <option value="sell">Ask</option>
                </select>
              </label>
            </>
          )}
          <label htmlFor={`${uid}-qty`}>
            Quantity
            <input
              id={`${uid}-qty`}
              value={quantity}
              inputMode="decimal"
              autoComplete="off"
              disabled={pending}
              onChange={(event) => setQuantity(event.target.value)}
            />
          </label>
          <label htmlFor={`${uid}-price`}>
            Price
            <input
              id={`${uid}-price`}
              value={price}
              inputMode="decimal"
              autoComplete="off"
              disabled={pending}
              onChange={(event) => setPrice(event.target.value)}
            />
          </label>
          {hint && <p className="muted">{hint}</p>}
          {error && (
            <p className="warn" role="alert">
              {error}
            </p>
          )}
          {note && (
            <p className="ok" role="status">
              {note}
            </p>
          )}
          <div className="ticket-actions">
            {props.onDismiss && (
              <button type="button" className="textbtn" onClick={props.onDismiss} disabled={pending}>
                Close
              </button>
            )}
            <button type="submit" className="textbtn primary" data-action="review-order" disabled={pending}>
              Review
            </button>
          </div>
        </>
      ) : (
        draft && (
          <>
            <p data-reserve-preview>{reservePreview(draft, props.feeRate, placeName(props.bodies, draft.bodyId))}</p>
            {error && (
              <p className="warn" role="alert">
                {error}
              </p>
            )}
            <div className="ticket-actions">
              <button
                type="button"
                className="textbtn"
                disabled={pending}
                onClick={() => {
                  setPhase("edit");
                  setError(null);
                }}
              >
                Back
              </button>
              <button type="submit" className="textbtn primary" data-action="confirm-order" disabled={pending}>
                {pending ? "Sending…" : "Confirm"}
              </button>
            </div>
          </>
        )
      )}
    </form>
  );
}

export function StandingTicket(props: {
  bodies: Array<{ id: string; label: string }>;
  commodities: string[];
  getToken: () => string | null;
  onChanged: () => void;
  onRejected: () => void;
  onDismiss?: () => void;
}) {
  const uid = useId();
  const [bodyId, setBodyId] = useState(props.bodies[0]?.id ?? "");
  const [commodity, setCommodity] = useState(props.commodities[0] ?? "");
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [targetTons, setTargetTons] = useState("");
  const [limitPrice, setLimitPrice] = useState("");
  const [batchTons, setBatchTons] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  if (props.bodies.length === 0) {
    return <p className="muted">No body to trade at yet.</p>;
  }

  const parsed = parseStandingDraft({ bodyId, commodity, side, targetTons, limitPrice, batchTons });

  const submit = async () => {
    if (pending) return;
    if (!parsed.ok) {
      setError(parsed.error);
      setNote(null);
      return;
    }
    const token = props.getToken();
    if (!token) {
      props.onRejected();
      return;
    }
    setPending(true);
    setError(null);
    try {
      const created = await placeStanding(token, parsed.draft);
      setNote(`Standing order ${created.id} is posted.`);
      setTargetTons("");
      setLimitPrice("");
      setBatchTons("");
      props.onChanged();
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

  return (
    <form
      className="ticket"
      data-ticket="standing"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <h3>Standing order</h3>
      <label htmlFor={`${uid}-body`}>
        Body
        <select id={`${uid}-body`} value={bodyId} disabled={pending} onChange={(event) => setBodyId(event.target.value)}>
          {props.bodies.map((body) => (
            <option key={body.id} value={body.id}>
              {body.label}
            </option>
          ))}
        </select>
      </label>
      <label htmlFor={`${uid}-commodity`}>
        Commodity
        <select id={`${uid}-commodity`} value={commodity} disabled={pending} onChange={(event) => setCommodity(event.target.value)}>
          {props.commodities.map((name) => (
            <option key={name} value={name}>
              {commodityLabel(name)}
            </option>
          ))}
        </select>
      </label>
      <label htmlFor={`${uid}-side`}>
        Side
        <select id={`${uid}-side`} value={side} disabled={pending} onChange={(event) => setSide(event.target.value === "sell" ? "sell" : "buy")}>
          <option value="buy">Bid</option>
          <option value="sell">Ask</option>
        </select>
      </label>
      <label htmlFor={`${uid}-target`}>
        Target tonnes
        <input id={`${uid}-target`} value={targetTons} inputMode="decimal" autoComplete="off" disabled={pending} onChange={(event) => setTargetTons(event.target.value)} />
      </label>
      <label htmlFor={`${uid}-limit`}>
        Limit price
        <input id={`${uid}-limit`} value={limitPrice} inputMode="decimal" autoComplete="off" disabled={pending} onChange={(event) => setLimitPrice(event.target.value)} />
      </label>
      <label htmlFor={`${uid}-batch`}>
        Batch tonnes
        <input id={`${uid}-batch`} value={batchTons} inputMode="decimal" autoComplete="off" disabled={pending} onChange={(event) => setBatchTons(event.target.value)} />
      </label>
      {parsed.ok && (
        <p className="muted">
          {sideLabel(parsed.draft.side)} batches of {formatCredits(parsed.draft.batchTons)} t at {formatCredits(parsed.draft.limitPrice)} cr until{" "}
          {commodityLabel(parsed.draft.commodity)} on {placeName(props.bodies, parsed.draft.bodyId)} reaches {formatCredits(parsed.draft.targetTons)} t.
        </p>
      )}
      {error && (
        <p className="warn" role="alert">
          {error}
        </p>
      )}
      {note && (
        <p className="ok" role="status">
          {note}
        </p>
      )}
      <div className="ticket-actions">
        {props.onDismiss && (
          <button type="button" className="textbtn" onClick={props.onDismiss} disabled={pending}>
            Close
          </button>
        )}
        <button type="submit" className="textbtn primary" data-action="confirm-standing" disabled={pending}>
          {pending ? "Sending…" : "Create standing order"}
        </button>
      </div>
    </form>
  );
}

export function RestingOrder(props: {
  order: OrderView;
  detail: boolean;
  alerts: readonly string[];
  parent: StandingOrderView | null;
  busy: boolean;
  onCancel: () => void;
}) {
  const order = props.order;
  const blocks = alertsForOrder(props.alerts, order.id);
  return (
    <article
      className={!props.detail || order.fillableNow ? "order" : "order blocked"}
      data-order-id={order.id}
      data-side={order.side}
      data-fillable-now={props.detail ? String(order.fillableNow) : undefined}
    >
      <div>
        <b>{commodityLabel(order.commodity)}</b>
        <span className="muted">
          {" "}
          · {sideLabel(order.side)} · {formatTons(order.qty)} t · {formatCredits(order.price)} cr
          {order.bodyId ? ` · ${bodyLabel(order.bodyId)}` : ""}
        </span>
      </div>
      <span className="id">{order.id}</span>
      {props.detail &&
        (order.fillableNow ? (
          <p data-fillable-now="true">
            Can fill now. {order.reason}. Locks {lockSummary(order)}.
          </p>
        ) : (
          <p className="warn" data-fillable-now="false">
            {order.reason || "Cannot fill right now"}. Locks {lockSummary(order)}.
          </p>
        ))}
      {blocks.map((alert) => (
        <p key={alert} className="warn" data-plant-block={order.id}>
          {alert}
        </p>
      ))}
      {props.parent && (
        <p className="muted">
          Posted by standing order <span className="mono">{props.parent.id}</span>. Cancelling this order leaves that standing order, which can post another. Delete the
          standing order to stop it.
        </p>
      )}
      <div className="order-actions">
        <button type="button" className="textbtn" data-action="cancel-order" data-order-id={order.id} disabled={props.busy} onClick={props.onCancel}>
          {props.busy ? "Cancelling…" : "Cancel"}
        </button>
      </div>
    </article>
  );
}

export function StandingOrderRow(props: { order: StandingOrderView; busy: boolean; onDelete: () => void }) {
  const order = props.order;
  return (
    <article
      className={order.fillableNow ? "order" : "order blocked"}
      data-standing-id={order.id}
      data-side={order.side}
      data-fillable-now={String(order.fillableNow)}
    >
      <div>
        <b>{commodityLabel(order.commodity)}</b>
        <span className="muted">
          {" "}
          · {sideLabel(order.side)} · target {formatTons(order.targetTons)} t · limit {formatCredits(order.limitPrice)} cr · batch {formatTons(order.batchTons)} t
          {order.bodyId ? ` · ${bodyLabel(order.bodyId)}` : ""}
        </span>
      </div>
      <span className="id">{order.id}</span>
      <p className={order.fillableNow ? undefined : "warn"}>
        {order.fillableNow ? `Can fill now. ${order.reason}.` : `${order.reason || "Cannot fill right now"}.`}
      </p>
      {order.openOrderId && (
        <p className="muted">
          Resting order <span className="mono">{order.openOrderId}</span>. Deleting this standing order cancels it.
        </p>
      )}
      <div className="order-actions">
        <button type="button" className="textbtn" data-action="delete-standing" data-standing-id={order.id} disabled={props.busy} onClick={props.onDelete}>
          {props.busy ? "Deleting…" : "Delete"}
        </button>
      </div>
    </article>
  );
}

export function BodyMarket(props: {
  market: MarketView | null;
  bodyId: string;
  bodyName: string;
  controlling: boolean;
  corpId: string | null;
  orders: OrderView[];
  alerts: readonly string[];
  standingOrders: readonly StandingOrderView[];
  feeRate: number;
  colors: Record<string, string | undefined>;
  onOpenCorp?: (corpId: string) => void;
  getToken: () => string | null;
  onChanged: () => void;
  onRejected: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setOpen(false);
    setBusyId(null);
    setError(null);
  }, [props.corpId, props.controlling]);

  const market = props.market;
  const hasBook =
    market != null &&
    Object.values(market.commodities).some((book) => (book.depth?.bidCount ?? book.bids.length) > 0 || (book.depth?.askCount ?? book.asks.length) > 0);
  const own =
    props.controlling && props.corpId
      ? bookLevels(market?.commodities).filter((level) => !level.marketMaker && level.corpId === props.corpId)
      : [];

  const cancel = async (orderId: string) => {
    const token = props.getToken();
    if (!token) {
      props.onRejected();
      return;
    }
    setBusyId(orderId);
    setError(null);
    try {
      await cancelOrder(token, orderId);
      props.onChanged();
    } catch (err) {
      if (err instanceof TokenRejected) {
        props.onRejected();
        return;
      }
      const message = err instanceof Error ? err.message : "Request failed.";
      setError(publicMessage(message, token));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div data-market-actions={props.controlling ? "live" : "read"}>
      {props.controlling &&
        (open ? (
          <OrderTicket
            ticket="market"
            bodies={[{ id: props.bodyId, label: props.bodyName }]}
            fixedBodyId={props.bodyId}
            commodities={commodityChoices(market ? Object.keys(market.commodities) : undefined)}
            feeRate={props.feeRate}
            hintFor={(commodity) => bookHint(market?.commodities, commodity)}
            getToken={props.getToken}
            onChanged={props.onChanged}
            onRejected={props.onRejected}
            onDismiss={() => setOpen(false)}
          />
        ) : (
          <button type="button" className="action" data-action="place-order" data-place="market" onClick={() => setOpen(true)}>
            Place order
          </button>
        ))}
      {error && (
        <p className="warn" role="alert">
          {error}
        </p>
      )}
      {props.controlling && (
        <div data-own-orders>
          <p className="market-sub">Your orders</p>
          {own.length === 0 && <p className="muted">You have no resting orders here.</p>}
          {own.map((level) => {
            const detail = props.orders.find((order) => order.id === level.id) ?? null;
            return (
              <RestingOrder
                key={level.id}
                order={detail ?? orderFromLevel(level, props.bodyId)}
                detail={detail != null}
                alerts={props.alerts}
                parent={standingParent(level.id, props.standingOrders)}
                busy={busyId === level.id}
                onCancel={() => void cancel(level.id)}
              />
            );
          })}
        </div>
      )}
      {market?.localExchange?.inactiveReason === "no_sites_in_use" && (
        <p className="muted" data-exchange-state="inactive">
          Inactive, no sites in use.
        </p>
      )}
      {market?.localExchange?.demandEvent && (
        <p className={market.localExchange.demandEvent.kind === "shortage" ? "demand-banner shortage" : "demand-banner glut"} data-demand-event={market.localExchange.demandEvent.kind}>
          {commodityLabel(market.localExchange.demandEvent.commodity)} {market.localExchange.demandEvent.kind}
          {market.localExchange.demandEvent.daysRemaining != null ? ` · ${market.localExchange.demandEvent.daysRemaining} days left` : ""}
        </p>
      )}
      {hasBook && market ? (
        <table className="market-book">
          <tbody>
            {Object.entries(market.commodities)
              .filter(([, book]) => (book.depth?.bidCount ?? book.bids.length) > 0 || (book.depth?.askCount ?? book.asks.length) > 0)
              .map(([name, book]) => (
                <tr key={name}>
                  <td>
                    <b>{name}</b>
                    {book.referencePrice != null && (
                      <div className="muted" data-reference-price={book.referencePrice} data-mid-price={book.midPrice ?? ""} data-taste={book.taste ?? ""}>
                        ref {formatAmount(book.referencePrice)} · mid {book.midPrice == null ? "—" : formatAmount(book.midPrice)}
                        {book.taste != null ? ` · taste ${book.taste.toFixed(2)}×` : ""}
                      </div>
                    )}
                    <div>
                      Bid <BookSide levels={book.bids} best={book.depth?.bestBid} total={book.depth?.totalBidTons} colors={props.colors} onOpenCorp={props.onOpenCorp} />
                    </div>
                    <div>
                      Ask <BookSide levels={book.asks} best={book.depth?.bestAsk} total={book.depth?.totalAskTons} colors={props.colors} onOpenCorp={props.onOpenCorp} />
                    </div>
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
      ) : (
        <p className="muted">No resting commodity orders.</p>
      )}
    </div>
  );
}
