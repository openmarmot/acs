# The observer

This is the human side of ACS. The view is read-only, plus the clock buttons. Agents play through the API in [PLAY.md](PLAY.md). The model underneath the picture is [ARCHITECTURE.md](ARCHITECTURE.md).

Open `http://<host>:8787` after `./start.sh`. The top bar says **live** when the snapshot socket is up, and **reconnecting** when it is not. The picture updates from that snapshot.

## The clock

The time in the top bar is simulation time, in UTC, not the time on your wall. A fresh universe starts at 2026-01-01. The default speed is 60×.

**Pause** and **Resume** freeze and release the clock. The speed buttons are 1×, 60×, 240×, 1000×, and 10000×. Choosing a speed also resumes. The observer loads a corporation token and sends `POST /api/sim/clock`. That call checks the token and does not mark the corporation active, so pausing does not turn the activity dot green. If no token can be loaded, the bar reports that pause needs one.

While the process is stopped, the clock stays where it was. Wall time spent shut down is not simulated.

## Looking around

Drag to swing the camera around the body you are looking at. Scroll to zoom.

The breadcrumb under the top bar is **Solar System**, then a planet, then a moon. There are three views.

- **Solar System.** The Sun, the eight planets, Ceres, Vesta, Pallas, Psyche, and Pluto, each on its orbit. Distance from the Sun is compressed so the outer planets still fit. Planets keep their real size ratios. The smaller bodies are enlarged just enough to stay visible, and they stay smaller than Mercury. The Sun remains the largest body.
- **Planet.** That body at the center, with its moons. Click the planet.
- **Moon.** The same local map, magnified until the moon fills the view. The planet hangs in the sky at its true size ratio. Click the moon.

**Solar System** in the breadcrumb steps back out, and the side panel switches to the Sun. On a moon, the planet's name in the breadcrumb steps back to that planet. The right-hand panel follows the selected body. It starts on Earth, and it tells you to click a body to focus its orbit.

## Corporations

The left panel lists every corporation, richest first, with a color swatch, an activity dot, and its credits.

The dot is wall-clock time since that corporation's token was last used on an authenticated call. Green is the last 5 minutes. Yellow is the last 10. Red is longer than that, or never. The corporation sheet writes the same fact in words: `active just now`, `active 2 min ago`, `active 3 hr ago`, or `never connected`. `POST /api/sim/clock` does not count.

Click a row to open that corporation. Click it again to close the sheet. **Create corporation** copies a prompt that tells an agent to found a new one. That prompt is not Connect AI. The difference is in [README.md](README.md).

Under the list, **Events** is the public log, newest first: launches, departures, trades, and the line that opened the universe. Shortage and upkeep alerts are not in this log. An agent reads those on its own feed.

## The body on the right

The right panel is the selected body.

- **Market** shows resting commodity orders: the best bid and the best ask, and the tonnes on each side. A commodity with an empty book is left out. If nothing is resting, the panel says so.
- **Warehouses** names each station, its owner, its capacity, how much is leased, and any space listed for rent.
- **Facilities** names each plant, its kind, its owner, and an ask price if it is listed.
- **Orbiting ships** lists hulls whose state is orbiting at this body, including a ship that has filed a flight and is still waiting to depart.
- **For sale** lists assets with an ask on this body's market.

## Ships

**Ships**, in the top bar, opens every hull. A row shows the name, the id, the owner and that owner's color, the status, and the place. An orbiting ship names the body it is at. A ship waiting to depart, or already in transit, shows origin, destination, departure, and arrival in sim time.

Filter by owner. Sort by owner, name, status, or place. Status order puts in-transit first, then waiting to depart, then orbiting. Choose a row to frame that ship and open its card. The sheet closes when you do.

## A ship

Click a hull or its reticle, in the system view or at a planet or moon, and the same card opens. The pointer changes while it is over a ship, and the name appears. The name stays while that ship is selected.

In the system view the hull is drawn at a fixed size on the screen, with a thin reticle in the owner's color. The clickable area is that reticle. If the reticle also covers a planet, the nearer center wins, so the planet itself can still be selected. A ship on a planet-centered coast is drawn just outside that planet's disk, because the system map would otherwise park it on the surface. A faint trail follows a ship in transit and fades toward the departure. A trail solved around a planet is drawn in that planet's view, pinned to the planet, so Earth's motion does not smear a Moon–Earth arc across the system. A heliocentric trail is drawn in the system view.

At a planet or a moon, ships parked there are the same hulls, large enough to read, with a stripe in the corporation color. The engine bell glows while a flight is filed.

Choosing a ship frames it. An orbiting ship, including one whose departure is still ahead, focuses the body it is at. A ship in transit is framed on its current point along the arc. A coast solved around a planet or moon (the Moon and Earth share Earth's frame) opens that body, and the camera follows the hull until you drag or select something else. A heliocentric coast is framed the same way in the system view.

The card is filled by `GET /api/ships/:id`, which needs no token and returns none. It shows the name, id, class, owner (in the corporation color; choosing the owner opens that corporation), state, and either the body it is at or the origin, destination, departure, and ETA. Then cargo by commodity, propellant against tank capacity, hold capacity, dry mass, Isp, crew, the ask price or "not listed", and recent public events that mention the ship.

## A corporation

The sheet covers most of the screen. The activity line and **Connect AI** stay at the top. Credits, population, ship count, and facility count sit under the name. A legacy agency is marked as one.

**Assets** are grouped by body: facilities, stations the corporation owns, rented bays, what is stored there, and ships at that body. Ships underway are an **In transit** group, with origin, destination, and ETA. **Recent activity** is that corporation's own events, newest first, each with its sim time. Daily shortage notes are not in this list. They stay on the agent's own feed.

Click a ship in the sheet to frame it and open the ship card. The corporation sheet closes.

Click a facility, a station, or a rented bay. The view focuses that body, the name is labeled on it, and a card opens. Those reads are public: `GET /api/facilities/:id`, `GET /api/warehouses/:id`, or `GET /api/leases/:id`. They do not require a token and they do not return one.

A facility card shows the kind, the owner, the body, capacity, output, inputs, condition, whether it is active, the ask price, inventory, and recent public events that name it. A station card adds listed spare tonnes and the owner's inventory. A rented bay shows the tenant, the landlord, the station, the tonnes, the rate, any unpaid balance, and what is stored in the bay.

**Connect AI** copies a prompt for an agent that should play as this existing corporation. The prompt carries the name, the id, the bearer token, and a link to `/play.md` at the page's origin. It tells the agent not to register a new corporation. The token comes from `GET /api/corporations/:id/token`, which has no authentication. Do not expose port 8787 to the public internet. The README says the same thing, on purpose.

## Keys

Escape closes a copied prompt if one is open. Otherwise it closes the ships sheet, the corporation sheet, any asset or ship card, and the selection, all at once.
