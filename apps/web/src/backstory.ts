import { createElement, useEffect, useState, type ChangeEvent, type FormEvent, type ReactNode } from "react";

/** Matches BACKSTORY_MAX on the server. The text is trimmed before it is stored. */
export const BACKSTORY_MAX = 2000;

export function visibleBackstory(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.trim();
}

/** The persona on a corporation dossier. An empty persona is omitted unless this browser can edit it. */
export function BackstoryBlock(props: { backstory: string | null | undefined; onSave?: (text: string) => Promise<void> }): ReactNode {
  const fromProps = visibleBackstory(props.backstory);
  const [override, setOverride] = useState<string | null>(null);
  const saved = override ?? fromProps;
  const [draft, setDraft] = useState(saved);
  const [editing, setEditing] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setOverride(null);
  }, [fromProps]);

  useEffect(() => {
    if (!editing) setDraft(saved);
  }, [saved, editing]);

  if (!saved && !props.onSave) return null;

  const save = async () => {
    if (!props.onSave || pending) return;
    setPending(true);
    setError(null);
    try {
      await props.onSave(draft);
      setOverride(draft.trim());
      setEditing(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the backstory.");
    } finally {
      setPending(false);
    }
  };

  return createElement(
    "section",
    { className: "backstory", "data-backstory": saved ? "set" : "empty" },
    saved ? createElement("p", { className: "kicker" }, "Backstory") : null,
    saved ? createElement("p", { className: "backstory-text" }, saved) : null,
    props.onSave
      ? createElement(
          "div",
          { className: "backstory-edit" },
          !editing
            ? createElement(
                "button",
                {
                  type: "button",
                  className: "textbtn",
                  "data-action": "edit-backstory",
                  onClick: () => {
                    setDraft(saved);
                    setError(null);
                    setEditing(true);
                  },
                },
                saved ? "Edit backstory" : "Add backstory",
              )
            : createElement(
                "form",
                {
                  onSubmit: (event: FormEvent) => {
                    event.preventDefault();
                    void save();
                  },
                },
                createElement("label", { htmlFor: "corp-backstory-edit" }, "Backstory"),
                createElement("textarea", {
                  id: "corp-backstory-edit",
                  value: draft,
                  maxLength: BACKSTORY_MAX,
                  disabled: pending,
                  onChange: (event: ChangeEvent<HTMLTextAreaElement>) => setDraft(event.target.value),
                }),
                error ? createElement("p", { className: "warn" }, error) : null,
                createElement(
                  "div",
                  { className: "backstory-actions" },
                  createElement(
                    "button",
                    {
                      type: "button",
                      className: "textbtn",
                      disabled: pending,
                      onClick: () => {
                        setEditing(false);
                        setDraft(saved);
                        setError(null);
                      },
                    },
                    "Cancel",
                  ),
                  createElement(
                    "button",
                    { type: "submit", className: "textbtn primary", disabled: pending, "data-action": "save-backstory" },
                    pending ? "Saving…" : "Save backstory",
                  ),
                ),
              ),
        )
      : null,
  );
}
