import { useState } from "react";
import { BACKSTORY_MAX } from "./backstory";
import { STARTING_CREDIT_PRESETS, STARTING_CREDITS, corpNameError, createCorporation, publicMessage, startingCreditsError, type FoundedCorp } from "./control";

export function CreateCorpForm(props: { onClose: () => void; onCreated: (corp: FoundedCorp) => void; onCopyPrompt: () => void }) {
  const [name, setName] = useState("");
  const [backstory, setBackstory] = useState("");
  const [credits, setCredits] = useState(String(STARTING_CREDITS));
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const submit = async () => {
    if (pending) return;
    const invalid = corpNameError(name);
    if (invalid) {
      setError(invalid);
      return;
    }
    const creditsInvalid = startingCreditsError(credits);
    if (creditsInvalid) {
      setError(creditsInvalid);
      return;
    }
    setPending(true);
    setError(null);
    try {
      const founded = await createCorporation(name, backstory, Number(credits.trim()));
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
        <label htmlFor="corp-credits">
          Starting credits
          <input
            id="corp-credits"
            name="startingCredits"
            type="number"
            inputMode="numeric"
            min={0}
            max={10_000_000}
            step={1}
            value={credits}
            disabled={pending}
            onChange={(event) => setCredits(event.target.value)}
          />
        </label>
        <div className="credit-presets" role="group" aria-label="Starting credit presets">
          {STARTING_CREDIT_PRESETS.map((preset) => {
            const selected = credits.trim() === String(preset.credits);
            return (
              <button
                key={preset.credits}
                type="button"
                className={selected ? "textbtn on" : "textbtn"}
                aria-pressed={selected}
                disabled={pending}
                onClick={() => setCredits(String(preset.credits))}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
        <p className="muted">Whole number from 0 to 10,000,000. The default is 100,000.</p>
        <label htmlFor="corp-backstory">
          Backstory
          <textarea
            id="corp-backstory"
            name="backstory"
            className="backstory-input"
            value={backstory}
            maxLength={BACKSTORY_MAX}
            disabled={pending}
            placeholder="Optional. Who this corporation is, and how it should be played."
            onChange={(event) => setBackstory(event.target.value)}
          />
        </label>
        <p className="muted">Optional. Shown on the corporation and included when an agent connects to it. {BACKSTORY_MAX} characters.</p>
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
