# Releasing katan

This file is the release contract for the repository. Read it before creating a version tag.
The automation lives in [`.github/workflows/docker-publish.yml`](.github/workflows/docker-publish.yml).

## What a release does

Pushing a `vMAJOR.MINOR.PATCH` tag (optionally with a `-PRERELEASE` suffix) runs one workflow that:

1. builds `linux/amd64` and `linux/arm64` and pushes the commit-tagged index,
2. smoke tests that pushed digest — the full API flow on amd64, boot and health checks on arm64, and
3. moves the release tags onto the digest that passed.

It does **not** bump the version, run `pnpm verify`, or create the GitHub Release. Those steps stay
manual on purpose (see [Rules](#rules)).

The workflow runs **only** on a `v*` tag push. Pull requests, pushes to `master` and pushes to a
release branch do not build, so ordinary development consumes no Actions minutes or package storage.
There is no manual trigger.

## Image tags

| Git ref | Tags pushed | Notes |
|---------|-------------|-------|
| `v0.2.0` (stable) | `v0.2.0`, `v0.2`, `latest`, `sha-<short>` | Moving tags follow the tag |
| `v0.3.0-rc.1` | `v0.3.0-rc.1`, `sha-<short>` | Pre-release: never moves `v0.3` or `latest` |

Every exact image tag is the Git tag verbatim, so stable and pre-release versions share one
spelling: `v` followed by the version. `latest` is the only tag that is not a version. `sha-<short>`
is per commit and exists for rollback: pin the digest when you need an exact build.

`v0.1.0` predates this rule and was published as `0.1.0`. That tag stays on GHCR and is not removed,
so existing pins keep working. Use `v` for every release after it.

The full image name is `ghcr.io/cxyfer/katan`. It is derived from `github.repository`, so a fork
publishes to its own namespace.

## Release branches

A release candidate is cut from a `release/vX.Y.Z` branch before that version lands on `master`. The
branch starts at `master`, and feature and fix changes reach it through one of two paths:

1. Squash each feature or fix PR into `release/vX.Y.Z`, keeping its `(#N)` subject.
2. Merge `master` into `release/vX.Y.Z` when a fix lands there. Do not rebase the branch: the merge
   keeps the release branch a superset of `master`, so the rc image and the final stable release
   contain every master fix.

Push the `🔖 release: vX.Y.Z-rc.N` commit directly to `release/vX.Y.Z` and tag that commit. This
version commit goes directly to the release branch rather than through a pull request, so its subject
has no `(#N)` suffix. Never rebase or force-push the branch: the rc tags and the merge history are
part of its identity.

When the release is ready, open a PR from `release/vX.Y.Z` to `master` and merge it with **Create a
merge commit**. This preserves each squashed PR commit, `(#N)` suffix and all, on `master`; do not
squash the integration PR. Publish the stable `vX.Y.Z` from `master` afterwards with its own
`🔖 release: vX.Y.Z` commit. Only pre-release tags may be created from a release branch; a stable
`vX.Y.Z` tag still belongs on `master`.

The release branch's `package.json` still declares the last rc (`X.Y.Z-rc.N`), so the integration PR
brings that value onto `master`. This is expected, and automated reviewers flag it as a version
mismatch: do not edit `package.json` in the integration PR. Reply that the stable bump follows as its
own commit, and never tag the merge commit, because the build job rejects a tag that does not equal
`package.json`.

## Rules

1. **The tag must equal the `package.json` version.** `v0.2.0` requires `"version": "0.2.0"`. That
   file is the only copy: `packages/server/build.mjs` stamps it into the bundle at build time, so
   `/healthz` reports the version of the tag that was built. The build job rejects a tag that does not
   match, and the smoke job rejects an image whose health response disagrees with the commit it was
   built from.
2. **A release is its own commit.** Bump `package.json` in a `🔖 release: vX.Y.Z` commit and tag that
   commit — not a feature commit that happens to be at the tip. A stable version's commit goes to
   `master`; an rc commit goes directly to `release/vX.Y.Z` (see
   [Release branches](#release-branches)). `v0.1.0` is the one exception: it was tagged before this
   contract existed, on a commit whose `package.json` already declared `0.1.0`, so there was nothing
   to bump. The subject carries the version and nothing else, e.g. `🔖 release: v0.3.0-rc.3`, and
   stays that way when the bump lands through a pull request: squash-merge it with a custom subject
   instead of the PR title, which GitHub would turn into `🔖 release: v0.3.0-rc.3 (#83)`. Fetch the
   merged commit and check it before tagging
   (`git fetch origin master && git log -1 --format=%s origin/master`), then tag that commit rather
   than a local branch tip that may still predate the squash merge. The PR number remains on the PR
   page and the GitHub Release for traceability. An rc commit is pushed directly, so it already has
   no PR number.
3. **Tag only a pushed commit.** The workflow file must exist on the tagged commit, so push `master`
   (stable) or `release/vX.Y.Z` (rc) before the tag. Never tag a local-only commit.
4. **Never move or reuse a published tag.** The tag is the identity of an image. Publish a new patch
   version instead.
5. **Only stable versions move `X.Y` and `latest`.** A pre-release keeps its exact tag and
   `sha-<short>`, and `latest` stays on the last stable build, so a pre-release cannot hijack what
   players pull.
6. **Only tags build.** Merging to `master` or pushing to a release branch publishes nothing, so a
   Dockerfile problem surfaces when the tag is pushed. Run `pnpm verify` (and `docker build .` when
   the Dockerfile changed) before tagging.
7. **The GitHub Release is manual, in the standard format.** Publish it after the image exists, with
   notes scaffolded by [`scripts/release-notes.sh`](scripts/release-notes.sh) and shaped by
   [`.github/release-notes-template.md`](.github/release-notes-template.md). Keep every prose
   paragraph and highlight bullet on one source line — GitHub turns a newline inside a release body
   into a hard break — and run [`scripts/release-notes-lint.sh`](scripts/release-notes-lint.sh) on
   the draft.
8. **GHCR visibility is a repository setting.** A private repository produces a private package, and
   every pull then needs `docker login ghcr.io` (token scope `read:packages`). The package is
   published publicly, so the documentation and the release notes carry no login step; if it goes
   private again, they need the login back.

## Player notes

The home screen's notice board renders
[`packages/web/src/news/player-notes.ts`](packages/web/src/news/player-notes.ts), a player-facing
release record kept separately from the GitHub Release. The GitHub Release speaks to whoever deploys
the image; the player notes speak to whoever sits at the table, so they cover new ways to play, rules
changes and table or layout improvements, and leave out images, migrations, environment variables,
refactors and tests.

- Add one entry per stable version, newest first, with the bare version (`0.4.0`) and the release
  date (`YYYY-MM-DD`).
- Write the title and every item in both locales, one change per item.
- Land the entry before the release commit, through a `📝 docs(news): add player notes for vX.Y.Z`
  pull request into `master`, or into `release/vX.Y.Z`. An entry may be ahead of `package.json`:
  the board hides entries newer than the version being built, so the entry stays hidden on
  `master` until the bump and already shows on `vX.Y.Z-rc.N` builds.
- `packages/web/test/news.test.tsx` fails when `package.json` holds a stable version without a
  matching entry, so `pnpm verify` blocks a stable bump that forgot its notes.

Players who have not opened the board since the newest entry see a **New** badge on its tab; the last
version they read is stored in `localStorage` under `katan.news.seen`.


### 1. Pre-flight

Choose the branch first: `master` for a stable release, `release/vX.Y.Z` for an rc. Run the checks
on that branch; a release branch must already contain `master`.

```bash
git switch master            # release/vX.Y.Z for an rc
git pull --ff-only
git status --short          # must be empty

pnpm install --frozen-lockfile
pnpm verify                 # typecheck + tests + build + post-build smoke
BOTS_SEEDS=10 pnpm --filter @katan/bots exec vitest run   # bot gate: 10 seeds per expansion profile (Seafarers scenarios: 5)
```

`pnpm verify` runs the expansion profiles' bot games with 3 seeds per player count; the
`BOTS_SEEDS=10` line is the release gate. Base always runs 10 seeds. The further Seafarers scenario
profiles (a Seafarers scenario other than Heading for New Shores) run 1 seed per cell in
`pnpm verify` and 5 seeds under `BOTS_SEEDS=10` (`seedsFor` in `packages/bots/test/harness.ts`
caps them at `SCENARIO_RELEASE_SEED_COUNT = 5`). `sf-golden.test.ts` always replays the same
fixed games (seeds 1–6 plus one fallback-seat game per profile and player count).

Each Seafarers scenario has one gate file in `packages/bots/test/`. A cell is one player count (3, 4)
and one setup mode the profile offers, with seeds 1–5; the file also holds the scenario's Q2
thresholds, which are asserted only when the run has 5 seeds (the CI run prints the counts and does
not assert them):

| Scenario | Profile | Gate file | Release games | Q2 threshold (whole profile) |
|---|---|---|---|---|
| The Four Islands | `sf-four-islands-2025` | `sf-four-islands.test.ts` | 20 (3, 4 × fixed, variable) | at least 60% of games with an `island.bonus` |
| The Fog Islands | `sf-fog-islands-2025` | `sf-fog-islands.test.ts` | 20 | at least 80% of games with a `fog.revealed`; at least 2 per game |
| Through the Desert | `sf-through-the-desert-2025` | `sf-through-the-desert.test.ts` | 20 | at least 80% of games with an `island.bonus` |
| The Forgotten Tribe | `sf-forgotten-tribe-2025` | `sf-forgotten-tribe.test.ts` | 20 | at least 1.5 `tribe.gift` per game; at least one `harbor.place` answered by the strategy |
| Cloth for Katan | `sf-cloth-for-catan-2025` | `sf-cloth-for-catan.test.ts` | 20 | at least 90% of games with a `cloth.trade`; at least 2.0 per game (`gained > 0`) |
| The Pirate Islands | `sf-pirate-islands-2025` | `sf-pirate-islands.test.ts` | 10 (3, 4 × fixed only) | at least 70% of `fortress.attacked` with 3 or more warships |
| The Wonders of Katan | `sf-wonders-of-catan-2025` | `sf-wonders-of-catan.test.ts` | 20 | at least 4 `wonder.built` per game |
| New World | `sf-new-world-2025` | `sf-new-world.test.ts` | 10 (3, 4 × variable only) | at least 90% of `world.harbor` placed by the strategy; at least 50% of the games that can have one with an `island.bonus` |

Every gate file also asserts the shared bar of the release games: easy and standard seats each play
the scenario's key command at least once (paid ships, a gift taken, a `cloth.trade` built, a knight
turned into a warship, a `wonder.choose` and so on). The thresholds are the spec's values
(`docs/aegis/specs/2026-11-28-seafarers-scenario-bots.md` §7.2); none was lowered, and the measured
values of each scenario's release run are in the work record
(`docs/aegis/work/2026-11-28-seafarers-scenario-bots.md`, "SB8：收尾", results table). Rerun a
scenario's gate file after any change under `packages/bots` or `packages/rules` that can change how
that scenario plays. The Forgotten Tribe gift average is the least stable threshold: with the
release seeds it measured 2.2, but 9 of 26 five-seed groups fell below 1.5 (work record, SB4).

```bash
BOTS_SEEDS=10 pnpm --filter @katan/bots exec vitest run test/sf-four-islands.test.ts --maxWorkers 1 --testTimeout 120000 --silent=false --disableConsoleIntercept
```

Replace the file name for the other scenarios; `sf-pirate-islands.test.ts` was calibrated with
`--testTimeout 600000`. `--silent=false --disableConsoleIntercept` prints the count tables; without
them only pass or fail shows.

The `BOTS_SEEDS=10` run is only needed when the release can change how a game plays. Compare the
branch with the previous release tag; skip the 10-seed run, and say so in the release notes or the
commit body, when nothing under `packages/rules`, `packages/bots`, `packages/protocol` or
`packages/server` changed (docs, player notes, web styling, scripts and CI only). `pnpm verify` always runs.

```bash
git diff --stat "$(git describe --tags --abbrev=0)"..HEAD -- packages/rules packages/bots packages/protocol packages/server
```

An empty result means the 10-seed gate can be skipped. Run the checks one batch at a time: on a
shared machine, a second concurrent `pnpm verify` or bot run makes tests hit the 5 s default timeout.

For a stable release, check that [Player notes](#player-notes) already has the entry for this
version; `pnpm verify` fails after the bump if it is missing.

A stable release also has a version checklist, because `package.json` is the one file the tag must
match (see [Rules](#rules)):

1. Before the integration PR, `package.json` on the release branch is the last `X.Y.Z-rc.N`.
2. After the integration PR merges, `package.json` on `master` is still that rc value.
3. Step 2 below bumps it to the bare `X.Y.Z` in its own `🔖 release: vX.Y.Z` commit on `master`.
4. Before step 3, confirm `node -p "require('./package.json').version"` prints `X.Y.Z` on the commit
   you are about to tag.

### 2. Bump the version

The version lives in one file:

| File | What changes |
|------|--------------|
| [`package.json`](package.json) | `"version": "0.2.0"` |

Nothing else carries the version. `packages/server/build.mjs` reads this file and defines
`__KATAN_VERSION__` when it bundles the service, which is what `/healthz` reports.

```bash
git add package.json
git commit -m "🔖 release: v0.2.0"
git push origin master
```

The repository uses gitmoji-style subjects; `🔖 release: vX.Y.Z` matches the existing history.
On an rc branch, the subject is `🔖 release: vX.Y.Z-rc.N` and the commit goes to `release/vX.Y.Z`
instead of `master`. This commit is what step 3 tags: it carries the version the tag promises, and
the build job refuses a tag whose `package.json` disagrees. A `-rc.N` bump leaves `latest` on the
last stable build.

### 3. Tag and push

```bash
git tag -a v0.2.0 -m v0.2.0
git push origin v0.2.0
```

The tag push starts the workflow. The same two commands work for an rc tag on its release branch;
the tag, not the branch, is what triggers the build.

### 4. Verify the image

```bash
gh run list --workflow=docker-publish.yml --limit 5
gh run watch <run-id>

docker buildx imagetools inspect ghcr.io/cxyfer/katan:v0.2.0   # public package: no login needed
```

`imagetools inspect` must list both `linux/amd64` and `linux/arm64`. The workflow already asserts
that `/healthz` reports the version of the commit it built, so this manual check is a second opinion
on the same claim — the tag, the bundle and the image must agree:

```bash
docker run --rm -d --name katan-version-check -p 3411:3000 \
  ghcr.io/cxyfer/katan:v0.2.0
curl -s http://127.0.0.1:3411/healthz      # {"ok":true,"data":{"version":"0.2.0",...}}
docker rm -f katan-version-check
```

The image tag is the Git tag verbatim, so `v0.2.0-rc.3` publishes `ghcr.io/cxyfer/katan:v0.2.0-rc.3`
and `v0.2.0` publishes `ghcr.io/cxyfer/katan:v0.2.0`. The `/healthz` version keeps the bare number.

### 5. Publish the GitHub Release

Generate the skeleton, then write the callout and the highlights:

```bash
./scripts/release-notes.sh v0.2.0      # What's Changed, New Contributors, Full Changelog
$EDITOR .tmp/release-notes-v0.2.0.md   # the callout and the ## Highlights list
./scripts/release-notes-lint.sh .tmp/release-notes-v0.2.0.md

gh release create v0.2.0 --title "v0.2.0" \
  --notes-file .tmp/release-notes-v0.2.0.md --verify-tag
```

For an rc tagged on `release/vX.Y.Z`, the previous tag is the nearest tag in its history. The first
rc uses the latest tag on `master` — `v0.3.0-rc.3` at the time of writing — while later rcs use the
previous rc on the release branch. Because the branch contains `master` and is only updated by
merges, `release-notes.sh` selects that tag automatically and the range covers only the work added
since it, not the whole project.

The release title is the tag verbatim, so `v0.2.0` is published as `v0.2.0`. Do not prefix it with
the project name: the tag already names the version, and the repository is where the project is
identified.

Write each callout paragraph and each highlight bullet on one line; the lint command fails the
draft if the prose is still wrapped. Add `--prerelease` for a `-rc.N` tag. The shape is fixed by
[`.github/release-notes-template.md`](.github/release-notes-template.md): a short
`> [!IMPORTANT]` summary with the upgrade notes, a `## Highlights` list grouped by area, then
`## What's Changed`, `## New Contributors` when it applies, and `**Full Changelog**`.

## Rebuilds

There is no manual trigger. A base-image CVE fix or toolchain change needs a new patch version and
tag (rule 4: never move or reuse a published tag).
