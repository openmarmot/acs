import { useEffect, useRef, useState } from "react";
import { getBody } from "@acs/astro";
import { activityBand, activityPhrase } from "./activity";
import { AssetPanel, type AssetRef } from "./asset";
import { CommandCenter } from "./command";
import { CreateCorpForm } from "./createCorp";
import {
  PERSIST_WARNING,
  TOKEN_REJECTED,
  TokenRejected,
  authHeaders,
  browserStore,
  clearControl,
  fetchCorpToken,
  loadBriefing,
  parseBriefing,
  publicMessage,
  readControl,
  readFeeRate,
  writeControl,
  type BriefingView,
  type FoundedCorp,
} from "./control";
import { BodyHoldings, type YardOnBody } from "./holdings";
import { BodyMarket, type MarketView } from "./orders";
import { CorporationsOverview, MarketsOverview, SystemOverview } from "./overview";
import { closedPanels, openPanel, toggleCorp, toggleTopPanel, type PanelFlags } from "./panels";
import { CorpPanel, type CorpDetail, type CorpEvent, type CorpShip } from "./corporation";
import { PromptModal } from "./PromptModal";
import { connectPrompt, createCorpPrompt } from "./prompts";
import { mountScene, type Focus, type ShipView } from "./scene";
import { ShipCard } from "./shipCard";
import { displayColor } from "./shipShape";
import { ShipsPanel, type ShipListRow } from "./ships";
import { placeShip } from "./transit";

interface Clock {
  simTime: number;
  speed: number;
  paused: boolean;
  iso: string;
}

interface Snapshot {
  clock: Clock;
  ships: Array<ShipView & { ownerName: string; ownerId: string }>;
  facilities: Array<{ id: string; name: string; kind: string; bodyId: string; ownerId: string; ownerName: string; askPrice: number | null; condition: number; active: boolean }>;
  shipyards?: Array<{
    id: string;
    name: string;
    bodyId: string;
    ownerId: string;
    ownerName: string;
    active: boolean;
    busy: boolean;
    prices: { hauler: number | null; tanker: number | null; tug: number | null };
  }>;
  warehouses: Array<{ id: string; name: string; bodyId: string; ownerId: string; ownerName: string; capacity: number; listedTons: number; listedRate: number | null; askPrice: number | null; storedTons: number; leasedTons: number }>;
  events: Array<{ id: number; simTime: number; iso?: string; type: string; message: string }>;
  leaderboard: Array<{ id: string; name: string; credits: number; population: number; ships: number; facilities: number; legacy: boolean; lastActiveMs: number | null; color?: string }>;
}

type Modal =
  | null
  | { kind: "create" }
  | { kind: "create-prompt" }
  | { kind: "connect"; corpId: string; name: string; loading: boolean; token: string | null; error: string | null };

interface ControlIdentity {
  id: string;
  name: string;
  color: string;
}

const SPEEDS = [1, 60, 240, 1000, 10000];

function yardsFrom(snapshot: Snapshot | null): YardOnBody[] {
  return (snapshot?.shipyards ?? []).map((row) => ({
    id: row.id,
    bodyId: row.bodyId,
    name: row.name,
    ownerId: row.ownerId,
    ownerName: row.ownerName,
    active: row.active !== false,
    busy: row.busy === true,
    prices: {
      hauler: row.prices?.hauler ?? null,
      tanker: row.prices?.tanker ?? null,
      tug: row.prices?.tug ?? null,
    },
  }));
}

function parentOf(id: string): string | null {
  return getBody(id).parentId;
}

export function App() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const labelRef = useRef<HTMLDivElement>(null);
  const live = useRef({
    simTime: 0,
    speed: 60,
    paused: false,
    at: performance.now(),
    focus: { level: "system" } as Focus,
    ships: [] as ShipView[],
    highlight: null as string | null,
    frameRequest: 0,
    callout: null as { bodyId: string; name: string } | null,
  });
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [focus, setFocus] = useState<Focus>({ level: "system" });
  const [selected, setSelected] = useState("earth");
  const [market, setMarket] = useState<MarketView | null>(null);
  const [tradeEpoch, setTradeEpoch] = useState(0);
  const [ownedBriefing, setOwnedBriefing] = useState<BriefingView | null>(null);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const clockCorps = useRef<string[]>([]);
  const clockToken = useRef<string | null>(null);
  const [modal, setModal] = useState<Modal>(null);
  const [now, setNow] = useState(() => Date.now());
  const [panels, setPanels] = useState<PanelFlags>(() => closedPanels());
  const [shipRows, setShipRows] = useState<ShipListRow[]>([]);
  const [shipsLoading, setShipsLoading] = useState(false);
  const [shipsError, setShipsError] = useState<string | null>(null);
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const showShipRef = useRef<(id: string) => void>(() => {});
  const [corpDetail, setCorpDetail] = useState<CorpDetail | null>(null);
  const [corpEvents, setCorpEvents] = useState<CorpEvent[]>([]);
  const [corpLoading, setCorpLoading] = useState(false);
  const [corpError, setCorpError] = useState<string | null>(null);
  const [asset, setAsset] = useState<AssetRef | null>(null);
  const connectSeq = useRef(0);
  const controlToken = useRef<string | null>(null);
  const controlEpoch = useRef(0);
  const [control, setControl] = useState<ControlIdentity | null>(null);
  const [controlNotice, setControlNotice] = useState<string | null>(null);
  const [persistWarning, setPersistWarning] = useState<string | null>(null);
  const [pendingRestore, setPendingRestore] = useState(() => {
    const store = browserStore();
    return store !== null && readControl(store) !== null;
  });
  const [controlError, setControlError] = useState<{ corpId: string; message: string } | null>(null);

  useEffect(() => {
    live.current.focus = focus;
    live.current.highlight = highlightId;
    live.current.callout = asset ? { bodyId: asset.bodyId, name: asset.name } : null;
  }, [focus, highlightId, asset]);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const present = (next: PanelFlags) => {
    setPanels(next);
    if (!next.asset) setAsset(null);
    if (!next.shipId) {
      setHighlightId(null);
      live.current.highlight = null;
      live.current.frameRequest += 1;
    }
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (modal) {
        event.stopImmediatePropagation();
        setModal(null);
        return;
      }
      present(closedPanels());
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [modal]);

  useEffect(() => {
    const store = browserStore();
    const stored = store ? readControl(store) : null;
    if (!stored) {
      setPendingRestore(false);
      return;
    }
    const epoch = controlEpoch.current;
    controlToken.current = stored.token;
    let cancel = false;
    const restore = async () => {
      try {
        const res = await fetch("/api/me/briefing", { headers: authHeaders(stored.token) });
        if (cancel || controlEpoch.current !== epoch) return;
        if (res.status === 401) {
          controlToken.current = null;
          clockToken.current = null;
          if (store) clearControl(store);
          setControl(null);
          setPanels((current) => (current.command ? closedPanels() : current));
          setPersistWarning(null);
          setControlNotice(TOKEN_REJECTED);
          setPendingRestore(false);
          return;
        }
        if (!res.ok) {
          setControlNotice("Could not restore control. The token is still saved in this browser.");
          setPendingRestore(false);
          return;
        }
        const view = parseBriefing(await res.json().catch(() => null));
        if (cancel || controlEpoch.current !== epoch) return;
        if (!view) {
          setControlNotice("Could not read the briefing. The token is still saved in this browser.");
          setPendingRestore(false);
          return;
        }
        setControl({ id: view.corp.id, name: view.corp.name, color: view.corp.color });
        setControlNotice(null);
        if (store) writeControl(store, stored.token, view.corp.id);
        setPendingRestore(false);
      } catch {
        if (cancel || controlEpoch.current !== epoch) return;
        setControlNotice("Could not restore control. The token is still saved in this browser.");
        setPendingRestore(false);
      }
    };
    void restore();
    return () => {
      cancel = true;
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    const labels = labelRef.current;
    if (!canvas || !labels) return;
    return mountScene(canvas, labels, {
      getSimTime: () => {
        const liveClock = live.current;
        if (liveClock.paused) return liveClock.simTime;
        return liveClock.simTime + ((performance.now() - liveClock.at) / 1000) * liveClock.speed;
      },
      getFocus: () => live.current.focus,
      getShips: () => live.current.ships,
      getHighlight: () => live.current.highlight,
      getFrameRequest: () => live.current.frameRequest,
      getCallout: () => live.current.callout,
      onPick: (id) => {
        setHighlightId(null);
        setPanels((current) => (current.shipId ? { ...current, shipId: null } : current));
        live.current.highlight = null;
        live.current.frameRequest += 1;
        if (id === "sun") {
          live.current.focus = { level: "system" };
          setFocus({ level: "system" });
          setSelected("sun");
          return;
        }
        const body = getBody(id);
        const next: Focus = body.kind === "moon" ? { level: "moon", id } : { level: "planet", id };
        live.current.focus = next;
        setFocus(next);
        setSelected(id);
      },
      onPickShip: (id) => showShipRef.current(id),
    });
  }, []);

  useEffect(() => {
    let socket: WebSocket | null = null;
    let stopped = false;
    const apply = (next: Snapshot) => {
      const colors = new Map(next.leaderboard.map((row) => [row.id, row.color]));
      live.current.simTime = next.clock.simTime;
      live.current.speed = next.clock.speed;
      live.current.paused = next.clock.paused;
      live.current.at = performance.now();
      live.current.ships = next.ships.map((ship) => ({ ...ship, ownerColor: colors.get(ship.ownerId) }));
      clockCorps.current = next.leaderboard.map((row) => row.id);
      setSnapshot(next);
    };
    const pull = async () => {
      const res = await fetch("/api/world/snapshot");
      if (!res.ok) throw new Error(`snapshot ${res.status}`);
      apply(await res.json());
    };
    let retry: ReturnType<typeof setTimeout> | undefined;
    const connect = () => {
      if (stopped) return;
      const proto = location.protocol === "https:" ? "wss" : "ws";
      const next = new WebSocket(`${proto}://${location.host}/ws`);
      socket = next;
      next.onopen = () => {
        if (!stopped) setConnected(true);
      };
      next.onclose = () => {
        if (stopped) return;
        setConnected(false);
        retry = setTimeout(connect, 1000);
      };
      next.onmessage = (event) => {
        const msg = JSON.parse(event.data) as { type: string; snapshot: Snapshot };
        if (msg.type === "world") apply(msg.snapshot);
      };
    };
    pull().catch((err: unknown) => setError(err instanceof Error ? err.message : "snapshot failed"));
    connect();
    return () => {
      stopped = true;
      if (retry) clearTimeout(retry);
      const current = socket;
      if (!current) return;
      current.onclose = null;
      if (current.readyState === WebSocket.OPEN) current.close();
      else current.onopen = () => current.close();
    };
  }, []);

  useEffect(() => {
    let cancel = false;
    fetch(`/api/markets/${selected}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: MarketView | null) => {
        if (cancel) return;
        if (!data) {
          setMarket(null);
          return;
        }
        if (typeof data.bodyId === "string" && data.bodyId !== selected) return;
        setMarket(data);
      })
      .catch(() => {
        if (!cancel) setMarket(null);
      });
    return () => {
      cancel = true;
    };
  }, [selected, tradeEpoch]);

  useEffect(() => {
    if (!control) return;
    const epoch = controlEpoch.current;
    const token = controlToken.current;
    if (!token) return;
    let cancel = false;
    loadBriefing(token)
      .then((view) => {
        if (cancel || controlEpoch.current !== epoch) return;
        setOwnedBriefing(view);
      })
      .catch((err: unknown) => {
        if (cancel || controlEpoch.current !== epoch) return;
        if (err instanceof TokenRejected) forgetControl(TOKEN_REJECTED);
      });
    return () => {
      cancel = true;
    };
  }, [control, tradeEpoch]);

  const shipSig = (snapshot?.ships ?? [])
    .map((ship) => `${ship.id}:${ship.state}:${ship.ownerId}:${ship.bodyId}:${ship.flight?.departAt ?? ""}:${ship.flight?.toBodyId ?? ""}`)
    .join("|");

  useEffect(() => {
    if (!panels.ships) return;
    let cancel = false;
    const load = async () => {
      try {
        const res = await fetch("/api/ships");
        const body = (await res.json().catch(() => null)) as { ships?: ShipListRow[]; message?: string } | null;
        if (cancel) return;
        if (!res.ok || !body || !Array.isArray(body.ships)) {
          setShipsError(body?.message ?? "Could not load ships.");
          setShipsLoading(false);
          return;
        }
        setShipRows(body.ships);
        setShipsError(null);
        setShipsLoading(false);
      } catch (err) {
        if (cancel) return;
        setShipsError(err instanceof Error ? err.message : "Could not load ships.");
        setShipsLoading(false);
      }
    };
    setShipsLoading(shipRows.length === 0);
    void load();
    return () => {
      cancel = true;
    };
  }, [panels.ships, shipSig]);

  useEffect(() => {
    const corpId = panels.corpId;
    if (!corpId) return;
    let cancel = false;
    const load = async () => {
      try {
        const [detailRes, eventsRes] = await Promise.all([
          fetch(`/api/corporations/${encodeURIComponent(corpId)}`),
          fetch(`/api/corporations/${encodeURIComponent(corpId)}/events?limit=40`),
        ]);
        const detailBody = (await detailRes.json().catch(() => null)) as (CorpDetail & { message?: string }) | null;
        const eventsBody = (await eventsRes.json().catch(() => null)) as { events?: CorpEvent[]; message?: string } | null;
        if (cancel) return;
        if (!detailRes.ok || !detailBody || !Array.isArray(detailBody.locations)) {
          setCorpError(detailBody?.message ?? "Could not load this corporation.");
          setCorpDetail(null);
          setCorpLoading(false);
          return;
        }
        setCorpDetail(detailBody);
        setCorpEvents(eventsRes.ok && eventsBody && Array.isArray(eventsBody.events) ? eventsBody.events : []);
        setCorpError(null);
        setCorpLoading(false);
      } catch (err) {
        if (cancel) return;
        setCorpError(err instanceof Error ? err.message : "Could not load this corporation.");
        setCorpLoading(false);
      }
    };
    setCorpLoading(true);
    setCorpDetail(null);
    setCorpEvents([]);
    void load();
    const timer = setInterval(() => void load(), 3000);
    return () => {
      cancel = true;
      clearInterval(timer);
    };
  }, [panels.corpId]);

  const forgetControl = (notice: string | null) => {
    controlEpoch.current += 1;
    controlToken.current = null;
    clockToken.current = null;
    const store = browserStore();
    if (store) clearControl(store);
    setControl(null);
    setPanels((current) => (current.command ? closedPanels() : current));
    setPersistWarning(null);
    setPendingRestore(false);
    setControlError(null);
    setControlNotice(notice);
    setOwnedBriefing(null);
  };
  const afterTrade = () => setTradeEpoch((n) => n + 1);
  const holdToken = (token: string, corpId: string) => {
    controlToken.current = token;
    const store = browserStore();
    if (!store) {
      setPersistWarning(PERSIST_WARNING);
      return;
    }
    try {
      writeControl(store, token, corpId);
      setPersistWarning(null);
    } catch {
      setPersistWarning(PERSIST_WARNING);
    }
  };
  const takeControl = async (corpIdToTake: string, color: string | undefined) => {
    const epoch = controlEpoch.current;
    setControlError(null);
    try {
      const fetched = await fetchCorpToken(corpIdToTake);
      if (controlEpoch.current !== epoch) return;
      controlEpoch.current += 1;
      holdToken(fetched.token, fetched.id);
      setControl({ id: fetched.id, name: fetched.name, color: displayColor(color) });
      setControlNotice(null);
      setPendingRestore(false);
      present(openPanel("command"));
      setModal(null);
    } catch (err) {
      if (controlEpoch.current !== epoch) return;
      const message = err instanceof Error ? err.message : "Could not load the token.";
      setControlError({ corpId: corpIdToTake, message: publicMessage(message) });
    }
  };
  const assumeFounded = (founded: FoundedCorp) => {
    controlEpoch.current += 1;
    holdToken(founded.token, founded.id);
    setControl({ id: founded.id, name: founded.name, color: founded.color });
    setControlNotice(null);
    setControlError(null);
    setPendingRestore(false);
    present(openPanel("command"));
    setModal(null);
  };
  const clockHeaders = async (): Promise<{ headers: Record<string, string>; controlled: string | null } | null> => {
    const controlled = controlToken.current;
    if (controlled) {
      return { headers: { "content-type": "application/json", authorization: `Bearer ${controlled}` }, controlled };
    }
    if (!clockToken.current) {
      for (const id of clockCorps.current) {
        try {
          const res = await fetch(`/api/corporations/${encodeURIComponent(id)}/token`);
          const body = (await res.json().catch(() => null)) as { token?: unknown } | null;
          if (res.ok && body && typeof body.token === "string" && body.token.trim() && !/\s/.test(body.token)) {
            clockToken.current = body.token.trim();
            break;
          }
        } catch {
          /* try the next corporation */
        }
      }
    }
    if (!clockToken.current) {
      setError("Pause needs a corporation token, and none could be loaded.");
      return null;
    }
    return { headers: { "content-type": "application/json", authorization: `Bearer ${clockToken.current}` }, controlled: null };
  };
  const postClock = async (body: { speed?: number; paused?: boolean }) => {
    const ready = await clockHeaders();
    if (!ready) return;
    const res = await fetch("/api/sim/clock", { method: "POST", headers: ready.headers, body: JSON.stringify(body) });
    if (res.status === 401) {
      if (ready.controlled && controlToken.current === ready.controlled) {
        forgetControl(TOKEN_REJECTED);
      } else {
        clockToken.current = null;
      }
      setError("The clock rejected that token. Try the speed button again.");
    }
  };
  const setSpeed = async (speed: number) => {
    await postClock({ speed, paused: false });
  };
  const setPaused = async (paused: boolean) => {
    await postClock({ paused });
  };

  const openConnect = async (corpId: string, name: string) => {
    const seq = ++connectSeq.current;
    setModal({ kind: "connect", corpId, name, loading: true, token: null, error: null });
    try {
      const res = await fetch(`/api/corporations/${encodeURIComponent(corpId)}/token`);
      const body = (await res.json().catch(() => null)) as { token?: unknown; message?: string } | null;
      if (connectSeq.current !== seq) return;
      if (!res.ok || !body || typeof body.token !== "string") {
        setModal({ kind: "connect", corpId, name, loading: false, token: null, error: body?.message ?? "Could not load the token." });
        return;
      }
      setModal({ kind: "connect", corpId, name, loading: false, token: body.token, error: null });
    } catch (err) {
      if (connectSeq.current !== seq) return;
      setModal({
        kind: "connect",
        corpId,
        name,
        loading: false,
        token: null,
        error: err instanceof Error ? err.message : "Could not load the token.",
      });
    }
  };

  const simNow = () => {
    const clock = live.current;
    if (clock.paused) return clock.simTime;
    return clock.simTime + ((performance.now() - clock.at) / 1000) * clock.speed;
  };

  const showShip = (ship: { id: string; state: string; bodyId: string }) => {
    const drawn = live.current.ships.find((row) => row.id === ship.id);
    const placement = placeShip(
      {
        state: drawn?.state ?? ship.state,
        bodyId: drawn?.bodyId ?? ship.bodyId,
        flight: drawn?.flight ?? null,
      },
      simNow(),
    );
    live.current.focus = placement.focus;
    live.current.highlight = ship.id;
    live.current.frameRequest += 1;
    live.current.callout = null;
    setHighlightId(ship.id);
    present(openPanel("ship", ship.id));
    setFocus(placement.focus);
    setSelected(placement.selectedId);
  };
  showShipRef.current = (id) => {
    const drawn = live.current.ships.find((row) => row.id === id);
    if (drawn) showShip(drawn);
  };

  const showAsset = (nextAsset: AssetRef) => {
    present(openPanel("asset"));
    setAsset(nextAsset);
    let body;
    try {
      body = getBody(nextAsset.bodyId);
    } catch {
      return;
    }
    const nextFocus: Focus = body.kind === "moon" ? { level: "moon", id: nextAsset.bodyId } : body.kind === "star" ? { level: "system" } : { level: "planet", id: nextAsset.bodyId };
    live.current.focus = nextFocus;
    live.current.callout = { bodyId: nextAsset.bodyId, name: nextAsset.name };
    live.current.frameRequest += 1;
    setFocus(nextFocus);
    setSelected(nextAsset.bodyId);
  };

  const focusBody = (id: string) => {
    setHighlightId(null);
    live.current.highlight = null;
    live.current.frameRequest += 1;
    if (id === "sun") {
      live.current.focus = { level: "system" };
      setFocus({ level: "system" });
      setSelected("sun");
      return;
    }
    let body;
    try {
      body = getBody(id);
    } catch {
      return;
    }
    const nextFocus: Focus = body.kind === "moon" ? { level: "moon", id } : body.kind === "star" ? { level: "system" } : { level: "planet", id };
    live.current.focus = nextFocus;
    setFocus(nextFocus);
    setSelected(id);
  };

  const corpColors = Object.fromEntries((snapshot?.leaderboard ?? []).map((row) => [row.id, row.color]));

  const planetId = focus.level === "planet" ? focus.id : focus.level === "moon" ? parentOf(focus.id) : null;
  const corp = snapshot?.leaderboard.find((row) => row.id === panels.corpId) ?? null;
  const bodyFacilities = snapshot?.facilities.filter((row) => row.bodyId === selected) ?? [];
  const bodyShips = snapshot?.ships.filter((row) => row.state === "orbiting" && row.bodyId === selected) ?? [];
  const bodyWarehouses = snapshot?.warehouses.filter((row) => row.bodyId === selected) ?? [];
  const connectPromptText =
    modal?.kind === "connect" && modal.token
      ? connectPrompt({ name: modal.name, id: modal.corpId, base: location.origin, token: modal.token })
      : null;

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <b>ACS</b>
          <span>Space Sim</span>
        </div>
        <div className="clock">
          {snapshot ? snapshot.clock.iso.replace("T", " ").replace(/\.\d+Z$/, " UTC") : "connecting"}
          <small>{snapshot ? `${snapshot.clock.speed}×` : ""}</small>
        </div>
        <span className="status">{error ? error : connected ? "live" : "reconnecting"}</span>
        {control ? (
          <div className="youare" data-you-are={control.name}>
            <span className="swatch" data-corp-color={displayColor(control.color)} style={{ background: displayColor(control.color) }} />
            <span className="youare-name" title={control.name} style={{ color: displayColor(control.color) }}>
              You are {control.name}
            </span>
            <button
              type="button"
              className="textbtn"
              data-action="open-command"
              onClick={() => present(openPanel("command"))}
            >
              Command
            </button>
            <button type="button" className="textbtn" data-action="release-control" onClick={() => forgetControl(null)}>
              Release
            </button>
            {persistWarning && <span className="youare-note warn">{persistWarning}</span>}
          </div>
        ) : pendingRestore ? (
          <span className="status">Checking saved control…</span>
        ) : controlNotice ? (
          <span className="status warn" data-control-notice>
            {controlNotice}
          </span>
        ) : null}
        <div className="speeds">
          <button type="button" className={panels.corporations ? "on" : ""} data-panel-toggle="corporations" onClick={() => present(toggleTopPanel(panels, "corporations"))}>
            Corporations
          </button>
          <button type="button" className={panels.markets ? "on" : ""} data-panel-toggle="markets" onClick={() => present(toggleTopPanel(panels, "markets"))}>
            Markets
          </button>
          <button type="button" className={panels.system ? "on" : ""} data-panel-toggle="system" onClick={() => present(toggleTopPanel(panels, "system"))}>
            Solar System
          </button>
          <button type="button" className={panels.ships ? "on" : ""} data-panel-toggle="ships" onClick={() => present(toggleTopPanel(panels, "ships"))}>
            Ships
          </button>
          <button className={snapshot?.clock.paused ? "on" : ""} onClick={() => void setPaused(!snapshot?.clock.paused)}>
            {snapshot?.clock.paused ? "Resume" : "Pause"}
          </button>
          {SPEEDS.map((speed) => (
            <button key={speed} className={snapshot?.clock.speed === speed && !snapshot.clock.paused ? "on" : ""} onClick={() => void setSpeed(speed)}>
              {speed}×
            </button>
          ))}
        </div>
      </header>
      <div className="stage">
        <canvas ref={canvasRef} />
        <div className="labels" ref={labelRef} />
        <nav className="crumb">
          <button
            className={focus.level === "system" ? "on" : ""}
            onClick={() => {
              live.current.focus = { level: "system" };
              live.current.highlight = null;
              live.current.frameRequest += 1;
              setHighlightId(null);
              setPanels((current) => (current.shipId ? { ...current, shipId: null } : current));
              setFocus({ level: "system" });
              setSelected("sun");
            }}
          >
            Solar System
          </button>
          {planetId && (
            <>
              <i>/</i>
              <button
                className={focus.level === "planet" ? "on" : ""}
                onClick={() => {
                  live.current.focus = { level: "planet", id: planetId };
                  live.current.highlight = null;
                  live.current.frameRequest += 1;
                  setHighlightId(null);
                  setPanels((current) => (current.shipId ? { ...current, shipId: null } : current));
                  setFocus({ level: "planet", id: planetId });
                  setSelected(planetId);
                }}
              >
                {getBody(planetId).name}
              </button>
            </>
          )}
          {focus.level === "moon" && (
            <>
              <i>/</i>
              <button className="on">{getBody(focus.id).name}</button>
            </>
          )}
        </nav>
        <aside className="dock left">
          <h2>Corporations</h2>
          <p className="muted">Green is the last 5 minutes, yellow the last 10, red if quiet.</p>
          <button type="button" className="action" onClick={() => setModal({ kind: "create" })}>
            Create corporation
          </button>
          {(snapshot?.leaderboard ?? []).map((row) => {
            const phrase = activityPhrase(row.lastActiveMs, now);
            const band = activityBand(row.lastActiveMs, now);
            return (
              <button
                key={row.id}
                type="button"
                className={["rowbtn", row.id === panels.corpId ? "on" : "", control?.id === row.id ? "you" : ""].filter(Boolean).join(" ")}
                data-corp-id={row.id}
                onClick={() => present(toggleCorp(panels, row.id))}
              >
                <span className="corpname">
                  <span className="swatch" data-corp-color={row.color ?? ""} style={{ background: displayColor(row.color) }} />
                  <span className={`dot ${band}`} data-activity={band} title={phrase} role="img" aria-label={phrase} />
                  <span>{row.name}</span>
                  {control?.id === row.id && <span className="you-tag">you</span>}
                </span>
                <span className="num">{Math.round(row.credits).toLocaleString()}</span>
              </button>
            );
          })}
          <h2>Events</h2>
          <ul className="feed">
            {(snapshot?.events ?? []).slice(-12).reverse().map((event) => (
              <li key={event.id}>
                <time>{event.type.replaceAll("_", " ")}</time>
                {event.message}
              </li>
            ))}
          </ul>
        </aside>
        <aside className="dock right">
          <h2>{getBody(selected).name}</h2>
          <p className="muted">
            {getBody(selected).kind}
            {getBody(selected).parentId ? ` of ${getBody(getBody(selected).parentId!).name}` : ""}. Click a body to focus its orbit.
          </p>
          <h2>Market</h2>
          <BodyMarket
            market={market}
            bodyId={selected}
            bodyName={getBody(selected).name}
            controlling={control !== null}
            corpId={control?.id ?? null}
            orders={ownedBriefing?.orders ?? []}
            alerts={ownedBriefing?.alerts ?? []}
            standingOrders={ownedBriefing?.standingOrders ?? []}
            feeRate={readFeeRate(market?.fee)}
            getToken={() => controlToken.current}
            onChanged={afterTrade}
            onRejected={() => forgetControl(TOKEN_REJECTED)}
          />
          <BodyHoldings
            bodyId={selected}
            bodyName={getBody(selected).name}
            controlling={control !== null}
            controlId={control?.id ?? null}
            facilities={bodyFacilities}
            warehouses={bodyWarehouses}
            market={market}
            sites={ownedBriefing?.sites ?? []}
            facilityBody={ownedBriefing?.facilitySites.find((row) => row.bodyId === selected) ?? null}
            yards={yardsFrom(snapshot)}
            getToken={() => controlToken.current}
            onRejected={() => forgetControl(TOKEN_REJECTED)}
            onChanged={afterTrade}
            onOpenAsset={showAsset}
          />
          <h2>Orbiting ships</h2>
          {bodyShips.length === 0 && <p className="muted">No ships in orbit.</p>}
          {bodyShips.map((row) => (
            <p key={row.id} className="muted">
              {row.name}
            </p>
          ))}
        </aside>
        {panels.asset && asset && (
          <AssetPanel
            asset={asset}
            revision={tradeEpoch}
            controlId={control?.id ?? null}
            getToken={() => controlToken.current}
            onRejected={() => forgetControl(TOKEN_REJECTED)}
            onChanged={afterTrade}
            onClose={() => present(closedPanels())}
          />
        )}
        {panels.shipId && (
          <ShipCard
            shipId={panels.shipId}
            controlId={control?.id ?? null}
            sites={ownedBriefing?.sites ?? []}
            getToken={() => controlToken.current}
            onClose={() => present(closedPanels())}
            onOpenOwner={(ownerId) => present(openPanel("corp", ownerId))}
            onRejected={() => forgetControl(TOKEN_REJECTED)}
            onChanged={afterTrade}
          />
        )}
      </div>
      {panels.ships && (
        <ShipsPanel
          ships={shipRows}
          colors={corpColors}
          loading={shipsLoading}
          error={shipsError}
          highlightId={highlightId}
          onClose={() => present(closedPanels())}
          onSelect={showShip}
        />
      )}
      {corp && panels.corpId && (
        <CorpPanel
          corp={corp}
          detail={corpDetail}
          events={corpEvents}
          loading={corpLoading}
          error={corpError}
          now={now}
          controlling={control?.id === corp.id}
          otherControlName={control && control.id !== corp.id ? control.name : null}
          controlError={controlError?.corpId === corp.id ? controlError.message : null}
          onClose={() => present(closedPanels())}
          onConnect={() => void openConnect(corp.id, corp.name)}
          onTakeControl={() => void takeControl(corp.id, corp.color)}
          onOpenCommand={() => present(openPanel("command"))}
          onRelease={() => forgetControl(null)}
          onSelectShip={(ship: CorpShip) => showShip(ship)}
          onSelectAsset={showAsset}
          deal={
            control && control.id !== corp.id
              ? {
                  selfId: control.id,
                  names: Object.fromEntries((snapshot?.leaderboard ?? []).map((row) => [row.id, row.name])),
                  simTime: snapshot?.clock.simTime ?? null,
                  focusBodyId: selected,
                  sites: ownedBriefing?.sites ?? [],
                  getToken: () => controlToken.current,
                  onChanged: afterTrade,
                  onRejected: () => forgetControl(TOKEN_REJECTED),
                }
              : null
          }
        />
      )}
      {panels.command && control && (
        <CommandCenter
          key={control.id}
          corpId={control.id}
          fallback={{ name: control.name, color: control.color }}
          names={Object.fromEntries((snapshot?.leaderboard ?? []).map((row) => [row.id, row.name]))}
          revision={tradeEpoch}
          focusBodyId={selected}
          yards={yardsFrom(snapshot)}
          feeRate={readFeeRate(market?.fee)}
          simTime={snapshot?.clock.simTime ?? null}
          getToken={() => controlToken.current}
          onClose={() => present(closedPanels())}
          onRelease={() => forgetControl(null)}
          onRejected={() => forgetControl(TOKEN_REJECTED)}
          onChanged={afterTrade}
          onBriefing={setOwnedBriefing}
          onIdentity={(next) => {
            setControl((current) => {
              if (current && current.id === next.id && current.name === next.name && current.color === next.color) return current;
              return { id: next.id, name: next.name, color: next.color };
            });
          }}
          onSelectShip={(ship) => showShip(ship)}
        />
      )}
      {panels.corporations && (
        <CorporationsOverview
          rows={snapshot?.leaderboard ?? []}
          now={now}
          esc={modal == null}
          onClose={() => present(closedPanels())}
          onOpen={(id) => present(openPanel("corp", id))}
        />
      )}
      {panels.markets && (
        <MarketsOverview
          esc={modal == null}
          onClose={() => present(closedPanels())}
          onFocus={(id) => {
            focusBody(id);
            present(closedPanels());
          }}
        />
      )}
      {panels.system && (
        <SystemOverview
          esc={modal == null}
          onClose={() => present(closedPanels())}
          onFocus={(id) => {
            focusBody(id);
            present(closedPanels());
          }}
        />
      )}
      {modal?.kind === "create" && (
        <CreateCorpForm onClose={() => setModal(null)} onCreated={assumeFounded} onCopyPrompt={() => setModal({ kind: "create-prompt" })} />
      )}
      {modal?.kind === "create-prompt" && (
        <PromptModal
          kind="create"
          title="Create corporation"
          lede="Paste this into an agent. It registers a new corporation, saves the token, and then plays from the manual. This does not create the corporation itself."
          prompt={createCorpPrompt(location.origin)}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.kind === "connect" && (
        <PromptModal
          kind="connect"
          title={`Connect AI · ${modal.name}`}
          lede="Paste this into an agent. It already controls this corporation and must not create a new one."
          prompt={connectPromptText}
          loading={modal.loading}
          error={modal.error}
          onClose={() => setModal(null)}
          onRetry={() => void openConnect(modal.corpId, modal.name)}
        />
      )}
    </div>
  );
}
