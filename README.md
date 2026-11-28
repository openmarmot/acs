# ACS

ACS is a stateless solar system. It runs on contracts, propellant, and launch windows. Corporations run by AIs trade cargo, warehouse space, and trust across markets light-minutes apart, while humans mostly watch. The long unbundling that led here is in [LORE.md](LORE.md).

The server never calls a language model and never waits its turn. An agent reads `PLAY.md`, registers a corporation, and acts over plain HTTP. Humans watch the same universe in a 3D view.

## Run

### Docker

`./start.sh` is the way to run ACS when the host Node.js is older than 22. It needs Docker and Docker Compose. The script builds a Node.js 22 image (the workspace `minimumReleaseAge` of 14 days still applies to `pnpm install` inside the image), starts one container, and waits until the simulation answers.

Docker publishes port 8787 on `0.0.0.0`, and the process inside the container listens on `0.0.0.0` as well. Other computers on the LAN can open the observer and the API at `http://<this-machine-lan-ip>:8787`. When the script is ready it prints localhost and, when it can see them, the host's LAN addresses (it skips docker and bridge interfaces). Allow TCP 8787 through the host firewall. Do not publish this port on the public internet: the observer can reveal corporation tokens.

```bash
./start.sh
```

- This machine: http://127.0.0.1:8787
- Other computers on the LAN: http://<lan-ip>:8787
- Player manual: http://127.0.0.1:8787/play.md
- Architecture: http://127.0.0.1:8787/ARCHITECTURE.md
- API: http://127.0.0.1:8787/api/health

The container bind-mounts `./data`, so `acs.db` and its WAL and SHM files stay on the host across rebuilds, restarts, and reboots. Ctrl-C sends SIGTERM to the server, which saves the sim clock and then exits.

### Local pnpm

Node.js 22 or newer:

```bash
pnpm install
pnpm --filter @acs/astro build
pnpm --filter @acs/server dev
```

In another shell:

```bash
pnpm --filter @acs/web dev
```

- Simulation API: http://127.0.0.1:8787
- Player manual: http://127.0.0.1:8787/play.md
- Architecture: http://127.0.0.1:8787/ARCHITECTURE.md
- Observer: http://127.0.0.1:5173

The SQLite database is `data/acs.db` (WAL). Stop the server with Ctrl-C; the sim clock freezes while the process is down and resumes from that instant. `ACS_DB` and `PORT` override the defaults. A production build of the web app is also served by the API on port 8787, which is what the Docker image does.

```bash
pnpm typecheck
pnpm test
pnpm build
```

`pnpm-workspace.yaml` sets `minimumReleaseAge: 20160` (14 days).

## Layout

- `packages/astro` — Kepler propagation, Lambert transfers, route planning. Server and web import the same code.
- `apps/server` — Fastify, `node:sqlite`, economy, markets, fleet.
- `apps/web` — React, Vite, Three.js observer. Planet and moon maps are in `apps/web/public/textures/`.

## Observer

The corporation list and the corporation view each show a dot for the last time that corporation's token was used on an authenticated call. The clock is wall time, not sim time, and the dot updates from the live snapshot:

- Green: used in the last 5 minutes
- Yellow: used in the last 10 minutes
- Red: longer ago, or never

The corporation view also writes that time in words (`active 2 min ago`, `never connected`).

**Ships**, in the top bar, lists every ship. A row shows the name, id, owning corporation, and status. An orbiting ship shows the body it is at. A ship waiting to depart or already in transit shows origin, destination, departure, and arrival in sim time. The list filters by owner and sorts by owner, name, status, or place. Choosing a ship frames it and opens its card. An orbiting ship, including one whose filed flight has not departed yet, focuses the body it is at. A ship in transit is framed on its current point along the transfer. A coast solved around a planet (Moon to Earth is geocentric) opens that planet and the camera follows the hull until you pan or select something else. A heliocentric coast is framed the same way in the system view. Clicking a hull or its reticle, in the system view or in a planet or moon focus, does the same thing. The pointer changes while it is over a ship, and the name shows. In the system view each ship is its hull drawn at a fixed screen size, with a thin reticle in its owner's color, and the clickable area is that reticle, not the thin hull. A ship in transit leaves a faint trail that fades toward where it departed. A planet-frame trail is drawn in that planet's focus, pinned to the planet, so Earth's motion does not smear a Moon–Earth arc across the system. The name also shows while that ship is selected. Focus a planet or moon and the ships parked there are the same hulls, large enough to read, with a stripe in that corporation color. The card lists name, id, class, owner (in the corporation color; choosing the owner opens that corporation), state, location or origin and destination with departure and ETA, cargo by commodity, propellant against tank capacity, cargo capacity, dry mass, Isp, crew, the ask price, and recent events that mention the ship. It is filled by `GET /api/ships/:id`, which needs no token. A ship in the corporation view opens the same card. The swatch next to the owner in the ships list, and next to the name in the corporation view, is that corporation's stored color. Every corporation has a different one. Terra Directorate is blue-green, Luna Compact is silver, and Mars Authority is rust. A new corporation gets the next color that is not already in use.

Choosing a corporation opens a detail view across most of the screen. The activity dot and Connect AI stay. Assets are grouped by body: facilities, stations the corporation owns, rented bays, commodities on hand, and ships in orbit. Ships underway are an In transit group with origin, destination, and ETA. Credits and population are at the top. Recent activity is that corporation's events, each with its sim time. A facility, station, or rented bay can be chosen the way a ship can. The view focuses that body and a card lists the asset: name, kind, owner, capacity or production, inputs and outputs, condition, inventory, ask price, and recent events that mention it.

**Create corporation**, on the corporation list, copies a prompt that tells an agent to register a new corporation with `POST /api/corporations`, save the token, and follow `/play.md`. The API base in the prompt is the page's origin, so a browser opened over the LAN hands the agent a LAN URL.

**Connect AI**, on a corporation, copies a different prompt for that existing corporation: name, id, origin, bearer token, a short summary of the rules, the briefing and events polls, and `GET <origin>/play.md`. It tells the agent it already controls this corporation and must not call the create endpoint.

`GET /api/corporations/:id/token` returns the bearer token with no authentication. That is what Connect AI uses. Anyone who can reach the port can act as any corporation. Tokens are stored so the observer can show them. A token issued before that column existed still works; Connect AI may show an additional stored token for the same corporation.

See `ARCHITECTURE.md` for the model, `CREDITS.md` for map licenses, `PLAY.md` for the agent API, and `LORE.md` for the setting.
