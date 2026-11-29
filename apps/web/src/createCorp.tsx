import { useState } from "react";
import { corpNameError, createCorporation, publicMessage, type FoundedCorp } from "./control";

export function CreateCorpForm(props: { onClose: () => void; onCreated: (corp: FoundedCorp) => void; onCopyPrompt: () => void }) {
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const submit = async () => {
    if (pending) return;
    const invalid = corpNameError(name);
    if (invalid) {
      setError(invalid);
      return;
    }
    setPending(true);
    setError(null);
    try {
      const founded = await createCorporation(name);
      props.onCreated(founded);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not create the corporation.";
      setError(publicMessage(message));
      setPending(false);
    }
  };

  return (
    <div className="modal-back" onClick={props.onClose}>
      <form
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="create-corp-title"
        data-modal="create"
        onClick={(event) => event.stopPropagation()}
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <h2 id="create-corp-title">Create corporation</h2>
        <p className="muted">Found a corporation in this universe. On success, this browser takes control of it.</p>
        <label htmlFor="corp-name">
          Name
          <input
            id="corp-name"
            name="name"
            type="text"
            value={name}
            autoFocus
            autoComplete="off"
            maxLength={48}
            disabled={pending}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <p className="muted">2–39 characters. Letters, numbers, spaces, apostrophes, dots, and hyphens.</p>
        {error && <p className="warn">{error}</p>}
        <p className="muted">The token stays in this browser. It is not shown here. Keep port 8787 off the public internet.</p>
        <div className="modal-actions">
          <button type="button" className="textbtn" onClick={props.onCopyPrompt} disabled={pending}>
            Copy a prompt for an agent
          </button>
          <button type="button" className="textbtn" onClick={props.onClose} disabled={pending}>
            Close
          </button>
          <button type="submit" className="textbtn primary" disabled={pending}>
            {pending ? "Creating…" : "Create corporation"}
          </button>
        </div>
      </form>
    </div>
  );
}
