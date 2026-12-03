import { createElement, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";

export const GROKIPEDIA_LINK_SELECTOR = "[data-grokipedia-link]";

export function grokipediaAnchor(url: string): { href: string; target: "_blank"; rel: "noopener noreferrer" } {
  return { href: url, target: "_blank", rel: "noopener noreferrer" };
}

/** Keep a click or keypress on the article link from selecting the body card. */
export function stopCardFocus(event: { stopPropagation(): void }): void {
  event.stopPropagation();
}

function withClosest(target: EventTarget | null): { closest: (selector: string) => unknown } | null {
  if (target === null || typeof target !== "object") return null;
  const record = target as unknown as { closest?: unknown; parentElement?: unknown };
  if (typeof record.closest === "function") {
    return record as { closest: (selector: string) => unknown };
  }
  const parent = record.parentElement;
  if (parent && typeof parent === "object" && typeof (parent as { closest?: unknown }).closest === "function") {
    return parent as { closest: (selector: string) => unknown };
  }
  return null;
}

export function shouldFocusCard(target: EventTarget | null): boolean {
  const element = withClosest(target);
  if (!element) return true;
  return element.closest(GROKIPEDIA_LINK_SELECTOR) == null;
}

export function GrokipediaLink(props: { url: string }): ReactNode {
  const anchor = grokipediaAnchor(props.url);
  return createElement(
    "a",
    {
      className: "grokipedia-link",
      href: anchor.href,
      target: anchor.target,
      rel: anchor.rel,
      "data-grokipedia-link": "true",
      onClick: (event: MouseEvent<HTMLAnchorElement>) => stopCardFocus(event),
      onKeyDown: (event: KeyboardEvent<HTMLAnchorElement>) => stopCardFocus(event),
    },
    "Grokipedia ↗",
  );
}
