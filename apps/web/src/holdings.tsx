import { useEffect, useId, useRef, useState } from "react";
import { BODIES, simTimeToIso } from "@acs/astro";
import type { AssetRef } from "./asset";
import { ConditionMark } from "./condition";
import { classLabel } from "./fleet";
import { bodyChoiceLabel, bodyLabel, formatGoods, formatTons, formatWhen, luxuryLine } from "./format";
import {
  CANCEL_CONSTRUCT_NOTE,
  END_LEASE_NOTE,
  LIST_FACILITY_NOTE,
  LIST_SITE_NOTE,
  LIST_WAREHOUSE_NOTE,
  SEIZE_LEASE_NOTE,
  TokenRejected,
  buyAsset,
  buyPreview,
  buyResultNote,
  cancelConstructNote,
  cancelConstruction,
  constructionGate,
  constructionNameError,
  constructResultNote,
  conveyanceSentence,
  endLease,
  endLeaseNote,
  formatAmount,
  formatCredits,
  formatFeePercent,
  listOwnedAsset,
  listWarehouseSpace,
  listingCharge,
  loadDeposits,
  loadRecipes,
  materialLines,
  parseAssetListings,
  parsePositive,
  parseSpaceBook,
  parseSpaceListing,
  placeSpaceBid,
  publicMessage,
  parsePostedPrice,
  recipeCostLine,
  scrapFacility,
  setFacilityRunning,
  seizeLease,
  seizeLeaseNote,
  setShipyardPrices,
  shipBuildCharge,
  shipCostLine,
  startConstruction,
  yardOptionLabel,
  takeLease,
  unlistOwnedAsset,
  type AssetListing,
  type ConstructionView,
  type FacilityBodyView,
  type FacilityPlotView,
  type LandlordLeaseView,
  type RecipeView,
  type SaleAssetType,
  type ShipPrices,
  type SiteView,
  type SpaceAskView,
  type SpaceStationFacts,
  type YardFact,
} from "./control";

interface Auth {
  getToken: () => string | null;
  onRejected: () => void;
}

export interface YardOnBody extends YardFact {
  bodyId: string;
}

/** Cities cannot be scrapped. The server flag is SCRAPPABLE; this only hides the button. */
function facilityCanBeScrapped(kind: string | null | undefined): boolean {
  return kind !== "city";
}

function facilityCanBeIdled(kind: string | null | undefined): boolean {
  return !!kind && kind !== "city";
}

function LockedScrapNote() {
  return (
    <span className="muted" data-scrap="locked">
      Cities cannot be scrapped. Sell it or let it decay.
    </span>
  );
}

export interface HeldAsset {
  id: string;
  assetType: string;
  name: string;
  kind: string | null;
  ownerId: string;
  ownerName: string;
  landlordId: string | null;
  bodyId: string;
  bodyName: string;
  askPrice: number | null;
  capacity: number | null;
  storedTons: number | null;
  leasedTons: number | null;
  listedTons: number | null;
  listedRate: number | null;
  rate: number | null;
  unpaid: number | null;
  seizable: boolean | null;
  active: boolean | null;
  inventory: Record<string, number> | null;
  leases: LandlordLeaseView[];
}

interface FacilityRow {
  id: string;
  name: string;
  kind: string;
  bodyId: string;
  ownerId: string;
  ownerName: string;
  askPrice: number | null;
  condition: number;
  active: boolean;
  idleSinceDay?: number | null;
  residents?: number;
  luxuryNeedPerDay?: number;
  luxuryFulfillment?: number;
  amenity?: number;
  taxPerDay?: number;
}

interface WarehouseRow extends SpaceStationFacts {
  bodyId: string;
  ownerId: string;
  ownerName: string;
  askPrice: number | null;
}

function useAuth(props: Auth) {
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

function TicketError(props: { error: string | null }) {
  if (!props.error) return null;
  return (
    <p className="warn" role="alert">
      {props.error}
    </p>
  );
}

function buildBodies(fixedBodyId?: string): Array<{ id: string; label: string }> {
  if (fixedBodyId) return [{ id: fixedBodyId, label: bodyLabel(fixedBodyId) }];
  return BODIES.filter((body) => body.kind !== "star")
    .map((body) => ({ id: body.id, label: bodyChoiceLabel(body) }))
    .sort((a, b) => a.label.localeCompare(b.label) || a.id.localeCompare(b.id));
}

function siteAt(sites: readonly SiteView[], bodyId: string): SiteView | null {
  return sites.find((site) => site.bodyId === bodyId) ?? null;
}

function cargoFact(storedTons: number | null, inventory: Record<string, number> | null, unpaid: number | null): string {
  const parts: string[] = [];
  if (storedTons != null) parts.push(`${formatAmount(storedTons)} t stored`);
  if (inventory) {
    const held = formatGoods(inventory);
    parts.push(held === "empty" ? "nothing stored in the inventory" : held);
  }
  if (unpaid != null) parts.push(`unpaid ${formatCredits(unpaid)} cr`);
  return parts.join(". ") + (parts.length ? "." : "");
}

export function BuyTicket(props: Auth & { bodyId: string; assetType: SaleAssetType; assetId: string; onDone: (note: string) => void; onDismiss: () => void }) {
  const [listing, setListing] = useState<AssetListing | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const { pending, error, run } = useAuth(props);

  useEffect(() => {
    let cancel = false;
    const load = async () => {
      try {
        const res = await fetch(`/api/markets/${encodeURIComponent(props.bodyId)}`);
        const body = (await res.json().catch(() => null)) as { assets?: unknown; message?: string } | null;
        if (cancel) return;
        if (!res.ok) {
          setLoadError(body?.message || `Request failed (${res.status}).`);
          setListing(null);
          return;
        }
        const found = parseAssetListings(body?.assets).find((row) => row.assetType === props.assetType && row.assetId === props.assetId) ?? null;
        setListing(found);
        setLoadError(found ? null : "This asset is not on the market.");
      } catch (err) {
        if (cancel) return;
        setLoadError(err instanceof Error ? err.message : "Could not load the listing.");
      }
    };
    void load();
    return () => {
      cancel = true;
    };
  }, [props.assetId, props.assetType, props.bodyId]);

  return (
    <form
      className="ticket"
      data-ticket="buy"
      onSubmit={(event) => {
        event.preventDefault();
        if (!listing) return;
        const assetType = listing.assetType;
        const assetId = listing.assetId;
        void run(async (token) => {
          const result = await buyAsset(token, assetType, assetId);
          props.onDone(buyResultNote(result));
        });
      }}
    >
      <h3>Buy</h3>
      {!listing && !loadError && <p className="muted">Loading the listing…</p>}
      {loadError && <p className="warn">{loadError}</p>}
      {listing && (
        <>
          <p>
            {listing.name} · {listing.kind.replaceAll("_", " ")}
          </p>
          <p>{buyPreview(listing)}</p>
        </>
      )}
      <TicketError error={error} />
      <div className="ticket-actions">
        <button type="button" className="textbtn" onClick={props.onDismiss} disabled={pending}>
          Back
        </button>
        <button type="submit" className="textbtn primary" data-action="confirm-buy" disabled={pending || !listing}>
          {pending ? "Sending…" : "Confirm buy"}
        </button>
      </div>
    </form>
  );
}

function ListAssetTicket(props: Auth & { assetType: "facility" | "warehouse" | "site"; assetId: string; name: string; askPrice: number | null; storedTons: number | null; onDone: (note: string) => void; onDismiss: () => void }) {
  const uid = useId();
  const [price, setPrice] = useState(props.askPrice != null ? String(props.askPrice) : "");
  const [phase, setPhase] = useState<"edit" | "review">("edit");
  const { pending, error, setError, run } = useAuth(props);
  const parsed = parsePositive(price, "Price");
  const note = props.assetType === "warehouse" ? LIST_WAREHOUSE_NOTE : props.assetType === "site" ? LIST_SITE_NOTE : LIST_FACILITY_NOTE;

  return (
    <form
      className="ticket"
      data-ticket="list-asset"
      onSubmit={(event) => {
        event.preventDefault();
        if (phase === "review") {
          if (!parsed.ok) return;
          const ask = parsed.value;
          void run(async (token) => {
            await listOwnedAsset(token, props.assetType, props.assetId, ask);
            props.onDone(`Listed ${props.name} at ${formatCredits(ask)} cr.`);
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
          {props.askPrice != null && <p className="muted">Listed now at {formatCredits(props.askPrice)} cr. A new price replaces it.</p>}
          {props.assetType === "warehouse" && props.storedTons != null && <p className="muted">Your cargo in this station: {formatAmount(props.storedTons)} t.</p>}
          <label htmlFor={`${uid}-price`}>
            Price (credits)
            <input id={`${uid}-price`} value={price} inputMode="decimal" autoComplete="off" disabled={pending} onChange={(event) => setPrice(event.target.value)} />
          </label>
          <p className="muted">{note}</p>
          <TicketError error={error} />
          <div className="ticket-actions">
            <button type="button" className="textbtn" onClick={props.onDismiss} disabled={pending}>
              Close
            </button>
            <button type="submit" className="textbtn primary" data-action="review-list-asset" disabled={pending}>
              Review
            </button>
          </div>
        </>
      ) : (
        parsed.ok && (
          <>
            <p>
              List {props.name} at {formatCredits(parsed.value)} cr.
            </p>
            <p className="muted">{note}</p>
            <TicketError error={error} />
            <div className="ticket-actions">
              <button type="button" className="textbtn" disabled={pending} onClick={() => { setPhase("edit"); setError(null); }}>
                Back
              </button>
              <button type="submit" className="textbtn primary" data-action="confirm-list-asset" disabled={pending}>
                {pending ? "Sending…" : "Confirm list"}
              </button>
            </div>
          </>
        )
      )}
    </form>
  );
}

function UnlistAssetTicket(props: Auth & { assetType: "facility" | "warehouse" | "site"; assetId: string; name: string; askPrice: number | null; onDone: (note: string) => void; onDismiss: () => void }) {
  const { pending, error, run } = useAuth(props);
  return (
    <form
      className="ticket"
      data-ticket="unlist-asset"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async (token) => {
          await unlistOwnedAsset(token, props.assetType, props.assetId);
          props.onDone(`${props.name} is no longer listed.`);
        });
      }}
    >
      <h3>Unlist</h3>
      <p>
        Take {props.name} off the market
        {props.askPrice != null ? ` at ${formatCredits(props.askPrice)} cr` : ""}? It stays yours.
      </p>
      <TicketError error={error} />
      <div className="ticket-actions">
        <button type="button" className="textbtn" onClick={props.onDismiss} disabled={pending}>
          Back
        </button>
        <button type="submit" className="textbtn primary" data-action="confirm-unlist-asset" disabled={pending}>
          {pending ? "Sending…" : "Confirm unlist"}
        </button>
      </div>
    </form>
  );
}

function priceKeys(prices: ShipPrices): string[] {
  return Object.keys(prices);
}

function shipSpecItems(recipe: RecipeView): Array<{ label: string; value: string }> {
  const items: Array<{ label: string; value: string }> = [];
  if (recipe.role) items.push({ label: "Role", value: recipe.role });
  if (recipe.dryMassTons != null) items.push({ label: "Dry", value: `${formatAmount(recipe.dryMassTons)} t` });
  if (recipe.tankCapacity != null) items.push({ label: "Tank", value: `${formatAmount(recipe.tankCapacity)} t` });
  if (recipe.cargoCapacity != null) items.push({ label: "Hold", value: `${formatAmount(recipe.cargoCapacity)} t` });
  if (recipe.ispS != null) items.push({ label: "Isp", value: `${formatAmount(recipe.ispS)} s` });
  if (recipe.crew != null) items.push({ label: "Crew", value: formatAmount(recipe.crew) });
  items.push({ label: "Build", value: `${formatAmount(recipe.days)} d` });
  items.push({ label: "Fixed cost", value: `${formatCredits(recipe.credits)} cr` });
  return items;
}

function ShipyardPricesTicket(props: Auth & { yard: YardOnBody; onDone: (note: string) => void; onDismiss: () => void }) {
  const uid = useId();
  const classes = priceKeys(props.yard.prices);
  const [draft, setDraft] = useState<Record<string, string>>(() =>
    Object.fromEntries(classes.map((key) => [key, props.yard.prices[key] == null ? "" : String(props.yard.prices[key])])),
  );
  const [specs, setSpecs] = useState<Map<string, RecipeView>>(new Map());
  const { pending, error, setError, run } = useAuth(props);
  useEffect(() => {
    let cancel = false;
    void loadRecipes()
      .then((recipes) => {
        if (cancel) return;
        const next = new Map<string, RecipeView>();
        for (const recipe of recipes) {
          if (recipe.requiresShipyard) next.set(recipe.id, recipe);
        }
        setSpecs(next);
      })
      .catch(() => undefined);
    return () => {
      cancel = true;
    };
  }, []);
  return (
    <form
      className="ticket"
      data-ticket="shipyard-prices"
      onSubmit={(event) => {
        event.preventDefault();
        const next: ShipPrices = {};
        for (const key of classes) {
          const parsed = parsePostedPrice(draft[key] ?? "", classLabel(key));
          if (!parsed.ok) {
            setError(parsed.error);
            return;
          }
          next[key] = parsed.value;
        }
        void run(async (token) => {
          const result = await setShipyardPrices(token, props.yard.id, next);
          const text = priceKeys(result.prices)
            .map((key) => (result.prices[key] == null ? `${classLabel(key)} closed` : `${classLabel(key)} ${formatCredits(result.prices[key] ?? 0)} cr`))
            .join(", ");
          props.onDone(`${props.yard.name}: ${text}.`);
        });
      }}
    >
      <h3>Customer prices</h3>
      <p className="muted">A number opens that class at that price. Leave a class blank to close it. Your own builds still pay the fixed cost.</p>
      <div className="price-grid">
        {classes.map((key) => {
          const spec = specs.get(key);
          const hint = spec
            ? `${spec.role ?? classLabel(key)} · ${formatAmount(spec.dryMassTons ?? 0)} t dry · ${formatAmount(spec.tankCapacity ?? 0)} t tank · ${formatAmount(spec.cargoCapacity ?? 0)} t hold · ${formatAmount(spec.ispS ?? 0)} s · ${formatAmount(spec.days)} d · fixed ${formatCredits(spec.credits)} cr`
            : classLabel(key);
          return (
            <label key={key} htmlFor={`${uid}-${key}`}>
              {classLabel(key)}
              <span className="price-hint">{hint}</span>
              <input
                id={`${uid}-${key}`}
                aria-label={`${classLabel(key)} price`}
                value={draft[key] ?? ""}
                inputMode="decimal"
                autoComplete="off"
                disabled={pending}
                onChange={(event) => setDraft((current) => ({ ...current, [key]: event.target.value }))}
              />
            </label>
          );
        })}
      </div>
      <TicketError error={error} />
      <div className="ticket-actions">
        <button type="button" className="textbtn" onClick={props.onDismiss} disabled={pending}>
          Back
        </button>
        <button type="submit" className="textbtn primary" data-action="confirm-shipyard-prices" disabled={pending}>
          {pending ? "Sending…" : "Post prices"}
        </button>
      </div>
    </form>
  );
}

export function ConstructForm(props: Auth & { corpId: string | null; sites: readonly SiteView[]; plots?: readonly FacilityPlotView[]; yards: readonly YardOnBody[]; fixedBodyId?: string; initialBodyId?: string; onDone: (note: string) => void; onDismiss?: () => void }) {
  const uid = useId();
  const bodies = buildBodies(props.fixedBodyId);
  const preferred = props.fixedBodyId ?? props.initialBodyId ?? "";
  const [bodyId, setBodyId] = useState(bodies.some((body) => body.id === preferred) ? preferred : (bodies[0]?.id ?? ""));
  const [recipeId, setRecipeId] = useState("");
  const [name, setName] = useState("");
  const [siteId, setSiteId] = useState("");
  const [yardId, setYardId] = useState("");
  const [recipes, setRecipes] = useState<RecipeView[] | null>(null);
  const [deposits, setDeposits] = useState<Record<string, Record<string, number>> | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [phase, setPhase] = useState<"edit" | "review">("edit");
  const { pending, error, setError, run } = useAuth(props);

  useEffect(() => {
    let cancel = false;
    const load = async () => {
      try {
        const [nextRecipes, nextDeposits] = await Promise.all([loadRecipes(), loadDeposits()]);
        if (cancel) return;
        setRecipes(nextRecipes);
        setDeposits(nextDeposits);
        setRecipeId((current) => current || nextRecipes[0]?.id || "");
        setLoadError(nextRecipes.length ? null : "The server returned no recipes.");
      } catch (err) {
        if (cancel) return;
        setLoadError(err instanceof Error ? err.message : "Could not load recipes.");
      }
    };
    void load();
    return () => {
      cancel = true;
    };
  }, []);

  const yardsRef = useRef(props.yards);
  const corpRef = useRef(props.corpId);
  yardsRef.current = props.yards;
  corpRef.current = props.corpId;
  useEffect(() => {
    const recipeNow = recipes?.find((row) => row.id === recipeId);
    if (!recipeNow?.requiresShipyard) {
      setYardId("");
      return;
    }
    const here = yardsRef.current.filter((yard) => yard.bodyId === bodyId && yard.active);
    const own = here.find((yard) => yard.ownerId === corpRef.current && !yard.busy);
    const open = here.find((yard) => !yard.busy && shipBuildCharge(recipeNow, yard, corpRef.current) != null);
    setYardId((own ?? open ?? here[0])?.id ?? "");
  }, [bodyId, recipeId, recipes]);

  const recipe = recipes?.find((row) => row.id === recipeId) ?? null;
  const place = bodyLabel(bodyId);
  const localYards = props.yards.filter((yard) => yard.bodyId === bodyId);
  const emptyPlots = (props.plots ?? []).filter((plot) => plot.bodyId === bodyId && plot.empty);
  const chosenPlot = emptyPlots.find((plot) => plot.id === siteId) ?? null;
  const chosenYard = localYards.find((yard) => yard.id === yardId) ?? null;
  const lines = recipe ? materialLines(recipe, siteAt(props.sites, bodyId), place) : [];
  const charge = recipe?.requiresShipyard && chosenYard ? shipBuildCharge(recipe, chosenYard, props.corpId) : null;
  const gate = recipe
    ? constructionGate({
        recipe,
        place,
        deposits: deposits ? (deposits[bodyId] ?? {}) : null,
        shipyards: props.yards.filter((yard) => yard.bodyId === bodyId),
      })
    : null;

  return (
    <form
      className="ticket"
      data-ticket="construct"
      onSubmit={(event) => {
        event.preventDefault();
        if (!recipe) {
          setError(loadError ?? "Choose a recipe.");
          return;
        }
        const nameError = constructionNameError(name);
        if (nameError) {
          setError(nameError);
          setPhase("edit");
          return;
        }
        if (!bodyId) {
          setError("Choose a body.");
          setPhase("edit");
          return;
        }
        if (recipe.requiresShipyard) {
          if (!chosenYard) {
            setError("Choose a shipyard.");
            setPhase("edit");
            return;
          }
          if (!chosenYard.active || chosenYard.busy) {
            setError(`${chosenYard.name} is ${chosenYard.active ? "busy" : "inactive"}.`);
            setPhase("edit");
            return;
          }
          if (shipBuildCharge(recipe, chosenYard, props.corpId) == null) {
            setError(`${chosenYard.name} has not posted a ${recipe.id} price.`);
            setPhase("edit");
            return;
          }
        }
        if (phase !== "review") {
          setError(null);
          setPhase("review");
          return;
        }
        const chosen = recipe.id;
        const where = bodyId;
        const called = name;
        const pickedYard = chosenYard?.id;
        void run(async (token) => {
          const result = await startConstruction(token, where, chosen, called, recipe.kind === "facility" ? siteId : undefined, recipe.requiresShipyard ? pickedYard : undefined);
          props.onDone(constructResultNote(result, formatWhen(simTimeToIso(result.completesAt))));
          setPhase("edit");
          setName("");
        });
      }}
    >
      <h3>Start construction</h3>
      {loadError && <p className="warn">{loadError}</p>}
      {recipes == null && !loadError && <p className="muted">Loading recipes…</p>}
      {phase === "edit" && recipes && (
        <>
          {!props.fixedBodyId && (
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
          )}
          {props.fixedBodyId && <p className="muted">At {place}.</p>}
          <label htmlFor={`${uid}-recipe`}>
            Recipe
            <select id={`${uid}-recipe`} value={recipeId} disabled={pending} onChange={(event) => setRecipeId(event.target.value)}>
              {recipes.map((row) => (
                <option key={row.id} value={row.id}>
                  {classLabel(row.id)} · {row.kind.replaceAll("_", " ")} · {formatAmount(row.days)} d · {formatCredits(row.credits)} cr
                </option>
              ))}
            </select>
          </label>
          {recipe?.requiresShipyard && (
            <label htmlFor={`${uid}-yard`}>
              Shipyard
              <select id={`${uid}-yard`} value={localYards.some((yard) => yard.id === yardId) ? yardId : ""} disabled={pending} onChange={(event) => setYardId(event.target.value)}>
                <option value="">Choose a shipyard</option>
                {localYards.map((yard) => (
                  <option key={yard.id} value={yard.id} disabled={!yard.active}>
                    {yardOptionLabel(yard, recipe.id)}
                  </option>
                ))}
              </select>
            </label>
          )}
          {recipe?.kind === "facility" && (
            <label htmlFor={`${uid}-site`}>
              Site
              <select id={`${uid}-site`} value={emptyPlots.some((plot) => plot.id === siteId) ? siteId : ""} disabled={pending} onChange={(event) => setSiteId(event.target.value)}>
                <option value="">New site claim</option>
                {emptyPlots.map((plot) => (
                  <option key={plot.id} value={plot.id}>
                    {plot.id}
                    {plot.mineRight ? ` · mine right ${plot.mineRight}` : ""} · {formatCredits(plot.dailyFee)} cr/day
                    {plot.active === false ? " · idle" : ""}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label htmlFor={`${uid}-name`}>
            Name (optional)
            <input id={`${uid}-name`} value={name} autoComplete="off" disabled={pending} onChange={(event) => setName(event.target.value)} />
          </label>
        </>
      )}
      {recipe?.requiresShipyard && recipe.dryMassTons != null && (
        <dl className="ship-spec">
          {shipSpecItems(recipe).map((item) => (
            <div key={item.label}>
              <dt>{item.label}</dt>
              <dd>{item.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {recipe && (
        <>
          <p className="muted">{recipe.requiresShipyard ? shipCostLine(recipe, chosenYard, props.corpId) : recipeCostLine(recipe)}</p>
          {lines.map((line) => (
            <p key={line} className="muted">
              {line}
            </p>
          ))}
          {gate && <p>{gate}</p>}
        </>
      )}
      {phase === "review" && recipe && (
        <p>
          Start {recipe.id.replaceAll("_", " ")} at {place}
          {recipe.kind === "facility" ? (chosenPlot ? ` on site ${chosenPlot.id}` : " as a new site claim") : ""}
          {recipe.requiresShipyard && chosenYard ? ` at ${chosenYard.name} for ${formatCredits(charge ?? recipe.credits)} cr` : ""}
          {name.trim() ? `, named ${name.trim()}` : ", with no name"}.
        </p>
      )}
      <TicketError error={error} />
      <div className="ticket-actions">
        {props.onDismiss && (
          <button type="button" className="textbtn" onClick={props.onDismiss} disabled={pending}>
            Close
          </button>
        )}
        {phase === "review" && (
          <button type="button" className="textbtn" disabled={pending} onClick={() => { setPhase("edit"); setError(null); }}>
            Back
          </button>
        )}
        <button type="submit" className="textbtn primary" data-action={phase === "review" ? "confirm-construction" : "review-construction"} disabled={pending || !recipe}>
          {pending ? "Sending…" : phase === "review" ? "Confirm construction" : "Review"}
        </button>
      </div>
    </form>
  );
}

function CancelConstructTicket(props: Auth & { job: ConstructionView; onDone: (note: string) => void; onDismiss: () => void }) {
  const { pending, error, run } = useAuth(props);
  const job = props.job;
  return (
    <form
      className="ticket"
      data-ticket="cancel-construction"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async (token) => {
          const result = await cancelConstruction(token, job.id);
          props.onDone(cancelConstructNote(result));
        });
      }}
    >
      <h3>Cancel construction</h3>
      <p>
        Cancel {job.name ?? job.recipe.replaceAll("_", " ")} at {bodyLabel(job.bodyId)}?
      </p>
      <p className="muted">{CANCEL_CONSTRUCT_NOTE}</p>
      <TicketError error={error} />
      <div className="ticket-actions">
        <button type="button" className="textbtn" onClick={props.onDismiss} disabled={pending}>
          Back
        </button>
        <button type="submit" className="textbtn primary" data-action="confirm-cancel-construction" disabled={pending}>
          {pending ? "Sending…" : "Confirm cancel"}
        </button>
      </div>
    </form>
  );
}

function stationFact(station: SpaceStationFacts): string {
  const listed = station.listedRate != null && station.listedTons > 0 ? `${formatAmount(station.listedTons)} t listed at ${formatAmount(station.listedRate)} cr/t/day` : "nothing listed";
  return `${station.name}: capacity ${formatAmount(station.capacity)} t, leased ${formatAmount(station.leasedTons)} t, your cargo ${formatAmount(station.storedTons)} t, ${listed}.`;
}

function ListSpaceTicket(props: Auth & { station: SpaceStationFacts; onDone: (note: string) => void; onDismiss: () => void }) {
  const uid = useId();
  const [tons, setTons] = useState(props.station.listedTons > 0 ? String(props.station.listedTons) : "");
  const [rate, setRate] = useState(props.station.listedRate != null ? String(props.station.listedRate) : "");
  const [phase, setPhase] = useState<"edit" | "review">("edit");
  const { pending, error, setError, run } = useAuth(props);
  const parsed = parseSpaceListing(tons, rate);

  return (
    <form
      className="ticket"
      data-ticket="list-space"
      onSubmit={(event) => {
        event.preventDefault();
        if (!parsed.ok) {
          setError(parsed.error);
          setPhase("edit");
          return;
        }
        if (phase !== "review") {
          setError(null);
          setPhase("review");
          return;
        }
        const qty = parsed.tons;
        const price = parsed.rate;
        void run(async (token) => {
          await listWarehouseSpace(token, props.station.id, qty, price);
          props.onDone(qty === 0 ? `Delisted spare space at ${props.station.name}.` : `Listed ${formatAmount(qty)} t at ${props.station.name} for ${formatAmount(price)} cr/t/day.`);
          setPhase("edit");
        });
      }}
    >
      <h3>List spare space</h3>
      <p className="muted">{stationFact(props.station)}</p>
      <p className="muted">Tonnes 0 delists. The server refuses a listing above capacity minus leased tonnes minus your own cargo.</p>
      {phase === "edit" && (
        <>
          <label htmlFor={`${uid}-tons`}>
            Tonnes
            <input id={`${uid}-tons`} value={tons} inputMode="decimal" autoComplete="off" disabled={pending} onChange={(event) => setTons(event.target.value)} />
          </label>
          <label htmlFor={`${uid}-rate`}>
            Rate (cr/t/day)
            <input id={`${uid}-rate`} value={rate} inputMode="decimal" autoComplete="off" disabled={pending} onChange={(event) => setRate(event.target.value)} />
          </label>
        </>
      )}
      {phase === "review" && parsed.ok && (
        <p>{parsed.tons === 0 ? `Delist spare space at ${props.station.name}.` : `List ${formatAmount(parsed.tons)} t of ${props.station.name} at ${formatAmount(parsed.rate)} cr/t/day.`}</p>
      )}
      <TicketError error={error} />
      <div className="ticket-actions">
        <button type="button" className="textbtn" onClick={props.onDismiss} disabled={pending}>
          Close
        </button>
        {phase === "review" && (
          <button type="button" className="textbtn" disabled={pending} onClick={() => { setPhase("edit"); setError(null); }}>
            Back
          </button>
        )}
        <button type="submit" className="textbtn primary" data-action={phase === "review" ? "confirm-list-space" : "review-list-space"} disabled={pending}>
          {pending ? "Sending…" : phase === "review" ? "Confirm" : "Review"}
        </button>
      </div>
    </form>
  );
}

function SpaceBidTicket(props: Auth & { bodyId: string; bodyName: string; onDone: (note: string) => void; onDismiss: () => void }) {
  const uid = useId();
  const [tons, setTons] = useState("");
  const [maxRate, setMaxRate] = useState("");
  const [phase, setPhase] = useState<"edit" | "review">("edit");
  const { pending, error, setError, run } = useAuth(props);
  const qty = parsePositive(tons, "Tonnes");
  const rate = parsePositive(maxRate, "Max rate");

  return (
    <form
      className="ticket"
      data-ticket="space-bid"
      onSubmit={(event) => {
        event.preventDefault();
        if (!qty.ok) {
          setError(qty.error);
          setPhase("edit");
          return;
        }
        if (!rate.ok) {
          setError(rate.error);
          setPhase("edit");
          return;
        }
        if (phase !== "review") {
          setError(null);
          setPhase("review");
          return;
        }
        const wanted = qty.value;
        const cap = rate.value;
        void run(async (token) => {
          const result = await placeSpaceBid(token, props.bodyId, wanted, cap);
          props.onDone(`The server accepted space bid ${result.id}.`);
          setPhase("edit");
          setTons("");
          setMaxRate("");
        });
      }}
    >
      <h3>Bid for space</h3>
      <p className="muted">At {props.bodyName}. The server matches an open bid against listed space at or below this rate.</p>
      {phase === "edit" && (
        <>
          <label htmlFor={`${uid}-tons`}>
            Tonnes
            <input id={`${uid}-tons`} value={tons} inputMode="decimal" autoComplete="off" disabled={pending} onChange={(event) => setTons(event.target.value)} />
          </label>
          <label htmlFor={`${uid}-rate`}>
            Max rate (cr/t/day)
            <input id={`${uid}-rate`} value={maxRate} inputMode="decimal" autoComplete="off" disabled={pending} onChange={(event) => setMaxRate(event.target.value)} />
          </label>
        </>
      )}
      {phase === "review" && qty.ok && rate.ok && (
        <p>
          Bid {formatAmount(qty.value)} t at {props.bodyName}, max {formatAmount(rate.value)} cr/t/day.
        </p>
      )}
      <TicketError error={error} />
      <div className="ticket-actions">
        <button type="button" className="textbtn" onClick={props.onDismiss} disabled={pending}>
          Close
        </button>
        {phase === "review" && (
          <button type="button" className="textbtn" disabled={pending} onClick={() => { setPhase("edit"); setError(null); }}>
            Back
          </button>
        )}
        <button type="submit" className="textbtn primary" data-action={phase === "review" ? "confirm-space-bid" : "review-space-bid"} disabled={pending}>
          {pending ? "Sending…" : phase === "review" ? "Confirm bid" : "Review"}
        </button>
      </div>
    </form>
  );
}

function RentTicket(props: Auth & { offer: SpaceAskView; onDone: (note: string) => void; onDismiss: () => void }) {
  const uid = useId();
  const [tons, setTons] = useState(String(props.offer.tons));
  const [phase, setPhase] = useState<"edit" | "review">("edit");
  const { pending, error, setError, run } = useAuth(props);
  const parsed = parsePositive(tons, "Tonnes");

  return (
    <form
      className="ticket"
      data-ticket="rent"
      onSubmit={(event) => {
        event.preventDefault();
        if (!parsed.ok) {
          setError(parsed.error);
          setPhase("edit");
          return;
        }
        if (phase !== "review") {
          setError(null);
          setPhase("review");
          return;
        }
        const qty = parsed.value;
        void run(async (token) => {
          const result = await takeLease(token, props.offer.warehouseId, qty);
          props.onDone(`The server returned lease ${result.leaseId}.`);
          setPhase("edit");
        });
      }}
    >
      <h3>Rent space</h3>
      <p className="muted">
        {props.offer.name} lists {formatAmount(props.offer.tons)} t at {formatAmount(props.offer.rate)} cr per ton per game-day.
      </p>
      {phase === "edit" && (
        <label htmlFor={`${uid}-tons`}>
          Tonnes
          <input id={`${uid}-tons`} value={tons} inputMode="decimal" autoComplete="off" disabled={pending} onChange={(event) => setTons(event.target.value)} />
        </label>
      )}
      {phase === "review" && parsed.ok && (
        <p>
          Rent {formatAmount(parsed.value)} t in {props.offer.name} at {formatAmount(props.offer.rate)} cr/t/day.
        </p>
      )}
      <TicketError error={error} />
      <div className="ticket-actions">
        <button type="button" className="textbtn" onClick={props.onDismiss} disabled={pending}>
          Close
        </button>
        {phase === "review" && (
          <button type="button" className="textbtn" disabled={pending} onClick={() => { setPhase("edit"); setError(null); }}>
            Back
          </button>
        )}
        <button type="submit" className="textbtn primary" data-action={phase === "review" ? "confirm-rent" : "review-rent"} disabled={pending}>
          {pending ? "Sending…" : phase === "review" ? "Confirm rent" : "Review"}
        </button>
      </div>
    </form>
  );
}

function EndLeaseTicket(props: Auth & { leaseId: string; label: string; storedTons: number | null; inventory: Record<string, number> | null; unpaid: number | null; onDone: (note: string) => void; onDismiss: () => void }) {
  const { pending, error, run } = useAuth(props);
  return (
    <form
      className="ticket"
      data-ticket="end-lease"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async (token) => {
          await endLease(token, props.leaseId);
          props.onDone(endLeaseNote());
        });
      }}
    >
      <h3>End lease</h3>
      <p>End {props.label}?</p>
      <p className="muted">{cargoFact(props.storedTons, props.inventory, props.unpaid)}</p>
      <p className="muted">{END_LEASE_NOTE}</p>
      <TicketError error={error} />
      <div className="ticket-actions">
        <button type="button" className="textbtn" onClick={props.onDismiss} disabled={pending}>
          Back
        </button>
        <button type="submit" className="textbtn primary" data-action="confirm-end-lease" disabled={pending}>
          {pending ? "Sending…" : "Confirm end"}
        </button>
      </div>
    </form>
  );
}

function SeizeLeaseTicket(props: Auth & { lease: LandlordLeaseView; warehouseName: string; onDone: (note: string) => void; onDismiss: () => void }) {
  const { pending, error, run } = useAuth(props);
  const lease = props.lease;
  return (
    <form
      className="ticket"
      data-ticket="seize-lease"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async (token) => {
          const result = await seizeLease(token, lease.id);
          props.onDone(seizeLeaseNote(result.seizedTons));
        });
      }}
    >
      <h3>Seize lease</h3>
      <p>
        Seize {lease.tenantName}&apos;s bay in {props.warehouseName}?
      </p>
      <p className="muted">
        {formatAmount(lease.tons)} t leased at {formatAmount(lease.rate)} cr/t/day. {formatAmount(lease.storedTons)} t stored. Unpaid {formatCredits(lease.unpaid)} cr.
        {lease.seizable == null ? "" : ` The server marks this lease seizable: ${lease.seizable ? "yes" : "no"}.`}
      </p>
      <p className="muted">{SEIZE_LEASE_NOTE}</p>
      <TicketError error={error} />
      <div className="ticket-actions">
        <button type="button" className="textbtn" onClick={props.onDismiss} disabled={pending}>
          Back
        </button>
        <button type="submit" className="textbtn primary" data-action="confirm-seize" disabled={pending}>
          {pending ? "Sending…" : "Confirm seize"}
        </button>
      </div>
    </form>
  );
}

type AssetOpen = null | "list" | "unlist" | "space" | "rent" | "buy" | "end" | "seize-bay" | "scrap" | "idle" | "resume" | { seize: string };

export function AssetActions(props: Auth & { asset: HeldAsset; controlId: string | null; onChanged: () => void }) {
  const [open, setOpen] = useState<AssetOpen>(null);
  const [note, setNote] = useState<string | null>(null);
  const asset = props.asset;
  const mine = props.controlId != null && props.controlId !== "" && props.controlId === asset.ownerId;
  const landlord = props.controlId != null && asset.landlordId != null && props.controlId === asset.landlordId;
  const someone = props.controlId != null && props.controlId !== "";

  useEffect(() => {
    setOpen(null);
    setNote(null);
  }, [props.controlId, asset.id]);

  if (!someone) return null;
  const done = (text: string) => {
    setNote(text);
    setOpen(null);
    props.onChanged();
  };
  const auth = { getToken: props.getToken, onRejected: props.onRejected };
  const saleType = asset.assetType === "facility" || asset.assetType === "warehouse" ? asset.assetType : null;
  const bayLease: LandlordLeaseView | null =
    asset.assetType === "bay" && landlord
      ? {
          id: asset.id,
          tenantId: asset.ownerId,
          tenantName: asset.ownerName,
          tons: asset.capacity ?? 0,
          rate: asset.rate ?? 0,
          unpaid: asset.unpaid ?? 0,
          seizable: asset.seizable,
          storedTons: asset.storedTons ?? 0,
        }
      : null;
  const seizeTarget = open && typeof open === "object" ? (asset.leases.find((lease) => lease.id === open.seize) ?? null) : null;
  const offer: SpaceAskView | null =
    asset.assetType === "warehouse" && (asset.listedTons ?? 0) > 0 && asset.listedRate != null
      ? { warehouseId: asset.id, name: asset.name, tons: asset.listedTons ?? 0, rate: asset.listedRate, ownerCorpId: asset.ownerId, capacity: asset.capacity }
      : null;
  const station: SpaceStationFacts | null =
    asset.assetType === "warehouse"
      ? {
          id: asset.id,
          name: asset.name,
          capacity: asset.capacity ?? 0,
          listedTons: asset.listedTons ?? 0,
          listedRate: asset.listedRate,
          storedTons: asset.storedTons ?? 0,
          leasedTons: asset.leasedTons ?? 0,
        }
      : null;

  return (
    <div className="ship-actions" data-asset-actions={mine || landlord ? "own" : "other"}>
      {note && <p className="ok">{note}</p>}
      {mine && asset.assetType === "facility" && facilityCanBeIdled(asset.kind) && asset.active !== false && (
        <button type="button" className="textbtn" data-action="open-idle" data-facility-id={asset.id} onClick={() => setOpen(open === "idle" ? null : "idle")}>
          Idle
        </button>
      )}
      {mine && asset.assetType === "facility" && asset.active === false && (
        <button type="button" className="textbtn" data-action="open-resume" data-facility-id={asset.id} onClick={() => setOpen(open === "resume" ? null : "resume")}>
          Resume
        </button>
      )}
      {mine && asset.assetType === "facility" && facilityCanBeScrapped(asset.kind) && (
        <button type="button" className="textbtn" data-action="open-scrap" data-facility-id={asset.id} onClick={() => setOpen(open === "scrap" ? null : "scrap")}>
          Scrap
        </button>
      )}
      {mine && asset.assetType === "facility" && !facilityCanBeScrapped(asset.kind) && <LockedScrapNote />}
      {mine && saleType && (
        <>
          <button type="button" className="textbtn" data-action="open-list-asset" onClick={() => setOpen(open === "list" ? null : "list")}>
            List for sale
          </button>
          {asset.askPrice != null && (
            <button type="button" className="textbtn" data-action="open-unlist-asset" onClick={() => setOpen(open === "unlist" ? null : "unlist")}>
              Unlist
            </button>
          )}
        </>
      )}
      {mine && station && (
        <button type="button" className="textbtn" data-action="open-list-space" onClick={() => setOpen(open === "space" ? null : "space")}>
          List spare space
        </button>
      )}
      {!mine && someone && offer && (
        <button type="button" className="textbtn" data-action="open-rent" onClick={() => setOpen(open === "rent" ? null : "rent")}>
          Rent space
        </button>
      )}
      {!mine && someone && asset.askPrice != null && (asset.assetType === "facility" || asset.assetType === "warehouse") && (
        <button type="button" className="textbtn" data-action="open-buy" onClick={() => setOpen(open === "buy" ? null : "buy")}>
          Buy
        </button>
      )}
      {mine && asset.assetType === "bay" && (
        <button type="button" className="textbtn" data-action="open-end-lease" onClick={() => setOpen(open === "end" ? null : "end")}>
          End lease
        </button>
      )}
      {bayLease && (
        <button type="button" className="textbtn" data-action="open-seize" data-lease-id={bayLease.id} onClick={() => setOpen(open === "seize-bay" ? null : "seize-bay")}>
          Seize
        </button>
      )}
      {mine &&
        asset.assetType === "warehouse" &&
        asset.leases.map((lease) => (
          <button key={lease.id} type="button" className="textbtn" data-action="open-seize" data-lease-id={lease.id} onClick={() => setOpen({ seize: lease.id })}>
            Seize {lease.tenantName}
          </button>
        ))}
      {open === "idle" && asset.assetType === "facility" && (
        <IdleTicket {...auth} facilityId={asset.id} name={asset.name} running={false} onDone={done} onDismiss={() => setOpen(null)} />
      )}
      {open === "resume" && asset.assetType === "facility" && (
        <IdleTicket {...auth} facilityId={asset.id} name={asset.name} running onDone={done} onDismiss={() => setOpen(null)} />
      )}
      {open === "scrap" && asset.assetType === "facility" && facilityCanBeScrapped(asset.kind) && (
        <ScrapTicket {...auth} facilityId={asset.id} name={asset.name} onDone={done} onDismiss={() => setOpen(null)} />
      )}
      {open === "list" && saleType && (
        <ListAssetTicket {...auth} assetType={saleType} assetId={asset.id} name={asset.name} askPrice={asset.askPrice} storedTons={asset.storedTons} onDone={done} onDismiss={() => setOpen(null)} />
      )}
      {open === "unlist" && saleType && (
        <UnlistAssetTicket {...auth} assetType={saleType} assetId={asset.id} name={asset.name} askPrice={asset.askPrice} onDone={done} onDismiss={() => setOpen(null)} />
      )}
      {open === "space" && station && <ListSpaceTicket {...auth} station={station} onDone={done} onDismiss={() => setOpen(null)} />}
      {open === "rent" && offer && <RentTicket {...auth} offer={offer} onDone={done} onDismiss={() => setOpen(null)} />}
      {open === "buy" && (asset.assetType === "facility" || asset.assetType === "warehouse") && (
        <BuyTicket {...auth} bodyId={asset.bodyId} assetType={asset.assetType} assetId={asset.id} onDone={done} onDismiss={() => setOpen(null)} />
      )}
      {open === "end" && (
        <EndLeaseTicket
          {...auth}
          leaseId={asset.id}
          label={asset.name}
          storedTons={asset.storedTons}
          inventory={asset.inventory}
          unpaid={asset.unpaid}
          onDone={done}
          onDismiss={() => setOpen(null)}
        />
      )}
      {open === "seize-bay" && bayLease && <SeizeLeaseTicket {...auth} lease={bayLease} warehouseName={asset.name} onDone={done} onDismiss={() => setOpen(null)} />}
      {seizeTarget && <SeizeLeaseTicket {...auth} lease={seizeTarget} warehouseName={asset.name} onDone={done} onDismiss={() => setOpen(null)} />}
    </div>
  );
}

function IdleTicket(props: Auth & { facilityId: string; name: string; running: boolean; onDone: (note: string) => void; onDismiss: () => void }) {
  const { pending, error, run } = useAuth(props);
  const verb = props.running ? "Resume" : "Idle";
  return (
    <form
      className="ticket"
      data-ticket={props.running ? "resume" : "idle"}
      onSubmit={(event) => {
        event.preventDefault();
        void run(async (token) => {
          const result = await setFacilityRunning(token, props.facilityId, props.running);
          const when = result.idleSinceDay == null ? "" : ` Idle since day ${result.idleSinceDay}.`;
          props.onDone(result.active ? `Resumed ${props.name}.` : `Idled ${props.name}.${when} Site fee is 25 cr/day until it resumes.`);
        });
      }}
    >
      <h3>{verb} facility</h3>
      <p>
        {props.running
          ? `Resume ${props.name}? It produces, pays workers, and pays the full site fee from the next step.`
          : `Idle ${props.name}? It stops producing and paying workers. The site fee drops to 25 cr/day. Condition stays put.`}
      </p>
      <TicketError error={error} />
      <div className="ticket-actions">
        <button type="button" className="textbtn" onClick={props.onDismiss} disabled={pending}>
          Back
        </button>
        <button type="submit" className="textbtn primary" data-action={props.running ? "confirm-resume" : "confirm-idle"} disabled={pending}>
          {pending ? "Sending…" : `Confirm ${verb.toLowerCase()}`}
        </button>
      </div>
    </form>
  );
}

function ScrapTicket(props: Auth & { facilityId: string; name: string; onDone: (note: string) => void; onDismiss: () => void }) {
  const { pending, error, run } = useAuth(props);
  return (
    <form
      className="ticket"
      data-ticket="scrap"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async (token) => {
          const result = await scrapFacility(token, props.facilityId);
          const right = result.mineRight ? ` Mine right ${result.mineRight} stays.` : "";
          props.onDone(`Scrapped ${props.name}. Site ${result.siteId} stays.${right} No refund.`);
        });
      }}
    >
      <h3>Scrap facility</h3>
      <p>Scrap {props.name}? The plant is deleted. The empty site stays. There is no refund.</p>
      <TicketError error={error} />
      <div className="ticket-actions">
        <button type="button" className="textbtn" onClick={props.onDismiss} disabled={pending}>
          Back
        </button>
        <button type="submit" className="textbtn primary" data-action="confirm-scrap" disabled={pending}>
          {pending ? "Sending…" : "Confirm scrap"}
        </button>
      </div>
    </form>
  );
}

function YardPriceList(props: { yard: YardFact }) {
  return (
    <ul className="yard-prices" data-yard-prices={props.yard.id}>
      <li>{props.yard.busy ? "busy" : "free"}</li>
      {priceKeys(props.yard.prices).map((key) => (
        <li key={key} data-class={key}>
          {classLabel(key)} {props.yard.prices[key] == null ? "closed" : `${formatCredits(props.yard.prices[key] ?? 0)} cr`}
        </li>
      ))}
    </ul>
  );
}

export function FacilitySitesDesk(props: Auth & { bodies: readonly FacilityBodyView[]; yards: readonly YardOnBody[]; onChanged: () => void }) {
  const [open, setOpen] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const auth = { getToken: props.getToken, onRejected: props.onRejected };
  const done = (text: string) => {
    setNote(text);
    setOpen(null);
    props.onChanged();
  };
  const plots = props.bodies.flatMap((body) => body.sites.map((site) => ({ body, site })));
  return (
    <div data-facility-sites="live">
      {note && <p className="ok">{note}</p>}
      {props.bodies.length === 0 && <p className="muted">No facility sites in the briefing.</p>}
      {props.bodies.map((body) => (
        <p key={body.bodyId} className="muted" data-facility-cap={body.bodyId}>
          {bodyLabel(body.bodyId)}: cap {body.cap}, occupied {body.occupied}, unclaimed {body.unclaimed}.
        </p>
      ))}
      {plots.length === 0 && <p className="muted">You do not own a facility site.</p>}
      {plots.map(({ site }) => {
        const label = site.facilityName ?? (site.empty ? "Empty site" : "Site");
        const yard = site.facilityKind === "shipyard" ? props.yards.find((row) => row.id === site.facilityId) ?? null : null;
        return (
          <div key={site.id} className="asset" data-site-id={site.id}>
            <b>{label}</b>
            {typeof site.condition === "number" && <ConditionMark condition={site.condition} />}
            <span className="muted">
              {" "}
              · {site.id} · {bodyLabel(site.bodyId)} · {site.empty ? "empty" : (site.facilityKind ?? "plant").replaceAll("_", " ")}
              {site.mineRight ? ` · mine right ${site.mineRight}` : ""} · {formatCredits(site.dailyFee)} cr/day
              {site.active === false ? ` · idle${typeof site.idleSinceDay === "number" ? ` since day ${site.idleSinceDay}` : ""} · ${formatCredits(site.runningDailyFee)} cr/day while running` : ""}
              {site.askPrice != null ? ` · listed ${formatCredits(site.askPrice)} cr` : ""}
            </span>
            {yard && <YardPriceList yard={yard} />}
            <div className="order-actions">
              {yard && (
                <button type="button" className="textbtn" data-action="open-shipyard-prices" data-facility-id={yard.id} onClick={() => setOpen(open === `prices:${site.id}` ? null : `prices:${site.id}`)}>
                  Customer prices
                </button>
              )}
              {site.facilityId && facilityCanBeIdled(site.facilityKind) && site.active !== false && (
                <button type="button" className="textbtn" data-action="open-idle" data-facility-id={site.facilityId} onClick={() => setOpen(open === `idle:${site.id}` ? null : `idle:${site.id}`)}>
                  Idle
                </button>
              )}
              {site.facilityId && site.active === false && (
                <button type="button" className="textbtn" data-action="open-resume" data-facility-id={site.facilityId} onClick={() => setOpen(open === `resume:${site.id}` ? null : `resume:${site.id}`)}>
                  Resume
                </button>
              )}
              {site.facilityId && facilityCanBeScrapped(site.facilityKind) && (
                <button type="button" className="textbtn" data-action="open-scrap" data-facility-id={site.facilityId} onClick={() => setOpen(open === `scrap:${site.id}` ? null : `scrap:${site.id}`)}>
                  Scrap
                </button>
              )}
              {site.facilityId && !facilityCanBeScrapped(site.facilityKind) && <LockedScrapNote />}
              {site.empty && (
                <button type="button" className="textbtn" data-action="open-list-site" data-site-id={site.id} onClick={() => setOpen(open === `list:${site.id}` ? null : `list:${site.id}`)}>
                  List for sale
                </button>
              )}
              {site.empty && site.askPrice != null && (
                <button type="button" className="textbtn" data-action="open-unlist-site" data-site-id={site.id} onClick={() => setOpen(open === `unlist:${site.id}` ? null : `unlist:${site.id}`)}>
                  Unlist
                </button>
              )}
            </div>
            {open === `prices:${site.id}` && yard && <ShipyardPricesTicket {...auth} yard={yard} onDone={done} onDismiss={() => setOpen(null)} />}
            {open === `idle:${site.id}` && site.facilityId && (
              <IdleTicket {...auth} facilityId={site.facilityId} name={label} running={false} onDone={done} onDismiss={() => setOpen(null)} />
            )}
            {open === `resume:${site.id}` && site.facilityId && (
              <IdleTicket {...auth} facilityId={site.facilityId} name={label} running onDone={done} onDismiss={() => setOpen(null)} />
            )}
            {open === `scrap:${site.id}` && site.facilityId && facilityCanBeScrapped(site.facilityKind) && (
              <ScrapTicket {...auth} facilityId={site.facilityId} name={label} onDone={done} onDismiss={() => setOpen(null)} />
            )}
            {open === `list:${site.id}` && (
              <ListAssetTicket {...auth} assetType="site" assetId={site.id} name={label} askPrice={site.askPrice} storedTons={null} onDone={done} onDismiss={() => setOpen(null)} />
            )}
            {open === `unlist:${site.id}` && (
              <UnlistAssetTicket {...auth} assetType="site" assetId={site.id} name={label} askPrice={site.askPrice} onDone={done} onDismiss={() => setOpen(null)} />
            )}
          </div>
        );
      })}
    </div>
  );
}

export function ConstructionDesk(props: Auth & { corpId: string; jobs: readonly ConstructionView[]; sites: readonly SiteView[]; plots?: readonly FacilityPlotView[]; yards: readonly YardOnBody[]; focusBodyId: string; onChanged: () => void }) {
  const [building, setBuilding] = useState(false);
  const [cancelId, setCancelId] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const done = (text: string) => {
    setNote(text);
    setBuilding(false);
    setCancelId(null);
    props.onChanged();
  };
  const auth = { getToken: props.getToken, onRejected: props.onRejected };

  return (
    <div data-construction-actions="live">
      <div className="ticket-actions">
        <button type="button" className="textbtn" data-action="open-construction" onClick={() => { setCancelId(null); setBuilding((open) => !open); }}>
          Start construction
        </button>
      </div>
      {note && <p className="ok">{note}</p>}
      {building && <ConstructForm {...auth} corpId={props.corpId} sites={props.sites} plots={props.plots} yards={props.yards} initialBodyId={props.focusBodyId} onDone={done} onDismiss={() => setBuilding(false)} />}
      {props.jobs.length === 0 && <p className="muted">Nothing under construction.</p>}
      {props.jobs.map((job) => (
        <div key={job.id} className="asset" data-job-id={job.id}>
          <b>{job.name ?? job.recipe.replaceAll("_", " ")}</b>
          <span className="muted">
            {" "}
            · {job.recipe.replaceAll("_", " ")}
            {job.bodyId ? ` · ${bodyLabel(job.bodyId)}` : ""}
            {job.yardId ? ` · ${props.yards.find((yard) => yard.id === job.yardId)?.name ?? job.yardId}` : ""}
            {job.creditsPaid != null ? ` · charged ${formatCredits(job.creditsPaid)} cr` : ""}
            {job.completesIso ? ` · completes ${formatWhen(job.completesIso)}` : ""}
          </span>
          <span className="id">{job.id}</span>
          <div className="order-actions">
            <button type="button" className="textbtn" data-action="open-cancel-construction" data-job-id={job.id} onClick={() => { setBuilding(false); setCancelId(cancelId === job.id ? null : job.id); }}>
              Cancel
            </button>
          </div>
          {cancelId === job.id && <CancelConstructTicket {...auth} job={job} onDone={done} onDismiss={() => setCancelId(null)} />}
        </div>
      ))}
    </div>
  );
}

export function WarehouseDesk(props: Auth & { sites: readonly SiteView[]; onChanged: () => void }) {
  const [open, setOpen] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const auth = { getToken: props.getToken, onRejected: props.onRejected };
  const done = (text: string) => {
    setNote(text);
    setOpen(null);
    props.onChanged();
  };
  const owned = props.sites.flatMap((site) => site.warehousesOwned.map((row) => ({ site, row })));
  const rented = props.sites.flatMap((site) => site.leases.map((lease) => ({ site, lease })));
  const seized = props.sites.flatMap((site) => site.warehousesOwned.flatMap((row) => row.leases.map((lease) => ({ warehouse: row, lease }))));
  if (owned.length === 0 && rented.length === 0 && seized.length === 0) {
    return <p className="muted">No stations or leases in the briefing. Rent or build on a body, or list space from a station you own.</p>;
  }
  return (
    <div data-warehouse-actions="live">
      {note && <p className="ok">{note}</p>}
      {owned.map(({ row }) => (
        <div key={row.id} className="asset" data-warehouse-id={row.id}>
          <b>{row.name}</b>
          <span className="muted"> · {stationFact(row)}</span>
          <div className="order-actions">
            <button type="button" className="textbtn" data-action="open-list-space" data-warehouse-id={row.id} onClick={() => setOpen(open === row.id ? null : row.id)}>
              List spare space
            </button>
          </div>
          {open === row.id && <ListSpaceTicket {...auth} station={row} onDone={done} onDismiss={() => setOpen(null)} />}
        </div>
      ))}
      {rented.map(({ lease }) => (
        <div key={lease.id} className="asset" data-lease-id={lease.id}>
          <b>
            {formatTons(lease.tons)} t in {lease.warehouseName}
          </b>
          <span className="muted">
            {" "}
            · {formatAmount(lease.rate)} cr/t/day · unpaid {formatCredits(lease.unpaid)} cr · {formatAmount(lease.storedTons)} t stored
          </span>
          <div className="order-actions">
            <button type="button" className="textbtn" data-action="open-end-lease" data-lease-id={lease.id} onClick={() => setOpen(open === lease.id ? null : lease.id)}>
              End lease
            </button>
          </div>
          {open === lease.id && (
            <EndLeaseTicket {...auth} leaseId={lease.id} label={`${formatAmount(lease.tons)} t in ${lease.warehouseName}`} storedTons={lease.storedTons} inventory={null} unpaid={lease.unpaid} onDone={done} onDismiss={() => setOpen(null)} />
          )}
        </div>
      ))}
      {seized.map(({ warehouse, lease }) => (
        <div key={lease.id} className="asset" data-lease-id={lease.id}>
          <b>
            {lease.tenantName} · {formatTons(lease.tons)} t in {warehouse.name}
          </b>
          <span className="muted">
            {" "}
            · unpaid {formatCredits(lease.unpaid)} cr · {formatAmount(lease.storedTons)} t stored · seizable {lease.seizable == null ? "not reported" : lease.seizable ? "yes" : "no"}
          </span>
          <div className="order-actions">
            <button type="button" className="textbtn" data-action="open-seize" data-lease-id={lease.id} onClick={() => setOpen(open === `seize:${lease.id}` ? null : `seize:${lease.id}`)}>
              Seize
            </button>
          </div>
          {open === `seize:${lease.id}` && <SeizeLeaseTicket {...auth} lease={lease} warehouseName={warehouse.name} onDone={done} onDismiss={() => setOpen(null)} />}
        </div>
      ))}
    </div>
  );
}

export function BodyHoldings(props: {
  bodyId: string;
  bodyName: string;
  controlling: boolean;
  controlId: string | null;
  facilities: FacilityRow[];
  warehouses: WarehouseRow[];
  market: { assets?: unknown; space?: unknown } | null;
  sites: readonly SiteView[];
  facilityBody?: FacilityBodyView | null;
  yards: readonly YardOnBody[];
  getToken: () => string | null;
  onRejected: () => void;
  onChanged: () => void;
  onOpenAsset: (asset: AssetRef) => void;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    setOpen(null);
    setNote(null);
  }, [props.controlId, props.bodyId]);

  const listings = parseAssetListings(props.market?.assets);
  const space = parseSpaceBook(props.market?.space);
  const auth = { getToken: props.getToken, onRejected: props.onRejected };
  const done = (text: string) => {
    setNote(text);
    setOpen(null);
    props.onChanged();
  };
  const live = props.controlling && props.controlId != null;

  return (
    <div data-holdings={live ? "live" : "read"}>
      {note && <p className="ok">{note}</p>}
      <h2>Warehouses</h2>
      {props.warehouses.length === 0 && <p className="muted">No warehouses here.</p>}
      {props.warehouses.map((row) => {
        const ask = space.asks.find((offer) => offer.warehouseId === row.id) ?? null;
        const own = live && row.ownerId === props.controlId;
        return (
          <div key={row.id} className="asset">
            <button
              type="button"
              className="shipbtn"
              data-asset-id={row.id}
              data-asset-type="warehouse"
              onClick={() => props.onOpenAsset({ assetType: "warehouse", id: row.id, name: row.name, bodyId: row.bodyId })}
            >
              <b>{row.name}</b>
              <span className="muted">
                {" "}
                · {row.ownerName}. {formatTons(row.capacity)} t, {formatTons(row.leasedTons)} t leased
                {row.listedRate != null && row.listedTons > 0 ? `, ${formatTons(row.listedTons)} t listed at ${row.listedRate} cr/t/day` : ""}
                {row.askPrice != null ? ` · for sale ${formatCredits(row.askPrice)} cr` : ""}
              </span>
            </button>
            {live && (
              <div className="inline-actions">
                {own && (
                  <button type="button" className="textbtn" data-action="open-list-space" data-warehouse-id={row.id} onClick={() => setOpen(open === `space:${row.id}` ? null : `space:${row.id}`)}>
                    List spare space
                  </button>
                )}
                {!own && ask && (
                  <button type="button" className="textbtn" data-action="open-rent" data-warehouse-id={row.id} onClick={() => setOpen(open === `rent:${row.id}` ? null : `rent:${row.id}`)}>
                    Rent
                  </button>
                )}
              </div>
            )}
            {open === `space:${row.id}` && <ListSpaceTicket {...auth} station={row} onDone={done} onDismiss={() => setOpen(null)} />}
            {open === `rent:${row.id}` && ask && <RentTicket {...auth} offer={ask} onDone={done} onDismiss={() => setOpen(null)} />}
          </div>
        );
      })}
      <h2>Space bids</h2>
      {space.bids.length === 0 && <p className="muted">No open space bids.</p>}
      {space.bids.map((bid) => (
        <p key={bid.id} className="muted" data-space-bid={bid.id}>
          {formatAmount(bid.tons)} t at max {formatAmount(bid.maxRate)} cr/t/day
          {live && bid.corpId === props.controlId ? " · yours" : ""}
        </p>
      ))}
      {live && (
        <button type="button" className="textbtn" data-action="open-space-bid" onClick={() => setOpen(open === "bid" ? null : "bid")}>
          Bid for space
        </button>
      )}
      {open === "bid" && <SpaceBidTicket {...auth} bodyId={props.bodyId} bodyName={props.bodyName} onDone={done} onDismiss={() => setOpen(null)} />}
      {props.facilityBody && (
        <p className="muted" data-facility-cap={props.bodyId}>
          Facility sites: cap {props.facilityBody.cap}, occupied {props.facilityBody.occupied}, unclaimed {props.facilityBody.unclaimed}.
        </p>
      )}
      <h2>Facilities</h2>
      {props.facilities.length === 0 && <p className="muted">No facilities here.</p>}
      {props.facilities.map((row) => {
        const own = live && row.ownerId === props.controlId;
        const yard = row.kind === "shipyard" ? props.yards.find((item) => item.id === row.id) ?? null : null;
        return (
          <div key={row.id} className="asset">
            <button
              type="button"
              className="shipbtn"
              data-asset-id={row.id}
              data-asset-type="facility"
              onClick={() => props.onOpenAsset({ assetType: "facility", id: row.id, name: row.name, bodyId: row.bodyId })}
            >
              <b>{row.name}</b>
              <ConditionMark condition={row.condition} />
              <span className="muted">
                {" "}
                · {row.kind.replaceAll("_", " ")} · {row.ownerName}
                {row.kind === "city" && typeof row.residents === "number" ? ` · ${row.residents.toLocaleString()} residents` : ""}
                {row.kind === "city" ? ` · ${luxuryLine(row.luxuryNeedPerDay ?? 0, row.luxuryFulfillment ?? 0)}` : ""}
                {row.kind === "city" ? ` · tax ${formatCredits(row.taxPerDay ?? 0)} cr/day` : ""}
                {row.askPrice != null ? ` · listed ${formatCredits(row.askPrice)} cr` : ""}
                {row.active ? "" : ` · idle${typeof row.idleSinceDay === "number" ? ` since day ${row.idleSinceDay}` : ""}`}
              </span>
            </button>
            {yard && <YardPriceList yard={yard} />}
            {own && (
              <div className="inline-actions">
                {yard && (
                  <button type="button" className="textbtn" data-action="open-shipyard-prices" data-facility-id={row.id} onClick={() => setOpen(open === `prices:${row.id}` ? null : `prices:${row.id}`)}>
                    Customer prices
                  </button>
                )}
                {facilityCanBeIdled(row.kind) && row.active && (
                  <button type="button" className="textbtn" data-action="open-idle" data-facility-id={row.id} onClick={() => setOpen(open === `idle:${row.id}` ? null : `idle:${row.id}`)}>
                    Idle
                  </button>
                )}
                {!row.active && (
                  <button type="button" className="textbtn" data-action="open-resume" data-facility-id={row.id} onClick={() => setOpen(open === `resume:${row.id}` ? null : `resume:${row.id}`)}>
                    Resume
                  </button>
                )}
                {facilityCanBeScrapped(row.kind) ? (
                  <button type="button" className="textbtn" data-action="open-scrap" data-facility-id={row.id} onClick={() => setOpen(open === `scrap:${row.id}` ? null : `scrap:${row.id}`)}>
                    Scrap
                  </button>
                ) : (
                  <LockedScrapNote />
                )}
              </div>
            )}
            {open === `prices:${row.id}` && yard && <ShipyardPricesTicket {...auth} yard={yard} onDone={done} onDismiss={() => setOpen(null)} />}
            {open === `idle:${row.id}` && (
              <IdleTicket {...auth} facilityId={row.id} name={row.name} running={false} onDone={done} onDismiss={() => setOpen(null)} />
            )}
            {open === `resume:${row.id}` && (
              <IdleTicket {...auth} facilityId={row.id} name={row.name} running onDone={done} onDismiss={() => setOpen(null)} />
            )}
            {open === `scrap:${row.id}` && facilityCanBeScrapped(row.kind) && (
              <ScrapTicket {...auth} facilityId={row.id} name={row.name} onDone={done} onDismiss={() => setOpen(null)} />
            )}
          </div>
        );
      })}
      {live && (
        <button type="button" className="textbtn" data-action="open-construction" data-place="body" onClick={() => setOpen(open === "build" ? null : "build")}>
          Start construction
        </button>
      )}
      {open === "build" && <ConstructForm {...auth} corpId={props.controlId} sites={props.sites} plots={props.facilityBody?.sites} yards={props.yards} fixedBodyId={props.bodyId} onDone={done} onDismiss={() => setOpen(null)} />}
      <h2>For sale</h2>
      {listings.length === 0 && <p className="muted">Nothing listed.</p>}
      {listings.map((listing) => {
        const charge = listingCharge(listing);
        const own = live && listing.ownerCorpId === props.controlId;
        return (
          <div key={`${listing.assetType}:${listing.assetId}`} className="asset" data-listing={`${listing.assetType}:${listing.assetId}`}>
            <p>
              {listing.name} · {listing.kind.replaceAll("_", " ")} · ask {formatCredits(listing.price)} cr
              {charge.feeRate != null && charge.feeRate > 0 && charge.buyerPays != null ? ` · buyer fee ${formatFeePercent(charge.feeRate)} · pays ${formatCredits(charge.buyerPays)} cr` : ""}
            </p>
            {listing.assetType === "ship" && listing.conveys && <p className="muted">{conveyanceSentence(listing.conveys, "conveys")}</p>}
            {own && <p className="muted">Your listing.</p>}
            {live && !own && (
              <button type="button" className="textbtn" data-action="open-buy" data-asset-id={listing.assetId} onClick={() => setOpen(open === `buy:${listing.assetId}` ? null : `buy:${listing.assetId}`)}>
                Buy
              </button>
            )}
            {open === `buy:${listing.assetId}` && <BuyTicket {...auth} bodyId={props.bodyId} assetType={listing.assetType} assetId={listing.assetId} onDone={done} onDismiss={() => setOpen(null)} />}
          </div>
        );
      })}
    </div>
  );
}
