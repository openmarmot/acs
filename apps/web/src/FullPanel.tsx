import { useEffect, type ReactNode } from "react";

/** Full viewport below the 56px top bar. Escape closes unless a modal is using the key. */
export function FullPanel(props: {
  title: string;
  kicker?: string;
  lede?: string;
  label?: string;
  esc?: boolean;
  onClose: () => void;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const esc = props.esc !== false;
  useEffect(() => {
    if (!esc) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      props.onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [esc, props.onClose]);

  return (
    <div className="sheet-full" role="dialog" aria-modal="true" aria-label={props.label ?? props.title} data-panel="full">
      <header className="sheet-full-head">
        <div>
          {props.kicker && <p className="kicker">{props.kicker}</p>}
          <h2>{props.title}</h2>
          {props.lede && <p className="muted">{props.lede}</p>}
        </div>
        <div className="head-actions">
          {props.actions}
          <button type="button" className="textbtn" data-action="close-panel" onClick={props.onClose}>
            Close
          </button>
        </div>
      </header>
      <div className="sheet-full-body">{props.children}</div>
    </div>
  );
}
