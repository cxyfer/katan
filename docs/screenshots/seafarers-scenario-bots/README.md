# Seafarers scenario bots (v0.4.7)

Easy and standard computer opponents in the Seafarers scenarios, captured with
headless Chromium (Playwright) against the built client and a live service
(`BOTS_ENABLED=1`, `BOT_DELAY_SCALE=0.15`, zh-Hant, SVG board) on the
`release/v0.4.7` tree at `b584640` (2026-12-02). Desktop is 1440×900, phone is
390×844 with touch. These are captured states for review, not visual-regression
baselines.

| File | State |
|---|---|
| `desktop-lobby-add-bot.png`, `mobile-lobby-add-bot.png` | The Four Islands room with one standard and one easy bot seat. The difficulty list offers only easy and standard and says hard is base-game only. |
| `desktop-pirate-islands-setup-by-ui.png`, `mobile-pirate-islands-setup-by-ui.png` | The Pirate Islands table (one human, two bots) after the opening placement, which was done through the interface. |
| `desktop-pirate-warship-converted.png`, `mobile-pirate-warship-converted.png` | The game log open on a bot's `warship.converted` ("changes the ship on route 96 into a warship") followed by its knight play. |
| `desktop-four-islands-midgame.png`, `mobile-four-islands-midgame.png` | The Four Islands table mid-game with the human seat moving the robber. |
| `desktop-four-islands-result.png`, `mobile-four-islands-result.png` | The result screen of a full game ended by victory (a standard bot, 15/13 on desktop and 13/13 on the phone). |

How the games were driven: the lobby, the opening placement and the first two or
three human turns went through the interface. In the Four Islands games, and
after the first bot warship in the Pirate Islands games, the human seat was
driven by a script that decides with the standard policy and sends commands
over the HTTP API, so these games say nothing about how the bots do against a
real player. A request for a hard bot in a scenario room is refused with
`E_INVALID_BOT` (`profileLevel`). The work record
(`docs/aegis/work/2026-11-28-seafarers-scenario-bots.md`, "SB8") has the counts.

Not captured here: other scenarios' bot behaviour (covered by the tests and the
Q3 report) and any physical-device evidence.
