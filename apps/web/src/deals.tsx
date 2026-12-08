import { useId, useState } from "react";
import { BODIES } from "@acs/astro";
import { bodyChoiceLabel, bodyLabel, formatWhen } from "./format";
import {
  DEFAULT_OFFER_DAYS,
  MAX_OFFER_DAYS,
  TokenRejected,
  acceptOffer,
  cancelOffer,
  commodityChoices,
  commodityLabel,
  createOffer,
  formatAmount,
  goodsPhrase,
  messagePreview,
  offerReleaseLines,
  offerReservePreview,
  offerSettleLines,
  parseMessageDraft,
  parseOfferDraft,
  postedOfferNote,
  publicMessage,
  rejectOffer,
  sendMessage,
  type ExpiringOffer,
  type OfferView,
  type SiteView,
} from "./control";

interface DealAuth {
  getToken: () => string | null;
  onChanged: () => void;
  onRejected: () => void;
}

interface CorpOption {
  id: string;
  name: string;
}

function dealBodies(): Array<{ id: string; label: string }> {
  return BODIES.filter((body) => body.kind !== "star")
    .map((body) => ({ id: body.id, label: bodyChoiceLabel(body) }))
    .sort((a, b) => a.label.localeCompare(b.label) || a.id.localeCompare(b.id));
}

function initialBody(focusBodyId: string, bodies: Array<{ id: string }>): string {
  if (bodies.some((body) => body.id === focusBodyId)) return focusBodyId;
  if (bodies.some((body) => body.id === "earth")) return "earth";
  return bodies[0]?.id ?? "";
}

function TicketError(props: { error: string | null }) {
  if (!props.error) return null;
  return (
    <p className="warn" role="alert">
      {props.error}
    </p>
  );
}

function otherCorps(names: Record<string, string>, selfId: string): CorpOption[] {
  return Object.entries(names)
    .filter(([id]) => id !== selfId)
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

function corpName(names: Record<string, string>, id: string, inline?: string | null): string {
  const named = inline?.trim();
  if (named) return named;
  return names[id] ?? id;
}

export function OfferDecision(props: DealAuth & { offer: OfferView; action: "accept" | "reject" | "cancel"; names: Record<string, string>; onDismiss: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const lines = props.action === "accept" ? offerSettleLines(props.offer, props.names) : offerReleaseLines(props.offer, props.action);
  const verb = props.action === "accept" ? "Accept" : props.action === "reject" ? "Reject" : "Cancel";

  const confirm = async () => {
    if (pending) return;
    const token = props.getToken();
    if (!token) {
      props.onRejected();
      return;
    }
    setPending(true);
    setError(null);
    try {
      if (props.action === "accept") await acceptOffer(token, props.offer.id);
      else if (props.action === "reject") await rejectOffer(token, props.offer.id);
      else await cancelOffer(token, props.offer.id);
      props.onChanged();
      props.onDismiss();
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
      data-ticket={`${props.action}-offer`}
      data-offer-id={props.offer.id}
      onSubmit={(event) => {
        event.preventDefault();
        void confirm();
      }}
    >
      <h3>{verb}</h3>
      {lines.map((line) => (
        <p key={line}>{line}</p>
      ))}
      <TicketError error={error} />
      <div className="ticket-actions">
        <button type="submit" className="textbtn primary" data-action={`confirm-${props.action}-offer`} disabled={pending}>
          {pending ? "Sending…" : `Confirm ${verb.toLowerCase()}`}
        </button>
        <button type="button" className="textbtn" disabled={pending} onClick={props.onDismiss}>
          Back
        </button>
      </div>
    </form>
  );
}

function OfferCard(props: DealAuth & { offer: OfferView; role: "incoming" | "outgoing"; names: Record<string, string>; expiring: ExpiringOffer | null }) {
  const [action, setAction] = useState<null | "accept" | "reject" | "cancel">(null);
  const offer = props.offer;
  const from = corpName(props.names, offer.fromCorpId, offer.fromCorpName);
  const to = corpName(props.names, offer.toCorpId, offer.toCorpName);
  const expires = offer.expiresIso ? formatWhen(offer.expiresIso) : offer.expiresAt != null ? `sim time ${formatAmount(offer.expiresAt)}` : "no expiry";

  return (
    <article className={props.expiring ? "order soon" : "order"} data-offer-id={offer.id} data-offer-role={props.role} data-expiring={props.expiring ? "soon" : "no"}>
      <b>
        {from} → {to}
      </b>
      <span className="muted">
        {" "}
        · {offer.bodyName?.trim() || bodyLabel(offer.bodyId)} · <span className="mono">{offer.id}</span>
        {offer.status ? ` · ${offer.status}` : ""}
      </span>
      <p>
        creditsOffered {formatAmount(offer.creditsOffered)} cr · goodsOffered {goodsPhrase(offer.goodsOffered)}
      </p>
      <p>
        creditsRequested {formatAmount(offer.creditsRequested)} cr · goodsRequested {goodsPhrase(offer.goodsRequested)}
      </p>
      <p>
        Reserved {formatAmount(offer.reservedCredits)} cr and {goodsPhrase(offer.reservedGoods)}.
      </p>
      {offer.note && <p>Note: {offer.note}</p>}
      <p className="muted">Expires {expires}.</p>
      {props.expiring && <p className="warn">{props.expiring.message}</p>}
      {action ? (
        <OfferDecision
          offer={offer}
          action={action}
          names={props.names}
          getToken={props.getToken}
          onChanged={props.onChanged}
          onRejected={props.onRejected}
          onDismiss={() => setAction(null)}
        />
      ) : (
        <div className="order-actions">
          {props.role === "incoming" && (
            <>
              <button type="button" className="textbtn" data-action="accept-offer" data-offer-id={offer.id} onClick={() => setAction("accept")}>
                Accept
              </button>
              <button type="button" className="textbtn" data-action="reject-offer" data-offer-id={offer.id} onClick={() => setAction("reject")}>
                Reject
              </button>
            </>
          )}
          {props.role === "outgoing" && (
            <button type="button" className="textbtn" data-action="cancel-offer" data-offer-id={offer.id} onClick={() => setAction("cancel")}>
              Cancel
            </button>
          )}
        </div>
      )}
    </article>
  );
}

function GoodsEditor(props: {
  label: string;
  lines: Array<{ commodity: string; tons: string }>;
  commodities: string[];
  disabled: boolean;
  onChange: (lines: Array<{ commodity: string; tons: string }>) => void;
}) {
  const uid = useId();
  const setLine = (index: number, patch: Partial<{ commodity: string; tons: string }>) => {
    props.onChange(props.lines.map((line, i) => (i === index ? { ...line, ...patch } : line)));
  };
  return (
    <fieldset className="goods-edit">
      <legend>{props.label}</legend>
      {props.lines.length === 0 && <p className="muted">None.</p>}
      {props.lines.map((line, index) => (
        <div key={`${props.label}-${index}`} className="goods-line">
          <label htmlFor={`${uid}-${index}-commodity`}>
            Commodity
            <select
              id={`${uid}-${index}-commodity`}
              value={line.commodity}
              disabled={props.disabled}
              onChange={(event) => setLine(index, { commodity: event.target.value })}
            >
              {props.commodities.map((name) => (
                <option key={name} value={name}>
                  {commodityLabel(name)}
                </option>
              ))}
            </select>
          </label>
          <label htmlFor={`${uid}-${index}-tons`}>
            Tonnes
            <input
              id={`${uid}-${index}-tons`}
              value={line.tons}
              inputMode="decimal"
              autoComplete="off"
              disabled={props.disabled}
              onChange={(event) => setLine(index, { tons: event.target.value })}
            />
          </label>
          <button
            type="button"
            className="textbtn"
            disabled={props.disabled}
            onClick={() => props.onChange(props.lines.filter((_, i) => i !== index))}
          >
            Remove
          </button>
        </div>
      ))}
      <button
        type="button"
        className="textbtn"
        disabled={props.disabled || props.commodities.length === 0}
        onClick={() => props.onChange([...props.lines, { commodity: props.commodities[0] ?? "", tons: "" }])}
      >
        Add line
      </button>
    </fieldset>
  );
}

function MessageTicket(props: DealAuth & { corps: CorpOption[]; fixedToId?: string; onDismiss: () => void }) {
  const uid = useId();
  const bodies = dealBodies();
  const [toCorpId, setToCorpId] = useState(props.fixedToId ?? props.corps[0]?.id ?? "");
  const [bodyId, setBodyId] = useState("");
  const [text, setText] = useState("");
  const [phase, setPhase] = useState<"edit" | "review">("edit");
  const [preview, setPreview] = useState<string | null>(null);
  const [draftBody, setDraftBody] = useState<ReturnType<typeof parseMessageDraft> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const recipient = props.corps.find((corp) => corp.id === (props.fixedToId ?? toCorpId));
  const toName = recipient?.name ?? props.fixedToId ?? toCorpId;

  const review = () => {
    const parsed = parseMessageDraft({ toCorpId: props.fixedToId ?? toCorpId, bodyId, text });
    if (!parsed.ok) {
      setError(parsed.error);
      setPhase("edit");
      setPreview(null);
      return;
    }
    setError(null);
    setNote(null);
    setDraftBody(parsed);
    setPreview(messagePreview(parsed.draft, toName));
    setPhase("review");
  };

  const confirm = async () => {
    if (!draftBody || !draftBody.ok || pending) return;
    const token = props.getToken();
    if (!token) {
      props.onRejected();
      return;
    }
    setPending(true);
    setError(null);
    try {
      const result = await sendMessage(token, draftBody.draft);
      setNote(`Sent ${result.id}.`);
      setPhase("edit");
      setText("");
      setPreview(null);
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
      data-ticket="message"
      onSubmit={(event) => {
        event.preventDefault();
        if (phase === "review") void confirm();
        else review();
      }}
    >
      <h3>Send message</h3>
      {phase === "edit" ? (
        <>
          {props.fixedToId ? (
            <p className="muted">To {toName}</p>
          ) : (
            <label htmlFor={`${uid}-to`}>
              To
              <select id={`${uid}-to`} value={toCorpId} disabled={pending} onChange={(event) => setToCorpId(event.target.value)}>
                {props.corps.map((corp) => (
                  <option key={corp.id} value={corp.id}>
                    {corp.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label htmlFor={`${uid}-body`}>
            Body
            <select id={`${uid}-body`} value={bodyId} disabled={pending} onChange={(event) => setBodyId(event.target.value)}>
              <option value="">None</option>
              {bodies.map((body) => (
                <option key={body.id} value={body.id}>
                  {body.label}
                </option>
              ))}
            </select>
          </label>
          <label htmlFor={`${uid}-text`}>
            Text
            <textarea id={`${uid}-text`} value={text} rows={4} disabled={pending} onChange={(event) => setText(event.target.value)} />
          </label>
        </>
      ) : (
        preview && <p>{preview}</p>
      )}
      <TicketError error={error} />
      {note && <p className="ok">{note}</p>}
      <div className="ticket-actions">
        {phase === "edit" ? (
          <button type="submit" className="textbtn primary" data-action="review-message" disabled={pending}>
            Review message
          </button>
        ) : (
          <>
            <button type="submit" className="textbtn primary" data-action="confirm-message" disabled={pending}>
              {pending ? "Sending…" : "Confirm message"}
            </button>
            <button type="button" className="textbtn" disabled={pending} onClick={() => setPhase("edit")}>
              Back
            </button>
          </>
        )}
        <button type="button" className="textbtn" disabled={pending} onClick={props.onDismiss}>
          Close
        </button>
      </div>
    </form>
  );
}

function OfferTicket(props: DealAuth & {
  corps: CorpOption[];
  fixedToId?: string;
  focusBodyId: string;
  simTime: number | null;
  sites: readonly SiteView[];
  onDismiss: () => void;
}) {
  const uid = useId();
  const bodies = dealBodies();
  const commodities = commodityChoices(undefined);
  const [toCorpId, setToCorpId] = useState(props.fixedToId ?? props.corps[0]?.id ?? "");
  const [bodyId, setBodyId] = useState(initialBody(props.focusBodyId, bodies));
  const [creditsOffered, setCreditsOffered] = useState("");
  const [creditsRequested, setCreditsRequested] = useState("");
  const [goodsOffered, setGoodsOffered] = useState<Array<{ commodity: string; tons: string }>>([]);
  const [goodsRequested, setGoodsRequested] = useState<Array<{ commodity: string; tons: string }>>([]);
  const [noteText, setNoteText] = useState("");
  const [expiryMode, setExpiryMode] = useState<"default" | "days">("default");
  const [expiryDays, setExpiryDays] = useState(String(DEFAULT_OFFER_DAYS));
  const [phase, setPhase] = useState<"edit" | "review">("edit");
  const [preview, setPreview] = useState<string | null>(null);
  const [ready, setReady] = useState<ReturnType<typeof parseOfferDraft> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const recipient = props.corps.find((corp) => corp.id === (props.fixedToId ?? toCorpId));
  const toName = recipient?.name ?? props.fixedToId ?? toCorpId;
  const site = props.sites.find((row) => row.bodyId === bodyId) ?? null;

  const review = () => {
    const parsed = parseOfferDraft({
      toCorpId: props.fixedToId ?? toCorpId,
      bodyId,
      creditsOffered,
      creditsRequested,
      goodsOffered,
      goodsRequested,
      note: noteText,
      expiryDays: expiryMode === "days" ? expiryDays : null,
      simTime: props.simTime,
    });
    if (!parsed.ok) {
      setError(parsed.error);
      setPhase("edit");
      setPreview(null);
      return;
    }
    setError(null);
    setResult(null);
    setReady(parsed);
    setPreview(offerReservePreview(parsed.draft, toName));
    setPhase("review");
  };

  const confirm = async () => {
    if (!ready || !ready.ok || pending) return;
    const token = props.getToken();
    if (!token) {
      props.onRejected();
      return;
    }
    setPending(true);
    setError(null);
    try {
      const posted = await createOffer(token, ready.draft);
      setResult(postedOfferNote(posted));
      setPhase("edit");
      setCreditsOffered("");
      setCreditsRequested("");
      setGoodsOffered([]);
      setGoodsRequested([]);
      setNoteText("");
      setExpiryMode("default");
      setPreview(null);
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
      data-ticket="offer"
      onSubmit={(event) => {
        event.preventDefault();
        if (phase === "review") void confirm();
        else review();
      }}
    >
      <h3>Make offer</h3>
      {phase === "edit" ? (
        <>
          {props.fixedToId ? (
            <p className="muted">To {toName}</p>
          ) : (
            <label htmlFor={`${uid}-to`}>
              To
              <select id={`${uid}-to`} value={toCorpId} disabled={pending} onChange={(event) => setToCorpId(event.target.value)}>
                {props.corps.map((corp) => (
                  <option key={corp.id} value={corp.id}>
                    {corp.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label htmlFor={`${uid}-body`}>
            Body
            <select id={`${uid}-body`} value={bodyId} disabled={pending} onChange={(event) => setBodyId(event.target.value)}>
              {bodies.map((body) => (
                <option key={body.id} value={body.id}>
                  {body.label}
                </option>
              ))}
            </select>
          </label>
          {site && <p className="muted">Free storage at {bodyLabel(site.bodyId)}: {formatAmount(site.freeStorageTons)} t.</p>}
          <label htmlFor={`${uid}-offered`}>
            creditsOffered
            <input id={`${uid}-offered`} value={creditsOffered} inputMode="decimal" autoComplete="off" disabled={pending} onChange={(event) => setCreditsOffered(event.target.value)} />
          </label>
          <label htmlFor={`${uid}-requested`}>
            creditsRequested
            <input id={`${uid}-requested`} value={creditsRequested} inputMode="decimal" autoComplete="off" disabled={pending} onChange={(event) => setCreditsRequested(event.target.value)} />
          </label>
          <GoodsEditor label="goodsOffered" lines={goodsOffered} commodities={commodities} disabled={pending} onChange={setGoodsOffered} />
          <GoodsEditor label="goodsRequested" lines={goodsRequested} commodities={commodities} disabled={pending} onChange={setGoodsRequested} />
          <label htmlFor={`${uid}-note`}>
            Note
            <input id={`${uid}-note`} value={noteText} autoComplete="off" disabled={pending} onChange={(event) => setNoteText(event.target.value)} />
          </label>
          <label htmlFor={`${uid}-expiry`}>
            Expiry
            <select
              id={`${uid}-expiry`}
              value={expiryMode}
              disabled={pending}
              onChange={(event) => setExpiryMode(event.target.value === "days" ? "days" : "default")}
            >
              <option value="default">Server default, {DEFAULT_OFFER_DAYS} game-days</option>
              <option value="days" disabled={props.simTime == null}>
                Set expiresAt
              </option>
            </select>
          </label>
          {expiryMode === "days" && (
            <label htmlFor={`${uid}-days`}>
              Game-days from now, up to {MAX_OFFER_DAYS}
              <input
                id={`${uid}-days`}
                value={expiryDays}
                inputMode="decimal"
                autoComplete="off"
                disabled={pending}
                onChange={(event) => setExpiryDays(event.target.value)}
              />
            </label>
          )}
          <p className="muted">creditsOffered and goodsOffered are reserved at the body. creditsRequested and goodsRequested are not.</p>
        </>
      ) : (
        preview && <p>{preview}</p>
      )}
      <TicketError error={error} />
      {result && <p className="ok">{result}</p>}
      <div className="ticket-actions">
        {phase === "edit" ? (
          <button type="submit" className="textbtn primary" data-action="review-offer" disabled={pending}>
            Review offer
          </button>
        ) : (
          <>
            <button type="submit" className="textbtn primary" data-action="confirm-offer" disabled={pending}>
              {pending ? "Sending…" : "Confirm offer"}
            </button>
            <button type="button" className="textbtn" disabled={pending} onClick={() => setPhase("edit")}>
              Back
            </button>
          </>
        )}
        <button type="button" className="textbtn" disabled={pending} onClick={props.onDismiss}>
          Close
        </button>
      </div>
    </form>
  );
}

export function DealDesk(props: DealAuth & {
  selfId: string;
  names: Record<string, string>;
  simTime: number | null;
  focusBodyId: string;
  sites: readonly SiteView[];
  incoming: readonly OfferView[];
  outgoing: readonly OfferView[];
  expiring: readonly ExpiringOffer[];
  fixedToId?: string;
  showOffers: boolean;
}) {
  const [open, setOpen] = useState<null | "message" | "offer">(null);
  const corps = otherCorps(props.names, props.selfId);
  const fixed = props.fixedToId ? corps.find((corp) => corp.id === props.fixedToId) ?? { id: props.fixedToId, name: corpName(props.names, props.fixedToId) } : null;
  const choices = fixed ? [fixed] : corps;
  const canWrite = choices.length > 0 && choices[0]?.id !== props.selfId;

  return (
    <div data-deals={props.fixedToId ? "corp" : "command"}>
      {canWrite && (
        <div className="inline-actions" data-section-actions={props.showOffers ? "messages" : "corp-deals"}>
          <button type="button" className="textbtn" data-action="send-message" onClick={() => setOpen((current) => (current === "message" ? null : "message"))}>
            Send message
          </button>
          <button type="button" className="textbtn" data-action="make-offer" onClick={() => setOpen((current) => (current === "offer" ? null : "offer"))}>
            Make offer
          </button>
        </div>
      )}
      {!canWrite && <p className="muted">No other corporation to write to.</p>}
      {open === "message" && canWrite && (
        <MessageTicket
          corps={choices}
          fixedToId={props.fixedToId}
          getToken={props.getToken}
          onChanged={props.onChanged}
          onRejected={props.onRejected}
          onDismiss={() => setOpen(null)}
        />
      )}
      {open === "offer" && canWrite && (
        <OfferTicket
          corps={choices}
          fixedToId={props.fixedToId}
          focusBodyId={props.focusBodyId}
          simTime={props.simTime}
          sites={props.sites}
          getToken={props.getToken}
          onChanged={props.onChanged}
          onRejected={props.onRejected}
          onDismiss={() => setOpen(null)}
        />
      )}
      {props.showOffers && (
        <div data-section="offers">
          <h4>Offers</h4>
          <p className="muted">
            {props.incoming.length} incoming, {props.outgoing.length} outgoing.
          </p>
          {props.incoming.length === 0 && props.outgoing.length === 0 && <p className="muted">No open offers.</p>}
          {props.incoming.map((offer) => (
            <OfferCard
              key={offer.id}
              offer={offer}
              role="incoming"
              names={props.names}
              expiring={props.expiring.find((row) => row.offerId === offer.id) ?? null}
              getToken={props.getToken}
              onChanged={props.onChanged}
              onRejected={props.onRejected}
            />
          ))}
          {props.outgoing.map((offer) => (
            <OfferCard
              key={offer.id}
              offer={offer}
              role="outgoing"
              names={props.names}
              expiring={props.expiring.find((row) => row.offerId === offer.id) ?? null}
              getToken={props.getToken}
              onChanged={props.onChanged}
              onRejected={props.onRejected}
            />
          ))}
        </div>
      )}
    </div>
  );
}
