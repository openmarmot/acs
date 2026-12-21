import { planRoutes, simTimeToIso } from "@acs/astro";
import cors from "@fastify/cors";
import websocket from "@fastify/websocket";
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify";
import { isShipClass, shipClassIds, worldRules } from "./content.js";
import { ApiError, str } from "./errors.js";
import { apiSchema } from "./schema.js";
import { Simulation, type GoodLine } from "./sim.js";

export interface AppOptions {
  dbPath: string;
  /** Live clock. Tests leave this off and call `sim.advance`. */
  tick?: boolean;
  now?: () => number;
  /** Built observer directory. Null skips the SPA. Omit to use apps/web/dist. */
  observerRoot?: string | null;
  /**
   * Positive integer used when the database has no world seed yet.
   * A seed already stored in the database is kept. Omit to draw one and store it.
   */
  worldSeed?: number;
}

export interface AppContext {
  app: FastifyInstance;
  sim: Simulation;
  close: () => Promise<void>;
}

interface SocketLike {
  send: (data: string) => void;
  on: (event: string, listener: () => void) => void;
}

const DEFAULT_PLAY_ORIGIN = "http://127.0.0.1:8787";

function firstHeaderValue(value: string | string[] | undefined): string | undefined {
  const raw = Array.isArray(value) ? value[0] : value;
  if (typeof raw !== "string") return undefined;
  const first = raw.split(",")[0]?.trim() ?? "";
  return first === "" ? undefined : first;
}

function playOrigin(req: FastifyRequest): string {
  const forwardedProto = firstHeaderValue(req.headers["x-forwarded-proto"])?.toLowerCase();
  const scheme =
    forwardedProto === "http" || forwardedProto === "https" ? forwardedProto : req.protocol === "https" ? "https" : "http";
  const host = firstHeaderValue(req.headers["x-forwarded-host"]) ?? firstHeaderValue(req.headers.host);
  if (!host) return DEFAULT_PLAY_ORIGIN;
  return `${scheme}://${host}`;
}

function rewritePlaybook(markdown: string, origin: string): string {
  const wsOrigin = origin.startsWith("https://") ? `wss://${origin.slice("https://".length)}` : `ws://${origin.replace(/^http:\/\//, "")}`;
  return markdown
    .replaceAll("http://127.0.0.1:8787", origin)
    .replaceAll("http://localhost:8787", origin)
    .replaceAll("ws://127.0.0.1:8787", wsOrigin)
    .replaceAll("ws://localhost:8787", wsOrigin);
}

function repoMarkdown(name: string): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(here, "../../../", name),
    path.resolve(here, "../../", name),
    path.resolve(process.cwd(), name),
    path.resolve(process.cwd(), "../../", name),
  ];
  const found = candidates.find((candidate) => existsSync(candidate));
  if (!found) throw new Error(`${name} not found. Looked in ${candidates.join(", ")}`);
  return found;
}

function webRoot(override?: string | null): string | null {
  if (override === null) return null;
  if (typeof override === "string") return existsSync(path.join(override, "index.html")) ? override : null;
  const here = path.dirname(fileURLToPath(import.meta.url));
  const root = path.resolve(here, "../../../apps/web/dist");
  return existsSync(path.join(root, "index.html")) ? root : null;
}

function contentType(file: string): string {
  switch (path.extname(file)) {
    case ".html":
      return "text/html; charset=utf-8";
    case ".js":
      return "text/javascript; charset=utf-8";
    case ".css":
      return "text/css; charset=utf-8";
    case ".svg":
      return "image/svg+xml";
    case ".json":
      return "application/json; charset=utf-8";
    case ".png":
      return "image/png";
    case ".jpg":
    case ".jpeg":
      return "image/jpeg";
    case ".webp":
      return "image/webp";
    case ".ico":
      return "image/x-icon";
    case ".woff2":
      return "font/woff2";
    case ".wasm":
      return "application/wasm";
    default:
      return "application/octet-stream";
  }
}

/** Map a URL path onto a file inside the built observer. Rejects paths that escape the dist directory. */
function resolveWebFile(root: string, urlPath: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(urlPath.split("?")[0] ?? "/");
  } catch {
    return null;
  }
  if (decoded.includes("\0")) return null;
  const rel = decoded === "/" ? "index.html" : decoded.replace(/^\/+/, "");
  const file = path.resolve(root, rel);
  const rootPrefix = root.endsWith(path.sep) ? root : `${root}${path.sep}`;
  if (file !== root && !file.startsWith(rootPrefix)) return null;
  return file;
}

function snakeFields(value: unknown, found: string[] = []): string[] {
  if (Array.isArray(value)) {
    for (const item of value) snakeFields(item, found);
    return found;
  }
  if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      if (key.includes("_") && !isShipClass(key)) found.push(key);
      snakeFields(child, found);
    }
  }
  return found;
}

function jsonBody(body: unknown): Record<string, unknown> {
  if (body == null || body === "") return {};
  if (!body || typeof body !== "object" || Array.isArray(body)) return {};
  const record = body as Record<string, unknown>;
  const bad = [...new Set(snakeFields(record))];
  if (bad.length > 0) {
    throw new ApiError(
      400,
      "snake_case",
      `JSON fields are camelCase. Rename ${bad.join(", ")}. For example body_id is bodyId, target_tons is targetTons, limit_price is limitPrice, and goods_requested is goodsRequested.`,
    );
  }
  return record;
}

function eventLimit(raw: string | undefined): number {
  if (raw === undefined || raw === "") return 40;
  const limit = Number(raw);
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
    throw new ApiError(400, "bad_number", "Query `limit` must be an integer from 1 to 200. Omit it for the latest 40 events.");
  }
  return limit;
}

function queryText(value: unknown, label: string): string | null {
  if (value === undefined || value === "") return null;
  if (typeof value !== "string") throw new ApiError(400, "bad_string", `Query \`${label}\` must be a string.`);
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function queryLimit(value: unknown, fallback: number, max: number): number {
  if (value === undefined || value === "") return fallback;
  if (typeof value !== "string") {
    throw new ApiError(400, "bad_number", `Query \`limit\` must be an integer from 1 to ${max}. Omit it for ${fallback}.`);
  }
  const limit = Number(value);
  if (!Number.isInteger(limit) || limit < 1 || limit > max) {
    throw new ApiError(400, "bad_number", `Query \`limit\` must be an integer from 1 to ${max}. Omit it for ${fallback}.`);
  }
  return limit;
}

function eventNameList(value: unknown, label: string, allowed?: readonly string[]): string[] | undefined {
  if (value === undefined || value === "") return undefined;
  if (typeof value !== "string") {
    throw new ApiError(400, "bad_string", `Query \`${label}\` must be a comma-separated list.`);
  }
  const names = value
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part !== "");
  if (names.length === 0) return undefined;
  if (names.some((name) => !/^[a-z0-9_]+$/.test(name))) {
    throw new ApiError(400, "bad_string", `Query \`${label}\` names must be lowercase words.`);
  }
  if (allowed && names.some((name) => !allowed.includes(name))) {
    throw new ApiError(400, "bad_string", `Query \`${label}\` must be one or more of ${allowed.join(", ")}.`);
  }
  return names;
}

function querySince(value: unknown): number | null {
  if (value === undefined || value === "") return null;
  if (typeof value !== "string") {
    throw new ApiError(400, "bad_number", "Query `since` must be a sim time in seconds, zero or greater.");
  }
  const since = Number(value);
  if (!Number.isFinite(since) || since < 0) {
    throw new ApiError(400, "bad_number", "Query `since` must be a sim time in seconds, zero or greater.");
  }
  return since;
}

export async function createApp(opts: AppOptions): Promise<AppContext> {
  const sim = new Simulation(opts.dbPath, opts.now, opts.worldSeed);
  const app = Fastify({ logger: false });
  // Clients often POST a cancel with Content-Type: application/json and no body. The default parser rejects that.
  app.removeContentTypeParser("application/json");
  app.addContentTypeParser("application/json", { parseAs: "string" }, (_req, raw, done) => {
    const text = typeof raw === "string" ? raw : "";
    if (text.trim() === "") {
      done(null, {});
      return;
    }
    try {
      done(null, JSON.parse(text) as unknown);
    } catch {
      const error = new ApiError(400, "bad_json", "The request body is not valid JSON. Send a JSON object, or an empty body.");
      done(error, undefined);
    }
  });
  await app.register(cors, { origin: true });
  await app.register(websocket);

  const sockets = new Set<SocketLike>();
  const broadcast = () => {
    const payload = JSON.stringify({ type: "world", snapshot: sim.snapshot() });
    for (const socket of sockets) {
      try {
        socket.send(payload);
      } catch {
        sockets.delete(socket);
      }
    }
  };
  sim.onChange(broadcast);

  app.setErrorHandler((error, _req, reply) => {
    if (error instanceof ApiError) {
      return reply.status(error.status).send({ error: error.code, message: error.message, details: error.details ?? null });
    }
    const status = typeof error === "object" && error && "statusCode" in error ? Number(error.statusCode) : 500;
    const message = error instanceof Error ? error.message : "Request failed.";
    if (status >= 500) console.error(error);
    return reply.status(status).send({
      error: status >= 500 ? "internal" : "bad_request",
      message,
      details: null,
    });
  });

  const auth = (header: string | undefined, opts?: { activity?: boolean }) => {
    if (!header?.toLowerCase().startsWith("bearer ")) {
      throw new ApiError(
        401,
        "unauthorized",
        "Send header Authorization: Bearer <token>. Use the bearer token you were given, or copy one from the observer's Connect AI button.",
      );
    }
    return sim.corpByToken(header.slice(7).trim(), opts);
  };

  app.get("/api/health", async () => ({ ok: true, ...sim.clockView() }));
  app.get("/api/schema", async () => apiSchema());
  app.get("/play.md", async (req, reply) => {
    reply.type("text/markdown; charset=utf-8");
    return rewritePlaybook(readFileSync(repoMarkdown("PLAY.md"), "utf8"), playOrigin(req));
  });
  app.get("/api/world/bodies", async () => sim.bodiesPayload());
  app.get("/api/world/snapshot", async () => sim.snapshot());
  app.get("/api/world/recipes", async () => worldRules());
  app.get("/api/leaderboard", async () => sim.leaderboard());
  app.get("/api/markets", async () => sim.marketsOverview());
  app.get("/api/markets/:bodyId", async (req) => sim.market((req.params as { bodyId: string }).bodyId));
  app.get("/api/trades", async (req) => {
    const query = req.query as { bodyId?: unknown; commodity?: unknown; corpId?: unknown; since?: unknown; limit?: unknown };
    return sim.publicTrades({
      bodyId: queryText(query.bodyId, "bodyId"),
      commodity: queryText(query.commodity, "commodity"),
      corpId: queryText(query.corpId, "corpId"),
      since: querySince(query.since),
      limit: queryLimit(query.limit, 100, 500),
    });
  });
  app.get("/api/history/markets", async (req) => {
    const query = req.query as { bodyId?: unknown; commodity?: unknown; since?: unknown; limit?: unknown };
    return sim.marketHistory({
      bodyId: queryText(query.bodyId, "bodyId"),
      commodity: queryText(query.commodity, "commodity"),
      since: querySince(query.since),
      limit: queryLimit(query.limit, 500, 5000),
    });
  });
  app.get("/api/history/corporations", async (req) => {
    const query = req.query as { corpId?: unknown; since?: unknown; limit?: unknown };
    return sim.corpHistory({
      corpId: queryText(query.corpId, "corpId"),
      since: querySince(query.since),
      limit: queryLimit(query.limit, 500, 5000),
    });
  });
  app.get("/api/ships", async () => sim.shipList());
  app.get("/api/ships/:id", async (req) => sim.shipDetail((req.params as { id: string }).id));
  app.get("/api/corporations/:id/token", async (req) => sim.corpToken((req.params as { id: string }).id));
  app.get("/api/corporations/:id/events", async (req) => {
    const id = (req.params as { id: string }).id;
    const raw = (req.query as { limit?: string }).limit;
    return { events: sim.corpEvents(id, eventLimit(raw)) };
  });
  app.get("/api/corporations/:id", async (req) => sim.profile((req.params as { id: string }).id));
  app.get("/api/facilities/:id", async (req) => sim.facilityDetail((req.params as { id: string }).id));
  app.post("/api/facilities/:id/scrap", async (req) => {
    const corp = auth(req.headers.authorization);
    return sim.mutate(() => sim.scrapFacility(corp.id, (req.params as { id: string }).id));
  });
  app.post("/api/facilities/:id/idle", async (req) => {
    const corp = auth(req.headers.authorization);
    return sim.mutate(() => sim.idleFacility(corp.id, (req.params as { id: string }).id));
  });
  app.post("/api/facilities/:id/resume", async (req) => {
    const corp = auth(req.headers.authorization);
    return sim.mutate(() => sim.resumeFacility(corp.id, (req.params as { id: string }).id));
  });
  app.patch("/api/facilities/:id/shipyard-prices", async (req) => {
    const corp = auth(req.headers.authorization);
    const body = jsonBody(req.body);
    const patch: Record<string, unknown> = {};
    for (const key of shipClassIds()) {
      if (Object.prototype.hasOwnProperty.call(body, key)) patch[key] = body[key];
    }
    return sim.mutate(() => sim.setShipyardPrices(corp.id, (req.params as { id: string }).id, patch));
  });
  app.get("/api/warehouses/:id", async (req) => sim.warehouseDetail((req.params as { id: string }).id));
  app.get("/api/leases/:id", async (req) => sim.leaseDetail((req.params as { id: string }).id));
  app.get("/api/routes/plan", async (req) => {
    const query = req.query as { from?: string; to?: string; at?: string };
    const from = str(query.from, "from");
    const to = str(query.to, "to");
    const at = query.at === undefined || query.at === "" ? sim.simTime : Number(query.at);
    if (!Number.isFinite(at)) {
      throw new ApiError(400, "bad_number", "Query `at` must be a sim time in seconds since J2000. Omit it to plan from the current sim time.");
    }
    try {
      const options = planRoutes(from, to, at);
      return {
        from,
        to,
        at,
        iso: simTimeToIso(at),
        options: options.map((option) => ({
          kind: option.kind,
          deltaV: option.deltaV,
          deltaVDepart: option.deltaVDepart,
          deltaVArrive: option.deltaVArrive,
          referencePropellantPerTonneDry: option.propellantPerTonneDry,
          notShipSpecific: true,
          propellantFractionOfWet: option.propellantFractionOfWet,
          referenceIspS: option.referenceIspS,
          departAt: option.departAt,
          arriveAt: option.arriveAt,
          tofSeconds: option.tofSeconds,
          frameId: option.frameId,
          points: option.points,
        })),
      };
    } catch (error) {
      throw new ApiError(400, "no_route", error instanceof Error ? error.message : "No route.");
    }
  });

  app.post("/api/corporations", async (req) => {
    const body = jsonBody(req.body);
    const backstory = Object.prototype.hasOwnProperty.call(body, "backstory") ? body.backstory : undefined;
    const startingCredits = Object.prototype.hasOwnProperty.call(body, "startingCredits") ? body.startingCredits : undefined;
    return sim.registerCorp(String(body.name ?? ""), backstory, startingCredits);
  });
  app.patch("/api/me", async (req) => {
    const corp = auth(req.headers.authorization);
    const body = jsonBody(req.body);
    if (!Object.prototype.hasOwnProperty.call(body, "backstory")) {
      throw new ApiError(400, "bad_backstory", 'Send {"backstory":"..."}. An empty string clears the persona.');
    }
    return sim.setBackstory(corp.id, body.backstory);
  });
  app.post("/api/sim/clock", async (req) => {
    auth(req.headers.authorization, { activity: false });
    const body = jsonBody(req.body);
    return sim.setClock({
      speed: body.speed === undefined ? undefined : Number(body.speed),
      paused: body.paused === undefined ? undefined : Boolean(body.paused),
    });
  });

  app.get("/api/me/briefing", async (req) => sim.briefing(auth(req.headers.authorization).id));
  app.get("/api/me/events", async (req) => {
    const corp = auth(req.headers.authorization);
    const query = req.query as { since?: string; severity?: unknown; types?: unknown; exclude?: unknown; limit?: unknown };
    const since = Number(query.since ?? 0);
    if (!Number.isFinite(since) || since < 0) {
      throw new ApiError(400, "bad_number", "Query `since` is the last event id you have seen. Use 0 to read from the start.");
    }
    return sim.events(corp.id, {
      since,
      severity: eventNameList(query.severity, "severity", ["error", "warning", "info"]),
      types: eventNameList(query.types, "types"),
      exclude: eventNameList(query.exclude, "exclude"),
      limit: queryLimit(query.limit, 200, 500),
    });
  });

  const rejectionCodes = new Set(["insufficient_propellant", "insufficient_credits", "credits_negative", "one_way_flight"]);
  const mutateOrReject = <T>(corpId: string, kind: string, fn: () => T): T => {
    try {
      return sim.mutate(fn);
    } catch (error) {
      if (error instanceof ApiError && rejectionCodes.has(error.code)) {
        const code = error.code;
        const message = error.message;
        sim.mutate(() => sim.recordActionRejected(corpId, kind, code, message));
      }
      throw error;
    }
  };

  app.post("/api/orders", async (req) => {
    const corp = auth(req.headers.authorization);
    const body = jsonBody(req.body);
    const side = String(body.side ?? "");
    return mutateOrReject(corp.id, side === "sell" ? "sell" : "buy", () =>
      sim.placeOrder(corp.id, {
        bodyId: String(body.bodyId ?? ""),
        commodity: String(body.commodity ?? ""),
        side,
        quantity: Number(body.quantity),
        price: Number(body.price),
      }),
    );
  });
  app.delete("/api/orders/:id", async (req) => {
    const corp = auth(req.headers.authorization);
    const id = (req.params as { id: string }).id;
    sim.mutate(() => sim.cancelOrder(corp.id, id));
    return { ok: true };
  });
  app.post("/api/standing-orders", async (req) => {
    const corp = auth(req.headers.authorization);
    const body = jsonBody(req.body);
    return sim.mutate(() =>
      sim.placeStanding(corp.id, {
        bodyId: String(body.bodyId ?? ""),
        commodity: String(body.commodity ?? ""),
        side: String(body.side ?? ""),
        targetTons: Number(body.targetTons),
        limitPrice: Number(body.limitPrice),
        batchTons: Number(body.batchTons),
      }),
    );
  });
  app.delete("/api/standing-orders/:id", async (req) => {
    const corp = auth(req.headers.authorization);
    sim.mutate(() => sim.cancelStanding(corp.id, (req.params as { id: string }).id));
    return { ok: true };
  });

  app.post("/api/warehouses/:id/list", async (req) => {
    const corp = auth(req.headers.authorization);
    const body = jsonBody(req.body);
    sim.mutate(() => sim.listWarehouse(corp.id, (req.params as { id: string }).id, Number(body.tons), Number(body.rate)));
    return { ok: true };
  });
  app.post("/api/space-bids", async (req) => {
    const corp = auth(req.headers.authorization);
    const body = jsonBody(req.body);
    return sim.mutate(() => sim.placeSpaceBid(corp.id, String(body.bodyId ?? ""), Number(body.tons), Number(body.maxRate)));
  });
  app.post("/api/leases", async (req) => {
    const corp = auth(req.headers.authorization);
    const body = jsonBody(req.body);
    return sim.mutate(() => sim.takeLease(corp.id, String(body.warehouseId ?? ""), Number(body.tons)));
  });
  app.post("/api/leases/:id/seize", async (req) => {
    const corp = auth(req.headers.authorization);
    return sim.mutate(() => sim.seizeLease(corp.id, (req.params as { id: string }).id));
  });
  app.post("/api/leases/:id/end", async (req) => {
    const corp = auth(req.headers.authorization);
    sim.mutate(() => sim.endLease(corp.id, (req.params as { id: string }).id));
    return { ok: true };
  });

  app.post("/api/assets/list", async (req) => {
    const corp = auth(req.headers.authorization);
    const body = jsonBody(req.body);
    const price = body.price === null || body.price === undefined ? null : Number(body.price);
    sim.mutate(() => sim.listAsset(corp.id, String(body.assetType ?? ""), String(body.assetId ?? ""), price));
    return { ok: true };
  });
  app.post("/api/assets/buy", async (req) => {
    const corp = auth(req.headers.authorization);
    const body = jsonBody(req.body);
    return sim.mutate(() => sim.buyAsset(corp.id, String(body.assetType ?? ""), String(body.assetId ?? "")));
  });
  app.post("/api/assets/unlist", async (req) => {
    const corp = auth(req.headers.authorization);
    const body = jsonBody(req.body);
    sim.mutate(() => sim.listAsset(corp.id, String(body.assetType ?? ""), String(body.assetId ?? ""), null));
    return { ok: true, listed: false };
  });
  app.post("/api/construction", async (req) => {
    const corp = auth(req.headers.authorization);
    const body = jsonBody(req.body);
    const name = body.name === undefined || body.name === null ? undefined : String(body.name);
    const rawSite = body.siteId === undefined || body.siteId === null ? "" : String(body.siteId).trim();
    const siteId = rawSite === "" ? undefined : rawSite;
    const rawYard = body.yardId === undefined || body.yardId === null ? "" : String(body.yardId).trim();
    const yardId = rawYard === "" ? undefined : rawYard;
    return sim.mutate(() => sim.construct(corp.id, String(body.bodyId ?? ""), String(body.recipe ?? ""), name, siteId, yardId));
  });
  app.delete("/api/construction/:id", async (req) => {
    const corp = auth(req.headers.authorization);
    return sim.mutate(() => sim.cancelConstruction(corp.id, (req.params as { id: string }).id));
  });

  app.get("/api/ships/:id/quote", async (req) => {
    const corp = auth(req.headers.authorization);
    const query = req.query as { to?: string; preference?: string };
    const preference = query.preference === undefined || query.preference === "" ? undefined : query.preference;
    return sim.quoteFlight(corp.id, (req.params as { id: string }).id, str(query.to, "to"), preference);
  });
  app.post("/api/ships/:id/load", async (req) => {
    const corp = auth(req.headers.authorization);
    const body = jsonBody(req.body);
    return sim.mutate(() => sim.loadShip(corp.id, (req.params as { id: string }).id, String(body.commodity ?? ""), Number(body.tons)));
  });
  app.post("/api/ships/:id/unload", async (req) => {
    const corp = auth(req.headers.authorization);
    const body = jsonBody(req.body);
    return sim.mutate(() => sim.unloadShip(corp.id, (req.params as { id: string }).id, String(body.commodity ?? ""), Number(body.tons)));
  });
  app.post("/api/ships/:id/launch", async (req) => {
    const corp = auth(req.headers.authorization);
    const body = jsonBody(req.body);
    const preference = body.preference === undefined ? undefined : String(body.preference);
    const shipId = (req.params as { id: string }).id;
    if (body.dryRun === true) return sim.quoteFlight(corp.id, shipId, String(body.toBodyId ?? ""), preference);
    const toBodyId = String(body.toBodyId ?? "");
    const acceptOneWay = body.acceptOneWay === true;
    return mutateOrReject(corp.id, `launch:${toBodyId}`, () => sim.launch(corp.id, shipId, toBodyId, preference, acceptOneWay));
  });
  app.post("/api/ships/:id/cancel-launch", async (req) => {
    const corp = auth(req.headers.authorization);
    sim.mutate(() => sim.cancelLaunch(corp.id, (req.params as { id: string }).id));
    return { ok: true };
  });

  app.get("/api/messages", async (req) => {
    const corp = auth(req.headers.authorization);
    const box = (req.query as { box?: string }).box ?? "inbox";
    if (box !== "inbox" && box !== "sent") {
      throw new ApiError(400, "bad_box", 'Query `box` is "inbox" (default) or "sent".');
    }
    return { box, messages: sim.mailbox(corp.id, box) };
  });
  app.post("/api/messages", async (req) => {
    const corp = auth(req.headers.authorization);
    const body = jsonBody(req.body);
    const bodyId = body.bodyId === undefined || body.bodyId === null ? undefined : String(body.bodyId);
    return sim.mutate(() => sim.sendMessage(corp.id, String(body.toCorpId ?? ""), String(body.text ?? ""), bodyId));
  });
  app.post("/api/offers", async (req) => {
    const corp = auth(req.headers.authorization);
    const body = jsonBody(req.body);
    return mutateOrReject(corp.id, "offer", () =>
      sim.createOffer(corp.id, {
        toCorpId: String(body.toCorpId ?? ""),
        bodyId: String(body.bodyId ?? ""),
        creditsOffered: body.creditsOffered === undefined ? 0 : Number(body.creditsOffered),
        creditsRequested: body.creditsRequested === undefined ? 0 : Number(body.creditsRequested),
        goodsOffered: (body.goodsOffered as GoodLine[] | undefined) ?? [],
        goodsRequested: (body.goodsRequested as GoodLine[] | undefined) ?? [],
        note: body.note === undefined ? undefined : String(body.note),
        expiresAt: body.expiresAt === undefined || body.expiresAt === null ? undefined : Number(body.expiresAt),
      }),
    );
  });
  app.post("/api/offers/:id/accept", async (req) => {
    const corp = auth(req.headers.authorization);
    mutateOrReject(corp.id, "accept-offer", () => sim.acceptOffer(corp.id, (req.params as { id: string }).id));
    return { ok: true };
  });
  app.post("/api/offers/:id/reject", async (req) => {
    const corp = auth(req.headers.authorization);
    sim.mutate(() => sim.rejectOffer(corp.id, (req.params as { id: string }).id));
    return { ok: true };
  });
  app.post("/api/offers/:id/cancel", async (req) => {
    const corp = auth(req.headers.authorization);
    sim.mutate(() => sim.cancelOffer(corp.id, (req.params as { id: string }).id));
    return { ok: true };
  });

  app.get("/api/contracts/quote", async (req) => {
    const query = req.query as { fromBodyId?: string; toBodyId?: string };
    return sim.quoteContract(str(query.fromBodyId, "fromBodyId"), str(query.toBodyId, "toBodyId"));
  });
  app.get("/api/contracts", async () => sim.listContracts());
  app.post("/api/contracts", async (req) => {
    const corp = auth(req.headers.authorization);
    const body = jsonBody(req.body);
    return sim.mutate(() =>
      sim.postContract(corp.id, {
        commodity: String(body.commodity ?? ""),
        tons: Number(body.tons),
        fromBodyId: String(body.fromBodyId ?? ""),
        toBodyId: String(body.toBodyId ?? ""),
        creditsPerTon: Number(body.creditsPerTon),
        deadlineDays: Number(body.deadlineDays),
      }),
    );
  });
  app.post("/api/contracts/:id/deliver", async (req) => {
    const corp = auth(req.headers.authorization);
    const body = jsonBody(req.body);
    return sim.mutate(() => sim.deliverContract(corp.id, (req.params as { id: string }).id, String(body.shipId ?? ""), Number(body.tons)));
  });
  app.post("/api/contracts/:id/cancel", async (req) => {
    const corp = auth(req.headers.authorization);
    return sim.mutate(() => sim.cancelContract(corp.id, (req.params as { id: string }).id));
  });

  app.get("/ws", { websocket: true }, (socket: SocketLike) => {
    sockets.add(socket);
    socket.send(JSON.stringify({ type: "world", snapshot: sim.snapshot() }));
    socket.on("close", () => sockets.delete(socket));
  });

  const observer = webRoot(opts.observerRoot);
  app.setNotFoundHandler((req, reply) => {
    const urlPath = req.url.split("?")[0] ?? "/";
    const jsonMiss = () =>
      reply.status(404).type("application/json; charset=utf-8").send({
        error: "not_found",
        message: `No ${req.method} ${urlPath}. The player manual is GET /play.md. GET /api/schema lists routes.`,
        details: null,
      });
    if (urlPath.startsWith("/api") || urlPath === "/ws" || urlPath.startsWith("/ws/")) return jsonMiss();
    if (!observer || (req.method !== "GET" && req.method !== "HEAD")) return jsonMiss();
    const file = resolveWebFile(observer, urlPath);
    if (file && existsSync(file) && statSync(file).isFile()) {
      return reply.type(contentType(file)).send(createReadStream(file));
    }
    if (urlPath.startsWith("/assets/") || urlPath.startsWith("/textures/") || urlPath.endsWith(".json")) return jsonMiss();
    return reply.type("text/html; charset=utf-8").send(createReadStream(path.join(observer, "index.html")));
  });

  let timer: ReturnType<typeof setInterval> | undefined;
  if (opts.tick !== false) {
    timer = setInterval(() => {
      try {
        sim.tick();
      } catch (error) {
        console.error("sim tick failed", error);
      }
    }, 400);
    timer.unref?.();
  }

  return {
    app,
    sim,
    close: async () => {
      if (timer) clearInterval(timer);
      await app.close();
      sim.close();
    },
  };
}
