# Katan Hosted Module Bundle (`integrations/game-platform`)

Standalone build and verification package for bundling Katan as an SDK v6 module package (`dist/katan/`) for `game-platform`.

This directory is intentionally isolated from the root Katan pnpm workspace (`pnpm-workspace.yaml`, `package.json`, `pnpm-lock.yaml`, `Dockerfile`) so standalone Katan continues to install, test, and build with zero GitHub Packages tokens.

## Build & Verification Workflow

1. Install root Katan dependencies first (no token required):

   ```bash
   pnpm install --frozen-lockfile
   ```

2. Install `@cxyfer/*` SDK/UI-kit packages and run typecheck, tests, and bundle build inside `integrations/game-platform/`:

   ```bash
   cd integrations/game-platform
   NODE_AUTH_TOKEN="<github-read-packages-token>" pnpm install
   pnpm typecheck
   pnpm test
   pnpm build
   ```

`pnpm build` outputs the bundle under `integrations/game-platform/dist/katan/` with `manifest.json`, `server/`, `client/`, `LICENSE`, and `NOTICE`.
