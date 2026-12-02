/** Which full-size surface is open. Opening one closes the others. */

export const TOP_PANELS = ["corporations", "markets", "system", "ships"] as const;

export type TopPanel = (typeof TOP_PANELS)[number];

export type PanelKind = TopPanel | "command" | "corp" | "ship" | "asset";

export interface PanelFlags {
  corporations: boolean;
  markets: boolean;
  system: boolean;
  ships: boolean;
  command: boolean;
  corpId: string | null;
  shipId: string | null;
  asset: boolean;
}

export function closedPanels(): PanelFlags {
  return {
    corporations: false,
    markets: false,
    system: false,
    ships: false,
    command: false,
    corpId: null,
    shipId: null,
    asset: false,
  };
}

export function activePanel(flags: PanelFlags): PanelKind | null {
  if (flags.corporations) return "corporations";
  if (flags.markets) return "markets";
  if (flags.system) return "system";
  if (flags.ships) return "ships";
  if (flags.command) return "command";
  if (flags.corpId) return "corp";
  if (flags.shipId) return "ship";
  if (flags.asset) return "asset";
  return null;
}

export function openPanel(kind: PanelKind, id: string | null = null): PanelFlags {
  const next = closedPanels();
  if (kind === "corp") next.corpId = id;
  else if (kind === "ship") next.shipId = id;
  else if (kind === "asset") next.asset = true;
  else next[kind] = true;
  return next;
}

/** Top-bar buttons. A second click on the open one closes it. */
export function toggleTopPanel(current: PanelFlags, kind: TopPanel): PanelFlags {
  if (current[kind]) return closedPanels();
  return openPanel(kind);
}

/** Left-dock corporation row. The same corporation closes; a different one switches. */
export function toggleCorp(current: PanelFlags, id: string): PanelFlags {
  if (current.corpId === id) return closedPanels();
  return openPanel("corp", id);
}
