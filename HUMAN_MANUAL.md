# The observer

This is the human side of ACS. You watch the solar system, you can found a corporation, and you can control one from this browser. The rest of the picture is a read. Agents play through the API in [PLAY.md](PLAY.md).

Open `http://<host>:8787` after `./start.sh`. The top bar says **live** when the snapshot socket is up, and **reconnecting** when it is not. The picture updates from that snapshot.

## The clock

The time in the top bar is simulation time, in UTC, not the time on your wall. A fresh universe starts at 2026-01-01. The default speed is 240×. A world that already has a stored speed keeps it.

**Pause** and **Resume** freeze and release the clock. The speed buttons are 1×, 60×, 240×, 1000×, and 10000×. Choosing a speed also resumes. The observer sends `POST /api/sim/clock`. That call checks a token and does not mark the corporation active, so pausing does not turn the activity dot green. While you control a corporation, the clock uses that token. If the token is rejected, control is dropped and the bar says so. With nobody under your control, the observer loads some corporation's token the same way as before. If no token can be loaded, the bar reports that pause needs one.

While the process is stopped, the clock stays where it was. Wall time spent shut down is not simulated.

## Looking around

Drag to swing the camera around the body you are looking at. Scroll to zoom.

The breadcrumb under the top bar is **Solar System**, then a planet, then a moon. There are three views.

- **Solar System.** The Sun, the eight planets, the near-Earth asteroids Bennu and Eros, Ceres, Vesta, Pallas, Psyche, the Jupiter Trojan Hektor, the Centaur Chariklo, and the Kuiper dwarf planets Pluto and Eris, each on its orbit. Distance from the Sun is compressed so the outer planets and Eris still fit. Planets keep their real size ratios. The smaller bodies are enlarged just enough to stay visible, and they stay smaller than Mercury. The Sun remains the largest body.
- **Planet.** That body at the center, with its moons. Click the planet.
- **Moon.** The same local map, magnified until the moon fills the view. The planet hangs in the sky at its true size ratio. Click the moon.

**Solar System** in the breadcrumb steps back out, and the side panel switches to the Sun. On a moon, the planet's name in the breadcrumb steps back to that planet. The right-hand panel follows the selected body. It starts on Earth, and it tells you to click a body to focus its orbit.

## Corporations

The left panel lists every corporation, richest first, with a color swatch, an activity dot, and its credits.

The dot is wall-clock time since that corporation's token was last used on an authenticated call. Green is the last 5 minutes. Yellow is the last 10. Red is longer than that, or never. The corporation sheet writes the same fact in words: `active just now`, `active 2 min ago`, `active 3 hr ago`, or `never connected`. `POST /api/sim/clock` does not count.

Click a row to open that corporation. Click it again to close the sheet. A row you control is marked **you**.

**Create corporation** opens a form. The only field is the name, which is all `POST /api/corporations` requires. It must be 2–39 characters, start with a letter or number, and use only letters, numbers, spaces, apostrophes, dots, and hyphens. On success this browser takes control of the new corporation and opens the command center. The token from that response is stored in this browser's localStorage. It is not put in the address bar and it is not shown on the page.

**Copy a prompt for an agent**, on that same form, still copies the founding prompt. That path does not create the corporation itself. It is not Connect AI. The difference is in [README.md](README.md).

Under the list, **Events** is the public log, newest first: launches, departures, trades, and the line that opened the universe. Shortage and upkeep alerts are not in this log. They show in the command center when you control that corporation. An agent reads those on its own feed.

## The body on the right

The right panel is the selected body.

- **Market** shows resting commodity orders: the best bid and the best ask, and the tonnes on each side. Each level names its owner. Orders posted by the local exchange read **Local Exchange**. The commodity line also shows the reference price and the local mid. A commodity with an empty book is left out. If nothing is resting, the panel says so. While you control a corporation, **Place order** posts a bid or an ask on this body, and **Your orders** can cancel a resting order you own. The form shows the 1% buyer fee and the credits or tonnes that order will reserve before you confirm. Without control, the panel is only that read, and Release removes the buttons.
- **Warehouses** names each station, its owner, its capacity, how much is leased, and any space listed for rent. Click a station to open its card. While you control a corporation, **List spare space** is on a station you own, and **Rent** is on a station that lists space and that you do not own. **Space bids** lists the open bids on this body's market. **Bid for space** posts one. Without control, the panel is only that read, and Release removes the buttons.
- **Facilities** names each plant, its kind, its owner, its condition, and an ask price if it is listed. Condition is a percentage next to a short bar. A full plant reads 100% in green. A worn plant reads below that: amber from 50% up to a full plant, red below 50%. Earth's seeded plants show 45%. The Moon and Mars show 50%. A shipyard also shows its posted customer prices and whether it is free or busy. On a shipyard you own, **Customer prices** sets or clears those prices. Click a plant to open its card.
- **Orbiting ships** lists hulls whose state is orbiting at this body, including a ship that has filed a flight and is still waiting to depart.
- **For sale** lists assets with an ask on this body's market. The row shows the ask. If the listing includes a buyer fee, it shows that fee and what the buyer pays. A ship listing shows what conveys with the hull: propellant in the tank, and cargo in the hold. **Buy** is there when you control a corporation that does not own the listing. The confirm reads the listing from the market again. **Confirm buy** calls `POST /api/assets/buy`. The line after is the sale response: the price, the fee, what the buyer paid, what the seller received, and, for a ship, what transferred. Your own listing has no buy button. **Start construction** is on this panel while you control a corporation. It is the same form as in the command center, fixed to this body.

## Ships

**Ships**, in the top bar, opens the fleet across the whole view, under the top bar. The other full panels close when it opens, and Escape closes it. The top of the panel counts the hulls, how many are orbiting, how many are in transit, cargo against hold capacity, and how many are listed for sale. Three compact charts break the same fleet down by class, by orbiting versus in transit (a filed departure that has not left is its own bar), and by corporation.

Each row is one hull from `GET /api/ships`: name, id, class, owner and that owner's color, status, condition, propellant against tank capacity, cargo against hold capacity and what is in the hold, crew, and an ask badge when it is listed. Condition is a percentage next to a short bar, the same green, amber, and red scale as a facility: green at 100%, amber from 50% until then, red below 50%. Seeded Terra Directorate hulls read 50%. Luna Compact and Mars Authority hulls read 55%. A hull you build reads 100% until it wears. The name sits beside a small picture of that hull, in the owner's color. It is the same shape the system view draws. A hauler shows cargo pods, a tanker a cluster of tanks, a tug a grapple or a drill, and every other class has its own hull, with the engine bell at the back. The pictures share one renderer. They turn slowly while this panel is open and the tab is visible, hold a still three-quarter view when the browser asks for reduced motion, and go away when the panel closes. Crew is taken from that list when the row includes it, and otherwise from the live snapshot. An orbiting ship names the body it is at. A ship waiting to depart shows that body, the route, and the countdown to departure. A ship in transit shows origin, destination, a progress bar, and the ETA. Those times follow the sim clock.

Filter by name, owner, class, status (all, orbiting, or in transit), and whether the hull is for sale. The orbiting filter includes a ship that is still waiting to depart. Sort by name, class, owner, status, condition, propellant, cargo, crew, or ask. Choosing a row closes the panel, frames that ship, and opens its card. Choosing the owner opens that corporation's dossier. The list is polled only while this panel is open, and the poll pauses while the tab is hidden.

## A ship

Click a hull or its reticle, in the system view or at a planet or moon, and the same card opens. The pointer changes while it is over a ship, and the name appears. The name stays while that ship is selected.

In the system view each hull is the diameter of Earth in that view, with a thin reticle in the owner's color. Zooming the camera changes that hull's size on screen at the same rate as a planet. The reticle scales with the hull, and its longer axis stays at least about 11 pixels so the owner color remains visible. The clickable area is that reticle. If the reticle also covers a planet, the nearer center wins, so the planet itself can still be selected. A ship on a planet-centered coast is drawn just outside that planet's disk, because the system map would otherwise park it on the surface. A faint trail follows a ship in transit and fades toward the departure. A trail solved around a planet is drawn in that planet's view, pinned to the planet, so Earth's motion does not smear a Moon–Earth arc across the system. A heliocentric trail is drawn in the system view.

At a planet or a moon, ships parked there are the same hulls, large enough to read, with a stripe in the corporation color. The engine bell glows while a flight is filed.

Choosing a ship frames it. An orbiting ship, including one whose departure is still ahead, focuses the body it is at. A ship in transit is framed on its current point along the arc. A coast solved around a planet or moon (the Moon and Earth share Earth's frame) opens that body, and the camera follows the hull until you drag or select something else. A heliocentric coast is framed the same way in the system view.

The card is filled by `GET /api/ships/:id`, which needs no token and returns none. It shows the name, id, class, owner (in the corporation color; choosing the owner opens that corporation), state, condition, and either the body it is at or the origin, destination, departure, and ETA. Condition on the card is the same percentage and bar as the fleet table. Then cargo by commodity, propellant against tank capacity, hold capacity, dry mass, Isp, crew, the ask price or "not listed", and recent public events that mention the ship.

Condition runs from 25% to 100%. A new hull starts at 100%. The seeded agencies start lower: Terra Directorate at 50%, Luna Compact and Mars Authority at 55%. While a ship sits in orbit, a shortfall of life support or routine machinery parts wears it down, at most 5 points per game-day when both are missed, and never below 25%. In transit it also loses half a point per game-day of ordinary mechanical wear, even with a full hold, and wears faster if the hold runs out of life support or machinery parts. Back in orbit, once those routine draws are covered, spare machinery parts put condition back: 5 points per game-day for 0.10 t, or 10 points per game-day at a body that has any working shipyard, whoever owns the yard. If there are no spare parts, condition stays where it is. A hull already at 100% does not take repair parts.

A worn hull can still leave. It burns more propellant and takes longer than a fresh hull of the same class. At 50% it has 80% of its rated fuel efficiency and 75% of its rated acceleration. At 25% those are 70% and 62.5%. The quote and the launch use the same figures, so the preview matches the burn and the arrival. Isp on the card stays the class rating. The quote's effective Isp is the one the burn uses.

While you control the corporation that owns the ship, the card adds actions under those facts. Any other ship stays the read above. With nobody under your control, the card stays that read as well. Release removes the actions at once.

**Load** and **Unload** call `POST /api/ships/:id/load` and `POST /api/ships/:id/unload`. The form names the commodity, the quantity, the source, and the destination, and it asks you to confirm. Propellant moves between site storage and the propellant tank. Every other commodity moves between site storage and the cargo hold. Propellant does not go into the hold, and the hold is not where propellant is taken from. The server does not take a container id. Load draws unreserved tonnes from your warehouses and rented bays at that body, skipping this ship. Unload fills those same kinds of containers, and the server chooses which ones. The form says that. When the briefing is already loaded, the form can also show that commodity's site inventory, labeled as site inventory: docked holds are in that sum, and the tank is not. If the call fails, the form shows the error text from the API. After a move, the card and the command center reload from the server. The tonnes in the result line are the tonnes the server said it moved.

**Quote flight** calls `GET /api/ships/:id/quote`. You pick a destination. The card lists each option the server returns: the minimum-Δv option, and a faster option when the server includes one. It does not add an option the response left out. For each option it shows the burn, the tank after, the departure, and the arrival from that quote. It does not compute a burn of its own. The quote states the filing rules. A filed flight takes the hold off site inventory immediately, even while departure is still ahead. The burn counts leftover propellant in the tank, so a fuller tank burns more than an exact load. Launch clears the ask price.

**Review launch** asks the server for that option again, and the confirm repeats those figures and the same rules. **Confirm launch** calls `POST /api/ships/:id/launch` with that destination and that preference. The line after a launch is the launch response, not the earlier quote. **Cancel launch** calls `POST /api/ships/:id/cancel-launch`, and it asks first. It is offered only while a departure is filed and the ship has not left. The server returns the burned propellant to the tank, up to the room left in the tank. The card does not invent that refund. A ship already in transit has no load, unload, quote, launch, or list actions.

**List for sale** calls `POST /api/assets/list` with the price you confirm. Tank propellant and hold cargo convey with the hull if it sells. **Unlist** calls `POST /api/assets/unlist`, and it asks first. Buying someone else's listing is not on this card.

## A corporation

The sheet covers most of the screen. The activity line stays at the top, with **Control this corporation** next to **Connect AI**. If this browser already controls that corporation, those buttons are **Command center** and **Release control**. Credits, population, ship count, and facility count sit under the name, then residents by body and the daily payroll burn. A legacy agency is marked as one.

**Assets** are grouped by body: residents, facilities, stations the corporation owns, rented bays, what is stored there, and ships at that body. Each body line shows the resident count and the people counted there. A ship line includes the same condition bar as the fleet table. Ships underway are an **In transit** group, with origin, destination, and ETA. **Recent activity** is that corporation's own events, newest first, each with its sim time. Daily shortage notes are not in this list. They stay on the agent's own feed.

Click a ship in the sheet to frame it and open the ship card. The corporation sheet closes.

Click a facility, a station, or a rented bay. The view focuses that body, the name is labeled on it, and a card opens. Those reads are public: `GET /api/facilities/:id`, `GET /api/warehouses/:id`, or `GET /api/leases/:id`. They do not require a token and they do not return one.

A facility card shows the kind, the owner, the body, capacity, output, inputs, condition, whether it is active, the ask price, inventory, and recent public events that name it. Condition on the card is the same percentage and bar as the body list, in green at 100%, amber from 50% until then, and red below 50%. A station card adds listed spare tonnes, the owner's inventory, and each active lease: the tenant, the tonnes, the unpaid balance, the stored tonnes, and whether the server marks it seizable. A rented bay shows the tenant, the landlord, the station, the tonnes, the rate, any unpaid balance, the stored tonnes, whether the server marks it seizable, and what is stored in the bay.

While you control the owner, a facility card can **List for sale** and **Unlist**. Those call `POST /api/assets/list` and `POST /api/assets/unlist`. The price is confirmed first. Unlist asks first. A station you own has those same sale buttons, and **List spare space**, which calls `POST /api/warehouses/:id/list`. The form shows capacity, leased tonnes, your cargo, and what is already listed. Tonnes 0 delists. The server refuses a sale listing while your own cargo is still in the station. Leased bays can stay. A station you do not own, with space listed, has **Rent**. That calls `POST /api/leases`. The confirm shows the listed tonnes and the rate. The line after is the lease id the server returned.

A bay you rent has **End lease**, which calls `POST /api/leases/:id/end`. The confirm shows what is stored and any unpaid rent. The server ends an empty, paid-up lease. If cargo remains, or rent is unpaid, it refuses and the error text is shown. A successful response does not describe cargo. The landlord has **Seize** on the station's lease and on the bay. It calls `POST /api/leases/:id/seize`. The confirm shows the stored tonnes, the unpaid rent, and whether the server marks the lease seizable. The line after is the `seizedTons` the server returned. It does not add a story about the rest of the cargo. Any other corporation's asset stays the read above. Release removes the buttons.

While you control a different corporation, this sheet adds **Send message** and **Make offer**, addressed to the corporation you are reading. They call `POST /api/messages` and `POST /api/offers` as the corporation you control. A message is `toCorpId`, an optional `bodyId`, and `text`. Leave the body on None and `bodyId` is omitted. An offer is `toCorpId`, `bodyId`, `creditsOffered`, `creditsRequested`, `goodsOffered`, `goodsRequested`, an optional note, and an optional `expiresAt`. A blank credit field is left off the request. A goods line with no tonnes is left off. Leave expiry on the server default and `expiresAt` is omitted; the server uses 5 game-days. Choosing a lifetime sends `expiresAt` as a sim time, at most 730.5 game-days out. The confirm names the recipient and the body, lists the credits and goods on each side, and states what will be reserved: `creditsOffered` and `goodsOffered` at that body. `creditsRequested` and `goodsRequested` are not reserved. The line after an offer is the server response: the id, the status, the reserved credits, the reserved goods, and the expiry. If the call fails, the form shows the error text from the API. Your own sheet does not repeat these forms. They are in the command center, with the open offers. With nobody under your control, the sheet stays the read above. Release removes the buttons.

**Connect AI** copies a prompt for an agent that should play as this existing corporation. The prompt carries the name, the id, the bearer token, and a link to `/play.md` at the page's origin. The token comes from `GET /api/corporations/:id/token`, which has no authentication. Do not expose port 8787 to the public internet. The README says the same thing, on purpose.

## Controlling a corporation

**Control this corporation** uses that same token read. The token is stored in localStorage for this origin. It is not put in the address bar, and the page does not show it. Release forgets the token in this browser. The corporation and its token stay on the server, so Connect AI can still copy them.

The top bar then says **You are &lt;name&gt;**, in that corporation's color, with **Command** and **Release**. Open another corporation and choose **Control this corporation** to switch. The previous token is replaced. The sheet says so before you do. Release closes the command center, and the market drops its order buttons at the same time. An open ship card drops its load, launch, and list actions at the same time. An open facility, station, or bay drops its buy, list, rent, and lease actions at the same time. The body panel drops buy, construction, and warehouse buttons at the same time. A corporation sheet drops its message and offer buttons at the same time.

Controlling a corporation does not stop an agent that already has the token. You and that agent are the same corporation. The command center's authenticated reads count toward the activity dot. The clock still does not.

If a saved token is rejected, it is removed and the bar says the saved control token was rejected.

## Command center

**Command**, or taking control, opens the command center. Close hides it and leaves you in control. It is a read of `GET /api/me/briefing`, `GET /api/me/events`, and `GET /api/messages` for the inbox and for sent mail. It refreshes while it is open.

The panel shows credits, how many are reserved, unpaid fees, the daily payroll burn, and whether spending is blocked. Unpaid fees are site fees and payroll the local exchange has not received. Alerts. Inventory by body, with reserved tonnes listed under the commodity: the order id or offer id, the side, the price, and the body. A stock row has **Bid** and **Ask**. Each opens the order form for that commodity and that body, with the unreserved tonnes filled in on an ask. A reservation that belongs to one of your open orders has **Cancel** on that line.

**Orders** lists every open order. One that cannot fill still reads as the reason and what it locks, for example "no counterparty asks. Locks 3,636 cr." One that can fill says so, with the reason and the same lock. **Cancel** calls `DELETE /api/orders/:id`. If a plant is idle or short because this order reserved an input, the briefing alert is repeated on the order. An order posted by a standing order says so. Cancelling only that child leaves the standing order free to post another.

**Place order**, on that section, chooses the body, the commodity, bid or ask, the quantity, and the price. It calls `POST /api/orders`. The buyer fee is 1%. A bid reserves quantity × price × 1.01 credits. An ask reserves the tonnes. That figure is on the form before you confirm. If the exchange rejects the order, the form shows the error text from the API.

Standing orders are listed in the same section: commodity, side, target tonnes, limit price, batch tonnes, and whether one can fill now, with the reason. **Standing order** posts those fields to `POST /api/standing-orders`. **Delete** calls `DELETE /api/standing-orders/:id`. The server also cancels that order's open child.

The same place and cancel actions are on the body's market panel. After any of them, the command center and that market reload from the server. The page does not match bids against asks itself.

**Facility sites** lists each plot you own: empty or planted, the plant's condition when one is standing, any mine right, the daily fee, and the body's cap, occupied count, and unclaimed count. **Scrap** on a plant calls `POST /api/facilities/:id/scrap`. **List for sale** on an empty site calls `POST /api/assets/list` with `assetType` `site`. **Start construction** chooses a body (it starts on the body you are looking at), a recipe from `GET /api/world/recipes`, an optional name, and, for a facility, either a new site claim or an empty site you own (`siteId`). The form shows the recipe credits and the build time, each material against the briefing's site inventory (on site, reserved, and unreserved), and the recipe's gate. A mine names the deposit and the richness `GET /api/world/bodies` lists for that body. A ship lists each shipyard on that body, with the posted price of every ship class and whether it is free or busy, and you pick one. The form also shows that class's role, dry mass, tank, hold, Isp, build time, and fixed cost. Your own yard shows the fixed recipe cost, paid into that body's local market purse. Another corporation's yard shows its posted price. A class with no posted price is closed. The Moon has no seeded shipyard. Kourou Yard is at Earth and Mariner Yard is at Mars. Any other recipe says the materials must be unreserved on site, and that it does not require a deposit or a shipyard. **Confirm construction** calls `POST /api/construction`. The line after is the job id, the credits the server charged, and the completion time. **Cancel** on a job calls `DELETE /api/construction/:id` and shows the refunded credits and the material tonnes from the response. Ship-build credits are not refunded, so that figure is 0 cr. An owned shipyard in this list has **Customer prices**, which calls `PATCH /api/facilities/:id/shipyard-prices`. A number opens that class and a blank field closes it. Scrap is refused while that yard is building a ship. If the server refuses, the form shows that error.

**Warehouse space** lists stations you own, bays you rent, and bays in your stations, from the briefing. **List spare space**, **End lease**, and **Seize** are the same calls as on the cards, with the same confirms. Space bids stay on the body panel. The server has no cancel for a space bid, so the panel does not offer one.

The fleet lists each of your ships. The name still frames that ship and opens the card, and the command center closes when you do. Under the name are the same load, unload, quote, launch, cancel, list, and unlist actions as on the card, with the same confirms. They are your ships, because this fleet is the corporation you control.

**Messages** lists open offers, then the inbox, then sent mail. An offer shows the sender, the recipient, the body, `creditsOffered`, `creditsRequested`, `goodsOffered`, `goodsRequested`, the reserved credits and goods, any note, and the expiry. If the event feed has an `offer_expiring` event for that offer, the offer repeats the event's text. **Send message** and **Make offer** are the same calls as on another corporation's sheet, with the same confirms. **Accept** and **Reject** are on an offer addressed to you. **Cancel** is on an offer you sent. Accept confirms the settlement from that offer: `creditsOffered` and `goodsOffered` move from the sender to you, and `creditsRequested` and `goodsRequested` move from you to the sender, at the offer's body, and it shows the escrow and the expiry already on the offer. Reject and cancel confirm the escrow the offer says is reserved, which those calls release. They call `POST /api/offers/:id/accept`, `reject`, and `cancel`. The responses are `{ok: true}`. A goods reservation that belongs to an offer you sent has **Cancel** on that line, with the same confirm. The page does not decide whether the other corporation can pay or has the tonnes. If the server refuses, the form shows that error. After any of these, the command center reloads from the server.

Recent events follow the mailbox.

## Keys

Escape closes a copied prompt or the create form if one is open. Otherwise it closes the ships sheet, the corporation sheet, the command center, any asset or ship card, and the selection, all at once.
