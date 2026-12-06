# Trade offer perspective captures

> **Assets:** WebP captures for this set are hosted in [`cxyfer/katan-assets/screenshots/trade-offer-perspective`](https://github.com/cxyfer/katan-assets/tree/main/screenshots/trade-offer-perspective).

Captured from the built client with headless Chromium and a live service. The
three-player room finishes initial placement through the HTTP API, rolls once,
and then the turn player proposes the same table-wide offer.

The point of the pair is that the stored offer is identical while each seat sees
its own direction:

| File | Seat | Card terms |
|---|---|---|
| `trade-offer-card-proposer-zh-Hant.webp` | proposer | you give 1 wool, you receive 1 ore |
| `trade-offer-card-recipient-zh-Hant.webp` | recipient | you give 1 ore, you receive 1 wool |

The `*-1366x768-zh-Hant.webp` files show the same two states in the full table
viewport, with the offer card scrolled into view so its terms are not clipped
by the tools panel. Reproduce with `scripts/trade-offer-perspective/capture.py`
against a freshly built service; see the script header for the server command.
