# v0.4.8 Table, Clock & Official 5–6 C&K Board

> **Assets:** WebP captures for this set are hosted in [`cxyfer/katan-assets/screenshots/v0.4.8-table-and-ck`](https://github.com/cxyfer/katan-assets/tree/main/screenshots/v0.4.8-table-and-ck).

Captured with headless Chromium (Playwright, `reduced_motion='reduce'`, CSS animations disabled) against the built client and live service (`WEB_DIST_PATH`, `BOTS_ENABLED=1`) on the `release/v0.4.8` tree at `2fc7e44` (2026-12-04). Desktop captures are `1366×768`; phone captures are `390×844`. These are captured states for review, not visual-regression baselines.

| File | Locale | Viewport | State |
|---|---|---|---|
| `ck-official-56-lobby-1366x768-zh-Hant.webp` | zh-Hant | 1366×768 | 5-player Cities & Knights paired lobby (`ck-paired-2025`) with `official` (`官方 5–6 人版圖`) setup mode saved and 4 standard bot seats (at `1366×768`; because the lobby uses fixed `100dvh` independent scroll panes, scrolled top/bottom parts of the seat and policy columns sit outside the viewport) |
| `ck-official-56-table-1366x768-zh-Hant.webp` | zh-Hant | 1366×768 | Started 5-player Cities & Knights game on the official 5–6 board during opening placement |
| `turn-clock-active-1366x768-zh-Hant.webp` | zh-Hant | 1366×768 | Active 3-player base game with `turnClockSeconds: 60` showing live remaining countdown in `StatusStrip` and `PlayersPanel` |
| `turn-clock-overdue-1366x768-en.webp` | en | 1366×768 | Active 3-player base game after exceeding `turnClockSeconds: 2`, showing the accessible overdue warning badge (`Overdue +0:02`) |
| `turn-clock-overdue-390x844-zh-Hant.webp` | zh-Hant | 390×844 | Phone portrait view of the overdue turn clock badge (`已逾時 +0:03`) in the status strip and player rail |
| `tb-friendly-robber-tools-1366x768-zh-Hant.webp` | zh-Hant | 1366×768 | Active `tb-friendly-robber-2025` table showing the tool strip with the empty `scenario` tab hidden (`Trade`, `Exchange`, `Chat`, `Game log`, `Help` only) |
| `seat-reclaim-active-elsewhere-1366x768-zh-Hant.webp` | zh-Hant | 1366×768 | Displaced first tab after a second browser tab resumes the same seat (`activeElsewhere` notice with the「在此取回控制權」button) |
| `seat-reclaim-active-elsewhere-390x844-en.webp` | en | 390×844 | Phone portrait view of the displaced-seat banner and one-click `Reclaim control here` button |

PR-scoped before/after and comparison evidence for PRs #264 and #266 lives separately on the `pr-assets` branch (`pr-264/`, `pr-266/`); none of the files here duplicates images on `pr-assets` or in `current/`.

Not captured here: Seafarers scenario bot route defense fixes and Explorers & Pirates E8 tactical upgrades (covered by `BOTS_SEEDS=10` tests and scenarios), or physical mobile device interaction.
