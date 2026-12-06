# Review screenshots

> **Assets repository:** All screenshot images (`.webp`) are hosted in
> [`cxyfer/katan-assets`](https://github.com/cxyfer/katan-assets) under
> [`screenshots/`](https://github.com/cxyfer/katan-assets/tree/main/screenshots)
> (and PR-scoped review images under
> [`pr-assets/`](https://github.com/cxyfer/katan-assets/tree/main/pr-assets)).
> This directory in `cxyfer/katan` keeps only the index, per-set READMEs, and
> machine-readable capture reports (`report.json`); do not commit `.png` or
> `.webp` image binaries into `cxyfer/katan`.

Rendered states captured with headless Chromium (Playwright) against the built
client and a live service. They are **captured states for review**, not accepted
visual-regression baselines: no baseline comparison runs, and no physical-device,
touch, screen-reader or 200%-zoom evidence exists yet (`docs/FIDELITY.md`, gap 5).

## Layout

| Path | Assets | Contents | Captured from | Producer |
|---|---|---|---|---|
| `current/` | [WebP](https://github.com/cxyfer/katan-assets/tree/main/screenshots/current) | Entry → home → lobby → setup → table → tools → post-game statistics, full three-player game, zh-Hant and en | `c60f415` (2026-12-06) | [`scripts/screenshots/capture-current.py`](../../scripts/screenshots/capture-current.py) |
| `hand-cards/` | [WebP](https://github.com/cxyfer/katan-assets/tree/main/screenshots/hand-cards) | Card faces from PR #27: collapsed/expanded hand fan, card inspect and development-card closeups (desktop, phone, landscape) | `c60f415` (2026-12-06) | [`scripts/hand-cards/capture.py`](../../scripts/hand-cards/capture.py) |
| `discard-prompt/` | [WebP](https://github.com/cxyfer/katan-assets/tree/main/screenshots/discard-prompt) | Discard picker from PR #33: card-based selection, per-resource caps, the waiting state for other players, and large discards at phone and short viewports | `c60f415` (2026-12-06) | [`scripts/discard-prompt/capture.py`](../../scripts/discard-prompt/capture.py) |
| `table-ui-polish/` | [WebP](https://github.com/cxyfer/katan-assets/tree/main/screenshots/table-ui-polish) | Dice focus, hand-gain feedback, trade surface (desktop and mobile) | 2026-10-30 | `scripts/table-ui-polish/verify.py`, see [work record](../aegis/work/2026-10-30-table-ui-polish.md) |
| [`lobby-capacity/`](lobby-capacity/README.md) | [WebP](https://github.com/cxyfer/katan-assets/tree/main/screenshots/lobby-capacity) | Four-seat base and six-seat paired lobbies below capacity, plus the lowered-capacity state, desktop/mobile and both locales | 2026-10-30 | [`scripts/lobby-capacity/capture.py`](../../scripts/lobby-capacity/capture.py) |
| [`notice-dismiss/`](notice-dismiss/README.md) | [WebP](https://github.com/cxyfer/katan-assets/tree/main/screenshots/notice-dismiss) | Notice cards with the countdown ring around the close control: rejected receipt, hover hold, turn-change fade, network toast and the persistent unknown-outcome receipt | 2026-10-31 | [`scripts/notice-dismiss/capture.py`](../../scripts/notice-dismiss/capture.py) |
| [`trade-offer-perspective/`](trade-offer-perspective/README.md) | [WebP](https://github.com/cxyfer/katan-assets/tree/main/screenshots/trade-offer-perspective) | The same open offer card as the proposer and as the recipient, card crops plus table viewport | 2026-10-31 | [`scripts/trade-offer-perspective/capture.py`](../../scripts/trade-offer-perspective/capture.py) |
| [`landscape-ui/`](landscape-ui/README.md) | [WebP](https://github.com/cxyfer/katan-assets/tree/main/screenshots/landscape-ui) | One-page landscape layout from PR #42 at the sizes `current/` does not cover (1920×1080, 1024×600, 844×390 and the portrait fallbacks): entry, home, lobby, table and result | 2026-11-01 | [`scripts/landscape-ui/capture.py`](../../scripts/landscape-ui/capture.py) |
| [`svg-board-polish/`](svg-board-polish/README.md) | [WebP](https://github.com/cxyfer/katan-assets/tree/main/screenshots/svg-board-polish) | Illustrated SVG board from PR #43 (desktop fit, close-up, phone) and the shared terrain emblems on the hand cards | 2026-10-31 | [`scripts/svg-board-polish/capture.py`](../../scripts/svg-board-polish/capture.py) |
| [`game-audio/`](game-audio/README.md) | [WebP](https://github.com/cxyfer/katan-assets/tree/main/screenshots/game-audio) | Sound settings in lobby and table (desktop, mobile, both locales) and the offline-rendered sound palette | 2026-10-31 | [`scripts/audio/live.py`](../../scripts/audio/live.py), [`scripts/audio/verify.py`](../../scripts/audio/verify.py) |
| [`board-polish/`](board-polish/README.md) | [WebP](https://github.com/cxyfer/katan-assets/tree/main/screenshots/board-polish) | Remodelled 3D board from PR #44: desktop fit, close-up and phone, the standalone island preview, the 30-hex island and low quality | 2026-10-31 | [`scripts/board-polish/capture.py`](../../scripts/board-polish/capture.py) |
| [`harbor-hover/`](harbor-hover/README.md) | [WebP](https://github.com/cxyfer/katan-assets/tree/main/screenshots/harbor-hover) | Harbour tooltip over the far end of the 3D pier and boat, plus the SVG token, desktop and phone | `3002f91` (2026-11-07) | [`scripts/harbor-hover/verify.py`](../../scripts/harbor-hover/verify.py), see [work record](../aegis/work/2026-11-01-harbor-hover.md) |
| [`expansion-platform/`](expansion-platform/README.md) | [WebP](https://github.com/cxyfer/katan-assets/tree/main/screenshots/expansion-platform) | Base 19/30-hex boards (byte-identical before/after) and the sample archipelago in SVG and 3D, desktop and phone, plus `?preview=archipelago` | 2026-11-01 | [`scripts/expansion-platform/capture.py`](../../scripts/expansion-platform/capture.py), see [work record](../aegis/work/2026-11-01-expansion-platform.md) |
| `bot-opponents/` | [WebP](https://github.com/cxyfer/katan-assets/tree/main/screenshots/bot-opponents) | Computer opponents from PRs #59 and #67: add-bot dialog, lobby with two bots, a bot turn at the table, resuming from home, desktop and phone, both locales; the create form and full-seat lobby are in `lobby-order-bots/` | 2026-11-02 | [`scripts/bot-opponents/capture.py`](../../scripts/bot-opponents/capture.py) |
| [`seafarers/`](seafarers/README.md) | [WebP](https://github.com/cxyfer/katan-assets/tree/main/screenshots/seafarers) | Seafarers, Heading for New Shores (PR #63): ships, pirate, gold fields and island bonus; the lobby with bots (v0.4.1) | 2026-11-03; lobby 2026-11-07 | [`scripts/seafarers/capture.py`](../../scripts/seafarers/capture.py), [`scripts/bots-seafarers/capture.py`](../../scripts/bots-seafarers/capture.py) |
| [`cities-knights/`](cities-knights/README.md) | [WebP](https://github.com/cxyfer/katan-assets/tree/main/screenshots/cities-knights) | Cities & Knights (PRs #69, #76): knights, barbarians, commodities, city improvements and progress cards; the lobby with bots (v0.4.2) | 2026-11-03; lobby 2026-11-11 | [`scripts/cities-knights/capture.py`](../../scripts/cities-knights/capture.py), [`scripts/bots-cities-knights/capture.py`](../../scripts/bots-cities-knights/capture.py) |
| [`seafarers-cities-knights/`](seafarers-cities-knights/README.md) | [WebP](https://github.com/cxyfer/katan-assets/tree/main/screenshots/seafarers-cities-knights) | Seafarers and Cities & Knights combined (PR #81); the lobby with bots (v0.4.3) | 2026-11-03; lobby 2026-11-12 | [`scripts/seafarers-cities-knights/capture.py`](../../scripts/seafarers-cities-knights/capture.py), [`scripts/bots-seafarers-cities-knights/capture.py`](../../scripts/bots-seafarers-cities-knights/capture.py) |
| [`seafarers-scenario-bots/`](seafarers-scenario-bots/README.md) | [WebP](https://github.com/cxyfer/katan-assets/tree/main/screenshots/seafarers-scenario-bots) | Easy and standard bots in the Seafarers scenarios (v0.4.7): the lobby with bot seats, a Pirate Islands table to the first bot warship conversion, and a Four Islands game to the result, desktop and phone | `b584640` (2026-12-02) | ad hoc Playwright run, see the [work record](../aegis/work/2026-11-28-seafarers-scenario-bots.md) |
| [`traders-barbarians/`](traders-barbarians/README.md) | [WebP](https://github.com/cxyfer/katan-assets/tree/main/screenshots/traders-barbarians) | Traders & Barbarians scenarios and base variants (PR #62) | 2026-11-03 | [`scripts/traders-barbarians/capture.py`](../../scripts/traders-barbarians/capture.py) |
| [`explorers-pirates/`](explorers-pirates/README.md) | [WebP](https://github.com/cxyfer/katan-assets/tree/main/screenshots/explorers-pirates) | Explorers & Pirates missions (PR #87) | 2026-11-03; lobby `369b7fe` (2026-11-08) | [`scripts/explorers-pirates/capture.py`](../../scripts/explorers-pirates/capture.py) |
| [`lobby-order-bots/`](lobby-order-bots/README.md) | [WebP](https://github.com/cxyfer/katan-assets/tree/main/screenshots/lobby-order-bots) | Random game order from PR #66 (create form, lobby before the draw, order saved) and the bot mark beside the avatar in the players rail from PR #78, desktop and phone | `a200840` (2026-11-04) | [`scripts/lobby-order-bots/capture.py`](../../scripts/lobby-order-bots/capture.py) |
| [`dev-card-drag/`](dev-card-drag/README.md) | [WebP](https://github.com/cxyfer/katan-assets/tree/main/screenshots/dev-card-drag) | Development cards dragged onto the table from PR #71, and the monopoly and year-of-plenty pickers, desktop, phone and landscape | `a200840` (2026-11-04) | [`scripts/dev-card-drag/capture.py`](../../scripts/dev-card-drag/capture.py) |
| [`boot-progress/`](boot-progress/README.md) | [WebP](https://github.com/cxyfer/katan-assets/tree/main/screenshots/boot-progress) | Step-by-step startup progress from PR #79: each pending step, the slow hint and the failed states, desktop and phone | `a200840` (2026-11-04) | [`scripts/boot-progress/capture.py`](../../scripts/boot-progress/capture.py) |
| [`board-motion/`](board-motion/README.md) | [WebP](https://github.com/cxyfer/katan-assets/tree/main/screenshots/board-motion) | Key frames of roads and buildings dropping from the sky (PR #80) and the board held during the roll presentation (PR #91), SVG and 3D | `a200840` (2026-11-04) | [`scripts/board-motion/capture.py`](../../scripts/board-motion/capture.py) |
| [`target-picker/`](target-picker/README.md) | [WebP](https://github.com/cxyfer/katan-assets/tree/main/screenshots/target-picker) | Compact target picker from PR #85: target list, picker for overlapping targets and dismissal by an outside click, desktop and phone | `3002f91` (2026-11-07) | [`scripts/target-picker/capture.py`](../../scripts/target-picker/capture.py) |
| [`compact-hud/`](compact-hud/README.md) | [WebP](https://github.com/cxyfer/katan-assets/tree/main/screenshots/compact-hud) | Floating HUD on short landscape phones from PR #89 (844×390, 740×360, 568×320, touch) and the save state kept visible in that layout from PR #90, saved from the leave dialog and shown as a pill over the board | `3ce2779` (2026-11-12) | [`scripts/compact-hud/capture.py`](../../scripts/compact-hud/capture.py) |
| [`dialog-portal/`](dialog-portal/README.md) | [WebP](https://github.com/cxyfer/katan-assets/tree/main/screenshots/dialog-portal) | Trade settle dialog rendered through a portal instead of clipped by the table panel (PR #92), desktop and short landscape | `a200840` (2026-11-04) | [`scripts/dialog-portal/capture.py`](../../scripts/dialog-portal/capture.py) |
| [`action-rail/`](action-rail/README.md) | [WebP](https://github.com/cxyfer/katan-assets/tree/main/screenshots/action-rail) | Regrouped action rail: collapsed icon dock and expanded cards for the base game, Cities & Knights and Seafarers + Cities & Knights, the shared reason from another seat, desktop, phone and phone landscape, both locales | `3ce2779` (2026-11-12) | [`scripts/action-rail/capture.py`](../../scripts/action-rail/capture.py) |
| [`v0.4.8-table-and-ck/`](v0.4.8-table-and-ck/README.md) | [WebP](https://github.com/cxyfer/katan-assets/tree/main/screenshots/v0.4.8-table-and-ck) | v0.4.8 highlights: official 5–6 Cities & Knights lobby/table, live & overdue advisory turn clock, hidden empty T&B scenario tab, and multi-tab seat reclaim button, desktop and phone, both locales | `2fc7e44` (2026-12-04) | ad hoc Playwright run (`v0.4.8`) |

> Additional Seafarers scenario report sets (`seafarers-cloth-for-catan/`, `seafarers-fog-islands/`, `seafarers-forgotten-tribe/`, `seafarers-four-islands/`, `seafarers-new-world/`, `seafarers-pirate-islands/`, `seafarers-through-the-desert/`, `seafarers-variable-setup/`, `seafarers-wonders-of-catan/`) keep their `report.json` here and host their WebP captures under [`cxyfer/katan-assets/screenshots/`](https://github.com/cxyfer/katan-assets/tree/main/screenshots).

`current/`, `hand-cards/` and `discard-prompt/` reflect the table as it is
now. The other sets are focused feature reviews kept with their work records;
each was captured at the commit named in its record. The sets captured from
`a200840` cover UI merged after the #49 refresh that had no checked-in
captures.

`table-ui-polish/`, `lobby-capacity/`, `notice-dismiss/`,
`trade-offer-perspective/`, `svg-board-polish/` and `game-audio/` were captured
before the one-page layout (#42) and the island remodel (#44). The component
each set is about still looks the same, but the surrounding table or lobby
does not: the camera controls, legend and rails have moved and the 3D island
is the old one. `lobby-capacity/` shows the old two-column lobby, so recapture
it with its script before relying on it. Refresh or remove the others when a
change touches what they show (see [Curation rules](#curation-rules)).

Since 2026-11-12 the action rail on the right is a grouped two-column dock
that expands into cards, and roll and end turn stay in the turn prompt
(`action-rail/`). `current/`, `hand-cards/`, and `discard-prompt/` were
refreshed on 2026-12-06 (`c60f415`, v0.4.8) and reflect this layout; older
expansion feature sets captured before 2026-11-12 still show the earlier
single-column rail.

Since 2026-11-07 the table has no separate table menu in the bottom-right
corner: Save and leave and the all-seat save-and-pause proposal moved into the
leave dialog in the status strip. The refreshed `current/` captures reflect the
removed corner menu and consolidated Leave control in the status strip
(`compact-hud/` also captured the save-state flow via the leave dialog); older
pre-2026-11-07 captures still show the corner menu button.

## `current/`

Hosted in [`cxyfer/katan-assets/screenshots/current`](https://github.com/cxyfer/katan-assets/tree/main/screenshots/current).

Captured on 2026-12-06 from `c60f415` (v0.4.8, the `pnpm build` output served
with `WEB_DIST_PATH` set), with a real three-player game driven through the UI
up to the table. The game is then finished through the same HTTP API the client
uses, choosing legal moves from each player's own `hints`, so the result screen
and post-game statistics come from a completed game. Every capture is at device
scale factor 1. The script asserts key step transitions and fails on any
browser runtime error. The lobby captures are fixed at `100dvh` with
independently scrolling columns, so `full_page=True` captures the visible pane
heights (leaving overflowing seats/policy bottom fields scrollable inside the
panes).

The 2026-12-04/06 refreshes update `current/` from `a200840` to include the notice
board tab on the home screen, the grouped two-column action rail, the
consolidated Leave button in the status strip (replacing the removed
bottom-right table menu), and the tightened table HUD. What earlier changed on
screen since #49 is:

- Home (`02-home`): the create-room form has separate expansion ("擴充") and
  scenario ("劇本") selectors and a rules line under the selectors naming the
  rule set, player range and required product (#57).
- Lobby (`03-lobby-waiting`, `03-lobby-ready`): a computer-opponent toolbar in
  the seats panel with a difficulty selector, an add-computer button and a
  pencil button, which reads "座位已滿。" once the seats are full (#59, #67); a
  game-order chip in the badge row and a game-order selector ("遊戲順序") in
  the room settings plaque (#66).
- Trade tool (`09-trade`): a checkbox to auto-decline offers the player cannot
  afford (#68).

The other changes merged since #49 do not show in these still captures: the
development-card drag (#71) is not captured, the bot mark in the players rail
(#78), the startup progress (#79) and the target picker (#85) need states this
script does not drive, and the table captures otherwise look much as they did.
The phone-landscape table (`08-table-844x390`) is captured with a desktop
pointer, so the floating HUD of #89, which only applies to coarse pointers, is
not in it.

| File | Locale | Viewport | State |
|---|---|---|---|
| `01-entry-1366x768-zh-Hant.webp` | zh-Hant | 1366×768 | entry: nickname and language switch |
| `02-home-1366x768-zh-Hant.webp` | zh-Hant | 1366×768 | home after three nicknames are set: create/join and notice board tab |
| `03-lobby-waiting-1366x768-zh-Hant.webp` | zh-Hant | 1366×768 | lobby right after the host creates the room (`100dvh` with scrolling panes) |
| `03-lobby-ready-1366x768-zh-Hant.webp` | zh-Hant | 1366×768 | lobby with all three players ready and start enabled (`100dvh` with scrolling panes; room settings and room policy plaques included) |
| `04-setup-1366x768-zh-Hant.webp` | zh-Hant | 1366×768 | opening placement with the setup guide |
| `05-table-1366x768-zh-Hant.webp` | zh-Hant | 1366×768 | table after the opening roll |
| `05-table-1366x768-en.webp` | en | 1366×768 | the same table in English |
| `06-table-768x1024-zh-Hant.webp` | zh-Hant | 768×1024 | tablet reflow |
| `07-table-390x844-zh-Hant.webp` | zh-Hant | 390×844 | phone portrait |
| `07-table-390x844-en.webp` | en | 390×844 | phone portrait in English |
| `08-table-844x390-zh-Hant.webp` | zh-Hant | 844×390 | phone landscape |
| `09-trade-1366x768-zh-Hant.webp` | zh-Hant | 1366×768 | trade tool open |
| `10-chat-1366x768-zh-Hant.webp` | zh-Hant | 1366×768 | chat tool after sending one message |
| `11-trade-390x844-zh-Hant.webp` | zh-Hant | 390×844 | trade tool on a phone |
| `12-result-overview-1366x768-zh-Hant.webp` | zh-Hant | 1366×768 | result screen, full page: outcome, overview tab of the post-game statistics, final board |
| `12-result-overview-1366x768-en.webp` | en | 1366×768 | the same result screen in English |
| `13-result-economy-1366x768-zh-Hant.webp` | zh-Hant | 1366×768 | post-game statistics, economy tab (dice output, resource income, spending and losses) |
| `14-result-timeline-1366x768-zh-Hant.webp` | zh-Hant | 1366×768 | post-game statistics, timeline tab (victory points per roll, dice distribution) |
| `15-result-390x844-zh-Hant.webp` | zh-Hant | 390×844 | result screen on a phone, full page, timeline tab |

Regenerate into a new, empty temporary directory after `pnpm build`, with the
service running (`UI_BASE_URL` defaults to `http://127.0.0.1:3000`), then
convert to WebP and commit into `cxyfer/katan-assets`:

```sh
python3 scripts/screenshots/capture-current.py /tmp/katan-current
python3 scripts/screenshots/convert-to-webp.py /tmp/katan-current ../katan-assets/screenshots/current
```

The script needs Python Playwright with a Chromium it can launch.

## `hand-cards/`

Hosted in [`cxyfer/katan-assets/screenshots/hand-cards`](https://github.com/cxyfer/katan-assets/tree/main/screenshots/hand-cards).

Captured on 2026-12-06 from `c60f415` (v0.4.8, the `pnpm build` output served
with `WEB_DIST_PATH` set), with a real three-player game. The host keeps ending
turns until its hand holds enough cards, then the fan is captured collapsed and
expanded at desktop, phone and landscape sizes. The final group rewrites only
the host's own projection inside the browser (HTTP and WebSocket snapshots) to
show 17 resources and 5 development cards; no commands are sent for it. Every
capture is at device scale factor 1.

This set covers the card faces PR #27 introduced: full-bleed art with a corner
glyph, a name ribbon and a use caption, shared by resource and development
cards, plus the resource tally above the hand.

Since PR #71 a development card's play button shows only once the card is opened
(clicked, or Enter on the focused card); focus alone no longer shows it. The
development-card closeups and the focused-card captures therefore open each
card with Enter, and the monopoly face no longer carries a resource selector on
the card. This set does not drive the drag or the resource picker that #71
added.

PR #34 keeps the hand dock collapsed when the player holds no cards. That state
is in `current/04-setup-1366x768-zh-Hant.webp` ("沒有資源卡。"), taken in the
first opening round, before any resources are dealt.

| File | Locale | Viewport | State |
|---|---|---|---|
| `01-hand-collapsed-1366x768-zh-Hant.webp` | zh-Hant | 1366×768 | hand fan collapsed, resource tally on its top edge |
| `02-hand-expanded-1366x768-zh-Hant.webp` | zh-Hant | 1366×768 | hand fan expanded: full-bleed resource card faces |
| `03-hand-collapsed-1366x768-en.webp` | en | 1366×768 | collapsed hand in English |
| `04-hand-expanded-1366x768-en.webp` | en | 1366×768 | expanded hand in English |
| `05-hand-collapsed-390x844-zh-Hant.webp` | zh-Hant | 390×844 | collapsed hand on a phone |
| `06-hand-expanded-390x844-zh-Hant.webp` | zh-Hant | 390×844 | expanded hand on a phone |
| `07-hand-collapsed-844x390-zh-Hant.webp` | zh-Hant | 844×390 | collapsed hand in phone landscape |
| `08-hand-expanded-844x390-zh-Hant.webp` | zh-Hant | 844×390 | expanded hand in phone landscape |
| `09-hand-dense-collapsed-1366x768-zh-Hant.webp` | zh-Hant | 1366×768 | dense hand (17 resources, 5 development cards) collapsed |
| `10-hand-dense-expanded-1366x768-zh-Hant.webp` | zh-Hant | 1366×768 | dense hand expanded, resource kinds grouped with a gap between them |
| `11-hand-dense-inspect-1366x768-zh-Hant.webp` | zh-Hant | 1366×768 | one resource card inspected, lifted out of the fan |
| `12-devcard-knight.webp` | zh-Hant | card crop | knight face with its play button |
| `13-devcard-roadBuilding.webp` | zh-Hant | card crop | road building face with its play button |
| `14-devcard-yearOfPlenty.webp` | zh-Hant | card crop | year of plenty face with its play button |
| `15-devcard-monopoly.webp` | zh-Hant | card crop | monopoly face with its play button |
| `16-devcard-victoryPoint.webp` | zh-Hant | card crop | victory point face with the "New" tag |
| `17-hand-dense-devcard-1366x768-zh-Hant.webp` | zh-Hant | 1366×768 | monopoly opened, with its play button |
| `18-hand-dense-devcard-1366x768-en.webp` | en | 1366×768 | the same opened monopoly card in English |
| `19-hand-dense-expanded-390x844-zh-Hant.webp` | zh-Hant | 390×844 | dense hand expanded on a phone |

Regenerate into a new, empty temporary directory after `pnpm build`, with the
service running (`UI_BASE_URL` defaults to `http://127.0.0.1:3000`), then
convert to WebP and commit into `cxyfer/katan-assets`:

```sh
python3 scripts/hand-cards/capture.py /tmp/katan-hand-cards
python3 scripts/screenshots/convert-to-webp.py /tmp/katan-hand-cards ../katan-assets/screenshots/hand-cards
```

## `discard-prompt/`

Hosted in [`cxyfer/katan-assets/screenshots/discard-prompt`](https://github.com/cxyfer/katan-assets/tree/main/screenshots/discard-prompt).

Captured on 2026-12-06 from `c60f415` (v0.4.8, the `pnpm build` output served
with `WEB_DIST_PATH` set), with a real three-player game. Only dice and
end-turn are driven until a 7 makes at least two players discard. The first
player's picks are made in the UI, and the second player is still waiting to
discard for the phone and short-viewport captures. The large-discard captures
enlarge the second player's hand inside its own browser only; nothing is
submitted for them. The script asserts that the resource rows and the submit
button stay inside the message area and do not cover the hand dock, except at
320×480 where the panel lists the whole hand.

This set covers the card-based discard picker from PR #33.

| File | Locale | Viewport | State |
|---|---|---|---|
| `discard-empty-1366x768-zh-Hant.webp` | zh-Hant | 1366×768 | prompt opened, nothing picked yet |
| `discard-owned-cap-1366x768-zh-Hant.webp` | zh-Hant | 1366×768 | one resource taken down to 0 in hand (disabled), then one card returned from the discard area and picked again |
| `discard-selecting-390x844-zh-Hant.webp` | zh-Hant | 390×844 | second player picking on a phone |
| `discard-selecting-390x844-en.webp` | en | 390×844 | the same picker in English, with longer labels |
| `discard-selecting-844x390-zh-Hant.webp` | zh-Hant | 844×390 | picker in phone landscape |
| `discard-selecting-320x480-zh-Hant.webp` | zh-Hant | 320×480 | smallest viewport, the panel lists the whole hand |
| `discard-full-1366x768-zh-Hant.webp` | zh-Hant | 1366×768 | quota reached, submit enabled |
| `discard-waiting-1366x768-zh-Hant.webp` | zh-Hant | 1366×768 | submitted, waiting for the other player to discard |
| `discard-waiting-390x844-zh-Hant.webp` | zh-Hant | 390×844 | waiting state on a phone |
| `discard-big-1366x768-zh-Hant.webp` | zh-Hant | 1366×768 | large discard, fixed-height discard pile |
| `discard-big-844x390-zh-Hant.webp` | zh-Hant | 844×390 | large discard in phone landscape |
| `discard-big-568x320-zh-Hant.webp` | zh-Hant | 568×320 | large discard in a short landscape viewport |
| `discard-big-390x844-zh-Hant.webp` | zh-Hant | 390×844 | large discard on a phone |
| `discard-big-320x480-zh-Hant.webp` | zh-Hant | 320×480 | large discard at the smallest viewport |

Regenerate into a new, empty temporary directory after `pnpm build`, with the
service running (`UI_BASE_URL` defaults to `http://127.0.0.1:3000`), then
convert to WebP and commit into `cxyfer/katan-assets`:

```sh
python3 scripts/discard-prompt/capture.py /tmp/katan-discard-prompt
python3 scripts/screenshots/convert-to-webp.py /tmp/katan-discard-prompt ../katan-assets/screenshots/discard-prompt
```

## Curation rules

Reference captures of the UI on `master` are stored as `.webp` files in
[`cxyfer/katan-assets`](https://github.com/cxyfer/katan-assets) under
`screenshots/<set>/`. A PR's before/after comparison and other one-off review
evidence go under `pr-assets/pr-<N>/` in `cxyfer/katan-assets` (replacing the
legacy `pr-assets` branch in `cxyfer/katan`) and are linked from the PR body;
image binaries are not committed to `cxyfer/katan`.

- **One owner per state.** `current/` owns the main flow at 1366×768 (entry,
  home, lobby, setup, table, tools and result). A feature set captures only
  what no other set shows (its own controls, other viewports, other locales)
  and its README points to the owning capture for the rest.
- **No `before/` directories.** The state before a change is in git history
  and in the PR's `pr-assets` images.
- **No two captures of the same state** at the same viewport and locale.
  Captures that differ only in a detail the set's README names, such as a
  countdown ring or a save indicator, are fine.
- **Retire what a change makes wrong.** A PR that moves or restyles something a
  set shows refreshes that set or removes the affected captures, and updates
  the table above and the set's README.
- **Copy only listed files.** Capture scripts may save more than a set keeps
  (`landscape-ui/` and `bot-opponents/` do). After a run into a new, empty
  directory, convert and copy only the files the set's README lists.

Before committing new captures to `cxyfer/katan-assets`, convert PNGs to WebP
and check that no image under `screenshots/` is byte- or pixel-identical to
another. Both scripts need Pillow, and `check-duplicates.py` exits with 1 when
it finds a duplicate:

```sh
python3 scripts/screenshots/convert-to-webp.py <source-png-dir> <target-webp-dir>
python3 scripts/screenshots/check-duplicates.py ../katan-assets/screenshots
```

## Limitations

These images were not visually approved by a reviewer; they show rendered
states and the behaviour the capture run observed, and no baseline comparison
is made against them.

## History

On 2026-12-06, all 471 review screenshots from `docs/screenshots/` (with
`current/`, `hand-cards/`, and `discard-prompt/` recaptured at `c60f415`) and
all 334 PR review images from `origin/pr-assets` were converted to WebP and
moved to [`cxyfer/katan-assets`](https://github.com/cxyfer/katan-assets). Image
binaries were removed from `master` in `cxyfer/katan` while keeping READMEs and
JSON capture reports in place.

Earlier capture sets (the 2026-10-27/28 canonical, island-ui, card-table,
table-interactions, side-rails, table-experience and ui-refresh sets) were
removed in the 2026-10-30 reorganization because they predate the current
table HUD and rail. They remain in git history at `ca1e8db` under
`docs/screenshots/`.

The 2026-11-07 review removed duplicate and superseded captures. They remain in
git history at `b8d0d1f` under `docs/screenshots/`:

- `island-diorama/`: the island before the #44 remodel; `board-polish/` shows
  the current one.
- `hover-details/`: the old island and rails. The map tooltip is in
  `harbor-hover/` and the collapsed and expanded rails are in
  `lobby-order-bots/`.
- `trade-auto-decline/`: byte-identical to `pr-68/` on `pr-assets`, and the
  checkbox is in `current/09-trade-1366x768-zh-Hant.webp`.
- The `before/` directories of `board-polish/`, `svg-board-polish/` and
  `landscape-ui/`.
- The 1366×768 captures in `landscape-ui/`: two were pixel-identical to
  `current/` and the rest show the same states as `current/`.
- `svg-board-polish/after/entry-1366x768.png`: byte-identical to
  `current/01-entry-1366x768-zh-Hant.png`.
- The create form and full-seat lobbies in `bot-opponents/`, which
  `lobby-order-bots/` shows with the game-order controls added later.
