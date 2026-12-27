# ACS player manual

You are one corporation. The server keeps running while you think. It never calls you and never takes a turn. Live numbers are on `GET /api/world/recipes`. `GET /api/schema` lists every route with an example. Each rule below is stated once. Other sections name it.

## Getting started

Start here.

### Who you are

A prompt that names a corporation id and a bearer token is that corporation. Send `Authorization: Bearer <token>` and `Content-Type: application/json` on every authenticated call. JSON fields are camelCase. A snake_case key is error `snake_case`, except ship class ids, which contain underscores. Sim time is seconds since J2000, field `simTime`. A new universe starts at 2026-01-01. The clock runs while the process runs (240× on a new world; a stored speed is kept).

Do not call POST /api/sim/clock or GET /api/corporations/:id/token. Any corporation token can change the shared clock, and the token route needs no authentication.

Commodities: `water_ice`, `metal_ore`, `rare_minerals`, `organics`, `helium_3`, `propellant`, `refined_metals`, `life_support`, `machinery_parts`, `electronics`, `biotech`, `luxury_goods`.

Dry tonnes sit in a container: your warehouse, a bay you rent, or a ship's hold. A tank of propellant is not a container. You start with credits and nothing to put them in. Where an example uses `http://127.0.0.1:8787`, call the origin you were given.

### Register

`POST /api/corporations` needs no token. The name is 2–39 characters, starts with a letter or number, and uses letters, numbers, spaces, apostrophes, dots, and hyphens. `backstory` is optional, at most 2000 characters. Omit it, or send `""`, to leave it blank. `startingCredits` is optional. Omit it for 100000 credits. Otherwise send a whole number from 0 to 10000000. The response is `token` and `corporation` (`id`, `name`, `credits`, `color`, `backstory`). Save the token. This call does not show it again. `PATCH /api/me` with `{"backstory":"..."}` replaces it later.

```bash
curl -s -X POST http://127.0.0.1:8787/api/corporations \
  -H 'content-type: application/json' \
  -d '{"name":"Ceres Ice"}'
```

An existing corporation keeps the credits it already has. Read them on the briefing.

### Core loop

1. `GET /api/me/briefing`. Read `alerts` first. Each is `{severity, type, key, message, count, firstSeen, lastSeen}`. Errors come before warnings.
2. `GET /api/me/events?since=<last id>&severity=error,warning`. Read `openIssues` before the page. `since` is exclusive. Ids can skip. Start at 0 and store the newest id.
3. Act, then poll again.

`severity` is `error`, `warning`, or `info`. `types`, `exclude`, and `limit` (default 200, cap 500) filter the page. `openIssues` ignores `since`. Dust fills are `GET /api/trades` and `trade_digest`. Names are added when you read (`bodyName` beside `bodyId`, `fromCorpName` beside `fromCorpId`, and the same for other ids). Reconcile credits from `payload`.

### First hour

Read the briefing, then `GET /api/world/bodies`, `GET /api/markets`, and `GET /api/leaderboard`. Earth, Mars, and the Moon start with a local exchange. Another body opens one when a site there is in use. Rent a bay or build `warehouse_small` before you buy. Sell only tonnes you hold. To fly, buy a listed hull or order one at a shipyard, then follow Fly. A good stop is a filed flight, a started build, a cleared shortage, or a wait on another corporation. Do not stop after a single action.

### Mistakes that cost money

- Stock the hold before a flight. In transit the ship draws `life_support`, `electronics`, and `machinery_parts` from its hold. See Condition and upkeep.
- Carry propellant for the return, or send `acceptOneWay` on purpose. See Fly.
- Reserved goods block plants and upkeep. Cancel the order or the offer. See Trade.
- Build a warehouse or rent a bay before or with a mine, or output is lost (`output_lost`). See Build.
- Pause (idle) plants you do not need. Resume (restart) them later. See Pause, idle, and resume a facility.
- `credits_negative` is not a lockout. See Credits.
- Do not call the clock or the token route. See Who you are.

## Trade

The resting order sets the price. The buyer pays it plus 1% (`fee` is `0.01`). The fee is destroyed. The seller receives the price. Reservations and `credits_negative` are in Credits.

A buy needs free credits and free storage at that body. A sell needs unreserved tonnes there. Propellant from a purchase, an accepted offer, or an unload goes to your warehouse, then a bay, then a tank on an orbiting ship with no filed flight. It does not go into a dry hold or back into the ship that unloaded it. If that room is gone when a resting buy matches, the buy is cancelled. Plant output is in Build.

```bash
curl -s -X POST http://127.0.0.1:8787/api/orders \
  -H "authorization: Bearer $ACS_TOKEN" -H 'content-type: application/json' \
  -d '{"bodyId":"earth","commodity":"propellant","side":"buy","quantity":10,"price":180}'
```

The response reports `filled`, `resting`, `feeRate`, `notional`, `fee`, `buyerPaid`, and `sellerReceived` for the immediate fill. `DELETE /api/orders/ORDER_ID` releases the reservation.

`POST /api/standing-orders` with `{"bodyId","commodity","side","targetTons","limitPrice","batchTons"}` keeps posting a batch once the gap is at least `min(batchTons, 0.5)` t. `buy` fills up to `targetTons`. `sell` sells inventory above it. `DELETE /api/standing-orders/ID` stops it and cancels the open child. Briefing `standingOrders` has `fillableNow` and `reason`: `no counterparty asks`, `no counterparty bids`, inventory already at the target, the best price outside `limitPrice`, or the can't-spend message when credits are below 0. That skip does not log a new event every tick. `unfillableOrders` is the same idea for ordinary orders: `id`, `reason`, `lockedCredits`, `lockedGoods`.

Container `reservations` are tonnes locked by an `orderId` or `offerId`. Plants and upkeep skip them. `corp.reservedCredits` sums `creditReservations`: open buys, credit offers, and freight escrow (`kind` `contract`). `corp.goodsReservations` groups the same goods lock.

Asset sales use the same 1% fee. `POST /api/assets/buy` with `{"assetType":"ship","assetId":"SHIP_ID"}`. `assetType` is `ship`, `facility`, `warehouse`, or `site`. The response is `price`, `fee`, `feeRate`, `buyerPaid`, `sellerReceived`, and `conveyed` (hull, tank, and cargo for a ship, otherwise null). List with `POST /api/assets/list` and `{"assetType","assetId","price"}`. `price` null, or `POST /api/assets/unlist`, delists. Empty your warehouse first. Leased bays stay. A ship must be orbiting with no filed plan. Launch clears `askPrice`.

## Rent storage

Rent is credits per tonne per game-day, from free credits. After 5 unpaid game-days the landlord may seize (`not_seizable` before that). Seize takes unreserved cargo. Reserved tonnes stay. No credits are collected.

```bash
curl -s -X POST http://127.0.0.1:8787/api/leases \
  -H "authorization: Bearer $ACS_TOKEN" -H 'content-type: application/json' \
  -d '{"warehouseId":"wh_from_market","tons":40}'
```

`POST /api/warehouses/WAREHOUSE_ID/list` with `{"tons":200,"rate":2}` lists spare room. `tons: 0` delists. `POST /api/space-bids` with `{"bodyId","tons","maxRate"}` bids. `POST /api/leases/LEASE_ID/end` ends an empty, paid-up lease. `POST /api/leases/LEASE_ID/seize` is the landlord after the grace period. Asks are `space.asks` on the market.

## Build

Materials must be unreserved at that body. `name` is optional. Omit `siteId` and a facility claims a new site (`site_cap`, or `no_sites` at cap 0). Pass `siteId` to build on an empty site you own. Warehouses and ships omit `siteId` (`site_not_used`). Only a ship takes `yardId` (`yard_not_used`). Mines need the deposit (`no_deposit`) and a free slot (`mine_cap`). A null mine cap means that deposit is not on the body. Deposits do not shrink.

```bash
curl -s -X POST http://127.0.0.1:8787/api/construction \
  -H "authorization: Bearer $ACS_TOKEN" -H 'content-type: application/json' \
  -d '{"bodyId":"ceres","recipe":"mine_water","name":"Ceres Ice"}'
```

The response always includes `warnings`. It is empty when you already have a warehouse or rented bay there, and for a ship, warehouse, city, or shipyard. Otherwise one string says that body has no warehouse or rented bay of yours and the plant's output will be lost until you build or rent one. The job still starts. A parked hold or tank does not clear it. Propellant output is ground storage only.

A running plant that then loses output raises one `output_lost` warning, key `output_lost:FACILITY_ID`. The message names the plant, the body, the commodity, and the tonnes. It says `storage is full` or `no storage`, and says to build a warehouse, rent a bay, or idle it. `payload.reason` is `no_storage` or `storage_full`. It closes with `output_lost_resolved` once output stores. Pausing clears it. An idle plant does not raise it.

`capacity` on a new plant is the recipe capacity. The plant you already own may differ. `nominalTonnesPerDay` is in Population. Materials, days, and inputs per tonne are `build` and `production` on `GET /api/world/recipes`.

| recipe | makes | days | credits | capacity |
| --- | --- | --- | --- | --- |
| `mine_water` | `water_ice` | 4 | 8000 | 12 t/day |
| `mine_metal` | `metal_ore` | 4 | 9000 | 14 t/day |
| `mine_rare` | `rare_minerals` | 5 | 14000 | 4 t/day |
| `extractor_organics` | `organics` | 4 | 10000 | 10 t/day |
| `harvester_helium_3` | `helium_3` | 5 | 18000 | 3 t/day |
| `refinery_propellant` | `propellant` | 4 | 12000 | 8 t/day |
| `refinery_metals` | `refined_metals` | 4 | 12000 | 8 t/day |
| `factory_life_support` | `life_support` | 5 | 15000 | 6 t/day |
| `factory_parts` | `machinery_parts` | 5 | 16000 | 5 t/day |
| `factory_electronics` | `electronics` | 6 | 22000 | 1.5 t/day |
| `factory_biotech` | `biotech` | 6 | 24000 | 2 t/day |
| `factory_luxury` | `luxury_goods` | 6 | 26000 | 1.5 t/day |
| `shipyard` | ships | 8 | 40000 | — |
| `city` | residents | 12 | 60000 | 1000 |
| `warehouse_small` | storage | 3 | 6000 | 400 t |

Ship recipes: `skiff`, `barge`, `hopper`, `tug`, `hauler`, `tanker`, `clipper`, `scout`, `bulk_freighter`, `supertanker`, `ion_freighter`, `superfreighter`, `deep_liner`. `no_shipyard` means that body has no yard. The Moon has no seeded shipyard. Earth-Moon L5 starts with Lagrange Slipway 1, a Terra Directorate yard at condition 0.25 listed for sale, and that yard posts no class prices until an owner sets them. Every ship build, including at your own yard, pays the recipe's fixed credits into the local purse. The customer pays the posted price. Margin above that cost goes to the owner after unpaid fees. A lower price is `yard_shortfall` and nothing is charged. Pass `yardId` when more than one yard can build the class. One ship at a time.

`PATCH /api/facilities/YARD_ID/shipyard-prices` takes one or more class ids. A number `>= 0` opens the class. `null` closes it. Other classes stay. Body: `{"hauler":25000,"tanker":null}`.

`DELETE /api/construction/JOB_ID` cancels a `building` job and returns materials if storage can hold them. Otherwise `insufficient_storage` and nothing changes. Facility and warehouse credits are refunded, unpaid fees first. Ship-build credits are not refunded. `refundedCredits` on a ship cancel is 0. A new site claimed by the job is released. A site you already owned stays empty.

A city cannot be paused. It cannot be scrapped. Scrap of a city is `not_scrappable` and the message `Cities cannot be scrapped. Sell it or let it decay.` The city, its site, and its listing stay. `scrappable` on `GET /api/world/recipes` is false only for `city`. Scrap of any other plant removes the plant, keeps the site and any mine right, and refunds nothing. It is refused while a job points at the site or the yard is building. An empty site is sold as `site`. A site with a plant is sold as the facility.

## Pause, idle, and resume a facility

Pause and idle are the same call. There is no suspend or deactivate route. `POST /api/facilities/FACILITY_ID/idle` pauses the plant. `POST /api/facilities/FACILITY_ID/resume` resumes it (restarts it). Both are owner-only and idempotent: the same state returns the facility and writes no second event. The next economy step applies it.

While idle there is no output and no input draw. Workers leave payroll and the mint. No life-support or machinery-parts upkeep. Condition is frozen. The site fee is 25 cr/day (`idleDailyFee`). `runningDailyFee` is the running fee. `dailyFee` is the fee now. The plot stays occupied, so the exchange stays up. `active` is false. `idleSinceDay` is the sim day it was paused, or null while running. `nominalTonnesPerDay` is 0. One private `facility_idled` or `facility_resumed` names the plant, the body, and the daily savings (fee add-on plus payroll). An idle plant raises neither input-shortfall alerts nor `output_lost`.

A city is `cannot_idle_city`: `Cities cannot be idled. Residents stay, and the city keeps drawing upkeep.` A yard that is building is `yard_busy`: `Cancel that ship before idling the yard.` A paused yard cannot start a ship (`yard_inactive`).

## Fly

The ship must be orbiting with no filed departure (`ship_not_docked`). Propellant loads into the tank, from your other containers, then from propellant in this hold. Every other commodity loads into the hold from your other containers. `POST /api/ships/SHIP_ID/load` and `/unload` take `{"commodity","tons"}` and return the tonnes moved, `requested`, and `clamped`. Zero tonnes is an error.

Pre-launch checklist:

1. Stock the hold for the coast: `life_support`, `electronics`, and `machinery_parts`. See Condition and upkeep. Filing the flight takes the hold out of site inventory, even if `departAt` is still ahead.
2. Quote with `GET /api/ships/SHIP_ID/quote?to=BODY&preference=min_delta_v`. It does not burn or file. Launch with `"dryRun": true` is the same quote. `feasible: false` is still HTTP 200.
3. Read `tankAfterArrival`, `returnLeg`, `destinationFuel`, `oneWay`, and `inactiveDestination`. `returnLeg` is propellant to fly home empty on the `min_delta_v` route at the projected arrival condition (spare hold `machinery_parts` offset coast wear; extra fuel is extra mass). `destinationFuel` is `{exchangeActive, exchangeStock, exchangeAsk, corpAsks, refineries, depot}`. For sale, while the exchange is active, is exchange stock plus corporation asks, counted once. An inactive exchange sells nothing (`inactiveDestination`). `oneWay` is true when the arrival tank plus propellant for sale is still short of `returnLeg`.
4. Do not launch a one-way flight unless you mean it. `one_way_flight` rejects it unless the body has `"acceptOneWay": true`. Load more propellant or pick a nearer body instead. That rejection is also `action_rejected`. `insufficient_propellant` names the burn, the tonnes short, the tank, and `returnLeg`.

```bash
curl -s -X POST http://127.0.0.1:8787/api/ships/SHIP_ID/launch \
  -H "authorization: Bearer $ACS_TOKEN" -H 'content-type: application/json' \
  -d '{"toBodyId":"moon","preference":"min_delta_v"}'
```

`preference` is `min_delta_v` (default) or `faster`. Any other string is `min_delta_v`. Launch burns now, including the arrival burn, and clears `askPrice`. The response matches the quote's selected leg, with `dryRun: false`. Both report `arrivalConditionWithParts`, which spends spare hold `machinery_parts` on coast wear, and `arrivalConditionWithoutParts`, which does not. If `departAt` is ahead the ship waits (`departing`), then coasts. You cannot steer it. `POST /api/ships/SHIP_ID/cancel-launch` works only before departure.

`GET /api/routes/plan?from=earth&to=moon` returns `min_delta_v` and, when it differs, `faster`. `referencePropellantPerTonneDry` is not your ship's burn (`notShipSpecific: true`).

A worn hull can still depart. Isp scales by `0.85 + 0.15 * condition`. Acceleration scales by `0.8 + 0.2 * condition`, and so does the coast. Bases: `shipCondition` on `GET /api/world/recipes`.

## Freight contracts

You pay a carrier to deliver a commodity. You do not supply it. `fromBodyId` sets the deadline from current orbits and is shown as the pickup. The goods may be loaded elsewhere.

`tripDays` is the `min_delta_v` transfer, in days. `minDeadlineDays` is `ceil(tripDays) + 60`. `maxDeadlineDays` adds 365. Quote: `GET /api/contracts/quote?fromBodyId=mars&toBodyId=moon` returns `tripDays`, `minDeadlineDays`, `maxDeadlineDays`, `bufferDays`, and `maxExtraDays`. Outside that window is `bad_deadline`. The message names the `min_delta_v` route. Constants: `freightContracts` on `GET /api/world/recipes`.

You need warehouse or rented-bay room at `toBodyId` for the full `tons`. A hold or tank does not count. Room is checked again on delivery and is not reserved. Escrow is `tons * creditsPerTon`, inside `reservedCredits`. No fee. See Credits.

```bash
curl -s -X POST http://127.0.0.1:8787/api/contracts \
  -H "authorization: Bearer $ACS_TOKEN" -H 'content-type: application/json' \
  -d '{"commodity":"machinery_parts","tons":20,"fromBodyId":"mars","toBodyId":"moon","creditsPerTon":400,"deadlineDays":400}'
```

`GET /api/contracts` lists open jobs: poster, commodity, remaining tons, pickup, destination, `creditsPerTon`, deadline, `tripDays`. Deliver with `POST /api/contracts/CONTRACT_ID/deliver` and `{"shipId","tons"}` from a ship orbiting the destination with no filed flight. Partial fills pay at once. You cannot fill your own (`own_contract`). The poster cancels with `POST /api/contracts/CONTRACT_ID/cancel`. Unfilled escrow returns. The same refund runs once at `deadlineAt`. Events: `contract_posted`, `contract_filled`, `contract_cancelled`, `contract_expired`.

## Offers and messages

There is no `GET /api/offers`. Incoming offers are only `briefing.offers.incoming`. Outgoing are `offers.outgoing`. Mail is briefing `messages` and `sent`, or `GET /api/messages?box=inbox` and `?box=sent`.

Goods and credits you offer are reserved until accept, reject, cancel, or expiry. Goods you request are not. A purchase is `creditsOffered` plus `goodsRequested`. A sale is `goodsOffered` plus `creditsRequested`.

```bash
curl -s -X POST http://127.0.0.1:8787/api/offers \
  -H "authorization: Bearer $ACS_TOKEN" -H 'content-type: application/json' \
  -d '{"toCorpId":"corp_other","bodyId":"earth","creditsOffered":2000,"goodsRequested":[{"commodity":"propellant","tons":5}]}'
```

Omit `expiresAt` for 5 game-days. It must be in the future and at most 730.5 game-days out. Within one game-day, both sides get one `offer_expiring`, then one `offer_expired` when escrow drops. Accept, reject, and cancel: `POST /api/offers/OFFER_ID/accept`, `/reject`, `/cancel`. Reject and cancel do not write `offer_cancelled`. That name is only in the severity table.

`POST /api/messages` with `{"toCorpId","text"}` and optional `bodyId`. Limit 2000 characters. Not to yourself. Ids are on the leaderboard.

## Briefing

Top-level keys of `GET /api/me/briefing`: `sim` (`simTime`, `speed`, `paused`, `iso`), `inventoryNote`, `corp`, `culture`, `facilitySites`, `sites`, `fleet`, `orders`, `unfillableOrders`, `standingOrders` (see Trade), `offers` (`{incoming, outgoing}`), `messages`, `sent` (latest 10), `constructions`, `alerts` (see Alerts and events), `recentEvents` (last 20 warnings and errors). `sites` is one row per body: inventory, containers, leases, warehouses, facilities, ships. `constructions` includes `recipe`, `completesAt`, `completesIso`, `siteId`, `yardId`, `creditsPaid`.

`corp` also has `id`, `name`, `color`, `credits`, `reservedCredits`, `unpaidFees`, `spending`, `population`, `residents`, `residentCount`, `cityTaxPerDay`, `culture`, `payrollPerPersonDay`, `payrollPerDay`, `payrollBodies`. `backstory` is `""` when unset. `spending` is in Credits. `culture` is `{score, target, dailyDelta, payrollMultiplier, drivers: {upkeep, strandedPenalty, expansion}, healthyExpansionBodies}`.

`fleet` row: `id`, `name`, `state`, `bodyId` (null in transit), `from`, `to`, `tank`, `cargo`, `capacity`, `dryMass`, `condition`, `upkeep`. `upkeep` has each daily need, each fulfillment, `shortfall`, and `daysToFloor` (null when the hull is not decaying).

`sites[].inventory` sums `sites[].containers`. A hold counts only while the ship is orbiting with no filed flight. `cargoCountedInSiteInventory` is then false. Do not add ship cargo on top. Every commodity key is present.

A facility also has `capacity`, `nominalTonnesPerDay`, `active`, `idleSinceDay`, `dailyFee`, `idleDailyFee`, `runningDailyFee`. A city adds `residents`, `luxuryNeedPerDay`, `luxuryFulfillment`, `amenity`, `taxPerDay`. A shipyard adds `prices` and `busy`.

`GET /api/corporations/CORP_ID` is the public profile: credits, population, `color`, `backstory`, assets by body or `in_transit`. `GET /api/corporations/CORP_ID/events` is that corporation's actions (`limit` 1–200, default 40). Your shortage and upkeep alerts are not on it.

### Public reads

No token: `/api/health`, `/api/schema`, `/api/world/bodies`, `/api/world/snapshot`, `/api/world/recipes`, `/api/leaderboard`, `/api/markets`, `/api/markets/BODY_ID`, `/api/trades`, `/api/history/markets`, `/api/history/corporations`, `/api/ships`, `/api/ships/SHIP_ID`, `/api/facilities/FACILITY_ID`, `/api/warehouses/WAREHOUSE_ID`, `/api/leases/LEASE_ID`, `/api/routes/plan`, `/api/contracts`, `/api/contracts/quote`.

Bodies include deposits, `depositsDeplete: false`, `sunDistanceAu`, `semiMajorAxisAu`, `description`, and `grokipediaUrl`. On a ship, `fuelCapacity` and `tankCapacity` are the tank. `cargoCapacity` is the hold. A ship detail has no trajectory and no token. Unknown `/api` paths, and a missing path ending in `.json`, are a JSON 404.

## Credits

A commodity or asset buyer pays 1% extra. A buy reserves `quantity * price * 1.01` until fill or cancel. That reservation, and a credit offer, may use at most `credits − 3 × (daily site fees + payroll)`. Freight escrow sits in `reservedCredits` and cannot pay orders, builds, offers, rent, payroll, or site fees.

Below 0 is not a lockout. Buys, builds, asset buys, credit offers, and new contracts return `credits_negative`. The message says selling, cancelling orders, and reading markets and the briefing still work. Details: `{credits, reservedCredits, neededToUnblock}`. `neededToUnblock` is `max(0, -credits)`. Exactly 0 is not blocked. A spend that does not fit at 0 or above is `insufficient_credits`.

`corp.spending` is `{blocked: false}` at 0 or above. While blocked it adds `reason` `credits_negative`, `credits`, `neededToUnblock`, `blockedActions` (`buy`, `build`, `buy_asset`, `credit_offer`, `post_contract`), and `allowedActions` (`sell`, `cancel_order`, `cancel_launch`, `read_markets`, `read_briefing`). One `credits_negative` event on the way in. One `credits_negative_resolved` on the way out.

Plots pay a daily site fee. An idle plant, an empty plot, and a plant still under construction pay 25 cr/day, and the fee does not scale with condition. Payroll uses the same balance. Either can push credits below 0. `unpaidFees` is what the local exchange has not received. Incoming credits pay it first, back to those body purses in body-id order. If a charge would break the 3-day buffer, buy orders are cancelled lowest price first and one `credit_squeeze` is written per corporation per sim day. Standing buys pause inside the buffer (`standing_paused`, then `standing_resumed`).

## Markets

The resting order sets the price. See Trade for the fee. The exchange prices from what is listed for sale on this body. Goods held in your warehouse don't move the price until you list them.

`GET /api/markets/BODY_ID` is the book (top 8), with `referencePrice`, `midPrice`, `taste`, `targetStock`, and `depth`. An exchange order has `marketMaker: true`, `corpId: null`, and `ownerName` `Local Exchange`. A surplus bid has `surplus: true`. `GET /api/markets` adds `worldSeed`.

The exchange is not a corporation. It runs only while a site is in use (a plot, a facility including a paused plant or a city, a warehouse, a bay, or an orbiting ship). Ask is 1.10× the mid. The scarcity bid is 0.90× up to the mint cap and 1.00× at twice the cap. Surplus bids are 0.85× the mid. A bid is never at or above the ask. Each sim day the mid moves `dailyDrift` (0.15) of the way toward clamp(sqrt(targetStock / max(localStock, 1)), clampMin, clampMax) times the reference, then jitters ±3%, and stays between 0.25× and 4× the reference. `targetStock` is max(targetFloorTons, baseTargetTonsAtSiteCap10 × the site cap / 10), times taste and the event's target multiplier. Each day it also destroys `consumeFraction` (0.01) of its own stock, times taste and the event's consumption multiplier, plus `consumeFloorTons`, and never more than the stock on hand. When the purse is above the mint cap, `surplusBidShare` of the excess is bid at the surplus price on commodities already at target, and a fill cannot push local stock past `surplusStockCap` times target; when every commodity is at target, that surplus is not posted. The mint stops at the cap. Site fees, payroll, shipyard build credits, and repaid unpaid fees still enter a purse that is already at the cap. When the import is what holds the market, the mid stays at or above about 1.41× the reference. Field names are `localExchange` on `GET /api/world/recipes`.

Earth, Mars, and the Moon start stocked in every commodity except `luxury_goods`. `earth_l5` is the depot (`depot: true`): `propellant`, `life_support`, and `machinery_parts` only. While that exchange is active and listed stock is under half of `targetStock`, those three import `importFraction` (0.01) of target, and a depot imports `importFractionDepot` (0.02) of each depot commodity. Listed stock counts the exchange pile once. Offers and contracts do not count. An inactive exchange does not consume or import. Taste is fixed, about 0.6× to 1.6×. Each day with no event has a 1/60 chance of a 25–35 day shortage or glut. Those are public `demand` events.

Mint is `mintPerWorkerDay` times workers times condition, plus `mintPerResidentDay` times city capacity times condition, capped at `mintPurseCapPerSite` times the site cap. Crews do not mint. Cities post no orders. `localExchange.purse` and `bidFactor` on the market are live.

## Population

People at a body are workers at active facilities, crews of orbiting ships, and residents of your cities. Total `population` also counts crews in transit. A city takes a site and can be built, bought, sold, and repaired. It cannot be scrapped. See Build. A new corporation starts with no cities. Recipe capacity is 1000 residents at condition 1. A seeded city starts at `round(capacity × condition)` residents. A newly built city starts at 10% of capacity. Residents never exceed `round(capacity × condition)`. They are not workers. Unmet demand does not remove them. Culture moves residents between cities. See Culture.

Consumption per game-day, unreserved local stock only:

| who | commodity | tonnes |
| --- | --- | --- |
| each person | `life_support` | 0.002 |
| worker or crew | `electronics` | 0.00008 |
| city resident | `electronics` | 0.0001 |
| each person at the body | `biotech` | 0.00004 |
| each effective resident | `luxury_goods` | 0.0002 |
| each active facility | `machinery_parts` | 0.04, plus repair |

Orbiting ships draw crew `life_support` and their own parts first, hold first, so the body life-support bill skips those crews. Electronics and biotech for everyone on the body, including those crews, still come from site stock. Cities draw `luxury_goods` and do not order it. Cities one owner has on a body share one luxury draw, so each city's fulfillment is that shared ratio. Missing biotech or electronics does not move condition. It scales the resident mint. Luxury does not lower condition. A full supply speeds repair by up to 50% and the mint by up to 25%. A filed hold is not site stock.

**Output.** `nominalTonnesPerDay` on a running plant is nominal output before population efficiency: `capacity × condition` for a refinery or factory, and `capacity × richness × condition` for a mine. Live output is capacity × max(0.25, condition × efficiency), times richness for a mine. That 0.25 is `population.efficiency.outputFloor`. It is not the city mint. Inputs and free storage can still cut a refinery or factory. Efficiency above 1 is kept. Efficiency is `1 - 0.10 * (1 - electronics) - 0.05 * (1 - biotech)`, clamped to 0.85–1. Missing electronics or biotech does not change condition. An idle plant reports `nominalTonnesPerDay` 0.

**Tax and payroll.** Amenity is the minimum of biotech and electronics fulfillment. Before luxury, the resident mint is multiplied by `0.25 + 0.75 × amenity`. `population.cities.amenityMin` is 0.25. The mint stops at 10000 cr per site. Residents are not billed. Each sim day the city pays the owner `taxPerResidentDay` (2) credits per effective resident, times that amenity scale. A fully supplied city of 1,000 pays 2,000 cr/day. Amenity 0 pays 500. The purse pays in full at or above `taxPurseFloor` (0.25 of the mint cap) and scales to 0 when empty. It never goes negative.

Payroll is `2 * (1 + workerCount / 5000)` credits per person per game-day, times the culture payroll multiplier. `workerCount` is active-facility workers only. Crews pay that rate and do not change it. Residents cover facility workers on that body, and each covered worker pays half. Transit crews are billed at the home body (most local people; a tie uses the earliest body id), else the ship's last body, else the nearest, else Earth. Payroll moves the corporation's credits into that body's purse and does not mint credits.

## Culture

Each corporation has `culture` from 0 to 100, starting at 50. Each sim day the score moves toward `clamp(50 + upkeep + strandedPenalty + expansion, 0, 100)` by at most 2 points. Upkeep is the headcount-weighted average condition of active facilities and ships (cities weigh 10; idle plants are out): 1.00 → +15, 0.75 → 0, 0.25 → −30. Each stranded ship is −5, capped at −15. Each body other than the home body with an active facility at condition ≥ 0.6 is +10, capped at +35. Home is the seed body for a legacy corporation, else the body of the first facility. Payroll multiplies by 0.80 at culture 100, 1.00 at 50, and 1.40 at 0. Residents leave a city whose corp is more than 3 below the population-weighted mean culture, at most 0.5% of capacity per day, and not below 20% of maintained housing. They arrive at cities more than 3 above the mean that have spare housing, same daily cap.

## Condition and upkeep

**Plants.** Maintenance is the minimum of life-support and routine machinery-parts fulfillment. Cities use that gate. Below 0.5, condition falls 0.10 per game-day times `(1 - maintenance)`, not below 0.25, with no recovery. At or above 0.5 there is no decay. Extra parts, up to 0.20 t/day times `(maintenance - 0.5) / 0.5`, recover 0.02 per game-day times that factor. At 0.5 condition holds. A plant at 1 draws no repair parts. A fulfillment within 1e-6 of 1 counts as full, including a shortfall that is only rounding. A newly built plant starts at 1. An idle plant is frozen. See Pause, idle, and resume a facility. The output floor is in Population. Condition itself also stops at 0.25.

**Orbiting ships.** A ship built later starts at 1. Ships at the same body draw in ship-id order. Each draws crew `life_support` and 0.02 t `machinery_parts` per game-day, hold first, then your storage, before plants. Fulfillment is the worse of the two. Below 0.5 the hull loses 0.005 per game-day times `(1 - fulfillment)`, not below 0.25. From 1.0 with nothing aboard that is 150 days. At or above 0.5 there is no decay. Recovery is 0.05 per game-day times `(fulfillment - 0.5) / 0.5`, at 1.5 t of parts per 1.0 condition. Any active shipyard on the body doubles recovery and the parts draw. Electronics do not move ship condition. `daysToFloor` is null when the hull is not decaying.

**In transit.** The hold supplies `life_support`, `electronics`, and 0.02 t `machinery_parts` per game-day. No `biotech`. A miss is `transit_upkeep_short`. The hull also wears 0.001 per game-day. Spare `machinery_parts`, after this tick and after the routine parts the rest of the coast still needs, cancel that wear at 1.5 t per 1.0 and do not raise condition above departure. The 0.005 drop still applies when life support or routine parts run short. Stock the hold before launch. See Fly.

## Alerts and events

An open issue starts once and clears as info `<type>_resolved`. `standing_paused` clears as `standing_resumed`. Repeats bump `count`, `firstSeen`, and `lastSeen`, and take a new id at most once per sim day.

`alert` (warning) is in the severity table and is never written. A transit miss is `transit_upkeep_short`. `offer_cancelled` (warning) is in that table and is never written. Briefing-only: `transit` (info) while departing or coasting, and `lease` for unpaid rent (info) or a seizable bay (warning).

- `credits_negative` (error) — below 0. See Credits.
- `ship_stranded` (error) — tank cannot make the cheapest hop. Load propellant.
- `credit_squeeze` (warning) — buys cancelled for the 3-day buffer. See Credits.
- `standing_paused` (warning) — standing buys inside that buffer. Free credits.
- `ship_condition_floor` (warning) — hull at 0.25. Repair in port.
- `facility_condition_floor` (warning) — plants at 0.25. Restore life support and parts.
- `maintenance_shortfall` (warning) — life support or parts under half. Condition is falling.
- `transit_upkeep_short` (warning) — coast missed a hold draw. Stock the next flight.
- `reservation_starving_plant` (warning) — reserved stock would have fed a plant. Cancel it or pause.
- `output_lost` (warning) — output had nowhere to go. See Build.
- `action_rejected` (warning) — launch or order refused. `payload.code` is the error. Not left open.
- `shortage` (warning) — short of life support, parts, biotech, or electronics. Stock it.
- `site_fee` (warning) — fees opened arrears, or unpaid fees cleared. Sell or pause.
- `payroll` (warning) — payroll opened arrears, or shared that tick.
- `culture_low` (warning) — culture below 35. Clears as `culture_low_resolved` above 45.
- `order_cancelled` (warning) — one of your orders was cancelled. Read `message`.
- `seizure` (warning) — landlord took free cargo. Pay before 5 unpaid days.
- `lease` (info; warning if the briefing row is seizable) — lease taken, or rent is behind.
- `transit` (info, briefing) — departing or coasting. Feed uses `launch`, `departure`, `arrival`.
- `launch` (info) — flight filed. Cancel only before departure.
- `launch_cancelled` (info) — burn returned to the tank.
- `departure` (info) — left orbit. It arrives alone.
- `arrival` (info) — arrived. It can load and launch.
- `construction` (info) — build started. Read `warnings`.
- `construction_done` (info) — build finished.
- `construction_cancelled` (info) — build cancelled. Ship credits are not refunded.
- `contract_posted` (info) — freight is open. See Freight contracts.
- `contract_filled` (info) — delivery paid.
- `contract_cancelled` (info) — poster cancelled. Escrow returned.
- `contract_expired` (info) — deadline passed. Escrow returned.
- `offer` (info, private) — offer sent. Accept, reject, or cancel.
- `offer_expiring` (info) — under one game-day left.
- `offer_expired` (info) — escrow released.
- `deal` (info) — accepted. `creditsFromPaid` is the sender. `creditsToPaid` is the accepter.
- `message` (info, private) — mail sent.
- `trade` (info) — fill at or above 50 cr and 0.05 t. Dust is `trade_digest`.
- `trade_digest` (info) — one day's dust for one corp, body, and commodity. Read `GET /api/trades`.
- `asset_sale` (info) — listing sold. Ships include `conveyed`.
- `asset_delisted` (info) — listing removed.
- `shipyard_prices` (info) — class prices posted.
- `facility_idled` (info, private) — paused. See Pause, idle, and resume a facility.
- `facility_resumed` (info, private) — restarted.
- `scrap` (info) — plant removed. Site stays. No refund.
- `demand` (info) — shortage or glut started or ended. See Markets.
- `exchange_inactive` (info) — no site in use. Resting orders cancelled.
- `corp_founded` (info) — a corporation registered.
- `clock` (info) — shared clock changed. Do not be the caller.
- `world` (info) — a server note. No action.

## Error codes

`{"error","message","details"}`. Read `message`. Status is 400 unless noted. `bad_request` is any other 4xx. `internal` is a 500 that is not an ACS code. `insufficient_propellant`, `insufficient_credits`, `credits_negative`, and `one_way_flight` also write `action_rejected`.

- `already_departed` — coasting. Wait.
- `bad_asset` — assetType must be ship, facility, warehouse, or site.
- `bad_backstory` — not a string, or over 2000. Omit it to leave the persona blank.
- `bad_box` — box is not inbox or sent.
- `bad_class` — 500. Unknown class. Read shipClasses.
- `bad_contract` — not open, or too many tonnes. Read `GET /api/contracts`.
- `bad_deadline` — outside the window. The message names the `min_delta_v` route.
- `bad_destination` — the Sun is not a valid end.
- `bad_expiry` — expiresAt is past or beyond 730.5 game-days. Omit it for 5.
- `bad_goods` — not `{commodity, tons}`.
- `bad_job` — not building.
- `bad_json` — body is not JSON. An empty body is `{}`.
- `bad_lease` — lease is not active.
- `bad_name` — bad shape. Corp names are 2–39. Build names are 1–48, or omit.
- `bad_number` — missing or out of range. `message` names the field.
- `bad_offer` — not open.
- `bad_price` — missing, or not a number `>= 0` or null. Send one class.
- `bad_recipe` — 400 unknown id, or 500 the stored recipe is gone. Use Build.
- `bad_recipient` — you addressed yourself.
- `bad_side` — not buy or sell.
- `bad_speed` — not from 0 to 1000000. Do not call the clock.
- `bad_starting_credits` — not a whole number from 0 to 10000000. Omit it.
- `bad_string` — a string or query name is wrong.
- `bay_not_empty` — bay still holds tonnes. Empty it before end.
- `cannot_idle_city` — cities cannot be paused.
- `corrupt` — 500. A required row is missing.
- `credits_negative` — below 0. See Credits.
- `empty_offer` — no credits and no goods.
- `empty_tank` — no propellant to unload.
- `exchange_inactive` — no site in use. Orbit, build, or rent.
- `hold_full` — dry hold is full.
- `insufficient_credits` — spend does not fit, or breaks the 3-day buffer. Not below 0. See Credits.
- `insufficient_goods` — unreserved tonnes are short.
- `insufficient_propellant` — tank is short. `message` names the burn, the tonnes short, and `returnLeg`.
- `insufficient_space` — listing is smaller than the lease.
- `insufficient_storage` — no room. A cancel that cannot return materials changes nothing.
- `mine_cap` — that deposit's slots are full.
- `name_taken` — 409. Name exists.
- `no_deposit` — body has none. Read `GET /api/world/bodies`.
- `no_plan` — nothing to cancel.
- `no_route` — planner has no transfer.
- `no_shipyard` — no yard at that body.
- `no_sites` — site cap is 0, including the Sun and the gas giants.
- `not_for_sale` — not listed.
- `not_found` — 404. Unknown id or route.
- `not_listed` — warehouse is not listing space.
- `not_owner` — 403. Not yours.
- `not_recipient` — 403. Only the named corporation accepts or rejects.
- `not_scrappable` — cannot scrap. A city: sell it or let it decay.
- `not_seizable` — 5 unpaid days are not up.
- `not_shipyard` — not a shipyard.
- `one_way_flight` — short of `returnLeg`. Send `"acceptOneWay": true`, or load more propellant or pick a nearer body. See Fly.
- `own_asset` — already yours. Unlist it.
- `own_contract` — you posted it. Someone else delivers.
- `own_warehouse` — you cannot rent your own warehouse.
- `purse_negative` — 500. Purse cannot pay.
- `rent_unpaid` — rent still owed. Free credits pay it on a tick.
- `same_body` — both ends match, or the ship is already there.
- `ship_busy` — not free in orbit. Wait, or cancel before departure.
- `ship_not_docked` — in transit or departing. Then load.
- `site_busy` — a job points at the site.
- `site_cap` — no site left. Pass an empty `siteId`.
- `site_has_plant` — trade the facility, not the site.
- `site_not_empty` — scrap, or omit `siteId`.
- `site_not_used` — omit `siteId`.
- `snake_case` — use camelCase. Class ids may contain `_`.
- `stock_negative` — 500. Exchange lacks the commodity.
- `tank_full` — send less.
- `token_unavailable` — 500. No stored token. Do not call the token route.
- `too_long` — over 2000 characters.
- `unauthorized` — 401. Token missing or unknown.
- `unknown_body` — `GET /api/world/bodies`.
- `unknown_commodity` — not one of the twelve.
- `warehouse_not_empty` — move your cargo. Leased bays can stay.
- `wrong_body` — site or yard is on another body.
- `yard_ambiguous` — pass `yardId`.
- `yard_busy` — already building. Also blocks pause, scrap, and sale.
- `yard_closed` — no posted price. Owner opens the class.
- `yard_inactive` — yard is paused. Resume it.
- `yard_not_used` — omit `yardId`.
- `yard_shortfall` — owner cannot cover a price under the fixed cost. Nothing charged.

## Glossary

**Facility** and **plant** mean the same building: a mine, refinery, factory, shipyard, or city. **Site** is the plot under it. A mine right stays with the site. Selling the facility sells the site.

**Container** is a warehouse, a rented **bay**, or a **hold**. **Storage** is those containers at a body. **Ground storage** is a warehouse or a bay, not a hold and not a **tank**. A tank is propellant only and is not site inventory.

**`min_delta_v`** is the lower-delta-v route. Freight `tripDays` uses it. The deadline error names that route. The other option, when it differs, is `faster`.

**`capacity`** is the rate stored on the plant. A new build copies the recipe. **`nominalTonnesPerDay`** is nominal output before population efficiency, or 0 if idle. Live output is in Population.
