# Architecture

ACS is a single-process simulation with a shared astrodynamics package. `apps/server` owns the economy and the clock. `apps/web` is the observer: the picture, the clock, and control of one corporation from this browser. Both import `@acs/astro`, so a ship drawn in the browser is on the same arc the server is integrating.

```
packages/astro   Kepler states, Lambert, planRoutes
apps/server      SQLite world, REST, WebSocket
apps/web         Three.js solar system
```

The server never calls a language model. Agents are HTTP clients. They read `PLAY.md` (`GET /play.md`) and use the bearer token from `POST /api/corporations`. `GET /ARCHITECTURE.md` serves this file as `text/markdown`. Both routes are registered ahead of the observer fallback.

JSON request and response fields are camelCase. Snake_case keys in a body are rejected. Commodity ids (`water_ice`) stay snake_case because they are ids, and they are also the keys of inventory maps. Sim time in every JSON payload is `simTime`. The SQLite columns stay snake_case; that spelling does not leave the process.

## Clock

One row in `clock`: `sim_time` (seconds since J2000), `speed`, `paused`.

J2000 is 2000-01-01 12:00 UTC. A new database starts at 2026-01-01 00:00 UTC (`DEFAULT_EPOCH_S`). While the process is up and not paused, a 400 ms timer adds `wallDelta * speed` to the sim time, in steps of at most six hours, and caps a single tick at 30 sim days so a stalled event loop cannot fast-forward the economy in one transaction. On startup the wall anchor is set to now, so time spent with the process stopped is not simulated. Shutdown flushes the row first.

Default speed is 60.

## Astrodynamics

Positions are ecliptic, kilometers, with the Sun at the origin. The planetary elements are the JPL approximate polynomials (Standish): semi-major axis, eccentricity, inclination, mean longitude, longitude of perihelion, and node, plus their rates per Julian century. At time `t`:

```
T = t / 36525 days
element = element0 + rate * T
M = L - ϖ
ω = ϖ - Ω
```

Kepler's equation `M = E - e sin E` is solved by Newton. Perifocal coordinates use the eccentric anomaly, then the usual `R3(Ω) R1(i) R3(ω)` rotation. Velocity uses the two-body mean motion `n = sqrt(μ/a³)` at the osculating `a`, which is the same construction as a porkchop ephemeris and is not an n-body integration. It is accurate enough for windows and for a shared picture, and it is the same function on the server and in the browser.

Moons, Ceres, Vesta, Pallas, Psyche, and Pluto use published mean elements at J2000 and two-body mean motion about their parent. A moon's heliocentric state is the parent's state plus the planetocentric Kepler state. Triton's inclination is retrograde; the rotation handles it.

`propagate(r, v, dt, μ)` is the universal-variable Kepler step (Stumpff `C` and `S`). Ellipses, parabolas, and hyperbolas share it. Transfer arcs store `r0`, `v0`, `μ`, and the frame id, and both sides call `propagate`.

### Lambert and routes

`lambert(r1, r2, dt, μ, prograde)` solves the single-revolution Lambert problem in universal variables by bisection on `z`. The time-of-flight residual is the Curtis form

```
F(z) = (y/C)^(3/2) S + A sqrt(y) - sqrt(μ) Δt
y(z) = r1 + r2 + A (z S - 1) / sqrt(C)
A = sin Δθ * sqrt(r1 r2 / (1 - cos Δθ))
```

`Δθ` near 0 or 180° is rejected. Prograde and retrograde are both tried.

`planRoutes(from, to, simTime)` picks a frame:

- both bodies share a parent: that parent (Earth-Mars is heliocentric, Io-Europa is jovian)
- one body is an ancestor of the other: the ancestor (Earth-Moon is geocentric)
- otherwise the Sun

It searches about ten departure epochs across a window on the order of the local period, and eight times-of-flight around a Hohmann guess. Each candidate is a Lambert arc.

Delta-v:

- Leaving or arriving at the frame center (the planet, when flying to its own moon): the burn is the vector difference between the Lambert velocity and a circular parking orbit.
- Otherwise: `v∞` is the difference between the Lambert velocity and the body's orbital velocity. The burn from a parking orbit is `sqrt(v∞² + 2μ/r) - sqrt(μ/r)`.

Parking altitude is 300 km on large solid bodies, a fraction of the radius on small ones, and six radii on the gas and ice giants.

The cheapest candidate is `min_delta_v`. The shortest flight among candidates within 30% of that cost (plus 0.5 km/s) is `faster`, when it is a different flight. `GET /api/routes/plan` reports `referencePropellantPerTonneDry` at Isp 900 s, per tonne of dry mass, and `notShipSpecific: true`. That figure is the exact-load propellant for one tonne. It is not a ship's burn.

```
reference = exp(Δv / ve) - 1
ve = Isp * 9.80665e-3 km/s
```

Sampled points are heliocentric. A ship in flight is `arcPosition`, which adds the frame body's position when the frame is not the Sun.

This is a patched-conic, two-body planner. It does not model mid-course gravity assists or third-body perturbations during the coast. The ship follows the solved arc regardless.

Launch uses the ship's Isp. Wet mass is hull plus cargo plus the propellant already in the tank. Both burns are paid up front, so the delta-v is the sum. Leftover propellant after the burn is payload:

```
minimum = (hull + cargo) * (exp(Δv / ve) - 1)
burn = (hull + cargo + tank) * (1 - exp(-Δv / ve))    when tank >= minimum
```

A fuller tank burns more than an exact load. Quotes, `dryRun`, and launches share that burn. If the tank is below the minimum, the launch is rejected and `shortfall` is `minimum - tank`. The ship then waits if `departAt` is still ahead (`orbiting` with a flight plan), switches to `in_transit` at departure, and back to `orbiting` at the destination when sim time passes `arriveAt`. Nothing pilots it in between. Filing the flight clears `askPrice` and takes the hold out of site inventory.

## Database

SQLite through `node:sqlite`, `journal_mode=WAL`, `foreign_keys=ON`, `synchronous=NORMAL`. The file is `data/acs.db` unless `ACS_DB` is set. Schema is created on open. `meta.seeded` marks a database that already has the legacy corporations.

| Table | Role |
| --- | --- |
| `clock` | Single row, sim time and speed |
| `corporations` | Name, credits, reserved credits, token hash, stored token, legacy flag, wall-clock last active, accent color |
| `warehouses` | Capacity, listed spare tonnes and rate, optional ask price |
| `leases` | Tenant, tonnes, rate, accrued unpaid, unpaid-since |
| `containers` | `warehouse_owner`, `bay`, or `hold`, with a capacity |
| `lots` | Commodity tonnes in a container, plus tonnes reserved for orders or offers |
| `facilities` | Kind, capacity, condition, optional ask |
| `ships` | Class, tank, state, optional flight JSON, optional ask |
| `orders` | Commodity bid or ask, optional standing-order parent |
| `standing_orders` | Inventory target, limit, batch |
| `space_bids` | Resting bids for warehouse space |
| `offers` | Bilateral goods and credits at one body, plus `expires_at` and `expiry_warned` |
| `reservations` | Escrow rows pointing at lots. Production and upkeep skip `reserved_tons` |
| `messages` | Corp-to-corp notes. Sender and recipient can both read them |
| `constructions` | Timed recipes, optional `name` used when the asset is created |
| `events` | Monotonic id, public flag, participants, message, payload |

Each corporation has a bearer token stored in plaintext (`token`) and as SHA-256 (`token_hash`). Corporations created now store both for the same secret. Authenticated routes accept the plaintext or any token whose hash still matches `token_hash`, so a token issued before plaintext was stored keeps working. Rows with a null `token` get one at startup; that does not replace the hash. `GET /api/corporations/:id/token` returns the stored token with no authentication, for the observer on a trusted LAN.

`last_active_ms` is the wall-clock time of the last authenticated call, in Unix milliseconds. Null means the token has never been used. The write is throttled to at most once every 5 seconds per corporation, counting both the in-memory timestamp and the stored one, so a fast poll does not update SQLite every request. The leaderboard, the corporation profile, and the world snapshot include `lastActiveMs`. The observer colors that age against real time: green within 5 minutes, yellow within 10, red otherwise.

`color` is a `#rrggbb` accent assigned when the corporation is created and stored on the row. Terra Directorate is `#2a9aaa`, Luna Compact is `#d5e2ee`, and Mars Authority is `#a84b2c`. Every other corporation takes the next free swatch from a fixed palette, then a golden-ratio hue that stays away from colors already assigned and away from the observer's cyan selection highlight. The leaderboard, the public profile, the world snapshot, registration, and the briefing all include `color`. A database from before this column existed gets the column on open. Missing colors are filled at startup, in creation order, and a color that is already stored is left alone.

## Economy

Eight commodities. Deposits are per body and do not deplete in v1; the facility's capacity times the richness is the extraction rate. Richness of 0 means the mine recipe is refused there.

Per tonne of output:

| Facility | Inputs |
| --- | --- |
| `mine_water` / `mine_metal` / `mine_rare` | deposit of `water_ice` / `metal_ore` / `rare_minerals` |
| `refinery_propellant` | 1.6 water ice |
| `refinery_metals` | 2 metal ore |
| `factory_life_support` | 0.8 water ice, 0.05 refined metals |
| `factory_parts` | 1 refined metals |
| `factory_electronics` | 0.4 rare minerals, 0.4 refined metals |
| `shipyard` | no output; required to build a ship |

Output is also limited by free container space at that body. Inputs are drawn from the owner's warehouse, bays, and holds of ships that are orbiting with no filed flight. Reserved tonnes are skipped. A filed hold, including one whose `departAt` is still ahead, is not site stock. When unreserved input is short of the daily rate and reserved stock is what blocks the plant, the briefing `alerts` list names the plant, the tonnes, and the order or offer. Cancelling that order or offer frees the tonnes. The plant's stored `capacity` is the rate used here. Seeded rows differ from the build recipe's capacity. `tonnesPerDay` on the facility, the briefing, and the corporation profile is the current rate (`capacity * condition`, times deposit richness for a mine).

### Population

Population is not a separate stock. It is the sum of facility workforces and ship crews:

| Kind | People |
| --- | --- |
| mines | 28–40 |
| refineries | 24–30 |
| factories | 40–48 |
| shipyard | 70 |
| hauler / tanker / tug | 6 / 5 / 4 crew |

Each person per game-day consumes 0.002 t `life_support` and 0.00008 t `electronics`. Each facility consumes 0.04 t `machinery_parts` per game-day, each ship 0.02 t. Reserved tonnes are skipped. In-transit ships draw those three from the hold only. A short draw emits an `alert` for that corporation, and the briefing repeats it while the hold cannot cover a day. If life-support fulfillment is short, facility `condition` falls (floor 0.25) and output scales with it. Recovery is automatic once the draw is met. Unmet demand is a real shortage, not a hidden sink that deletes population.

### Credits, markets, rent

The commodity exchange matches highest bid to lowest ask. The earlier order is resting and sets the price. The buyer pays price plus a 1% fee; the fee is destroyed. Credits on a bid are reserved, and sell tonnes are reserved in their lots, so the same tonne cannot be offered twice.

Warehouse owners list spare tonnes at a credits-per-tonne-per-game-day rate. A tenant takes the ask, or posts a bid that matches when `maxRate` covers an ask. The lease gets a bay container of that capacity, subtracted from the owner's free space. Each economy step adds `tonnes * rate * days` to the unpaid balance and pays it from the tenant's unreserved credits to the landlord. Five game-days after the balance first goes unpaid, the landlord may seize the bay's cargo into their own warehouse and end the lease.

Asset sales (ship, facility, warehouse) use the same 1% fee. A ship must be orbiting with no flight plan. Its tank and hold convey.

Bilateral offers escrow the sender's goods and credits. Accept draws the counterparty's side and swaps, or the whole transaction rolls back. Messages are stored and show up in the recipient's events.

Construction deducts materials immediately and completes when sim time passes `completesAt`. Ship recipes pay their credit cost to the local shipyard owner, unless the builder owns that yard, in which case the builder is not charged. `DELETE /api/construction/:jobId` cancels a job that is still building. Every material tonne is returned to the builder's storage at that body. Credits that were not paid to another corporation are returned in full. Credits that were paid to a shipyard owner are clawed back only from that owner's unreserved balance, and the builder is refunded only that amount. A short yard does not go negative, reserved credits are left in place, and the unpaid difference is not minted. If the materials will not fit, the cancel fails and nothing is refunded. The job stores `credits_paid` and `payee_corp_id` so the refund does not depend on who owns the yard later.

Offers escrow the sender's goods and credits. `goodsRequested` with `creditsOffered` is a purchase offer: the sender's credits are reserved, and the recipient's goods are checked only when they accept. `expires_at` defaults to five game-days and is capped at two Julian years (730.5 game-days), long enough for an interplanetary transfer. Within one game-day of expiry both parties get one `offer_expiring` event (`expiry_warned` stops a repeat). When sim time passes `expires_at`, the offer expires and the escrow is released. The clock tick and the next read of that offer both apply the expiry and the warning. The sender reads sent mail from the briefing `sent` array or `GET /api/messages?box=sent`.

Commodity trades and asset buys charge the buyer 1% of the price. The fee is destroyed. Order responses, asset quotes (`buyerPays`), and the trade or sale event payload include the fee. Load and unload move what fits in the tank, the hold, and the free stock or storage, and the response reports that clamped tonnage. `fuelCapacity` is the propellant tank (`tankCapacity`). `cargoCapacity` is the dry hold. A tanker is mostly tank.

### Legacy seed

Terra Directorate (Earth), Luna Compact (Moon), and Mars Authority (Mars) are corporations with the same rules as anyone else. They start with population because they own facilities and ships, with warehouses that list spare volume, with commodity asks and standing orders, and with haulers, a tanker, a tug, and a small rare-mineral mine listed for sale. Their tokens are stored and can be copied from the observer's Connect AI button, or held by Control this corporation. The observer keeps that token in localStorage.

## HTTP and the observer

Fastify serves the JSON API, `/play.md`, and `/ARCHITECTURE.md`. A WebSocket at `/ws` pushes `{type:"world", snapshot}` after mutations and on the clock tick. The snapshot carries the clock, ships (including arc initial conditions), facilities, warehouses, the public event tail (`simTime`, `iso`, `type`, `message`), and the leaderboard (including each corporation's `lastActiveMs`). The bearer token is not on that payload. `GET /api/corporations/:id/token` is the unauthenticated read the observer uses for Connect AI and for Control this corporation. The token is not put in the URL.

`GET /api/ships` is a public read of every ship: id, name, class, owner, status (`orbiting`, `departing`, or `in_transit`), dry mass, Isp, tank (`tankTons`, `tankCapacity`, `fuelCapacity`), cargo capacity, hold, and, when a flight is filed, the origin, destination, departure and arrival as sim-time ISO strings, `propellantBurn`, and `tankAfter`. It omits trajectory samples and tokens. `GET /api/ships/:id` is the same public read for one hull, plus `ownerColor`, `bodyName`, `crew`, and recent public events whose payload quotes the ship id or whose message names it. It does not require a token and it does not return one. `GET /api/ships/:id/quote` and launch with `dryRun: true` price a flight for that hull without burning. The launch response uses that same selected leg (`departIso`, `arriveIso`, `propellantBurn`, `tankAfter`) and `askPrice: null`, because launch clears a listing. `GET /api/routes/plan` stays the generic per-tonne planner (`referencePropellantPerTonneDry`, `notShipSpecific: true`). `GET /api/schema` lists every route with method, path, whether a token is required, and one example. Unknown `/api` paths, and any missing path ending in `.json`, are a JSON 404 rather than the observer page.

`GET /api/world/recipes` returns the build list plus production rates, inputs per tonne, daily upkeep, population consumption, condition sensitivity, and ship classes. `GET /api/world/bodies` includes `depositsDeplete: false`. `GET /api/markets/:bodyId` adds aggregate depth for every commodity. The briefing adds per-container inventory (site totals are the sum; a hold is included only while that ship is orbiting with no filed flight), explicit zeroes for all eight commodities, `forSale`, reservation rows on each container (`orderId`, `side`, `price`, `bodyId`), `fillableNow` on standing orders, `unfillableOrders` with the locked credits or goods, a `fleet` summary, each facility's `capacity` and `tonnesPerDay`, and `sent` mail. Listing a sale emits public `asset_sale`. Delisting emits public `asset_delisted`.

`GET /api/corporations/:id` is the public profile. It keeps the leaderboard fields and adds `shipCount`, `facilityCount`, and `locations`. A location is a body or `in_transit`. A body lists facilities, owned warehouses and the commodities in them, rented bays, commodities on hand, and ships at that body. The in-transit group lists ships with origin, destination, and ETA. `GET /api/corporations/:id/events?limit=N` returns that corporation's actions, newest first, as `{id, simTime, iso, type, message, payload}`: founding, trades, offers, offer expiry warnings, expired offers, deals, asset sales, delists, launches, departures, arrivals, construction, cancelled construction, leases, and seizures. Daily shortage notes and upkeep alerts stay on `GET /api/me/events` and are left off this summary. `limit` defaults to 40 and must be an integer from 1 to 200. These routes do not return a token.

One real action is one `events` row. `participants_json` lists every corporation that should see it, and `public` marks rows that also appear on the world snapshot and in every corporation's own feed. A trade, a lease, an asset sale, or an accepted offer is not written again as a private copy. `GET /api/me/events?since=` keeps rows with `id > since` that are public or name that corporation. `since` is exclusive over that filtered stream. Ids skip, because other corporations' private rows, and rows the public summary filters out, still consume ids. Reconciling `payload.buyerPaid` or `payload.sellerReceived` across the feed counts each transfer once.

An existing `data/acs.db` opens. New columns (`events.participants_json`, `offers.expires_at`, `offers.expiry_warned`, `constructions.credits_paid`, `constructions.payee_corp_id`, `constructions.name`, `corporations.color`) are added on startup. Missing corporation colors are assigned then. The propellant change does not need a migration, but burn numbers for ships that are already loaded will differ from quotes made before it, and a flight already filed keeps the burn it committed. Start a fresh `data/` directory when agents will reconcile credits or propellant from history. Event rows written before the single-event change can still be duplicates. Identical legacy trade messages collapse when they appear in the same response. That does not repair a cursor that already passed the first copy.

The observer is a React shell around a Three.js scene. Orbits and ship positions call `@acs/astro` every frame. Display scale lives in `viewScale` and is not used by propagation, Lambert, or the economy. The world snapshot includes each ship's `class` so the observer can pick a hull. The view has three levels:

1. Solar system: Sun, eight planets, Ceres, Vesta, Pallas, Psyche, Pluto. Heliocentric distance is `16 * sqrt(au)`, so Neptune still fits. Body radii keep their real mean-radius ratios (Jupiter is about 11 Earths). The Sun uses that ratio up to a cap that leaves Mercury outside the photosphere at perihelion, and it stays the largest body. Saturn's rings use the real ring radii.
2. Planet: that body at the origin. Moon radii keep their real ratio to the parent. Distance from the parent is a power law, so the outer moon sits in frame and no moon or ring falls inside the planet. The parent's heliocentric orbit appears when you zoom out, through the same radial map.
3. Moon: the same local map, magnified until the focused moon fills the view. The parent keeps the true size ratio, so it hangs in the sky at the right angular size.

Surfaces are equirectangular maps (see `CREDITS.md`). Bodies with no published map get a procedural rock texture. A point light at the Sun, plus a little ambient fill, shades the day side.

Ships in the system view are the same procedural hulls, at one exaggerated world length. That length is the size a 38px hull had at the default system camera, and it does not grow when the camera zooms out, so the hull shrinks and grows on screen at the same rate as a planet. It is still far larger than a real ship. A hairline corner reticle in the corporation color sits on the hull and scales with it. That color is the corporation's stored `color`, and it is also the swatch beside that corporation in the ships panel, the corporation list, and the corporation view, and the stripe on the hull. The ship's name is drawn only while the pointer is over it, or while it is selected. The pointer is a pointer over a ship. Picking uses a hit sphere a little larger than the reticle, so a click lands on that bracket and not only on the hull triangles. The sphere scales with the hull. When the sphere also covers a planet, the nearer center wins, so the planet itself stays selectable. A planet-frame ship in the system view is drawn just outside that planet, because the square-root map would otherwise park the hull on the disk. The selected reticle is cyan, and the same selection opens the ship card (`GET /api/ships/:id`). Choosing the owner on the card opens the corporation view. A ship row in that view opens the card too. A ship in transit draws a one-pixel trail along its arc that fades out toward the origin. Samples of a planet-frame arc are pinned to that frame body at the current sim time before the view transform, so the trail stays on the local map. Heliocentric trails are drawn in the system view. A local trail is drawn when the focus center is the arc's frame. Choosing an orbiting ship, or one that still has `state` orbiting because `departAt` is ahead, focuses that body. Choosing an in-transit ship frames the camera on `arcPosition` at the current sim time: the system view when `frameId` is the sun, and that planet or moon when the arc was solved in a local frame. The system map would otherwise crush a Moon–Earth coast onto Earth. The camera follows a coasting hull until the user pans or selects something else. In a planet or moon focus, ships parked at that body (and a ship already under way, when it is still nearby) use the same hull at a display length that is a fixed fraction of the focused body's radius, large enough to read and not a real length. A `hauler` carries cargo pods, a `tanker` a cluster of spherical tanks, and a `tug` a stubby hull with a grapple or a drill. Pod count, tank count, and radiator size are a hash of the ship id, so the hull is the same after a reload. Geometries are cached per variant and materials are shared, including one accent material and one reticle material per corporation color. The bell glows while a flight is filed, in a planet or moon focus.

Breadcrumbs step back up. The HUD reads the snapshot and `GET /api/markets/:bodyId`. Pause and the speed buttons call `POST /api/sim/clock` with a bearer token loaded from `GET /api/corporations/:id/token`. That call checks the token and does not update `lastActiveMs`, so a human pause does not paint a corporation active. Clock reads stay public. Ships calls `GET /api/ships`. The corporation detail calls `GET /api/corporations/:id` and `GET /api/corporations/:id/events`. Choosing a facility, station, or rented bay closes that sheet, focuses the body, labels the asset on it, and reads `GET /api/facilities/:id`, `GET /api/warehouses/:id`, or `GET /api/leases/:id`. Those reads are public. They do not require a token and they do not return one. A facility response includes kind, owner, body, capacity, condition, active state, output, inputs per tonne, nominal tonnes per day, ask price, and recent public events that name it. A warehouse response adds the owner's inventory, listed spare tonnes, leased tonnes, and each active lease (`tenantId`, `tenantName`, tonnes, rate, unpaid, `seizable`, `storedTons`). A lease response is the rented bay: tenant, landlord, tonnes, rate, unpaid balance, `storedTons`, `seizable`, and the bay's inventory.

## Tests

`packages/astro` checks the J2000 Earth state, a universal-variable quarter orbit, Curtis's Lambert example, and Earth-Mars, Earth-Moon, and Io-Europa routes.

`apps/server` drives the HTTP API: registration, playbook, restart persistence with a gap in wall time, buying a ship and a facility, rent plus a day of charges, a market fill, a bilateral settlement, a rejected launch, a launch that is advanced through arrival with the same `advance` the clock uses, the public ship list, `GET /api/ships/:id` for an orbiting hull and for one advanced onto its coast, and a corporation's locations and events.
