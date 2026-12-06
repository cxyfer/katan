# Seafarers captures (Heading for New Shores)

> **Assets:** WebP captures for this set are hosted in [`cxyfer/katan-assets/screenshots/seafarers`](https://github.com/cxyfer/katan-assets/tree/main/screenshots/seafarers).

Review captures for phase P1, taken by `scripts/seafarers/capture.py` against
the production build (`pnpm build`, service on `127.0.0.1:3022`, headless
Chromium 145 with software WebGL, zh-Hant, reduced motion). Every state comes
from a real game through the real UI and API; nothing is mocked. The full run
had 35 cases and no page errors (`report.json` lists all of them with their
sha256; this folder keeps a curated subset).

| File | Renderer | Viewport | State |
|---|---|---|---|
| `lobby-seafarers.webp` | – | 1366×900 | lobby: a Heading for New Shores room with a standard and an easy bot, the add-bot toolbar, room settings with the game order, and the ruleset chip (v0.4.1) |
| `map-3p-svg-desktop.webp` | SVG | 1366×900 | 3-player map (SF25 p. 4) during setup; pirate waiting on the frame |
| `map-3p-r3f-desktop.webp` | 3D | 1366×900 | the same in 3D |
| `map-4p-svg-desktop.webp` | SVG | 1366×900 | 4-player map (SF25 p. 5); setup targets only on the main island |
| `map-4p-r3f-desktop.webp` | 3D | 1366×900 | the same in 3D |
| `map-4p-r3f-phone.webp` | 3D | 390×844 | phone fit of the 4-player map |
| `map-5p-svg-desktop.webp` | SVG | 1366×900 | 5-player game on the SF56-25 map |
| `map-5p-r3f-desktop.webp` | 3D | 1366×900 | the same in 3D |
| `map-6p-svg-desktop.webp` | SVG | 1366×900 | 5–6 map (SF56-25 p. 4): random main island and ports, fixed small islands |
| `map-6p-r3f-desktop.webp` | 3D | 1366×900 | the same in 3D |
| `map-6p-svg-phone.webp` | SVG | 390×844 | phone fit of the 5–6 map |
| `live-setup-ship-choice-svg.webp` | SVG | 1366×900 | coastal starting settlement: "place a ship instead" switch |
| `live-ship-build-targets-svg.webp` | SVG | 1366×900 | build ship: legal sea paths offered |
| `live-ship-move-targets-svg.webp` | SVG | 1366×900 | move ship after picking the open ship |
| `live-island-bonus-3d.webp` | 3D | 1366×900 | ships, the settlement on the gold island and its +2 tokens |
| `live-pirate-choice-svg.webp` | SVG | 1366×900 | 7 rolled: land targets for the robber, sea targets for the pirate |
| `live-pirate-moved-3d.webp` | 3D | 1366×900 | the pirate galleon on the sea hex beside the ships |
| `live-gold-chosen-svg.webp` | SVG | 1366×900 | gold picker with one ore selected; confirm button fully visible |
| `live-after-gold-svg.webp` | SVG | 1366×900 | after the gold choice; seat panel with the island bonus |
| `live-road-building-road-ship-svg.webp` | SVG | 1366×900 | Road Building played as one road and one ship |
| `live-road-building-two-ships-svg.webp` | SVG | 1366×900 | Road Building played as two ships |
| `live-knight-pirate-choice-svg.webp` | SVG | 1366×900 | Knight before the roll: robber or pirate, with the move-to-frame button |

The three development cards for the last cases are a test-only fixture
written into player 1's persisted hand while the harness has the service
stopped; the plays themselves go through the UI.

The base boards are unchanged: `scripts/expansion-platform/capture.py
--cases base --compare docs/screenshots/expansion-platform` reports the four
in-game base captures byte-identical to the P0 references
(`docs/aegis/work/2026-11-01-seafarers/base-compare-report.json`).

Captures are review evidence, not accepted visual baselines; no physical
device, screen reader or human playtest is claimed.

After the rebase onto master `0815c76` the harness ran again against a fresh
build (service on `127.0.0.1:3022`): 35 cases, no page errors. Only the lobby
looked different (master's game-order field and the note that bots only play
the base game), so `lobby-seafarers.webp` was replaced (sha256 `5e4c72b6b2e11a67…`). The
other captures differ only by game randomness (robber, dice, hands, the
variable 5–6 main island) and were kept; `report.json` lists the first run.

For v0.4.1, bots can play Heading for New Shores, so the lobby no longer explains
why bots are not offered. `lobby-seafarers.webp` was re-shot by
`scripts/bots-seafarers/capture.py` against the production build: a New Shores
room where the host added a standard and an easy bot from the toolbar (sha256
`91865512ffed5a52…`, no page errors). The other captures are unchanged.
