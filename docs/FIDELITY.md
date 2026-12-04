# Fidelity and evidence index

This file records what is actually implemented and verified, mapped to the
fixture families in SPEC §12.1, plus the known gaps. It is deliberately
conservative: **unlisted evidence is unverified**, and no profile is advertised
before its fixtures pass.

## Source baseline

| Source | Edition | Used for |
|---|---|---|
| B25 | The Game, CN3081, 2025 | board inventory, setup, production, 7-handling, trade, cards, awards, victory |
| B56-25 | 5–6, CN3082, 2025 | 30-hex paired board, expanded supply/development deck, paired-player roles |
| SF25 | Seafarers, CN3083, 2025 (`v6.250401`), sha256 `a499abe2…b04b099` | ships, ship moves, pirate, gold, Longest Trade Route, Road Building/Knight changes (pp. 2–3); Heading for New Shores 3/4-player maps, tables, island bonus, 14 VP (pp. 4–5); The Four Islands 3/4-player maps, tables, home-island bonus, 13 VP (pp. 6–7); Through the Desert 3/4-player maps (35- and 42-hex frames), tables, main-island start, unexplored-region bonus, 14 VP (pp. 10–11); The Fog Islands 3/4-player maps, tables, fog exploration, 12 VP (pp. 8–9); The Forgotten Tribe shared 49-hex map, tables, gifts (VP tokens, development cards, ports), harbor placement, number-disc limits, 13 VP (pp. 12–13); New World random 42-hex map, component table, red-disc separation, port placement by the players, home-island bonus, 12 VP (p. 20) |
| SF56-25 | Seafarers 5–6, CN3084, 2025 (`v6.250401`), sha256 `746ac86e…bb0fe` | paired turns and Player 2 ship move (pp. 2–3); 5–6 New Shores layout, tables and setup (p. 4); extra 2:1 wool port (p. 1) |
| SF-FAQ | catan.com/faq/seafarers, accessed 2026-11-01, sha256 `91d8ad89…60d75` | clarifications compatible with SF25 (frame inner edge, Road Building order, pirate/coastal theft, moving keeps Longest Trade Route) |
| EP25 | Explorers & Pirates, CN3085, 2025 rulebook (`v6.251001`), sha256 `3b337981…bc308dba` | turn phases, coins, harbour settlements, ships, cargo, movement, exploring, pirate ships, tribute, chase, lairs, fish, spices, victory (pp. 2–15) |
| EP25-M | Explorers & Pirates, CN3085, 2025 Mission Guide (`v6.251001`), sha256 `6414208f…52f746` | scenario list and targets, kept components, common setup, the four mission maps and their setups (pp. 2–18) |
| CK25 | Cities & Knights, CN3087, 2025 (`v6.250401`), sha256 `dac9f01a…c9a540` | event die, progress draws, production chart, commodities, walls, improvements, metropolises, knights, barbarian attack, 13 VP (pp. 2–11); progress decks (pp. 13–16) |
| CK56-25 | Cities & Knights 5–6, CN3088, 2025 (`v6.250401`), sha256 `eab1b29e…36c9` | 18 extra commodities, paired turns (pp. 2–3) |
| CK-FAQ | catan.com/faq/cities-knights, accessed 2026-11-02, sha256 `47f50c96…3122` | clarifications compatible with CK25 only (affected player picks the pillaged city, displaced-knight retreat, promotion limits, progress shortage) |
| COMB | "Rules for Cities and Knights with the Seafarer Expansion", catan.com/seafarers (mirror on catan.com/cities-knights), accessed 2026-11-02, sha256 `8ce6618f…3c05d2`; with CK25 p. 12 on combining with the Seafarers Expansion | Heading for New Shores with Cities & Knights: 16 VP, knights on ships, pirate chase, pirate waits for the first attack, gold without commodities, no merchant on gold (clauses COMB-0…10 and CK12-0…6 quoted in [the P4 work record](aegis/work/2026-11-02-seafarers-cities-knights.md)) |
| TB25 | Traders & Barbarians, CN3089, 2025 (`v6.250701`) | variants and five scenarios on the base board, 3–4 players (see [Traders & Barbarians](#traders--barbarians-tb25)) |

The rules are implemented from the specification's paraphrase and the
publisher's rulebooks. No official artwork or card text is copied.

## Enabled profiles

| Profile | Counts | Victory target | Status |
|---|---|---|---|
| `base-2025` | 3, 4 | 10 | **enabled** |
| `base-paired-2025` | 5, 6 | 10 | **enabled** (setup modes `fixed`, `variable` and `official`; see the official 5–6 board note under Known gaps) |
| `sf-new-shores-2025` | 3, 4 | 14 | **enabled** (printed SF25 maps, fixed setup; easy and standard bot seats) |
| `sf-new-shores-paired-2025` | 5, 6 | 14 | **enabled** (SF56-25 map: fixed small islands, variable main island and ports; easy and standard bot seats) |
| `sf-four-islands-2025` | 3, 4 | 13 | **enabled** (SF25 pp. 6–7 printed maps, fixed or variable setup, `sf-2025.3`; easy and standard bot seats) |
| `sf-fog-islands-2025` | 3, 4 | 12 | **enabled** (SF25 pp. 8–9 printed maps, fixed or variable setup, `sf-2025.3`; easy and standard bot seats) |
| `sf-through-the-desert-2025` | 3, 4 | 14 | **enabled** (SF25 pp. 10–11 printed maps, 35-hex frame for 3 and 42-hex frame for 4, fixed or variable setup, `sf-2025.3`; easy and standard bot seats) |
| `sf-forgotten-tribe-2025` | 3, 4 | 13 | **enabled** (SF25 pp. 12–13 printed map, one 49-hex map for both counts, fixed or variable setup, `sf-2025.3`; easy and standard bot seats) |
| `sf-cloth-for-catan-2025` | 3, 4 | 14, or five empty tribes at the end of a turn | **enabled** (SF25 pp. 14–15 printed map, one 42-hex map for both counts, fixed or variable setup, `sf-2025.3`; shared victory on a full tie is a user-decided reading, D12; easy and standard bot seats) |
| `sf-pirate-islands-2025` | 3, 4 | the own fortress recaptured and 10 VP at any point of the own turn | **enabled** (SF25 pp. 16–17 printed map and presets, one 49-hex map for both counts, fixed setup, `sf-2025.3`; the shortest-path line, the backtracking move, the no-walling rule and the no-village-on-another-line rule are user decisions beyond SF25 (see R-SFX-S7); easy and standard bot seats) |
| `sf-wonders-of-catan-2025` | 3, 4 | complete a wonder (4 levels), or 10 VP with strictly more completed levels than every other player | **enabled** (SF25 pp. 18–19 printed map and SF25 p. 1 tiles, one 49-hex map for both counts, fixed or variable setup, `sf-2025.3`; easy and standard bot seats) |
| `sf-new-world-2025` | 3, 4 | 12 | **enabled** (SF25 p. 20 random 42-hex map, variable setup, ports placed by the players, `sf-2025.3`; easy and standard bot seats) |
| `ep-land-ho-2025` | 3, 4 | 8 | **enabled** (EP25-M Land Ho! printed start) |
| `ep-pirate-lairs-2025` | 3, 4 | 12 | **enabled** (EP25-M Pirate Lairs printed start) |
| `ep-fish-2025` | 3, 4 | 15 | **enabled** (EP25-M Fish for Katan map, variable setup) |
| `ep-spices-2025` | 3, 4 | 15 | **enabled** (EP25-M Spices for Katan map, variable setup) |
| `ep-full-2025` | 3, 4 | 17 | **enabled** (EP25 full map, variable setup) |
| `ck-2025` | 3, 4 | 13 | **enabled** (core rules, the 23 playable progress cards and the merchant; easy and standard bot seats) |
| `ck-paired-2025` | 5, 6 | 13 | **enabled** (as above, CK56-25 paired turns, setup modes `fixed`, `variable` and `official`; easy and standard bot seats) |
| `sf-ck-new-shores-2025` | 3, 4 | 16 | **enabled** (SF25 maps with the CK25 setup and the COMB rules; easy and standard bot seats) |
| `sf-ck-new-shores-paired-2025` | 5, 6 | 16 | **enabled** (SF56-25 map with both 5–6 rulebooks and COMB; easy and standard bot seats) |
| `tb-friendly-robber-2025` | 3, 4 | 10 | **enabled** (easy and standard bot seats) |
| `tb-harbors-2025` | 3, 4 | 11 | **enabled** (easy and standard bot seats) |
| `tb-friendly-robber-harbors-2025` | 3, 4 | 11 | **enabled** (easy and standard bot seats) |
| `tb-fishing-2025` | 3, 4 | 10 (11 with the old boot) | **enabled** (easy and standard bot seats) |
| `tb-rivers-2025` | 3, 4 | 10 | **enabled** (easy and standard bot seats) |
| `tb-merchant-trains-2025` | 3, 4 | 12 | **enabled** (easy and standard bot seats) |
| `tb-barbarian-attack-2025` | 3, 4 | 12 | **enabled** (easy and standard bot seats) |
| `tb-traders-barbarians-2025` | 3, 4 | 13 | **enabled** (easy and standard bot seats) |

Every row of the §5.7 matrix is now enabled. A profile registered with
`enabled: false` carries an `unavailableReasonKey`; the lobby does not offer
it and the server rejects a modified client that requests it
(`resolveCombination` → `disabled`).

The registry separates two questions:

- `implemented` — the engine can execute the profile's rules. `createGame`
  requires this, so fixtures can exercise a profile before it is advertised.
- `enabled` — the lobby advertises it and the service accepts it.

`base-paired-2025` is enabled after the B56-25 fixture set verifies the 30-hex topology, 11 harbors, 24/resource bank, 34-card development deck, setup order, and paired turns. The Heading for New Shores profiles are enabled after the R-SF fixtures below pass, the maps are transcribed from the printed SF25/SF56-25 pages (method and per-cell data in [the work record](aegis/work/2026-11-01-seafarers.md) and `packages/rules/src/seafarers-boards.ts`) and a whole game is playable from the browser in both renderers (`scripts/seafarers/capture.py`). Their easy and standard bot seats are offered after the bot gates pass: bot-only games with mixed levels finish with a winner at 3, 4, 5 and 6 players with no rejected or idle command (Q1); over 10 seeds the strategies build and move ships, settle islands and answer gold (Q2); and the service tests cover a whole HTTP game, a fallback answer, a gold frame shared by a person and bots, and a restart during that frame (R-SF bots below). Cities & Knights is enabled after the R-CK fixtures below (including every progress-card fixture PC-* and VIS-PC1–5) pass, the card transcription is recorded page by page in [the work record](aegis/work/2026-11-02-cities-knights-progress.md), and a whole game is playable from the browser: both profiles are created through the lobby, and `scripts/cities-knights/progress.py` plays all 23 playable card types through the UI in the SVG and 3D renderers on desktop and phone ([captures](screenshots/cities-knights/README.md)). Their easy and standard bot seats are offered after the bot gates pass: bot-only games with mixed levels finish with a winner at 3, 4, 5 and 6 players with no rejected or idle command (Q1); over 10 seeds the strategies recruit and activate knights, improve cities, defend against the barbarians, take metropolises and play every progress card type (Q2); and the service tests cover a whole HTTP game at 3 and 5 players, a fallback answer, frames shared by a person and bots, and a restart during a defender draw (R-CK bots below).

The combined Heading for New Shores profiles are enabled (P4, 2026-11-02) after the R-COMB fixtures below pass with a citation per clause, simulated 3/4/5/6-player games reach 16 points with every supply conserved, and the browser run `scripts/seafarers-cities-knights/capture.py` creates a room through the lobby and plays the combined interactions on the 3-, 4- and 6-player maps in SVG and 3D, desktop and phone ([captures](screenshots/seafarers-cities-knights/README.md)). Every combined command other than `knight.chasePirate` is the Seafarers or Cities & Knights command already reachable in both renderers; the chase is new and reached in both. Their easy and standard bot seats are offered after the bot gates pass: bot-only games with mixed levels finish with a winner at 3, 4, 5 and 6 players with no rejected or idle command (Q1); over 10 seeds the strategies pay for ships, take the island bonus, recruit and activate knights, improve cities, defend against the barbarians, take metropolises and play progress cards (Q2), and fixed boards pin the pirate chase, the gold-field city and the choice between the robber and the pirate; and the service tests cover a whole HTTP game at 3 and 5 players, fallback answers, frames shared by a person and bots, and a restart during a defender draw and during a gold frame (R-COMB bots below). A `hard` seat is refused (`E_INVALID_BOT`, reason `profileLevel`).
The five Explorers & Pirates profiles are enabled one per mission set, in book order, after the R-EP fixtures below pass, the maps are transcribed from EP25/EP25-M (method, per-cell data and interpretations in [the work record](aegis/work/2026-11-02-explorers-pirates.md) and `packages/rules/src/explorers-pirates-boards.ts`) and each mission is played to its result in the browser with every command in play made through the UI in one renderer and reached in the other (`scripts/explorers-pirates/capture.py`, [captures](screenshots/explorers-pirates/README.md)). Explorers & Pirates is never combined with Seafarers; all five profiles offer easy and standard bot seats (v0.4.5, R-EP-BOT below) and refuse `hard`.

The eight playable Traders & Barbarians profiles offer easy and standard bot seats (v0.4.4) after the bot gates pass for each part they run (the scenario, its variants and Coins): bot-only games with mixed levels at 3 and 4 players, plus one game per player count with a fallback-only seat, finish with a winner with no rejected command, residual pending effect, stall or idle duty, and with every part's supply conserved (Q1); bounded all-fallback games of all eight profiles run 800 steps without a rejection; over 10 seeds the strategies move the robber within the Friendly Robber targets, take Strongest Ports, spend fish, buy and sell resources and build bridges with gold, bid for and place wagons, buy Barbarian Attack cards and take prisoners, and deliver commodities, upgrade wagons and play barbarian knights (Q2); and the service tests cover a whole HTTP game of Merchant Trains, a fallback after a rejected wagon step, the sequential wagon bid and the simultaneous assignment shared by a person and bots in both seat orders, and a restart in the middle of a wagon move (R-TB-BOT below). A `hard` seat is refused (`E_INVALID_BOT`, reason `profileLevel`). The four `tb-event-cards*` rows stay closed and offer no bot seats.

The eight further Seafarers scenario profiles (`sf-four-islands-2025`, `sf-fog-islands-2025`, `sf-through-the-desert-2025`, `sf-forgotten-tribe-2025`, `sf-cloth-for-catan-2025`, `sf-pirate-islands-2025`, `sf-wonders-of-catan-2025`, `sf-new-world-2025`) offer easy and standard bot seats at 3 and 4 players (v0.4.7), opened one scenario at a time after that scenario passed its own bot gate: bot-only games with mixed levels in every setup mode the profile has finish with no rejected command, residual pending effect, stall or idle duty and with a conserved supply (Q1; one seed per cell in `pnpm verify`, five under `BOTS_SEEDS=10`, see RELEASING.md); the scenario's mechanism counts over the release games meet their thresholds (Q2); and the service tests cover bot seats, a leading bot finishing setup and rolling in every setup mode, and the fallback answering `pirate.gift` across a restart (R-SFX bots below, the R-SFX-S* rows and the [work record](aegis/work/2026-11-28-seafarers-scenario-bots.md) for each scenario's measured gate). A `hard` seat is refused (`E_INVALID_BOT`, reason `profileLevel`).

Registry v2 (2026-11-01 expansion platform) adds per-profile `expansions`,
`scenario`, `variants`, `ruleVersion`, `sources` and display-only
`requiredBoxes`. Both base profiles use `ruleVersion` `base-2025.4`, and new
Seafarers and Traders & Barbarians games use `sf-2025.2` and `tb-2025.2` for
the Road Building grant fix. Existing games keep their recorded versions and
are not migrated. The five Explorers & Pirates profiles use `ep-2025.2` for
the #97 stranded-ship fix; unfinished `ep-2025.1` games run it too, under the
approved defect-fix exception (SPEC §7.3). The platform adds no rule: base topology indices and
fixed/variable layouts retain their baseline pins, while fresh snapshots and
six whole simulated base/paired games are pinned against the active
`base-2025.4` engine in `packages/rules/test/base-regression.test.ts`.

## Fixture → evidence map

| Fixture | Contract | Automated evidence | Status |
|---|---|---|---|
| R-B01 | setup order, distance rule, coastal vertices, no duplicate occupancy, one starting grant, city upgrade returns the settlement | `packages/rules/test/setup.test.ts` (9 cases) | covered |
| R-B02 | two independent dice, settlement 1 / city 2, finite supply, robber block, bank shortage rule | `packages/rules/test/production.test.ts` (10 cases), `packages/rules/test/costs.test.ts` (spent cards return to the bank) | covered |
| R-B03 | 7 → half rounded down, multi-responder discards, no trade before resolution, empty victim, no multiplied theft, desert, knight does not trigger discards | `packages/rules/test/seven.test.ts` (10 cases) | covered |
| R-B04 | domestic exchange legality, bank 4:1/3:1/2:1, stale/expired offers, consent, revision invalidates consent, one settlement | `packages/rules/test/trade.test.ts` (13 cases) | covered |
| R-B05 | cannot play a card the turn it is bought, one per turn, pre-roll knight, monopoly / year of plenty / road building, VP card victory, empty deck | `packages/rules/test/devcards.test.ts` (11 cases), `packages/rules/test/rule-gaps.test.ts` (older card after a same-type purchase; Road Building grants both roads when the first opens a second edge, has no grant without a legal edge, ends early when no edge remains, and is capped by road pieces; Year of Plenty capped by the bank) | covered |
| R-B06 | Longest Road ≥ 5 along a trail, branches, loops, opponent cuts, incumbent tie retention, award reassignment, Largest Army transfer | `packages/rules/test/awards.test.ts` (10 cases), `packages/rules/test/rule-gaps.test.ts` (roads stop at an opponent building and continue from the player's own side) | covered; see the tie-break note below |
| R-B07 | win at own turn start, no win from an outside-turn gain, several VP cards together, award loss before the next turn, terminal state rejects commands | `packages/rules/test/victory.test.ts` (7 cases) | covered |
| R-VIS | per-player projection, hidden hands/cards/deck, private event parameters, room-discovery metadata | `packages/rules/test/privacy.test.ts` (7), `packages/server/test/game.test.ts` (HTTP) | covered |
| R-ROOM | join/start/settings races, full room, not-ready/disconnected start, host transfer, seats kept in a running game | `packages/server/test/rooms.test.ts` | covered |
| R-ROOM (abandonment) | absent-seat requirement, every connected seat confirms, reconnect cancels the vote, policy opt-out, explicit withdrawal and retraction, no-winner terminal result | `packages/server/test/abandonment.test.ts` (7 cases) | covered |
| R-POLICY | pre-start host edit clears readiness, bounds, host-only rejection, all-seat consent, rejection leaves policy, host transfer cancels | `packages/server/test/rooms.test.ts` | covered |
| R-SAVE | save barrier acknowledgement, idempotent request id, no table-wide pause, all-seat suspension, readiness-gated resume, rejection; suspension expires open offers and cancels the pending policy proposal; a suspended table's offline seats never carry an abandonment proposal or vote (explicit withdrawal still does) but remain voters who must return to agree or reject; the room view carries the open proposal and resume readiness and is pushed to every seat; the table's vote and resume banners; a suspended table holds every command | `packages/server/test/recovery.test.ts`, `packages/rules/test/trade.test.ts`, `packages/web/test/leave.test.tsx`, `packages/web/test/suspended-table.test.tsx` | covered |
| R-REC | restart restores revision/seat/receipts; terminal result persists; repository contract on SQLite **and** PostgreSQL | `packages/server/test/recovery.test.ts`, `packages/server/test/db-contract.test.ts` | covered (SQLite + PostgreSQL 16; the whole server suite also ran on PostgreSQL 17.12 on 2026-11-14) |
| R-56 | 30-hex/11-harbor B56 board, 24/resource bank, 34-card deck, setup order, partner = third seat to the left, five- and six-seat pair cycles, production only on Player 1, no domestic trade for Player 2, build/bank/card actions for Player 2, card carry between roles, either role may win | `packages/rules/test/paired.test.ts` (12 cases) and `packages/server/test/rooms.test.ts` | covered at engine and room lifecycle level |
| R-COMPAT | registry v2 metadata; exact, order-insensitive expansion/scenario/variant matching with no transitive inference; full count × expansion × scenario matrix; profile id or `{ ruleset }` room requests; fixture profiles never resolvable | `packages/rules/test/profiles.test.ts`, `packages/server/test/rooms.test.ts`, `packages/web/test/rulesets.test.ts` | covered |
| R-PLATFORM | pending queue order/responders/continuations and old snapshots without a queue; rules-module hooks (setup, roll, discard limit, production, board change, commands, score, projection, hints) through a fixture module; layout registry; generic topologies (sea frame, several islands, marked harbours); base digests unchanged | `packages/rules/test/platform.test.ts`, `topology-generic.test.ts`, `base-regression.test.ts`, `message-ids.test.ts` | covered; the Seafarers module is the first real module |
| R-SF setup | New Shores 3/4 maps against the SF25 p. 4/5 component tables (35/42 cells, terrain, discs, ports, islands, robber on the 12 / desert, pirate on the frame); 5–6 fixed small islands + B56 main-island inventory + 11 ports with the extra wool 2:1 (SF56-25 pp. 1, 4); 14 VP, 15 ships, B25/B56-25 bank and deck; starting settlements on the main island; coastal setup ship instead of the road (SF25 pp. 3–4) | `packages/rules/test/seafarers-layout.test.ts` (5), `seafarers-ships.test.ts` setup block (3) | covered |
| R-SF ships | ships on sea edges and the frame's inner edge, never on land–land edges; roads never on sea–sea edges; a ship links to own ships/buildings, never to a road; no ship past an opponent building; one piece per coastal edge; lumber + wool and 15 pieces; no new ship next to the pirate (SF25 p. 2, SF-FAQ 5/6/15/17) | `seafarers-ships.test.ts` placement block (7); `seafarers-clauses.test.ts`: separate road/ship supplies (3), no road or ship past an opponent building (2), distance rule across a strait (SF-FAQ 11) | covered |
| R-SF moves | one move per action window; not a ship built this turn; open end only; closed route between own buildings immovable, also when an opponent building interrupts it; branch ship movable; no move from/to the pirate's hex; target must satisfy placement after lifting; awards and victory judged on the final board only (SF25 p. 2, SF-FAQ 12–14) | `seafarers-ships.test.ts` moves block (8); `seafarers-clauses.test.ts`: no move before the roll, loop back to one building | covered; ship circles and loops are open fixtures (below) |
| R-SF pirate | 7/Knight choose robber (land) or pirate (sea hex or frame); pirate must change place; theft only from players with a ship on the hex, never a coastal settlement owner (SF25 pp. 2–3, SF-FAQ 4/7) | `seafarers-rules.test.ts` pirate block (4); `seafarers-clauses.test.ts`: Knight sends the pirate to the frame, no theft from own ships or an empty hand | covered |
| R-SF gold | settlement 1 / city 2 resources of choice, in turn order from the roller, supply shortage, robber blocks gold (SF25 p. 2, SF-FAQ 2) | `seafarers-rules.test.ts` gold block (4); `seafarers-clauses.test.ts`: a 7 gives no gold, supply empty at creation, queued frame on an empty supply, 5–6 turn order from the roller | covered; ordering is a deliberate interpretation |
| R-EP layout | 50/57/57/64/71 cells per mission map, parrot/goose regions, number discs and targets per mission, printed starting-island terrain (Land Ho!, Pirate Lairs) or the 14 Katan hexes, region inventories against the hex tables, 14 harbour marks for variable setup, printed start pieces per colour, 2 gold (EP25 pp. 3, 6–7; EP25-M pp. 4, 8, 14, 16) | `packages/rules/test/ep-layout.test.ts` (11) | covered |
| R-EP turn / trade | production 1 per building, 1 gold for a player who received nothing; a 7 in Land Ho! is discards only; 3:1, 3 → 1 gold, 2 gold → 1 resource twice; coins in player trades; no building or trading in the Movement phase (EP25 pp. 8–9, EP25-M pp. 3, 5) | `ep-rules.test.ts` R-EP-01…04; `ep-clauses.test.ts` R-EP-49, R-EP-50 | covered |
| R-EP building | harbour settlement on an own coastal settlement (+1 VP, max 4); ship next to an own harbour, never on an unexplored hex's edge, replacing one when none is left; settlers and crews onto an empty slot, with a piece returned when every slot is full; no road or settlement touching an unexplored hex (EP25 pp. 9–10) | R-EP-05…07; `ep-clauses.test.ts` R-EP-25…28, R-EP-48, R-EP-51 | covered |
| R-EP movement / exploring | 4 MP, 6 with 1 wool; two ships per edge, passing but not stopping on a full edge, and a full edge only when a legal stop is still reachable with the MP the ship has; a stranded ship with no way out ends its movement there (interpretation 15); exploring flips the hex from its region's remaining inventory, pays 1 resource or 2 gold and ends that ship's move; land draws its disc; a settler ship founds a settlement and returns; victory on the own turn (EP25 pp. 10–12, 15) | R-EP-08…13; R-EP-29…35, R-EP-46, R-EP-57; `ep-strand.test.ts` (#97, every profile) | covered; stranded-ship rule is interpretation 15 |
| R-EP setup | variable setup: harbour on a mark, settlement on the starting island, then road and settler ship in snake order, starting resources from the settlement (EP25 p. 7, EP25-M p. 9) | R-EP-14 | covered |
| R-EP pirates | a 7 activates the roller's pirate ship (not next to the starting island, frame or Council), theft from a ship owner, gold from an empty hand; tribute once per ship per turn; chase on a 6 by an unmoved ship (EP25 pp. 8, 10–11; EP25-M pp. 9–10) | R-EP-15…18; R-EP-36…38, R-EP-47, R-EP-58 | covered |
| R-EP missions | lair capture by 3 crews (gold and track for each, hero roll-off, token sets the number); tracks with printed values and the bonus tile; fish roll, hauls, Council delivery, pirate scares a haul; spice farm crew, ability and one sack per player (EP25 pp. 13–14) | R-EP-19…24; R-EP-39…45, R-EP-52…56 | covered; lair numbers provisional (see below) |
| R-EP games / VIS | 10 simulated games (5 missions × 3/4 players) reach the target and conserve 19 per resource, 148 coins and 6 hauls; pieces within limits; projection public only (fog is public, unexplored contents are drawn at reveal), the pirate's stolen card private; each reveal pool equals the printed region list minus the draws named in public events (the view shows counts only); every draw is stored in the snapshot and its event, and a restored game draws nothing again; no event names a hex's identity before its `ep.explored`; receipts idempotent through the service; bot seats covered by R-EP-BOT | `ep-sim.test.ts` (10), `ep-privacy.test.ts` (12), `packages/server/test/explorers-pirates.test.ts` (5: also fog, pools and a pirate frame across a restart, and a stranded `ep-2025.1` save rescued across restarts; the restart cases reopen the same storage, so they run on SQLite and, with `TEST_POSTGRES_URL`, on PostgreSQL) | covered on SQLite and PostgreSQL; the restart cases also ran on PostgreSQL 17.12 on 2026-11-14 (#115; `@katan/server` suite 358 passed, 2 skipped, 0 errors, see `docs/EVIDENCE.md`) |
| R-EP client | E&P build actions, prompt (setup, pirate victim, coins, settler/crew holders, ship rebuild, extra move, per-ship Movement actions), ship moves carrying the ship id, fog, ships with cargo, harbours, sites and the pirate in SVG and 3D, setup labels, help, cues; browser run of every mission to its result (`report.json` lists the commands executed and reached per renderer) | `packages/web/test/explorers-pirates.test.tsx` (10), `scripts/explorers-pirates/capture.py` | covered in headless Chromium; no human playtest |
| R-SF routes | Road Building with road + ship and with two ships; in `sf-2025.2`, a legal ship target grants up to two remaining ships even when the first ship opens the second target, while `sf-2025.1` keeps the single-target grant; mixed routes and one remaining ship are capped, and pending snapshots use the same versioned capacity; Longest Trade Route joins roads and ships only at an own building; opponent buildings interrupt; trails/cycles as for roads (SF25 pp. 2–3, SF-FAQ 1/16) | `seafarers-rules.test.ts` (5); `seafarers-clauses.test.ts`: standalone ship grant across `sf-2025.1`/`.2`, mixed road + ship, one ship remaining, Road Building before the roll, free ship not movable that turn, ship supply exhausted mid-effect, ship loop length, road and ship meeting at an opponent building | covered |
| R-SF islands / victory | +2 per player per small island (also when others settled first), grouped 5–6 islands count once, no bonus for setup; 14 VP on the own turn (SF25 p. 4, SF56-25 p. 4) | `seafarers-rules.test.ts` (5) | covered |
| R-SF paired | Player 2 builds and moves a ship in their own window, no domestic trade; Player 2 moves after Player 1 moved; not a ship built in their own window; Player 2 wins at 14 in their window; a Player 1 win ends the turn before Player 2 (SF56-25 pp. 2–3) | `seafarers-rules.test.ts` paired block (1), `seafarers-clauses.test.ts` (4) | covered |
| R-SF games / VIS | simulated 3/4/5/6-player games finish with a 14-point winner, conserve the supply and keep pieces legal; module projection public only, pirate theft private | `seafarers-sim.test.ts` (5), `seafarers-rules.test.ts` privacy (1), `packages/server/test/seafarers.test.ts` (2) | covered |
| R-SF bots | easy and standard bots on both New Shores profiles. The strategies cover:<br>• building and moving ships, and setup ships;<br>• island settlements and the +2 bonus;<br>• gold answered in turn order;<br>• robber or pirate;<br>• the paired Player 2 window.<br>Fallbacks answer every Seafarers frame. In bot-only games with mixed levels, 3–6 players finish with a winner, with no rejected command, stall or idle duty, a conserved supply and at most 15 roads and 15 ships each (Q1). Over 10 seeds the release gate counts paid ships, island bonuses, gold answered by the strategy, and ship moves (Q2) | `packages/bots/test/sf-sea.test.ts`, `sf-duty.test.ts`, `sf-decisions.test.ts`, `sf-frames.test.ts`, `sf-game.test.ts`, `sf-fair.test.ts`, `sf-fuzz.test.ts`, `sf-fallback.test.ts`; `packages/server/test/seafarers-bots.test.ts`:<br>• a whole HTTP game;<br>• the fallback answering gold;<br>• a gold frame shared by a person and bots;<br>• a restart during a gold frame | covered; strategy strength is benchmarked (Q3), not gated |
| R-SFX bots | easy and standard bots on the eight further Seafarers scenario profiles (3–4 players, v0.4.7; refined in v0.4.8 across S3/S5/S6/S7/S8). The shared layer covers:<br>• fallbacks for every scenario frame (fog choice, harbor placement, pirate gift, the 7's steal, cloth steal and robber choice, the New World harbor stage);<br>• the robber target set narrowed to the scenario's hints, and robber steals that skip empty hands;<br>• the island bonus valued from the profile's rule;<br>• shared domestic-trade hooks (`BotTradeHooks.allowTrade` / `proposeOffer`) and `keepCandidate` across domestic offers and main plans;<br>• a decision golden that keeps the New Shores profiles command for command unchanged.<br>Each scenario's own strategy is listed in its R-SFX-S* row. Bot-only games finish with a winner (Q1), the release gate counts each scenario's mechanism (Q2), and strength is benchmarked against the fair share (Q3), not gated | `packages/bots/test/sf-scenarios-fallback.test.ts`, `sf-scenarios-fixed.test.ts`, `sf-scenarios-fuzz.test.ts`, `sf-islands-parity.test.ts`, `sf-golden.test.ts`, `trade-hooks.test.ts`, `sf-pirate-islands-gaps.test.ts`, `support.test.ts`, `matrix.test.ts`, `harness-guards.test.ts`, `policy-instrument.test.ts`; `packages/server/test/seafarers-scenario-bots.test.ts` (each profile, each setup mode: bot seats, a leading bot finishes setup and rolls), `bots.test.ts`, `seafarers-scenarios-registry.test.ts` | covered; strategy strength is benchmarked (Q3), not gated |
| R-CK dice / draws | setup settlement + city (city takes the start grant), no development cards or Largest Army, three dice with the event before production, city/settlement production chart, robber hex blocks commodities, commodity shortage, idle robber before the first attack, attack before a 7, gate draws in turn order, VP cards at once, empty decks, off-turn and on-turn hand limits, no play command, science level 3 | `packages/rules/test/ck-dice.test.ts` (R-CK-01…15) | covered |
| R-CK barbarians | strength (metropolis city once), defenders win with ties, defender VP, tied defenders draw (and discard off turn before production), no reward without a defender, weakest group loses a city and its wall, choice of city, metropolis immunity, next group, toppled city, reset and robber entry | `packages/rules/test/ck-barbarians.test.ts` (R-CK-16…25, 51) | covered |
| R-CK knights | recruit, action phase only, activate (cost, freshness), act/reactivate, promote (once per turn, politics 3, supply), move, displace and retreat or removal, chase the robber, knights block roads, sites and routes; an opponent knight closes an open road end like an opponent building (the base connectivity rule of #60), never for its owner | `packages/rules/test/ck-knights.test.ts` (R-CK-26…36) | covered |
| R-CK cities | walls (cost, limit, +2 hand limit), improvement costs and limits, trade level 3 rates, metropolis award/transfer/permanence and free-site rule, commodity theft, domestic commodity trade, 13 VP, paired Player 2 builds and supply trade without domestic trade, 18-per-type paired commodity bank, progress-hand privacy | `packages/rules/test/ck-cities.test.ts` (R-CK-37…50) | covered |
| R-CK games / VIS | simulated 3/4/5/6-player games finish with a 13-point winner; resources, commodities, the 54 progress cards and pieces are conserved; across seeds metropolises, walls, pillage and knight actions occur; every playable progress card is played in the simulated games; profiles implemented and enabled | `packages/rules/test/ck-sim.test.ts`, `packages/rules/test/profiles.test.ts` | covered |
| R-CK progress cards | see the card-by-card map below | `packages/rules/test/ck-progress-{science,trade,politics,privacy}.test.ts` | covered |
| R-CK service | test-only start of a C&K room, `ck-2025.1` engine, idempotent module receipts, catalogued rejection of development cards, private progress hands; the lobby offers both profiles and the room starts through it; easy and standard bot seats, hard refused | `packages/server/test/cities-knights.test.ts`, `packages/server/test/bots.test.ts`, `packages/server/test/cities-knights-bots.test.ts`:<br>• a whole HTTP game at 3 and 5 players;<br>• the fallback answering pillage;<br>• science bonus and progress discard shared by a person and bots;<br>• a restart during a defender draw | covered |
| R-CK bots | easy and standard bots on both C&K profiles. The strategies cover:<br>• the round-2 city;<br>• defending their own cities against the barbarians (knights activated, promoted and recruited as the barbarians approach);<br>• city improvements and metropolises, walls and medicine;<br>• chasing the robber and displacing knights;<br>• all 23 playable progress cards, including Alchemy before the roll and Commercial Harbor offers (only standard plays the interactive cards and Alchemy).<br>Fallbacks answer all 14 C&K frames, discards with commodities and the progress-card limit. In bot-only games with mixed levels, 3–6 players finish with a winner, with no rejected command, stall or idle duty, and conserved resources, commodities, progress cards and pieces (Q1). Over 10 seeds the release gate counts knights recruited and activated, the top improvement level, progress cards played, defended attacks, standard's city loss rate below easy's, metropolises, non-interactive card kinds, and every interactive card type, Alchemy and harbor offers (Q2) | `packages/bots/test/ck-duty.test.ts`, `ck-economy.test.ts`, `ck-model.test.ts`, `ck-decisions.test.ts`, `ck-frames.test.ts`, `ck-cards.test.ts`, `ck-game.test.ts`, `ck-fair.test.ts`, `ck-fuzz.test.ts`, `ck-fallback.test.ts` | covered; strategy strength is benchmarked (Q3), not gated |
| R-CK client | knight/wall actions, two-step knight move, pillage/retreat board arming, SVG knights/walls/metropolises/toppled cities and idle robber, 3D models, prompts (progress discard, aqueduct, defender deck), panel (chart, buy, metropolis site), commodity discard, score points, every event in both locales, sound cues; progress hand (playable, unplayable with reason, direct / target / form plays), the Alchemy, Invention, Crane and Smithing forms, every responder prompt and its privacy, board intents, the merchant piece in SVG and 3D, card faces and strings in both locales | `packages/web/test/cities-knights.test.tsx`, `packages/web/test/cities-knights-progress.test.tsx`; browser runs `scripts/cities-knights/capture.py` and `scripts/cities-knights/progress.py` ([captures](screenshots/cities-knights/README.md)) | covered in headless Chromium; no human playtest |
| R-SF client | ship actions, two-step ship move, pirate targets, gold picker, SVG ships/pirate/tokens, sea targets at the water plane, event text; browser run of a live game (setup ship, ship build, ship move, island bonus, pirate, gold) and the 3/4/6-player maps in SVG and 3D | `packages/web/test/seafarers.test.tsx` (7), `scripts/seafarers/capture.py`, [captures](screenshots/seafarers/README.md) | covered in headless Chromium; no human playtest |
| R-SFX-S2 The Four Islands | `sf-four-islands-2025` (3 and 4 players, SF25 pp. 6–7, `sf-2025.3`): the two 35-hex maps transcribed twice independently from the printed pages and compared cell by cell (identical), checked against the component tables (terrain, discs 20 / 23, 5×2:1 + 4×3:1 harbors, islands 4/6/6/4 and 4/8/7/4, no main island, robber on the 12, pirate on the frame); both starting settlements (with road or ship) on any island, one or two; home islands recorded at the end of setup and published; +2 VP for a player's first settlement on each island that is not one of their home islands, counted per player, none during setup; 13 VP on the own turn; 15 ships, B25 supply and deck; easy and standard bot seats (v0.4.7) | `packages/rules/test/seafarers-four-islands.test.ts` (layouts, topologies, setup on any island, home islands, island bonus, 13 VP), `seafarers-sim.test.ts` (3- and 4-player simulated games), `seafarers-exports.test.ts` (`home` view key), `packages/server/test/seafarers-four-islands.test.ts` (rooms, starts, restart, finish, bot seats), `packages/server/test/seafarers-scenario-bots.test.ts` (a leading bot finishes both setup modes and rolls), `packages/bots/test/sf-four-islands.test.ts` (bot-only games at 3 and 4 players in both setup modes, sea model parity, island bonus counts), `packages/web/test/seafarers-four-islands.test.tsx` (SVG board, help panel), `scripts/seafarers/capture_four_islands.py`; transcription and interpretations in `docs/aegis/work/2026-11-22-seafarers-four-islands.md` | covered; the 4-player right-top island has 8 hexes because two hexes share an edge (interpretation I2); the fixed maps print forest/pasture 3, 11 and 12, the "no 2, 3, 11, 12" limit belongs to the variable setup (S10a, R-SFX-S10a) |
| R-SFX-S3 The Fog Islands | `sf-fog-islands-2025` (3 and 4 players, SF25 pp. 8–9, `sf-2025.3`): the two 42-hex maps (30 known hexes + 12 empty spaces) transcribed twice independently from the printed pages and compared cell by cell (identical), checked against the component tables (known terrain and discs 14 / 17, fog deck sea 2, gold 2, fields 2, hills 2, mountains 2, pasture 1, forest 1 and 10 discs, 5×2:1 + 3 / 4×3:1 harbors, robber on the 12, pirate on the frame); spaces stored as numberless sea and drawn with `ctx.rng` only when revealed, no unrevealed identity in projection, events or snapshot (SFX-S3-P); building a road or ship whose end touches a space reveals it (several: the placer chooses), explorer takes 1 card of the land's resource (gold: own choice, supply permitting), sea gives nothing; moving a ship, settlements and setup roads/ships do not explore (`fogOnMove` off); starting settlements on known islands only; robber on land, pirate on revealed sea only; 12 VP, no island bonus; easy and standard bot seats (bots work out the remaining face-down tiles and discs from the public board and the printed component table only, plan roads or ships to an edge beside an unexplored space (the shortest route to each such edge, ranked by expected value against the rounds needed), protect active `seafarers.explore` ship routes (`onExploreRoute`, `blocksExploreTarget` when `!fogOnMove`) and approach `exploreTarget` edges with free routes, and choose which space to reveal) | `packages/rules/test/seafarers-fog-islands.test.ts`, `seafarers-sim.test.ts`, `seafarers-exports.test.ts`, `packages/server/test/seafarers-fog-islands.test.ts` (rooms, starts, restart, finish, bot seats), `packages/bots/test/sf-fog-islands.test.ts` (whole bot games for 3 and 4 players in both setup modes, reveal counts, replay determinism, remaining-deck inference against the engine, exploration paths against the rules, fog choice), `packages/bots/test/sf-fair.test.ts` (hidden tiles and discs do not change decisions), `packages/bots/test/history-invariance.test.ts` (decisions do not read reveal events), `packages/server/test/seafarers-scenario-bots.test.ts` (a leading bot finishes both setup modes and rolls), `packages/web/test/seafarers-fog-islands.test.tsx`, `scripts/seafarers/capture_fog_islands.py`; transcription and interpretations in `docs/aegis/work/2026-11-23-seafarers-fog-islands.md` | covered; interpretations (OQ-2): several spaces at once → placer chooses, moving a ship does not explore (flag `fogOnMove`), gold explored → explorer picks any resource; setup placements do not explore (work record I8: a reveal during setup would hand out cards or raise frames before the game starts) |
| R-SFX-S4 Through the Desert | `sf-through-the-desert-2025` (3 and 4 players, SF25 pp. 10–11, `sf-2025.3`): the 35-hex (3 players) and 42-hex (4 players) maps transcribed twice independently from the printed pages and compared cell by cell (identical on terrain, discs, islands, sea and harbor hex/side/token), checked against the component tables (terrain 35 / 42 hexes, discs 22 / 27, 5×2:1 + 3 / 4×3:1 harbors) and the SFCN-20 main-island / outlying sub-tables (land and discs; the sea split is not visible on the page, only its sum is checked), robber on the desert (0, -2), pirate on the frame; both starting settlements (with road or ship) on the main island only and on no corner touching a hex of an unexplored region (the main-island corners next to the land strip are excluded too); +2 VP for a player's first settlement in each of the four unexplored regions (land strip 2, small islands 3–5), counted per player, none during setup, a corner touching the desert (main island) and the strip counts for the strip; roads and settlements on the desert as in the base rules; 14 VP on the own turn; 15 ships, B25 supply and deck; easy and standard bot seats (v0.4.7) | `packages/rules/test/seafarers-through-the-desert.test.ts` (topologies, layouts, sub-tables, setup exclusion, per-region bonus, the desert/strip corner, 14 VP, VP token bound 24 / 32), `seafarers-sim.test.ts` (3- and 4-player simulated games), `packages/server/test/seafarers-through-the-desert.test.ts` (rooms, starts, main-island setup, restart, finish, bot seats), `packages/server/test/seafarers-scenario-bots.test.ts` (a leading bot finishes both setup modes and rolls), `packages/bots/test/sf-through-the-desert.test.ts` (bot-only games at 3 and 4 players in both setup modes, sea model parity, island bonus counts, the road plan to the strip behind the desert), `packages/web/test/seafarers-through-the-desert.test.tsx` (SVG board, coastline, help panel, wording), `scripts/seafarers/capture_through_the_desert.py`; transcription and interpretations in `docs/aegis/work/2026-11-23-seafarers-through-the-desert.md` | covered; the sea sub-table (main 8 / 10, outlying 2 / 2) cannot be read from the page, so only its sum against the sea-hex count is checked (interpretation I3); the printed 4-player strip carries gold 10 and the 3-player strip gold 4 (the second gold field is on small island 4); the red-disc rule (6 and 8 not adjacent, not on gold) belongs to the variable setup (S10a, R-SFX-S10a) and is not applied to the printed maps |
| R-SFX-S5 The Forgotten Tribe | `sf-forgotten-tribe-2025` (3 and 4 players on one map, SF25 pp. 12–13, `sf-2025.3`): the 49-hex map (rows 6-7-8-7-8-7-6, the two middle-row protrusions are frame) transcribed twice independently from the printed spread and compared cell by cell (identical on terrain, discs, islands, sea, outline, pirate and all 18 marker positions), recentred once from the transcription origin by (-1, -3), checked against the component table (terrain 49, sea 19, 3 deserts, 2 gold, discs 18, 5×2:1 + 1×3:1 ports, 8 VP tokens); large island 18 hexes all with discs, 12 small-island hexes none, robber on a random desert recorded in the layout, pirate on the sea hex (1, -3); both starting settlements (with road or ship) on the large island, every settlement only on a corner touching a numbered hex, the robber (7 or knight) only to a numbered hex; 18 gift edges (8 VP tokens, 4 development cards = top of the shuffled deck, 6 ports shuffled face up) on land-to-frame edges: building or moving a ship onto one takes it (VP token 1 VP, development card as bought this turn, victory point card counts at once, port through a `seafarers.harbor` frame to an edge beside an own coastal settlement with no shared vertex with another port, held in front of the player when no edge is legal and re-checked after every board change); untaken card identities never appear in a view or event; 13 VP on the own turn, no island bonus; 15 ships, B25 supply; easy and standard bot seats (bots build only on corners touching a numbered hex, weight gift proximity in round-2/ship setup (`tribeSetupBonus`), plan ship routes of up to four ships (easy three) to a gift edge, factor `tribeGiftPlans` into pirate/knight evaluation (`bandit.ts`), move a ship onto a gift edge unless that loses their longest route or lengthens a kept ship plan worth more than the gift (a winning ship move, paid ship, 1-bank-trade + ship, `dev.playYearOfPlenty`, or `freeRoads` ship onto a gift edge that reaches the victory target, counting the VP token and any change of the Longest Trade Route but not a face-down development card, is taken at once via `tribeWinningStep` / `tribeAnswerPending`), also count the gifts a coastal settlement would reach when planning it (`noGiftRoute` aligned with `giftAccessValue`, ignoring the pirate and 0-value ports), and place a taken port by choosing the port that improves their bank rates most; face-down development-card gifts are valued without their identity) | `packages/rules/test/seafarers-forgotten-tribe.test.ts` (topology, gift edges, layout, shift, robber and pirate, initial gifts, 18 positions × build and move, VP tokens, development cards, privacy, harbor placement and holding, disc rules, simulated games), `seafarers-sim.test.ts`, `seafarers-exports.test.ts`, `packages/server/test/seafarers-forgotten-tribe.test.ts` (rooms, starts, privacy, restart with a pending harbor frame, finish, bot seats), `packages/server/test/seafarers-scenario-bots.test.ts` (bot setup and first roll), `packages/bots/test/sf-forgotten-tribe.test.ts` (bot games, gift counts, gift routes compared with the rules, ship moves, harbor placement), `packages/bots/test/sf-fair.test.ts` (hidden gift cards), `packages/web/test/seafarers-forgotten-tribe.test.tsx` (SVG and 3D gifts, panel, harbor intents, help, events), `scripts/seafarers/capture_forgotten_tribe.py`; transcription, coordinate shift, 18-edge table and interpretations in `docs/aegis/work/2026-11-23-seafarers-forgotten-tribe.md` | covered; ships may stop on land-to-frame edges because the frame's inner edge is a sea edge (no engine change, I1); placing a taken port is mandatory while a legal edge exists (SF25 does not say whether it may be declined, I5); "one edge between ports" is read as no shared vertex between harbor edges; the variable setup (blue-outlined hexes without 5/6/8/9) belongs to S10 |
| R-SFX-S6 Cloth for Katan | `sf-cloth-for-catan-2025` (3 and 4 players on one map, SF25 pp. 14–15, `sf-2025.3`): the 42-hex map (rows 5-6-7-6-7-6-5 on the `sf-new-shores-4` outline, the two middle-row protrusions are frame) transcribed twice independently from the printed spread and compared cell by cell (identical on terrain, discs, sea, outline, ports, robber, pirate and all 8 tribe discs; the two files differ only in the island numbers), recentred once from the transcription origin by (0, -3), checked against the component table (terrain 42, sea 18, 2 deserts, 2 gold, discs 20 on land + 8 tribe discs = 28, 9 random-kind ports = 5×2:1 + 4×3:1, 50 cloth tokens); two large islands of 10 numbered hexes and four one-hex islands without discs; robber on the 12-disc fields hex (-2, -1), pirate on the frame; **three starting settlements** (the first two give no cards, then in turn order a third settlement with a road or ship gives the starting cards) on either large island, never on a small island at any time; 8 tribe discs on the small-island vertices each with 5 cloth (10 in the supply pile, 50 in all, conserved); a ship route from an own building to a tribe opens trade once per player and takes 1 cloth at once (others already trading, several routes, ships built, moved or placed in setup all handled), an empty tribe still opens the trade for nothing; rolling a tribe's number pays each trading player 1 cloth before the gold fields, the supply pile covers a short tribe, an empty tribe pays nothing and is not topped up; 2 cloth = 1 VP all game; no Longest Road; ships on a route to a tribe cannot move, ships beyond or beside it can; the robber never enters a small island; the pirate moves only with a route to a tribe and may then take 1 resource card or 1 cloth token; 14 VP on the own turn **or** a turn ending with 5 or more empty tribes: highest score, then most cloth, then a shared victory (**user-decided reading**, SF25 does not rule a full tie; D12); `GameResult.playerIds` and `cause` (`clothExhausted`) are optional so a single-winner target finish keeps its exact output and `game.finished` event; the result screen, statistics, event text, sound cue and survey win rate handle shared winners and show no target score for the cloth ending; 15 ships, B25 supply and deck; easy and standard bot seats (bots build ship routes to tribes with cloth, protect active uncompleted tribe routes during `standard` island ship moves (`tribeMovePlans` via `clothTribePlans(..., Infinity)`), never plan a settlement on a small island, choose the variable-setup robber hex, move the pirate—accounting for own `clothTribePlans` and rival `openTribeRoutes` / `disruptedTribeEdges`—and steal cloth when it completes their own pair, breaks the leader's pair, or no candidate holds cards) | `packages/rules/test/seafarers-cloth-for-catan.test.ts` (topology, layout, tribes, setup, trade, production and the supply pile, scoring, closed routes, robber, pirate and cloth theft, both endings, `GameResult` compatibility, reconnect), `seafarers-sim.test.ts` (3- and 4-player simulated games with 50 cloth conserved), `seafarers-exports.test.ts`, `packages/server/test/seafarers-cloth-for-catan.test.ts` (rooms, starts, three settlements, restart, shared finish after reconnecting, bot seats), `packages/bots/test/sf-cloth-for-catan.test.ts` (whole bot games for 3 and 4 players in both setup modes, planned ship steps against the hints, cloth trade counts, robber choice, tribe plan, pirate, cloth theft, third-settlement starting resources), `packages/server/test/seafarers-scenario-bots.test.ts` (a leading bot finishes both setup modes, chooses the variable-setup robber and rolls), `packages/web/test/seafarers-cloth-for-catan.test.tsx` (SVG and 3D tribes, panel, steal choice, help, events, result screen, sound cues), `packages/bots/bench/survey-records.test.ts` (shared-win accounting), `scripts/seafarers/capture_cloth_for_catan.py`; transcription, coordinate shift, per-cell table and interpretations in `docs/aegis/work/2026-11-24-seafarers-cloth-for-catan.md` | covered; the tie-break after equal score and cloth is **our reading**, not an official rule (D12); when the supply pile cannot cover a short tribe the players are served in turn order from the roller and the rest take less (not ruled by SF25); a tribe that has already run dry still opens trade (nothing to take); "route" closes the ships on any simple path of own ships from an own building to a tribe vertex (roads never count) (interpretation table in the work record); the variable setup (SF25 p. 15) belongs to S10 |
| R-SFX-S7 The Pirate Islands | `sf-pirate-islands-2025` (3 and 4 players on one map, SF25 pp. 16–17, `sf-2025.3`; S7a board and line, S7b pirate, S7c warships and ending): the 49-hex map (rows 6-7-8-7-8-7-6 on the Forgotten Tribe outline, shift (-1, -3); the two middle-row protrusions are frame) with 8 random-kind ports, transcribed twice independently from the printed spread and compared cell by cell (terrain, discs, sea, ports, robber (none), pirate, the 4 × 4 preset markers and the 14-hex pirate route); one preset village and ship on the main island and one fortress (a village under 3 pirate lair tokens, 9 for 3 players, 12 for 4) and one beachhead marker per colour on the western islands (the white set is not used at 3); the deck loses the victory point cards (3 players) or turns them into knights (4); no robber, no Longest Road, no Largest Army; the pirate sails clockwise along the route by the lower die (equal dice: that number) after every roll and attacks the players with a building on its hex: the lower die against the player's warships (`seafarers.pirateGift` for a win, a random card plus one per city for a loss, nothing for a tie); a 7 discards as usual and the roller may steal from any player; **one unbranched ship line** from any own coastal building on the main island to the beachhead and then the fortress, **every new line ship one step closer by the shortest path** (OQ-3: distance over currently empty sea edges, never through another player's building, the pirate not counted), a settlement on the beachhead only once the line is there; **knight cards only convert the line ship closest to the starting village into a warship** (refused with no such ship, one development card per turn, a card bought this turn cannot be played, no robber, not counted for Largest Army); **when the player ends the turn with the line at the own fortress the engine attacks automatically** (one game-rng die against the warships on the line: more removes a lair, fewer removes the 2 ships closest to the fortress, equal removes 1; the turn ends); with the last lair removed the fortress is an ordinary village (production, gold, score, city, roads) and with every fortress recaptured the pirate leaves the game; a player wins at any point of the own turn with the own fortress recaptured **and** 10 VP (the `winCause` hook of S8, cause `fortressRecaptured`; 10 VP alone or a recapture alone never wins; other profiles' output is unchanged); 15 ships, B25 supply; easy and standard bot seats | `packages/rules/test/seafarers-pirate-islands.test.ts` (board, presets, fortress lock, line, shortest path, backtracking, no-walling, D7), `seafarers-pirate-islands-patrol.test.ts` (cruise, attacks, gift, the 7), `seafarers-pirate-islands-warships.test.ts` (conversion, the four attack results, recapture, pirate removal, the ending, line consistency after removal, determinism), `seafarers-pirate-islands-sim.test.ts` and `seafarers-sim.ts` (random legal play to a winner, supply and piece checks, stuck-player measurements in the work record), `seafarers-exports.test.ts`, `packages/server/test/seafarers-pirate-islands.test.ts` (rooms, starts, restarts with a pending `pirateGift` and `sevenSteal`, a whole game, easy and standard bot seats), `packages/bots/test/sf-pirate-islands.test.ts` (bot games for 3 and 4 players, knights as warships, `warshipDefenseValue` cruising-pirate protection and `linePlanScore` hoarding fix, the warship threshold against the rules, the warship plan, winning steps), `packages/bots/test/sf-pirate-islands-gaps.test.ts` (`backtrackBlocked: 'noTarget'` / `'phase'` and backtrack target touching the fortress below `W_eff`), `packages/bots/test/sf-pirate-line.test.ts` and `packages/bots/test/sf-pirate-line-parity.test.ts` (the bot ship line against the rules, bot frames), `packages/server/test/seafarers-scenario-bots.test.ts` (bot seats, a `pirate.gift` answered by the fallback across a restart), `packages/web/test/seafarers-pirate-*.test.tsx` (SVG and 3D warships, banner, route, pickers, knight button, help, log, cue, result), `scripts/seafarers/capture_pirate_islands.py` (browser run in SVG, 3D and on a phone, `docs/screenshots/seafarers-pirate-islands/report.json`), `docs/aegis/work/2026-11-24-seafarers-pirate-islands.md` | **departures from SF25 that are user decisions (2026-11-24)**: **I9** a boxed-in line may move its end ship back with `ship.move` (SF25 says nothing; the move is one per window and keeps the ship count); **I17** nobody may wall off another player's route to the next target (extends "you may not create a longer line to block off other players"), with the exemption that a player's own strict shortest-path extension is never refused; **I21** nobody may build a settlement on another player's ship line; the shortest-path definition (**OQ-3**) is the **user-confirmed reading** of "must take the shortest path"; other readings: the line may start at any own coastal building (SFCN-20 starts at the preset village), the preset ship is the line's first ship (I4), a warship that is moved back stays a warship (I52), the fortress attack is on `turn.end` and cannot be declined (I49), a lost attack removes ships and warships from the end of the line (I51), the cruising pirate counts every warship but the fortress attack only those on the line (I50) |
| R-SFX-S8 The Wonders of Katan | `sf-wonders-of-catan-2025` (3 and 4 players on one map, SF25 pp. 18–19, `sf-2025.3`): the 49-hex map (rows 6-7-8-7-8-7-6, the same outline and shift (-1, -3) as The Forgotten Tribe, the two middle-row protrusions are frame) transcribed twice independently from the printed spread and compared cell by cell (identical on terrain, discs, sea, outline, ports, robber, pirate and all 11 markers), checked against the component table (sea 19, 3 deserts, 2 gold, 5 each of fields, hills, mountains, pasture, forest = 49; 27 discs; 9 random-kind ports = 5×2:1 + 4×3:1; 8 VP tokens; 5 tiles); large island 25 hexes, two small islands (2 and 3 hexes); robber on a desert drawn from the layout rng, **no pirate** (off in the rules); starting settlements only on the large island and never on a Great Wall, Great Bridge or X vertex (setup only; X handled like the other markers); each player's first settlement on each small island 1 VP; **five wonder tiles as a data table** (**OQ-1 resolved by the tiles printed on SF25 p. 1**, no third-party source: Great Wall / Great Bridge need an own building at a marker, Grand Theater 2 cities, Grand Castle 1 city and 6+ VP, Grand Monument 1 city **at a port** plus a trade route of 5+ roads/ships (SFCN-20's "a harbor" is superseded); a cost of 5 resources per level (Great Wall brick 3 lumber 1 grain 1; Great Bridge lumber 3 wool 1 grain 1; Grand Theater wool 3 brick 1 lumber 1; Grand Castle ore 3 brick 1 grain 1; Grand Monument grain 3 ore 2), four levels each); `wonder.choose` takes a tile (one each, nobody else can claim or build it, requirement checked only then), `wonder.build` pays one level and moves the marker, any number per turn; the game ends on the own turn when level 4 is completed (`wonderComplete`) **or** with 10+ VP and strictly more completed levels than every other player (`wonderLead`; 10 VP alone never wins); the new `winCause` hook leaves every other profile's target path and `game.finished` output unchanged and the wonder endings show no target score; D7: the module state, hints and `wonder.*` commands exist only in this scenario; 15 ships, B25 supply and deck; easy and standard bot seats: standard claims the claimable tile with the shortest completion ETA (when only one tile is claimable and an open one is more than twice as fast, it first builds that tile's condition if one affordable build this window reaches it), easy claims at once and picks among the claimable tiles with `topK` 3; both plan toward open tile conditions, build levels and keep the next level's cards when it is close (including across domestic trade offers via `wonderKeepCandidate`), preserve the 5-segment `grandMonument` route during `standard` ship moves (`isWonderProtectedEdge`, while the bot holds no wonder and `grandMonument` is unclaimed), and send any winning build, level, ship move, or multi-step winning takeover (`wondersPhase` / `wondersAnswerPending` for 1 bank trade, `yearOfPlenty`, and `roadBuilding`) at once; only the standard bot also puts the robber on a player close to winning, and both refuse domestic trades with rivals at wonder level ≥ 3 (`wonderAllowTrade`) | `packages/rules/test/seafarers-wonders-of-catan.test.ts` (topology, layout, markers, setup, island bonus, the five requirements with positive and negative cases, one wonder each, costs, levels, both endings, pirate off, D7), `seafarers-sim.test.ts` (3- and 4-player simulated games that build wonders to a winner with a conserved supply), `seafarers-exports.test.ts`, `packages/server/test/seafarers-wonders-of-catan.test.ts` (rooms, starts, setup off the markers, claim, build, restart, completion, easy and standard bot seats), `packages/bots/test/sf-wonders-of-catan.test.ts` (bot games for 3 and 4 players, fixed and variable, claims, the claim exception, winning steps and multi-step takeovers against the rules, the kept wonder cost, trade refusal, plans, Grand Monument route protection and robber defense), `packages/bots/test/keep-candidate.test.ts`, `packages/bots/test/trade-hooks.test.ts`, `packages/server/test/seafarers-scenario-bots.test.ts` (bot seats), `packages/web/test/seafarers-wonders-of-catan.test.tsx` (markers in SVG and 3D, panel, help, events, result screen, cue), `scripts/seafarers/capture_wonders_of_catan.py` (browser run, `docs/screenshots/seafarers-wonders-of-catan/report.json`), `docs/aegis/work/2026-11-24-seafarers-wonders-of-catan.md` | the five tiles are those of SF25 p. 1 (read from the 900 dpi crop; zh-Hant uses SFCN-20's names except 大城堡 for Grand Castle); X vertices are forbidden only in setup; "6+ VPs" counts the claimant's hidden victory point cards; the route of 5 is the longest trade route (it need not start at the port city); a tile is claimed (free) and then paid level by level; the variable setup (SF25 p. 18) belongs to S10 |
| R-SFX-S9 New World | `sf-new-world-2025` (3 and 4 players, SF25 p. 20, `sf-2025.3`, setup mode `variable`): a random layout on the 42-cell frame (`sf-new-world`, no printed ports) built from the layout rng — 19 sea, 5 fields, 4 hills, 4 mountains, 5 pasture, 5 forest, 23 discs (2:1 3:3 4:3 5:3 6:2 8:2 9:3 10:3 11:2 12:1) on land only — checked on 1,000 seeds for counts, deterministic output per seed, islands as connected land components and all red discs (6, 8) separated; red discs that touch are swapped with any black disc that creates no new red adjacency (rng choice; page 20 says "an adjacent black disc", which may not exist or may leave a red pair, so this is the interpretation that always terminates, argument in the work record and a clustered-reds test on 300 seeds); setup stage `harbor` before the starting settlements: players take turns from the start player, each time one random port drawn when its turn comes (10 tokens: 5×2:1 + 5×3:1, face up, the undrawn pool never in a view or event) is placed on a land-to-sea/frame edge sharing no vertex with another port, until 10 are down (no legal edge: the rest go back to the box, tested on a one-hex board); robber beside the board (`-1`) and pirate on the frame (`null`) as drawn on page 20, both in play; starting settlements on one or two islands recorded as home islands, 1 VP for the first settlement on every other island whether or not others are there, no VP token supply limit; 12 VP on the own turn; regeneration of the whole board by the host's proposal with every human seat's consent (one refusal cancels, the host alone cannot, only before the first port, unlimited, a placed port cancels an open proposal, applied with a fresh `secureRng()` as a new revision); 15 ships, B25 supply; easy and standard bot seats (bots place the drawn harbours and cast no redraw vote; a bot about to place the first harbour waits about 8 s so the table can still redraw) | `packages/rules/test/seafarers-new-world.test.ts` (generator on 1,000 seeds, termination, determinism, ports in turn and separated, no-legal-edge, regeneration rules, home islands and bonus, 12 VP, privacy), `seafarers-sim.test.ts` (3 and 4 players to a winner, supply conserved, ten ports, island bonuses), `seafarers-exports.test.ts`, `profiles.test.ts`, `packages/bots/test/sf-new-world.test.ts` (whole bot games for 3 and 4 players, harbour placement, island bonus, starting settlements), `packages/server/test/seafarers-bots.test.ts` (redraw window with a bot starting player), `packages/server/test/seafarers-scenario-bots.test.ts` (bot setup and first roll), `packages/server/test/seafarers-new-world.test.ts` (rooms, 3/4/5/6 players, bot seats, ports over the API, regeneration accept/decline/host alone/lapse, restart mid-harbor stage, 12 VP finish), `packages/web/test/seafarers-new-world.test.tsx` (SVG ports and robber off-board, armed edge board for both renderers, port prompt, host button and vote banner, 1 VP wording, help, events), `scripts/seafarers/capture_new_world.py`; sources, component-table check, generator, interpretations I1–I16 in `docs/aegis/work/2026-11-24-seafarers-new-world.md` | covered; the robber is not drawn until it moves; the 16 VP tokens are not a supply limit; 14 % of random boards are a single island (no bonus) which is what the redraw is for; the variant "further setup options" is not implemented |
| R-SFX-S10a Variable setup (S2, S3, S4) | `sf-four-islands-2025`, `sf-fog-islands-2025`, `sf-through-the-desert-2025` (3 and 4 players, setup modes `fixed` and `variable`; SF25 p. 7, p. 9, p. 11 VARIABLE SETUP): the frame, sea cells, island areas and harbor slots are the printed ones and the terrain, disc and port-token multisets are those of the fixed transcription, so they equal the component tables; the layout rng deals them. S2: land and discs dealt over the four island areas, no 2, 3, 11 or 12 on forest or pasture (low discs placed first, one pass), robber on the 12, port types shuffled on the printed locations. S3: known land and discs dealt over the two island areas, red discs may touch, port locations fixed with shuffled types, robber on the 12, fog deck and its privacy unchanged. S4: deserts, sea cells and the four unexplored regions (islands 2–5) stay as printed (p. 11 order: main island, sea, then the remaining spaces); main-island land, discs and port types are dealt over the main area and the unexplored terrain and discs over the unexplored cells; no two red discs adjacent and none on gold, by bounded retry (1,000 attempts, then the printed arrangement, which satisfies both constraints; measured max 3 attempts over 1,000 seeds); island ids unchanged; `fixed` output byte-identical and draws no randomness | `packages/rules/test/seafarers-variable-setup.test.ts` (1,000 seeds per scenario and player count, fixed regression, termination, 6 simulated variable games), `packages/server/test/seafarers-variable-setup.test.ts`, `packages/web/test/seafarers-variable-setup.test.tsx`, `scripts/seafarers/capture_variable_setup.py`; interpretations V1–V9 in `docs/aegis/work/2026-11-24-seafarers-variable-setup.md` | covered; interpretations: ports keep their printed locations in all three (S4 text says ports are placed randomly in the main-island area, read as the printed coast locations), S4 unexplored hexes fill the printed unexplored cells (the remaining spaces once the sea is placed), no VP token supply is tracked (never exceeded with four fixed regions); S5, S6 and S8 variable setups are R-SFX-S10b |
| R-SFX-S10b Variable setup (S5, S6, S8) | `sf-forgotten-tribe-2025`, `sf-cloth-for-catan-2025`, `sf-wonders-of-catan-2025` (3 and 4 players, setup modes `fixed` and `variable`; SF25 p. 13, p. 15, p. 18 VARIABLE SETUP): frame, sea, small islands and harbor slots as printed; the terrain, disc and port-token multisets are those of the fixed transcription (so they equal the component tables); the layout rng deals them. S5: the 18 large-island hexes are dealt over the large-island area; the three right-edge hexes outlined in blue on p. 13 (the rightmost hex of each of the three island rows: mountains 4, pasture 2, fields 3 as printed) take only discs from 2, 3, 4, 10, 11, 12 (never 5, 6, 8, 9), one pass by construction; small islands, the 18 gifts (VP tokens, development cards, ports) and the pirate stay as printed, robber on a random desert. S6: the 20 land hexes and discs of the two large islands are dealt as one pool over both areas, harbor locations as printed with shuffled types, small islands, tribe discs and cloth as printed; **the starting player picks which of the two 12-disc hexes the robber starts on before the first settlement** (setup stage `robber`, command `cloth.robber`, no pending frame, no randomness; hints, SVG and 3D board targets, EN / zh-Hant text, restart-safe because the stage lives in the setup state). S8: deserts, small islands and sea as printed; the 22 non-desert large-island hexes are dealt over their area, the two land hexes beside the desert (forest 9 and hills 4 as printed on p. 19) get no red disc by construction, harbor locations as printed with shuffled types, robber on a random desert, no pirate; Great Wall, Great Bridge and X markers unchanged; `fixed` output byte-identical and its rng consumption unchanged | `packages/rules/test/seafarers-variable-setup-s10b.test.ts` (1,000 seeds per scenario and player count, page-derived constraint cells, fixed regression and rng use, S6 robber step rules, 6 simulated variable games with supply and 50-cloth conservation), `packages/server/test/seafarers-variable-setup-s10b.test.ts` (rooms, starts, S6 robber choice over the API, restart before and after the choice), `packages/web/test/seafarers-variable-setup-s10b.test.tsx` (lobby, SVG boards, S6 robber targets reachable by both renderers, text), `scripts/seafarers/capture_variable_setup.py` (S6 robber chosen once in SVG and once in 3D); interpretations V10–V20 in `docs/aegis/work/2026-11-24-seafarers-variable-setup.md` | covered; interpretations: S6 "Players choose" is the starting player (not a vote), S6 pools both large islands, ports keep their printed locations in S6 and S8 (S8 text says ports go in the blue area, read as the printed coast locations), S8 shuffles all 22 non-desert main-island hexes within the area; S5, S6 and S8 accept bot seats (see R-SFX-S5, R-SFX-S6 and R-SFX-S8; the S6 bot answers the robber step) |
| R-COMB setup / victory | both combined profiles run `['seafarersCitiesKnights','seafarers','citiesKnights']`; 16 VP (COMB-7); the progress decks replace the development cards; 15 roads and 15 ships, 6 knights, 3 walls, 12/18 commodities and 19/24 resources per kind; settlement then city on the main island, the city takes one card per terrain (CK25 pp. 3, 5; SF25 pp. 2–5) | `packages/rules/test/sfck-clauses.test.ts` (SFCK-P1…P3) | covered |
| R-COMB gold / merchant | a city at gold takes resources only (COMB-8); gold counts as production for the aqueduct and its choice precedes the bonus (SFCK-5); the merchant never stands on gold (COMB-9, CK12-4) | `sfck-clauses.test.ts` (COMB-8, SFCK-5 ×2, COMB-9) | covered |
| R-COMB bandits | before the first attack a 7 moves neither bandit and discards still apply; nothing moves the pirate before then; the printed robber hex produces until the attack places the robber; afterwards a 7 moves the robber or the pirate (COMB-10, CK12-2, SFCK-7); both steal resources and commodities, including commodity-only hands, with card-count weighting, private outcomes and no redraw after snapshot restore (SF25 p. 2, CK25 p. 7, CK-FAQ 34) | `sfck-clauses.test.ts` (COMB-10 ×3, SFCK-7 ×2, pirate/robber theft ×14) | covered |
| R-COMB chases | a robber chase moves the robber only; an active knight next to the pirate's sea hex chases the pirate (also to the frame), which robs as usual; a knight on a coastal intersection of that hex qualifies; the chase needs a knight that can act; Taxation moves the robber only (CK25 pp. 9–10, COMB-6, CK12-7/8, CK-FAQ 63, SFCK-4/8) | `sfck-clauses.test.ts` (SFCK-4, COMB-6 ×3, SFCK-8, CK-FAQ 63) | covered |
| R-COMB knights on routes | a knight crosses the sea along own ships and may end between three sea hexes; roads and ships join only at an own building or the knight's start; recruiting stays on land; a displaced knight retreats along ships; Intrigue reaches a knight touching an own ship (COMB-0/2/3, CK12-5, SFCK-1/2) | `sfck-clauses.test.ts` (COMB-2, SFCK-1, SFCK-2, CK12-5, COMB-0) | covered |
| R-COMB knights and ships | an opponent knight splits the Longest Trade Route and pins both ships; no ship past an opponent knight; an own knight at the last ship closes the route; Diplomacy removes an open ship and the owner re-places it as a ship that counts as built this turn; knight-held ships report `E_SHIP_PINNED_BY_KNIGHT`, building-closed routes `E_SHIP_NOT_MOVABLE`; Road Building places ships, including with no land edges, exhausted road pieces or one road piece left, and caps grants with zero or one ship piece left; snapshot restoration and automated forced placements complete under the same cap (COMB-4/5, CK12-6/9, SF-FAQ 18, CK-FAQ 64–66, SFCK-3/6) | `sfck-clauses.test.ts` (COMB-5 ×2, COMB-4, CK-FAQ 64–66, COMB-0 original case + 5 grant/supply regression cases) | covered |
| R-COMB barbarians / score / hooks | every city on every island counts, knights at sea defend (COMB-1, CK12-3); the score adds island bonus, metropolis, defender, merchant and Longest Trade Route (COMB-7); a VP progress card drawn on the roll wins at once at 16 and not at 13 (inherits R-CK-10a); overlapping `allowBuilding`, `bankRate` and `discardLimit` compose | `sfck-clauses.test.ts` (COMB-1, COMB-7 ×2, 3 overlap cases) | covered |
| R-COMB paired | Player 2 moves a ship, plays progress cards, trades with the supply only, has no Alchemy, and may chase the pirate (SF56-25 pp. 2–3, CK56-25 pp. 3–4) | `sfck-clauses.test.ts` paired block (2) | covered |
| R-COMB games / VIS | simulated 3/4/5/6-player games reach 16 points and conserve resources, commodities, the 54 progress cards, buildings, knights, 15 roads and 15 ships, every knight touching an own road or ship; across the four games gold, ship moves, the pirate, its chase, the merchant and island bonuses occur; pirate theft private, progress hands hidden, gold public | `packages/rules/test/sfck-sim.test.ts` (5), `sfck-clauses.test.ts` (VIS-COMB1/2) | covered |
| R-COMB service | lobby offers and resolves both profiles (either expansion order), easy and standard bot seats, hard refused; a game starts on `sf-ck-2025.1` with 16 VP and both bandits waiting; setup over the API; idempotent receipts; a catalogued, durable `E_PIRATE_INACTIVE`; private progress hands | `packages/server/test/seafarers-cities-knights.test.ts` (2), `rooms.test.ts`, `session.test.ts`, `packages/rules/test/profiles.test.ts`, `packages/server/test/bots.test.ts`, `packages/server/test/seafarers-cities-knights-bots.test.ts`:<br>• a whole HTTP game at 3 and 5 players;<br>• the fallback answering pillage, gold and a 7 with both bandits in play;<br>• science bonus, progress discard and gold shared by a person and bots;<br>• a restart during a defender draw (3–4 players) and a gold frame (5–6 players);<br>• `hard` refused on both profiles | covered |
| R-COMB bots | easy and standard bots on both combined profiles, built from the Seafarers and Cities & Knights strategies. The combination layer adds:<br>• one bandit target set, so a 7 after the first attack and a knight's chase move the robber or the pirate as the pending frame allows (standard picks the better of the two, easy moves only the robber);<br>• chasing the pirate with an adjacent knight (standard only, conservative conditions);<br>• a combined setup score: the round-1 settlement as in Seafarers, the round-2 city as in Cities & Knights, both with the island bonus;<br>• a score penalty (`rescore`) for knight positions that block the bot's own ships or island building sites. It only reorders candidates and never removes one.<br>Fallbacks answer every base, Seafarers and Cities & Knights frame, including a pirate chase's `moveRobber` and the discard on a 7 before the first attack. In bot-only games with mixed levels, 3–6 players finish with a winner, with no rejected command, stall or idle duty, and conserved resources, commodities, progress cards and pieces (Q1). Over 10 seeds the release gate counts paid ships, the island bonus, standard and easy ship builders, gold answers, knights recruited and activated, the top improvement level, progress cards played, defended attacks and metropolises (Q2); the pirate chase, the gold-field city, `sfckRobberTargets` `'pirate'` / `'robber'` branches, and SFCK/SF `preroll` knight boundaries are rare in simulated games and are pinned by fixed boards instead (proving strategy rather than fallback selection), alongside `reason: 'profile'` refusal coverage in `support.test.ts` | `packages/bots/test/sfck-duty.test.ts`, `sfck-strategy.test.ts`, `sfck-game.test.ts`, `sfck-fair.test.ts`, `sfck-fuzz.test.ts`, `sfck-fallback.test.ts`, `sfck-coverage-gaps.test.ts`, `support.test.ts` | covered; strategy strength is benchmarked (Q3), not gated |
| R-COMB client | pirate chase action and board arming, bandit targets narrowed to the chased bandit (prompt and selection name it), knight on a sea intersection in SVG and on the ship deck in 3D, pirate status in the C&K panel, score marks together, events and errors in both locales; browser run of a lobby-created game with the chase in SVG and 3D on desktop and phone (3, 4 and 6 players) | `packages/web/test/seafarers-cities-knights.test.tsx` (8), `scripts/seafarers-cities-knights/capture.py`, [captures](screenshots/seafarers-cities-knights/README.md) | covered in headless Chromium; no human playtest |
| R-TB-FR / R-TB-HB | Friendly Robber (TB25 p. 4): protected 2-VP players, desert fallback, Knight; Harbors of Katan: Strongest Ports award, 11 VP | `packages/rules/test/tb-variants.test.ts` (10 fixtures + 6 simulated games) | covered |
| R-TB-FI | Fishing on Katan (pp. 9–10): lake in the inner area, six grounds on the printed frame valleys, 29 tokens + boot, setup fish, production order, 7-token swap, refill, boot transfer and +1 VP, five fish actions, privacy | `packages/rules/test/tb-fishing.test.ts` (20 + 2 simulated games), `packages/web/test/tb-fishing.test.tsx` (5) | covered |
| R-TB-RV | Rivers of Katan (pp. 11–12): fixed river tiles, 2 sharing the 12 hex, robber on a swamp, 7 bridge sites, setup/bridge gold, bridge limits, coins (buy/sell/trade), wealth tiles | `packages/rules/test/tb-rivers.test.ts` (18 + 2), `packages/web/test/tb-rivers.test.tsx` (3) | covered |
| R-TB-MT | Merchant Trains (pp. 13–14): watering hole and starts, wagon collection, ordered public bids, majority / most-voted / top bidder / active player, no branching, merging, +1 VP between wagons, wagon road weight | `packages/rules/test/tb-trains.test.ts` (14 + 2), `packages/web/test/tb-trains.test.tsx` (2) | covered |
| R-TB-BA | Barbarian Attack (pp. 15–19): printed numbers and areas, city setup, barbarian landing, conquest (production, building, VP, ports), 7 steal, four cards, knight moves, expel / prisoners / dice ties / knight losses | `packages/rules/test/tb-barbarians.test.ts` (22 + 2), `packages/web/test/tb-barbarians.test.tsx` (3) | covered |
| R-TB-TR | Traders & Barbarians (pp. 20–24): interior paths, X sides, sites and stacks, 5 gold, wagon on the setup city, 2/12 reroll, 7 barbarian move and robbery, Knight / Swift Journey, upgrades, movement costs, deliveries, drive-off | `packages/rules/test/tb-traders.test.ts` (18 + 2), `packages/web/test/tb-traders.test.tsx` (4) | covered |
| R-TB-SRV | ruleset resolution by parts, setup over the API for every scenario, module receipts, projection privacy; easy and standard bot seats in the eight playable profiles (a bot room can switch to each), none in the event-card rows, hard refused | `packages/server/test/traders-barbarians.test.ts`, `packages/server/test/bots.test.ts`, `packages/server/test/rooms.test.ts` | covered (SQLite) |
| R-TB-BOT | easy and standard bots on the eight playable profiles, one strategy per part composed in rules order. The strategies cover:<br>• Friendly Robber targets and Strongest Ports (standard values the ports);<br>• Coins: buying the missing resource, selling to leave Poor (standard), gold valued by side in offers, the Traders toll reserve;<br>• Fishing: spending fish, the old boot, the token swap (standard), setup next to the fish;<br>• Rivers: bridges (planned routes skip bridge spots once no bridge is left), river settlements and the wealth ranking (standard);<br>• Merchant Trains: bids from spare wool and grain (easy bids 0), assignments and placements, train roads and settlements between wagons (standard);<br>• Barbarian Attack: cards, knight moves, captures, Treason and the boost (standard);<br>• Traders & Barbarians: wagon routes with tolls, deliveries, upgrades, boosts and drive-offs (standard), barbarian knights and Swift Journey, no Longest Road plan.<br>Fallbacks answer all 17 rows of the T&B duty table: end-of-turn frames (votes, knights, wagon), sequential frames only by `responders[0]`. Q1 and Q2 as above; the four event-card rows are refused even when every part is ready | `packages/bots/test/tb-support.test.ts`, `tb-duty.test.ts`, `tb-fallback.3p.test.ts`, `tb-fallback.4p.test.ts`, `tb-game.test.ts`, `tb-coins.test.ts`, `tb-rivers*.test.ts`, `tb-variants*.test.ts`, `tb-fishing*.test.ts`, `tb-trains*.test.ts`, `tb-barbarian-attack*.test.ts`, `tb-traders*.test.ts`, `shared-tb.test.ts`; `packages/server/test/traders-barbarians-bots.test.ts`:<br>• a whole HTTP game of `tb-merchant-trains-2025` through end-of-turn votes;<br>• the fallback stopping a wagon after a rejected step;<br>• `wagonBid` (in turn) and `wagonAssign` (at once) shared by a person and bots, person first and bot first;<br>• a restart in the middle of a wagon move;<br>• `hard` refused on all eight profiles | covered; strategy strength is benchmarked (Q3), not gated |
| R-EP-BOT | easy and standard bots on the five Explorers & Pirates profiles (3–4 players), one strategy per mission. The strategies cover:<br>• Land Ho!: settlers, exploration, harbours, gold;<br>• Pirate Lairs: variable setup, pirate frames, tribute, chasing, crews and lair capture;<br>• Fish: the fish roll, loading and delivery;<br>• Spices: farm crews and spice delivery;<br>• the full game: all of the above on the three mission tracks;<br>• v0.4.8 E8 tactics (PR #270): `ep.unload` / `ep.swap` harbour staging for settlers and crews (`harborStaging`, `cargoPhaseGuard`, unified `canStep`), `standard` proactive gold-coin domestic offers (`explorersPiratesTrade.proposeOffer` keeping ≥ 1 tribute coin), pirate loaded-ship & shoal/spice route blocking (`pirateHexScore`), lair Hero tie-break & `ep.pickCrew` reuse (`missions/lairs.ts`), and `rollWanted` export for fish-roll priority (`missions/fish.ts`).<br>Fallbacks answer every pending frame and forced action; Q1 (bot-only games with mixed levels and a fallback-only seat) and Q2 (mission mechanics over 10 seeds) as in `docs/aegis/work/2026-11-21-bots-explorers-pirates.md` | `packages/bots/test/ep-*.test.ts` (including `ep-decisions.test.ts`, `ep-pirate.test.ts`, `ep-fair.test.ts`, `ep-route.test.ts`); `packages/server/test/explorers-pirates-bots.test.ts` | covered; strategy strength is benchmarked (Q3), not gated |
| R-CHAT | audience, deduplication, length/rate limits, mute isolation, epoch isolation, paging, verbatim markup | `packages/server/test/chat.test.ts` | covered |
| R-TRADE | concurrent responses, revised terms, inventory changes, withdrawal, expiry, counteroffer settlement | `packages/rules/test/trade.test.ts` (engine) | covered at engine level; multi-client browser race not yet observed |
| U-01, U-02, U-05 | rendered layout, mouse/keyboard/touch selection, dense content | `packages/web/test/*.test.tsx` (jsdom), `docs/screenshots/`, and the P1B headless Chromium captures below | **partially covered** — captured layouts and DOM pointer/keyboard contracts; no physical touch, rotation or pointer-device acceptance |
| U-03, U-04, U-06, U-07, U-08 | devices, assistive technology, measured responsiveness, novice/expert playtests | – | **not covered** |
| U-I18N | both locales for every flow, draft-safe switching, catalog parity | `packages/web/test/i18n.test.ts` and the protocol-list coverage test | **partially covered** — no IME or mixed-locale session |
| Container | image builds, runs non-root, health, volume persistence, SIGTERM, PostgreSQL mode | `docker build`, `docker run`, `docker compose -f docker-compose.postgres.yml`, `scripts/smoke.mjs` | covered (see `docs/EVIDENCE.md`) |

## Board visual spike evidence — 2026-10-28

The [P1A report](aegis/work/2026-10-28-board-visual-spike/p1a-report.md),
[P1B report](aegis/work/2026-10-28-board-visual-spike/p1b-report.md) and
[curated source metadata](aegis/work/2026-10-28-board-visual-spike/p1b-evidence.json)
record unit/DOM tests and the final P1B production build in headless Chromium.
The capture run completed 47 PASS, 0 FAIL, 0 BLOCKED and 3 NOT RUN cases:
24 static states (19/30 hexes, zh-Hant/en, six viewports, DPR 1), six event
videos/traces, six 30-second active-frame windows, reduced-motion/idle checks,
and engine-projected theft views for three seats plus an outsider. Captures
are review candidates, not accepted visual baselines; canonical screenshots
were not replaced. The [D1 decision](aegis/work/2026-10-28-board-visual-spike/d1-decision.md)
retains SVG provisionally and leaves the conditional GPU comparison unstarted.

| Acceptance family | Evidence covered | Remaining scope / status |
| --- | --- | --- |
| E01–E10 | Cursor/baseline, ordering, stale responses, recovery, new-game reset, bounded queue, cancellation, lifecycle and rejected/unknown/preview contracts in unit/DOM tests; production history baseline and new roll/build/production capture | **partially covered** — native recovery/receipt races and complete real-client flow are not established by fixture replay |
| I01–I07 | CSS-pixel projection math, DOM drag/pinch/cancel, ambiguity picker, keyboard preview/confirm, resize/fit and non-interactive overlay | **partially covered** — native touch/pinch/rotation, 200% text zoom and full browser input matrix remain unverified; I06 GPU comparison NOT RUN |
| V01–V07 | 24 static captures, building/road/production middle frames, aggregate/empty-grant and neutral-theft tests, selected before/after videos | **partially covered** — human judgment of thickness, causality, receipt readability, dense/zoomed-board clarity and interference remains NOT RUN |
| A01 / A05 | Initial/changing reduce in Chromium, lifecycle cancellation, no-focus/no-pointer overlay, authorized projections and identical neutral theft overlay across three seats/outsider | **covered in the stated automated scope** — complete keyboard journey, 200% text zoom, screen reader and accessibility scan/manual acceptance remain NOT RUN; English still retains static HTML `lang=zh-Hant` |
| P01–P07 | Six local active-window captures; idle/reduce application RAF delta zero; 24 flight cap and zero particles in DOM; no GPU dependency | **partially covered** — reference hardware, true background 30 s, registry/heap/GPU trends, three cold-cache loads, 100-input paint, six-client RTT/ack and DPR 2/3 acceptance remain NOT RUN |

Local active rAF interval p95 was 8.6–8.9 ms, with maxima 58.4–108.2 ms
(P0 control p95 8.5 ms). These scheduling proxies use different presentation
windows from P0 and are not GPU render time. Reference mobile hardware,
60 Hz/power calibration and full hardware inventory were unavailable; no
performance acceptance or absence of stutter is claimed. See the
[P3 record](aegis/work/2026-10-28-board-visual-spike/p3-acceptance.md) for the
final integration gate and explicit M0–M4 status.

## Test commands

```bash
pnpm --filter @katan/rules test        # 93 rules fixtures
pnpm --filter @katan/server test       # 73 service fixtures (SQLite)
pnpm --filter @katan/protocol test
pnpm --filter @katan/web test          # client component tests

# Replay the whole service suite against PostgreSQL
TEST_POSTGRES_URL=postgres://user:pass@host:5432/db pnpm --filter @katan/server test
```

## Deliberate interpretations

These are decisions the source material leaves open; they are recorded so a
reviewer can challenge them rather than discover them by accident.

- **Longest Road is a trail, not a simple path.** The specification says "along
  a legal trail, without counting a piece twice or summing independent
  branches", so a closed loop counts its full length and a branch contributes
  only its two longest arms. `longestRouteLength` implements exactly that.
- **Award ties with no incumbent go to the earliest seat.** A tie while an
  award is held keeps it with the incumbent (source-derived). When the
  incumbent has lost eligibility and two players tie at the same new value, the
  lowest seat index takes the award, because the snapshot does not record which
  player reached the value first.
- **Setup order starts play with the first placer.** Round 1 runs forward and
  round 2 runs in reverse, so the player who placed the first settlement is also
  the last to place in round 2; play then begins with that seat.
- **Bank shortage** follows B25 p.6: when the bank cannot pay every entitled
  player, nobody receives that resource; when exactly one player is entitled,
  they receive whatever remains.
- **Year of Plenty on a short bank** grants only what the bank holds: one pick
  when a single card remains, and the card cannot be played while the bank is
  empty (it stays in hand). The rulebook assumes a stocked bank; this keeps the
  effect from waiting forever on cards that do not exist.

### Seafarers interpretations and open fixtures

- **Frame cells.** Each New Shores outline is a full hexagonal block of
  cells, but the corner frame pieces at both ends of the middle row carry a
  hex-shaped bump; those two cells are frame, which reconciles the outlines
  with the printed component tables (37 → 35, 44 → 42, 58 → 56 hexes). The
  pirate is printed on the right-hand bump, so it starts on the frame
  (`board.pirate = null`).
- **Frame edges are sea for ships.** The topology's boundary edges are the
  frame's inner edge; SF-FAQ 15 allows ships there.
- **Robber on land only.** B25 says "a new hex"; with sea hexes on the board
  the robber is limited to terrain hexes and sea hexes move the pirate.
- **Pirate must move.** It goes to a different sea hex or to the frame; the
  frame is one place, so the pirate cannot "move" from the frame to the frame.
- **Gold shortage ordering.** SF25 gives none: gold is resolved after normal
  production, and entitled players choose one after another in turn order
  from the roller, each taking from the remaining supply; a player facing an
  empty supply receives nothing (`gold.chosen` reports the shortfall).
- **5–6 island outlines.** The SF56-25 map outlines `6`+`12` and `3`+`10`
  with the sea hex between them as one area each; the bonus treats each area
  as one small island, as SF25 p. 4 defines small islands by their outline.
  The VP token count agrees: SF56-25 supplies 48 tokens = 4 small islands × 6
  players × 2, just as SF25's 18 (3 players) and 24 (4 players) are 3 small
  islands × 3 or 4 players × 2.
- **5–6 main island.** Built with the engine's Katan 5–6 variable procedure
  (shuffled terrain, shuffled number discs on the non-desert hexes, robber on
  the first desert), the same simplification as gap 3 for the base board; the
  B56-25 A–Z disc order is not modelled. Ports are shuffled over the 11
  marked positions. Because the discs are shuffled, the red 6 and 8 may land
  on adjacent hexes; SF25 p. 5 forbids that only for its own variable setup,
  and B56-25 avoids it through the A–Z spiral, which the engine does not use.
- **Open fixture — ship circles (SF25 p. 2 vs SF-FAQ 18).** SF25 defines an
  open end as one not next to an own ship or building; SF-FAQ 18 calls every
  ship of a building-less circle open and lets the end ships of a loop back to
  one building move. The engine follows SF25 (no ship of a circle or loop
  moves). `seafarers-ships.test.ts` pins the circle and
  `seafarers-clauses.test.ts` the loop back to one building (FAQ 18 special
  case 1); flipping them needs a confirmed 2025 clarification.
- **Roads and ships keep separate supplies.** 15 roads and 15 ships per
  player; a ship never uses up a road piece or the reverse, also for Road
  Building (`seafarers-clauses.test.ts`).
- **A queued gold frame on an empty supply.** When a gold frame activates
  behind another frame and the supply is already empty, every entitled player
  is skipped with `gold.chosen` reporting the shortfall, exactly as when the
  frame is created on an empty supply.

### Explorers & Pirates clause map

Every clause of the transcription ([work record, "Rule clauses"](aegis/work/2026-11-02-explorers-pirates.md#rule-clauses-paraphrased)) maps to at least one fixture. R-EP-01…24 are in `packages/rules/test/ep-rules.test.ts`, R-EP-25…58 in `ep-clauses.test.ts`, layout in `ep-layout.test.ts` and VIS in `ep-privacy.test.ts`.

| # | Clause | Source | Fixtures |
|---|---|---|---|
| 1 | Production, Action, Movement; no trading or building while moving | EP25-M p. 3, EP25 p. 8 | R-EP-04 |
| 2 | 2 gold at the start | EP25-M p. 3 | layout: pieces, resources and 2 gold |
| 3 | 1 resource per building; 1 gold to a player who receives nothing | EP25-M p. 5, EP25 p. 8 | R-EP-01 |
| 4 | 7: discards only; Land Ho! has no pirate and no theft | EP25-M p. 5 | R-EP-02 |
| 5 | Supply 3:1, 3 → 1 gold, twice 2 gold → 1 resource | EP25-M p. 5, EP25 p. 9 | R-EP-03 |
| 5a | Domestic trades may include coins | EP25 p. 9, EP25-M p. 5 | R-EP-49, R-EP-50; web: coins in an offer |
| 6 | No road or settlement touching an unexplored hex | EP25-M p. 5, EP25 p. 9 | R-EP-25 |
| 7 | Harbour settlement: own coastal settlement, 2 VP, at most 4, 1 large or 2 small | EP25-M p. 6, EP25 p. 9 | R-EP-05, R-EP-26, R-EP-48, R-EP-51 |
| 8 | Ship: empty sea edge at an own harbour, not next to fog; none left → return one with its cargo | EP25-M p. 6, EP25 p. 9 | R-EP-06, R-EP-27 |
| 9 | Settler and crew onto an empty slot; a piece returned only when every slot is full | EP25-M p. 6, EP25 p. 10 | R-EP-07, R-EP-28, R-EP-48 |
| 10 | 4 MP (6 with 1 wool); 2 ships per edge, passing allowed, and the movement must be able to end on a legal edge (interpretation 15); finish one ship before the next | EP25-M p. 6, EP25 p. 10 | R-EP-08, R-EP-12, R-EP-29, `ep-strand.test.ts` |
| 11 | Load, unload, swap: no MP, mid-move, own adjacent harbour; pieces to and from an explored hex | EP25-M p. 6, EP25 p. 11 | R-EP-30, R-EP-51, R-EP-24, R-EP-41 |
| 12 | Exploring flips the hex, ends the move; disc, lair, sacks or nothing; 1 resource or 2 gold | EP25-M p. 7, EP25 p. 12 | R-EP-09, R-EP-10, R-EP-31…34 |
| 13 | Settler ship founds a settlement, ship and settler return; distance rule | EP25-M p. 7, EP25 p. 12 | R-EP-11, R-EP-35, R-EP-39, R-EP-52 |
| 14 | Pirate: place, move or replace; not next to the starting island, frame or Council; theft with a choice; gold from an empty hand; scares a haul | EP25 p. 8, EP25-M pp. 9–10, 15 | R-EP-15, R-EP-16, R-EP-23, R-EP-36, R-EP-37 |
| 15 | Tribute 1 gold per ship once per turn; none for building | EP25 p. 10 | R-EP-17, R-EP-38 |
| 16 | Chase by an unmoved ship; a 6 activates the roller's pirate; the ship may move afterwards | EP25 p. 11 | R-EP-18, R-EP-47, R-EP-58 |
| 17 | Gold fields closed until captured, then 2 gold per building | EP25 pp. 8–9, 13 | R-EP-39, R-EP-19 |
| 18 | Lairs: 3 crews, rewards clockwise, hero roll-off (crews, then reroll), token number | EP25 p. 13, EP25-M pp. 11–12 | R-EP-19, R-EP-40…42, R-EP-53…56 |
| 19 | Fish roll once per Movement phase; no haul where one lies, at the pirate or from an empty supply; delivery | EP25 p. 14, EP25-M p. 15 | R-EP-21, R-EP-22, R-EP-23, R-EP-43, R-EP-44 |
| 20 | Spice farms: crew stays, 1 sack per player, delivery +1 per sack, the three abilities | EP25 p. 14, EP25-M pp. 17–18 | R-EP-24, R-EP-44, R-EP-45, R-EP-52, R-EP-57 |
| 21 | Council of Katan: anchors top and bottom, no pirate | EP25 pp. 4, 7, EP25-M p. 17 | R-EP-22, R-EP-36, R-EP-44, layout |
| 22 | Mission tracks: stacking, printed values, bonus tile, tie to the bottom marker | EP25 p. 13, EP25-M p. 9 | R-EP-20 |
| 23 | Variable setup order and starting resources | EP25 p. 7, EP25-M p. 9 | R-EP-14, layout: harbour marks |
| 24 | Victory: target on the own turn; reached on another's turn counts at the start of the own turn | EP25 p. 15 | R-EP-13, R-EP-46, R-EP-56, R-EP-57 |

Every clause above has a fixture; none is open.

### Explorers & Pirates interpretations and source notes

Each item is numbered as in [the work record](aegis/work/2026-11-02-explorers-pirates.md#contradictions-gaps-and-interpretations).

1. **Pirate lair numbers: provisional — maintainer decision 2026-11-03.**
   CN3085 does not print the six lair numbers. The only lair back shown
   is a "3" (EP25 p. 4). The engine uses 2, 3, 5, 6, 8, 11, taken from a
   secondary source for the 2013/2020 edition. The maintainer accepted the
   list as provisional, so Pirate Lairs, Fish for Katan and the full game
   are enabled. The values live in one constant (`LAIR_TOKENS` in
   `packages/rules/src/modules/explorersPirates/core.ts`, pinned by
   R-EP-42), so a correction changes one line.
2. **Resolved source note — Fish for Katan Council.** The Fish map
   (EP25-M p. 14) does not draw the Council of Katan, but the mission needs
   it for deliveries (EP25 p. 14; EP25-M p. 15). The Spices and full maps
   (EP25-M p. 16; EP25 pp. 6–7) both print it at `(0,0)`, the same cell on
   the shared grid, and the Fish table lists one sea hex fewer than Pirate
   Lairs, whose grid it reuses (19 against 20). That missing sea is the
   Council, so it is placed at `(0,0)`.
3. **Resolved source note — Spices parrot discs.** The Spices disc table reads
   "9: 2", yet its own total is 6 and the component list (EP25 p. 3) has
   one 9. The component list and the total agree, so the region uses one 9.
4. **No gold compensation on a 7** (EP25 silent; a 7 produces nothing).
5. **Gold from a gold field counts as receiving.**
6. **Several unexplored hexes at once** are all flipped, in hex order.
7. **No ship on an edge whose end touches an unexplored hex.**
8. **Track overflow** past the last space is lost; the bonus tile needs a
   marker off the start space.
9. **Tribute without gold** blocks that step.
10. **Empty supplies** pay nothing (resources, 148 coins, 6 hauls).
11. **Coins in player trades** (EP25 p. 9: "any combination of resources and
    coins") use the `tradeGoods` hook shared with Traders & Barbarians:
    offers carry `giveGoods` / `wantGoods`; the declaring module and current
    holdings are checked at proposal, revision, consent and settlement.
12. **Making room returns exactly one piece** (EP25 p. 10). The player names
    it. A settler needs an empty holder, so only a single large piece can
    make room for it; two small pieces cannot. Removal is allowed only when
    no holder has room for the new piece, and a piece must be in the supply
    to be built (the limit is checked before the removal).
13. **Extra move.** The tool card reads "+1-2 extra spaces" (EP25 p. 2,
    component overview); the text says 1 wool lets a ship move "up to six
    edges" (EP25 p. 10). The engine allows up to 6 (4 + 2), and the ship may
    stop earlier.
14. **Extra move with Swift Voyage.** EP25 gives no rule for combining
    them; the bonuses add (4 + 2 wool + 2 with both farms = up to 8).
    Unsourced; recorded as an interpretation.
15. **A movement must be able to end legally; a ship with no way out stops
    on the full edge** ([#97](https://github.com/cxyfer/katan/issues/97),
    `ep-2025.2`; unsourced interpretation, maintainer decision 2026-11-05).
    EP25 p. 10 lets a ship pass ships but end only on an edge with at most one
    other ship; it does not say what happens when a ship with MP left cannot
    reach such an edge. `ep-2025.1` checked one step ahead only, so a ship
    could sail onto a full edge with no step left, and `turn.end`, the ship
    switch and the fish roll were refused for good.
    - A step onto a full edge is offered and accepted only if, from there,
      the ship can still reach a legal stop with the MP it already has: a
      non-full edge (an exploring step always targets one and ends the move),
      or a site where its settler aboard can found (founding removes the
      ship). The search models fullness (the moving ship is not counted),
      tribute once per ship and turn (1 coin while unpaid) and the pirate's
      current hex. Otherwise `ep.moveShip` returns `E_EP_EDGE_FULL`;
      `E_EP_TRIBUTE` only when the step needs tribute the owner cannot pay.
    - An extra move not yet bought does not count as MP: to sail a longer
      route through full edges, buy the wool first. A settler that could still
      be loaded from a harbour on the way does not count either; only one
      already aboard does.
    - The ship in motion on an edge with two other ships must sail on while
      it has a way out: a step, a founding site, or a step that buying the
      extra move (1 wool, affordable and not yet bought) would open. The
      `stranded` hint means exactly this. With none of these, `turn.end`, a
      ship switch or the fish roll ends its movement where it is, leaving three
      ships on that edge. There is no deadline for the third ship to leave;
      other ships may pass that edge but not stop there, and the ships on it
      sail off normally in later turns.
    - The rescue is not only for old saves: a later legal command can also
      take the last exit away. Example (Land Ho!, issue map): p1 has four plain
      settlements and no wool; ship x with a settler sails 58 → 33 → 34 (full)
      → 2 (full), allowed because x can found at intersection 3; ship y with a
      settler on edge 83 then founds at 64, reaching the five-settlement
      limit, so x has no founding site left and may stop on edge 2 with three
      ships there. No new limit on `ep.found` is added for this.
    - Why: an unended movement must not freeze the table. Taking the ship back
      to its last legal stop would mirror the table, but a saved game does not
      record where the ship came from, so it could not free games already
      stuck. Unfinished `ep-2025.1` games run this behavior (SPEC §7.3).
      Pinned by `packages/rules/test/ep-strand.test.ts` (every profile) and the
      restart case in `packages/server/test/explorers-pirates.test.ts`.

### Cities & Knights interpretations and open fixtures

- **Barbarian strength (CK25 p. 11 vs CK-FAQ).** The FAQ writes b = s + m
  (cities plus metropolises); CK25 counts cities "including metropolis
  cities" and its worked example counts a metropolis city once. The engine
  follows CK25 (R-CK-16). CK25 p. 8 also says "each metropolis on the board
  adds to the barbarians' strength"; this **resolved** as the metropolis city
  being counted as a city, not as an extra point. The p. 11 example figure
  shows blue 2 cities + 1 basic knight, red 2 cities + 1 basic knight, white
  1 city carrying the green metropolis, and orange no city + 1 strong knight:
  5 cities in all, matching the caption "total strength is 5 (5 cities)". An
  extra +1 per metropolis would give 6. The engine is correct as is.
- **Tied loss pillages only who can lose a city.** When the weakest group is
  tied, only players who have a city that can be pillaged lose one; a player
  with only settlements, or whose city is a protected metropolis, is skipped
  (R-CK-22, R-CK-23).
- **Promoting is once per knight per turn.** A knight promoted in this window
  cannot be promoted again until the next one (R-CK-30; `E_KNIGHT_PROMOTED`).
- **Event die faces are a source gap.** CK25 shows the die but does not list
  its faces; the engine uses the C&K component die (three ship faces, one
  city gate per track) and records each roll in the snapshot.
- **No reward without a defender.** When the defenders hold but no player
  contributed an active knight (only possible with no city on the board), no
  Defender of Katan is named and nobody draws (R-CK-19).
- **Metropolis site check.** A level-4/5 purchase needs a free own city only
  when it would award the metropolis; a later level 4 that awards nothing is
  allowed without one (R-CK-43).
- **Draws before discards.** On a city gate all entitled players draw in turn
  order from the roller first; off-turn players then discard down to four
  before production continues (R-CK-12, R-CK-51).
- **Hand limit for 5–6.** CK56-25 does not change the progress hand limit, so
  it stays at 4 (the roadmap draft assumed 5).
- **Aqueduct.** "Receives no cards" includes commodities; it does not apply on
  a 7, and later players facing an empty supply are skipped (R-CK-15).
- **Merchant piece.** CK25 p. 7 mentions the merchant's VP; the piece enters
  only through the Merchant progress card (P3, below).

#### Progress cards and the merchant (P3)

Card text is paraphrased from CK25 pp. 6–7 and 10–16 (names follow CK25;
the older FAQ names Bishop, Deserter and Diplomat map to Taxation, Treason and
Diplomacy). Page numbers, FAQ entries used and unused are in
[the work record](aegis/work/2026-11-02-cities-knights-progress.md). The
fixtures are in `packages/rules/test/ck-progress-science.test.ts` (science),
`-trade.test.ts` (trade), `-politics.test.ts` (politics, timing) and
`-privacy.test.ts` (VIS-PC); the 3/4/5/6-player simulated games play every
card type (`ck-sim.test.ts`).

| Deck | Card (copies) | Fixtures |
|---|---|---|
| Science | Alchemy (2) | PC-AL1 dice and event die, PC-AL2 red die drives the draws, PC-AL3 timing and validation, PC-AL4 no Alchemy for paired player 2 |
| Science | Crane (2) | PC-CR1 one commodity less, PC-CR2 refusals, PC-CR3 metropolis |
| Science | Engineering (1) | PC-EN1, PC-EN2 |
| Science | Invention (2) | PC-IN1 swap, PC-IN2 forbidden numbers |
| Science | Irrigation (2), Mining (2) | PC-IR1, PC-MI1 |
| Science | Medicine (2) | PC-ME1, PC-ME2 |
| Science | Road Building (2) | PC-RB1 two roads, PC-RB2 no target, PC-RB3 newly opened second site and snapshot restore, PC-RB4 early completion, PC-RB5 piece supply, PC-RB6 recorded grant preserved |
| Science | Smithing (2) | PC-SM1, PC-SM2 |
| Science | Printing (1) | VIS-PC1 / `ck-dice` (revealed when drawn, off turn too, outside the hand limit) |
| Trade | Commercial Harbor (2) | PC-CH1, PC-CH2, VIS-PC4 |
| Trade | Guild Dues (2) | PC-GD1, PC-GD2, VIS-PC3 |
| Trade | Merchant (6) | PC-MC1 placement, rate and VP, PC-MC2 control and robber, PC-MC3 desert and victory |
| Trade | Merchant Fleet (2) | PC-MF1 |
| Trade | Resource Monopoly (4), Trade Monopoly (2) | PC-RM1, PC-RM2, PC-TM1 |
| Politics | Constitution (1) | VIS-PC1 / `ck-dice` (as Printing) |
| Politics | Diplomacy (2) | PC-DI1 opponent road, PC-DI2 open roads, PC-DI3 own road rebuilt |
| Politics | Encouragement (2) | PC-EC1 |
| Politics | Espionage (3) | PC-ES1, PC-ES2, PC-ES3, VIS-PC2 |
| Politics | Intrigue (2) | PC-IT1, PC-IT2 |
| Politics | Sabotage (2) | PC-SA1, PC-SA2, VIS-PC5 |
| Politics | Taxation (2) | PC-TX1 after the first attack, PC-TX2 steal, PC-TX3 empty hex |
| Politics | Treason (2) | PC-TR1, PC-TR2 |
| Politics | Wedding (2) | PC-WE1, PC-WE2, VIS-PC5 |
| Timing (all) | – | PC-TI1 own action phase with nothing pending, PC-TI2 paired player 2, PC-TI3 a card drawn this turn |

Interpretations P3-1…P3-9 (targets needed only where the effect names one;
forced answers without a prompt; Commercial Harbor as a turn-long ability;
paired player 2 and Commercial Harbor; any land hex for the merchant; Irrigation
and Mining not production; Encouragement does not let the knight act; Diplomacy
rebuild optional; public scores for Guild Dues, Sabotage and Wedding) are
recorded in the work record. Two further client-side choices:

- **Hand shows every held card.** The hand lists each held kind with a reason
  when it cannot be played now (`not-your-turn`, `pending`, `before-roll`,
  `after-roll`, `no-target`, `cost`, `robber-inactive`, `alchemy-set`). The
  server's `hints` are advisory; the engine re-checks every play.
- **Card faces are original.** Each card has a track-coloured face with an
  original emblem drawn by `SvgProgressArt.tsx`; the effect text is a
  paraphrase in both locales and no official artwork or wording is used.

Interpretations and accepted disclosures for the progress cards:

- **5–6 player 2 and Commercial Harbor (P3-4, open interpretation).** CK56-25
  p. 3 says the paired Player 2 may not trade with other players, yet player 2
  may play Commercial Harbor (CK25 p. 14), whose offers exchange a resource
  for a commodity with other players. The engine treats the card as an
  effect, not as a trade, and allows it; a stricter reading would forbid it
  for player 2. No printed clause settles it, so this stays open.
- **Commercial Harbor discloses commodity information (accepted).**
  `ck.harborReturned` and `ck.harborExchanged`, and whether the answer frame
  appears at all, reveal what the offered player holds (no commodity, one
  kind, several kinds). This is accepted because it mirrors table talk, where
  the offer and the reply are spoken aloud (CK25 p. 14); the resource and the
  commodity given back are visible only to the two players.
- **Encouragement and knights (interpretation).** Knights activated by
  Encouragement (CK25 p. 15) cannot act on the turn they were activated. The
  card says to activate all knights; CK25 p. 9 says an activated knight cannot
  act in the turn it was activated, so the card is read as the Activate action
  without the cost (P3-7). The pages do not say it outright.
- **5–6 discard timing (interpretation).** During Player 1's roll in a paired
  game, Player 2 is not on turn for that roll, so a Player 2 above four
  progress cards discards at once as an off-turn player (CK25 p. 6), before
  production. CK56-25 does not say whether Player 2 counts as on turn during
  Player 1's part.

Open fixtures for the progress cards:

- No scripted multi-client browser run of the paired (5–6) responder prompts;
  paired turns are covered at engine level (PC-TI2, PC-AL4) and in simulation.
- Diplomacy on ships, Knight/pirate card interactions and the SF + C&K
  combinations are P4 (R-COMB).
- Sound cues, card faces and prompts have jsdom and headless-Chromium evidence
  only; no screen-reader, touch-device or human playtest.

### Seafarers + Cities & Knights interpretations and open fixtures

The COMB clauses and CK25 p. 12 (CK12-0…10 in the work record) agree
wherever they overlap except for the pirate chase's wording (SFCK-8); the
points below are what they leave open.

- **SFCK-1 Road/ship junctions for knights.** A knight's move follows own
  roads and ships, and a road continues a ship only at an own building, as
  for the Longest Trade Route (SF25 p. 2), or at the vertex where the knight
  starts (COMB-2 "via roads and ships").
- **SFCK-2 Recruiting stays on land.** COMB-3 lets an active knight *move*
  onto an intersection of three sea hexes; it says nothing about recruiting,
  so recruiting (and Treason's placement) needs a vertex touching land. A
  coastal vertex touching an own ship is fine.
- **SFCK-3 Knights close and pin ships.** COMB-4 makes a knight at the last
  ship close that route for its owner, and COMB-5 pins the ships bordering an
  opponent's knight; together with CK12-6 no ship move may leave any knight
  without its route (`shipMoveBlocked`).
- **SFCK-4 One bandit per chase.** CK25 has a knight chase the robber; COMB-6
  adds the pirate as a separate action. A robber chase therefore moves only
  the robber and a pirate chase only the pirate (to a sea hex or the frame);
  a 7 after the first attack still offers both (SF25 p. 2).
- **SFCK-5 Gold is production.** A player who takes gold received cards on
  that roll, so the science level-3 aqueduct does not apply; the gold frame
  is queued before the aqueduct frame. A gold field under the robber yields
  nothing, so the aqueduct then applies.
- **SFCK-6 Diplomacy and ships.** CK-FAQ 64–66: Diplomacy may remove an open
  ship; when the player removes their own ship, they re-place it as a ship
  (CK25 p. 12: "you may only then build a new ship"). The re-placed ship is
  built, so it counts as built this turn and may not move until the next
  turn (SF25 p. 2; `E_SHIP_BUILT_THIS_TURN`). C&K reports the placement
  through `kit.shipPlaced`; Seafarers records it. (Until the #81 review the
  re-placed ship could move again in the same turn.)
- **SFCK-7 Bandit start.** Both bandits start off the board (robber `-1`,
  pirate on the frame) and the printed robber hex produces until the first
  attack; that attack puts the robber on the scenario's robber hex, while the
  pirate stays on the frame until a 7 or a chase moves it (COMB-10, CK12-2).
- **SFCK-8 Who may chase the pirate.** COMB-6 (catan.com/seafarers): "If you
  deactivate an active knight adjacent to the sea hex occupied by the pirate,
  you may move the pirate." CK25 p. 12: "Knights on a sea hex intersection
  may chase away the pirate just like knights on land chase away the robber."
  The engine follows COMB-6, the clause written for the combination: any of
  the six intersections of the pirate's hex qualifies, including a coastal
  one that also touches land. Read with CK25's analogy, those intersections
  are on a sea hex too, so the two agree for every vertex the engine accepts;
  CK25 alone could be read more narrowly as all-sea intersections only.
- **Knight-held ships report their own error.** A ship that is open but held
  by a knight (COMB-4/5, SFCK-3) is refused with `E_SHIP_PINNED_BY_KNIGHT`;
  a route closed by buildings keeps the Seafarers `E_SHIP_NOT_MOVABLE`.

Open fixtures: every COMB-0…10 and CK12-1…10 clause has a fixture above.
Not covered: Through the Desert, which COMB also lists as suitable, is not
implemented, so no other scenario is combined with C&K; and no human has played
a whole combined game (the browser run drives the other seats through the API).

## Known gaps and unresolved items

These are recorded rather than hidden. None of them is presented as verified.

0. **Official 5–6 board (`official` setup mode, `base-paired-2025` and `ck-paired-2025`).**
   The legacy `hex-r56` topology and its `fixed`/`variable` layouts are kept
   byte-for-byte (pinned in `base-regression.test.ts`) but are not the printed
   board: the rows 3-4-5-6-5-4-3 are sheared (83 corners, 112 edges, 44 shore
   edges, two hexes with only two neighbours) and the `fixed` numbers are an
   extension of the B25 first-game layout (one 5, four 9s and four 10s, an
   adjacent 8 and 6), not a B56-25 transcription. The `official` mode uses the
   symmetric `hex-r56-official` topology (80 corners, 109 edges, 38 shore
   edges), shuffles the terrain, lays the 28 number tokens in the lettered
   A→BB order (Za, Zb, Zc = 3, 2, 6) along the spiral that starts at the
   bottom-left corner (the rulebook lets A go on any corner; it is fixed here) and
   runs counter-clockwise inwards (deserts skipped),
   and uses the 11 harbors printed on the frame: 5 generic 3:1 and 2:1
   lumber, brick, ore, grain and two wool (the extension adds a 3:1 and a
   wool piece to the base game's nine). Evidence: the 2007 and 2022 5–6
   rulebooks and the 2025 CN3082 component list (catan.com), plus a photo of
   the 2025 frame supplied by the maintainer, from which the harbor edges
   (`official-56-board.ts`) were read. The A→BB values are read from the 2007
   rulebook illustration; its picture draws Zb as 12, which contradicts the
   token inventory (2×2, 2×12), so Zb = 2 is used. Open: the 2025 PDF does not
   list the letter values as text, and the frame pieces' numbered joints (which
   constrain how the small frame pieces may be shuffled in the printed
   variable setup) are not modelled — the harbors are always in the photographed
   positions. PR #263 enabled `official` on `ck-paired-2025` alongside
   `base-paired-2025` (`packages/rules/test/official-56-layout.test.ts`), while
   Seafarers / C&K paired (`sf-new-shores-paired-2025`, `sf-ck-new-shores-paired-2025`)
   still uses SF56-25's expansion-specific 5–6 layout, and T&B / E&P have no
   5–6 profiles.

1. **Harbor positions are approximated.** The nine harbor *positions* are
   derived from the coastal-edge ring with a documented spacing pattern
   (`pickHarborSlots` in `packages/rules/src/topology.ts`); the physical board's
   exact frame positions still need transcription and review. The harbor
   *inventory* (four 3:1 plus one 2:1 per resource) is exact and tested.
2. **Fixed-board transcription is unverified against the physical board.** The
   terrain/number arrangement in `FIXED_BASE_TERRAIN`/`FIXED_BASE_NUMBERS` and
   the fixed harbor token order follow the published first-game setup, but no
   page-level source citation has been recorded for the exact token order.
3. **Variable setup follows the spiral procedure, not a per-scenario
   transcription.** The number tokens are laid in the printed spiral order; the
   6/8-adjacency restriction is not applied because it is not part of the base
   B25 procedure.
4. **The base and paired-base rows are advertised.** 5–6 uses
   `base-paired-2025`, whose B56-25 setup, supply and deck contents are
   transcribed and verified. Heading for New Shores, Cities & Knights and the combined New Shores profiles (P4, after their R-COMB fixtures) are enabled. The 5-player
   pair cycle is derived from the specification's wording ("the third player to
   Player 1's left", "both markers move to the next player to their left")
   rather than transcribed page-by-page from B56-25.
5. **No real-device or screen-reader evidence.** The 2026-10-29 [island diorama replacement](aegis/plans/2026-10-29-island-diorama.md) starts in auto 3D with SVG loading/failure compatibility and an explicit `?renderer=svg` option. Its [verification record](aegis/work/2026-10-29-island-diorama.md) separates model and camera tests, production WebGL captures and open human/device checks. The original candidate's [acceptance matrix](aegis/plans/2026-10-29-board-3d-acceptance.md) and [execution checkpoint](aegis/work/2026-10-29-board-3d/20-checkpoint.md) are historical; no prior SVG capture proves modeled 3D quality. U-03 (physical iOS/Android),
   U-04 (manual assistive-technology walkthrough), U-06 (measured
   responsiveness), U-07 (novice observation) and U-08 (expert playtest) have
   not been performed. Automated coverage includes jsdom tests, the prior
   headless-Chromium lobby/setup interaction run and the P1B production
   captures above. Screenshots and videos exist; accepted visual baselines,
   physical touch/rotation, 200% text zoom, IME, screen-reader, Firefox/WebKit
   runtime and reference-hardware evidence remain absent. Chromium viewport
   emulation does not close the physical-device gap.
6. **Multi-client browser races are unverified.** R-TRADE concurrency and
   R-ROOM admission races are exercised through the service API, not through
   several real browsers.
7. **Presence timing and multi-tab seat control (PR #266).** The host-succession
   grace timer is implemented, though no test waits out a real grace period. For
   multi-tab same-seat connections, `RoomService` (`rooms.ts` / `ws.ts`) tracks
   the active controlling connection per `(roomId, playerId)` and sends
   `superseded` to the displaced connection when a newer tab subscribes; the
   client (`useTable.ts` / `GameScreen.tsx`) marks `activeElsewhere`, renders
   a warning banner (`data-testid="active-elsewhere"`), and exposes a
   `Reclaim control here` (`reclaimControl` / `data-testid="reclaim-control"`)
   action button that sends `reclaim` and restores authoritative room/snapshot
   control. Unauthenticated home-screen visits also wait for `state.session?.id`
   before opening `/ws` (`useTable.ts`), avoiding pre-auth WebSocket 401s
   (`packages/server/test/rooms.test.ts`, `packages/web/test/resilience.test.tsx`,
   `packages/web/test/socket.test.ts`).
8. **Abandonment is implemented but not yet exercised with real presence
   timing.** The vote, its invalidation on reconnection and the no-winner
   terminal transition are covered through the API with an injected
   disconnection; no test waits out a real grace period or closes a real
   WebSocket to produce the absence.
9. **Advisory turn clock and empty T&B scenario tab (PR #264).** When
   `turnClockSeconds > 0` in an active, unsuspended playing game (`room.status === 'playing'`,
   not terminal), `StatusStrip` and `PlayersPanel` run a live client countdown
   (`useTurnClock`, resetting on turn/action boundaries) and render an
   accessible overdue warning badge (`Overdue +m:ss` / `已逾時 +m:ss` in
   `StatusStrip` and expanded `PlayersPanel`; icon, formatted duration, and
   screen-reader label when `PlayersPanel` is collapsed, except in compact
   landscape `max-height: 520px` / `min-width: 650px` where `side-layout.css`
   hides the collapsed `PlayersPanel` clock while keeping `StatusStrip`
   visible) once `elapsed > turnClockSeconds`. The server still does not
   auto-pass or block commands on timeout, keeping the clock strictly advisory
   (`packages/web/test/turn-clock.test.tsx`). T&B variant-only profiles with no
   scenario panel sections (such as `tb-friendly-robber-2025`) also hide the
   empty `scenario` tab in `GameTools` via `hasTbPanelContent`
   (`packages/web/src/components/tb/model.ts`, `packages/web/test/tb-empty-tab.test.tsx`).
10. **Stale-lobby cleanup is scheduled but coarse.** A background sweep runs
    at least once a minute and removes idle pre-game lobbies only; presence is
    decided by live sockets, so a lobby whose members never opened a socket is
    reclaimed once its TTL elapses. No test waits out the real interval.
11. **Rules-version dispatch remains single implementation.** The engine version
    is stored per game and unknown versions are refused at the schema level; the
    shipped engine still has one implementation, while the Road Building grant
    is explicitly dispatched by the stored version.
    The server does not yet compare `games.engine_version` before executing a
    command. The maintainer explicitly approved running unfinished
    `base-2025.1` and `base-2025.2` games on `base-2025.3` on 2026-11-02
    as the PR #60 defect-fix exception (SPEC §7.3).
    New Road Building grant behavior is versioned separately: new base,
    Seafarers and Traders & Barbarians games use `base-2025.4`, `sf-2025.2`
    and `tb-2025.2`; saved games at earlier versions are not migrated.
    New Explorers & Pirates games use `ep-2025.2`; the maintainer explicitly
    approved running unfinished `ep-2025.1` games on the same behavior on
    2026-11-05 as the #97 defect-fix exception (SPEC §7.3), so the engine does
    not branch on the two E&P versions (E&P interpretation 15).
    Already-pending Road Building and Year of Plenty effects are capped to the
    remaining pieces or bank cards in projections, hints and execution;
    exhausted effects no longer block the next legal command.
    `base-2025.1` banks stay short by the cards already lost, and a road a
    `base-2025.2` game let through an opponent's building stays on the board.
12. **Seafarers scope.** Ten standalone Seafarers profiles are enabled (12
    including the two combined `sf-ck-new-shores-*` profiles): `sf-new-shores-2025`
    (3–4 players, `fixed`), `sf-new-shores-paired-2025` (5–6 players, `variable`
    main island as SF56-25 prescribes), and the eight 3–4 player scenarios
    S2–S9 (`sf-four-islands-2025`, `sf-fog-islands-2025`,
    `sf-through-the-desert-2025`, `sf-forgotten-tribe-2025`,
    `sf-cloth-for-catan-2025`, `sf-pirate-islands-2025`,
    `sf-wonders-of-catan-2025`, `sf-new-world-2025`) with `fixed`/`variable`
    setup modes where applicable (`sf-pirate-islands-2025` is `fixed`-only,
    `sf-new-world-2025` is `variable`-only, and the other six support both).
    All ten standalone Seafarers profiles (plus both combined profiles) offer
    `easy` and `standard` bot seats (`hard` remains base-game only). The SF25
    p. 5 variable setup for 3–4 player Heading for New Shores is not offered;
    no human playtest of the expansion has been run (U-07/U-08), and the gold
    field keeps the platform's generic gold tile art.
13. **Road Building grant at play time (versioned).** Since `base-2025.4`,
    `sf-2025.2` and `tb-2025.2`, the development card grants up to two free
    pieces when at least one legal route is available, capped by remaining
    pieces; after each placement the effect checks the updated legal targets.
    In Seafarers this includes the available ship supply, so `sf-2025.2` new
    games receive the second piece when the first placement opens another site.
    Existing `base-2025.1`–`base-2025.3`, `sf-2025.1`
    and `tb-2025.1` games are not migrated and retain the grant behavior
    associated with their stored version. The separate C&K progress card
    already grants two roads when at least one legal road exists, capped by
    road pieces left (CK25 p. 14, PC-RB3–6). Recorded pending grants are
    preserved on snapshot restore.
14. **Cities & Knights scope.** The core rules and all 54 progress cards
    (23 playable types plus the two scored when drawn) and the merchant are
    implemented and the profiles are enabled. Easy and standard bots play
    both profiles (hard plays only the base game); easy does not play the
    interactive progress cards or Alchemy, but answers every frame. Browser
    evidence is Chromium with software WebGL; the lobby creates the rooms,
    the fixtures that put particular cards in hands are written into a
    private SQLite file while the service is stopped. No human playtest (U-07/U-08).
15. **Seafarers + Cities & Knights scope.** Only Heading for New Shores is
    combined. Easy and standard bots play both profiles (hard plays only the
    base game); easy does not chase the pirate. Browser evidence is headless Chromium
    with software WebGL; other seats and filler turns are driven through the
    API, and the score-breakdown and knight positions are test-only fixtures
    written while the service is stopped. No human playtest (U-07/U-08).

## Traders & Barbarians (TB25)

Source: Traders & Barbarians Expansion, 2025 English rulebook,
CN3089, page footers `v6.250701`, 24 pages, 27,843,748 bytes, SHA-256
`7c4938dc45480ed28fde1fccbeca450c815b36ee2f4ed57107650013313acaaf`,
downloaded from catan.com (SPEC §15) on 2026-11-01. The transcription with
page references is in
[the P5 work record](aegis/work/2026-11-01-traders-barbarians.md). Rule texts
in both locales are paraphrases; artwork is original (procedural SVG and
three.js).

Registered and enabled: the Friendly Robber and Harbors of Katan variants
(alone and together) on the base board, and the five scenarios. The event-card
rows (`tb-event-cards*`, alone and with the other variants) are registered
with `implemented: false, enabled: false` and
`profile.unavailable.tbEventDeck`: TB25 lists the thirteen events' effects but
not how many cards carry each event nor the number disc printed on each card,
so the deck cannot be transcribed from the source. Katan for Two, 5–6 players
and every combination with Seafarers, Cities & Knights or between scenarios
are out of scope (roadmap P5). Easy and standard bots play every enabled row
(v0.4.4; hard plays only the base game); the event-card rows offer no bot
seats.

Transcribed from printed maps (no rule text gives them):

- Scenario frame (`tb-r2`): the nine harbours where the T&B maps draw their
  piers — `(0,-2)` side 2, `(1,-2)` 1, `(2,-1)` 1, `(2,0)` 0, `(1,1)` 5,
  `(-1,2)` 5, `(-2,2)` 4, `(-2,1)` 3, `(-1,-1)` 3. The base board's own
  approximated slots (gap 1) would put three harbours on fishing grounds.
  Harbour types are shuffled over these positions as in the base variable
  setup.
- Fishing grounds: the six coastal valleys between `(0,-2)|(1,-2)`,
  `(2,-1)|(2,0)`, `(2,0)|(1,1)`, `(-2,2)|(-1,2)`, `(-2,1)|(-2,2)`,
  `(-1,-1)|(0,-2)`; a ground touches its valley and the two neighbouring
  corners.
- River courses and bridge sites (river tile art), Barbarian Attack numbers,
  the train starts at the watering hole, the T&B scenario's sites, paths and
  barbarian edges (setup maps and diagrams).

Deliberate interpretations (open to challenge, not house rules):

- **Friendly Robber** uses public VP (hidden VP cards are invisible to the
  robber's mover) and reads "only 2 VP" as at most 2; with no valid hex the
  robber may stay on a desert it already occupies.
- **Fish and old-boot actions** are action-phase actions: TB25 grants a
  pre-roll window only to Katan for Two's trade tokens. Declining the 7-token
  swap also uses that turn's swap (only one production happens per turn).
- **Gold supply** is the 100 gold of the 40 coins; when it runs short a player
  receives what is left (TB25 is silent).
- **Rivers**: the setup draw chooses the robber's swamp ("either of the 2
  swamps").
- **Merchant Trains** (p. 14, fig. 1 and 2): trains never branch. A front that
  touches another train's body or tail has run into it and the train ends
  (fig. 1). Two fronts that meet at one intersection merge (fig. 2); the merged
  train may continue along the remaining free edge, and that wagon joins the
  train with the lower start index. The other front stays on the meeting
  intersection, which has no free edge left. A front touching a lone start
  wagon (its tail) at the watering hole also ends.
- **Barbarian Attack**: barbarians land only for buildings placed in the
  action phase (the rule sits under "Action phase updates"), city upgrades
  included; Knighthood / Swift Knight without a knight or a free edge have no
  effect; Treason destinations differ from both sources and from each other.
- **Traders & Barbarians**: a wanted commodity is delivered automatically
  (delivering is never worse); commodity-hex corners reachable only by X edges
  are not settlement sites, since setup could not place their road.

Source conflict resolved by maintainer decision:

- **Swift Journey after entering a plaza.** TB25 p. 23 says a wagon that
  moves onto the center of a commodity hex "must end its movement for the
  turn"; the Swift Journey card says "After you take a 'Move your wagon'
  action this turn, take that action again." The maintainer decided on
  2026-11-03 that the card text wins: a plaza stop ends the current move
  action, and Swift Journey's second move action still follows (fixture
  `TR10b`). No official clarification was found; revisit if one appears.

Clause fixtures: every clause transcribed in the work record has a fixture
whose comment names the page (`// TB25 p.N: …`), its start state, window,
command and expected result. The review-tb list was closed with
`FI14`–`FI21` (Fishing), `RV9`–`RV19` (Rivers), `MT8`–`MT15` (Trains),
`BA13`–`BA23` (Barbarian Attack), `TR11b`, `TR12`–`TR18` (Traders &
Barbarians) and `FRHB1`–`FRHB2` (variants combined); existing fixtures cover
the rest (robber staying on the desert `FR3`, harbour city and tile transfer
`HB1`/`HB2`, Wealthiest tie `RV8`/`RV13`, Treason from the supply `BA8`/`BA17`,
unneeded commodity kept `TR9`, non-active majority returning bids `MT3`,
three-wagon junction `MT8`).

Deliberately untested (no fixture; each is either a physical-component
detail, a UI-only choice or already covered by the generic engine tests):

- Wagon, knight and barbarian piece limits beyond the supplies the engine
  counts (24 knights, 36 barbarians, 22 wagons): the physical box limits are
  conserved by the simulated games' supply totals only.
- The Barbarian Attack and Traders & Barbarians development card decks
  reshuffle rules other than the BA discard shuffle (`BA22`).
- Hiding Victory Point cards from players who could not win with them (p. 22):
  the engine counts hidden cards for the owner's own check and never
  serialises them to others (privacy test), but "reveal only if it wins" is
  not a separate step.
- Human-readable rule text and card art in both locales (catalog parity
  tests check the keys, not the wording).

Merchant Trains merging (p. 14, fig. 1 and 2) has fixtures `MT8`–`MT10`;
the earlier behaviour (a front touched by any other wagon ended its train, so
two meeting fronts never merged) was a defect found by review and fixed.

Known T&B gaps:

1. Event cards: mechanics not implemented and rows closed until the card list
   is transcribed from the physical deck.
2. Combinations of a variant with a scenario are not registered, although
   TB25 permits them (p. 2); the Friendly Robber's desert rule has no desert in
   four scenarios and Harbors' "VP in buildings on ports" meets scenario VP
   (wagons, conquest) — these need explicit decisions first.
3. No physical-table playtest; the rules were checked against the rulebook,
   fixtures and simulated games, and the UI in headless Chromium. Every enabled
   profile's own action is played through the UI in SVG and 3D by
   `scripts/traders-barbarians/live.py` (a test-only fixture patch reaches the
   situation; the action itself runs through the UI against the built
   service).
