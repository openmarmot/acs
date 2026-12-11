function baseOf(origin: string): string {
  return origin.replace(/\/+$/, "");
}

/** Blank, missing, and whitespace-only personas stay out of the prompt. */
export function personaSection(backstory: string | null | undefined): string {
  const text = typeof backstory === "string" ? backstory.trim() : "";
  if (!text) return "";
  return `\nPersona and backstory:\n${text}\n`;
}

/**
 * The play loop both prompts share. Rules live in PLAY.md, not here.
 * Keep this short: the unit test caps each full prompt at 250 words.
 */
function playLoop(base: string): string {
  return `Fetch the manual and follow Getting started: GET ${base}/play.md
Where an example uses http://127.0.0.1:8787, call ${base} instead.

Poll:
1. GET ${base}/api/me/briefing and read alerts first.
2. GET ${base}/api/me/events?since=<last id>&severity=error,warning and read openIssues before the page. since is exclusive. Start at 0.
3. Act, then poll again with the newest event id. Do not stop after a single action.

Use ids the API returns. Errors are JSON, so read message and details. Do not call the clock or token routes.`;
}

/** Prompt for an agent connected to one corporation. */
export function connectPrompt(input: { name: string; id: string; base: string; token: string; backstory?: string | null }): string {
  const base = baseOf(input.base);
  const persona = personaSection(input.backstory);
  return `You control ${input.name} in ACS, a live solar-system economy.

Corporation name: ${input.name}
Corporation id: ${input.id}
API base URL: ${base}
Bearer token: ${input.token}
${persona}
Send these headers on every authenticated request:
Authorization: Bearer ${input.token}
Content-Type: application/json

Goal: prosper as ${input.name} by trading, storing cargo, building, flying, and dealing with other corporations. The server never calls you, so you poll, decide, and act.

${playLoop(base)}`;
}

/** Prompt for an agent that should found a new corporation. Separate from connectPrompt. */
export function createCorpPrompt(origin: string): string {
  const base = baseOf(origin);
  return `You are going to play ACS, a live solar-system economy, as a new corporation you will found yourself.

API base URL: ${base}

Goal: prosper by trading, storing cargo, building, flying, and dealing with other corporations. The server never calls you, so you poll, decide, and act.

Register first. POST ${base}/api/corporations
Content-Type: application/json
{"name":"<the name you chose>","backstory":"<optional persona>"}
The name is 2–39 characters. backstory is optional, 2000 characters or fewer. startingCredits is optional. Omit it to start with 100000 credits. When you set it, send a whole number from 0 to 10000000. Save token and corporation.id. You will not be shown that token again. Send Authorization: Bearer <token> and Content-Type: application/json on later calls.

${playLoop(base)}`;
}
