# Deferred dependency upgrades

Maintainer reference for the accepted `yarn npm audit -AR` findings and the
version floors that unblock them. Written 2026-08-17, last reviewed 2026-12-03.

`yarn npm audit -AR` should exit clean. It does so because every finding below
is listed by advisory ID in `npmAuditIgnoreAdvisories` in `.yarnrc.yml`, with a
one-line rationale next to each group. **That file is the source of truth for
what is suppressed**; this document explains *why* and what it would take to
stop suppressing it.

Advisory IDs and counts go stale quickly. The durable content here is the
"blocked on" grouping, not the tallies.

It also records two decisions that are easy to "helpfully" undo later — see
[Dependabot](#dependabot) and
[Why `yarn npm audit` is not in CI](#why-yarn-npm-audit-is-not-in-ci).

## Nothing we publish is affected

```
$ yarn npm audit -R --environment production
➤ YN0001: No audit suggestions
```

Every accepted finding lives in `devDependencies` or in a private, test-only
workspace under `test/`. None reach the published `dist/`, and none affect
consumers of `appmap-node`.

## The root audit does not cover everything

`yarn npm audit -AR` only sees the root `yarn.lock`, i.e. the root manifest
plus the globs in `workspaces`. Three directories under `test/` carry a
`package.json` that no workspace glob matches:

| Directory | Audited by the root run? |
| --- | --- |
| `test/pnpm-compat` | **No** — own `yarn.lock` and `.yarnrc.yml` (`nodeLinker: pnpm`) |
| `test/mongo` | Moot — no lockfile; resolves `mongodb` from the root tree, which *is* audited |
| `test/simple` | Moot — manifest is `{}` |

So `test/pnpm-compat` needs its own run, and it has no suppression list of its
own — it is expected to be clean outright:

```
cd test/pnpm-compat && yarn npm audit -AR
```

This gap is not theoretical. It silently held `ip-address` 10.5.0 for the
entire time the root lockfile was on 10.7.2.

`test/libraryCalls` additionally keeps a `package-lock.json` (it *is* a yarn
workspace; the npm lockfile is a separate fixture). `npm audit` run there walks
up to the repo root and fails with `ENOLOCK`; audit it by copying the two
manifest files to a scratch directory and running `npm audit
--package-lock-only`. Its tree is a single package, `json5`.

## Suppress by advisory ID, not by package

`.yarnrc.yml` deliberately uses `npmAuditIgnoreAdvisories` (advisory IDs)
rather than `npmAuditExcludePackages` (package names).

Excluding a package masks its *future* advisories too. For `next` and `vite`
that would be actively harmful: it would hide genuinely actionable alerts
against `test/next16` (on the current Next 16.x line) and against the
vitest 3/4 chains (vite 7/8). Suppressing by ID keeps every new advisory
visible, at the cost of a longer list.

This is verifiable — remove any single ID from the list and exactly that
finding reappears.

## Retiring the suppressions

The list is long (70 entries), so it is grouped into blocks that are deleted
**wholesale**, never audited entry by entry. Each block in `.yarnrc.yml`
carries a `REMOVE WHEN:` line naming its trigger. The mapping:

| Do this | Delete these blocks | Entries freed |
| --- | --- | --- |
| Move `test/next` off the Next 14 line | next | 26 |
| Drop support for vitest < 3 | vitest (UI), vite, esbuild | 10 |
| Drop support for vitest < 4 | `@vitest/mocker`, vitest, tinypool | 5 |
| Raise `engines.node` to 20 | serialize-javascript | 3 |
| Raise `engines.node` to 20.17 | `glob (deprecation)`, and drop or retarget the `node-gyp` pin in `resolutions` | 1 |
| Raise `engines.node` to 20.17 **and** wait for npm/`@npmcli` to adopt glob 14 / minimatch 11 | glob / minimatch | 4 |
| Raise `engines.node` to 22 **and** wait for npm/node-gyp/sqlite3 to adopt tar 8 | tar | 19 |
| Bump mocha past 10.x | `inflight (deprecation)` | 1 |
| — (unfixable) | `prebuild-install (deprecation)` | 0 |

**41 of the 70 entries go away with just the first three rows.** After any of
these, re-run `yarn npm audit -AR`: if it still exits clean with the block
deleted, the entries were dead and the deletion is correct. If something
reappears, the suppression was still load-bearing and the reason will be in the
block comment.

## Blocked on dropping Node < 20

- **`serialize-javascript` 6.0.2 via mocha** — GHSA-5c6j-r48x-rmvq (high, RCE
  via `RegExp.flags` / `Date.prototype.toISOString`) and GHSA-qj8w-gfj5-8c6v
  (moderate, CPU-exhaustion DoS). Fixed in 7.0.5.

  No mocha usable on Node 18 allows the fix: 10.8.2 **and** the latest 11.8.0
  both pin `serialize-javascript: ^6.0.2`. mocha 12 (stable since 12.0.3)
  moves to `^7.1.1` but declares `engines.node: ^20.19.0 || >=22.12.0`.
  A `resolutions` override is blocked too, because **serialize-javascript 7.x
  declares `engines.node: >=20.0.0`** while we declare `>=18` and CI covers
  Node 18.

  A third advisory, GHSA-m5mm-p8h7-m29v (low, XSS via an unescaped
  `</script` at the end of a serialized function body), is fixed in 7.1.3 and
  sits behind the same wall.

  Exposure is nil: mocha only requires it from `lib/nodejs/worker.js` and
  `lib/nodejs/buffered-worker-pool.js` — parallel mode only — and `test/mocha`
  has no `.mocharc` and never runs `--parallel`.

- **`glob` 10.5.0 (deprecation).** We pin `node-gyp` to `^11.5.0` in
  `resolutions`, which already cleared six findings. node-gyp **12.3+** drops
  `make-fetch-happen`/`cacache` entirely and would clear this last one too, but
  declares `engines.node: ^20.17.0 || >=22.9.0`. node-gyp 11.5.0 declares
  `^18.17.0 || >=20.5.0`, which matches our floor.

- **`glob` and `minimatch`** — four moderate advisories, each a single ID
  spanning every affected line:

  | Advisory | Affected | Fixed in |
  | --- | --- | --- |
  | glob GHSA-3g3m-2fjr-6pw4 (AbortSignal cancellation bypass) | `>=9.0.0 <13.0.7` | 13.0.7, 14.0.2 |
  | glob GHSA-qxr8-q827-836c (`ignore` lacks `braceExpandMax`) | `>=13.0.5 <=14.0.5` | 14.0.6 |
  | minimatch GHSA-g3hv-75wg-m249 (globparts amplification DoS) | `<11.0.1` | 11.0.1 |
  | minimatch GHSA-c859-jr93-m5j4 (`escape()` output mismatch) | `>=7.4.0 <=11.0.7` | 11.0.8 |

  The 9.x and 10.x lines of both packages have no fix, and the chains that
  hold them:

  - glob 10.5.0 / minimatch 9.0.9 via the `node-gyp ^11.5.0` pin → cacache 19.
    Clears with the node-gyp move above.
  - glob 13.0.7 via npm 11.19.0 (pulled by `@semantic-release/npm`) and
    `@npmcli/*`. Clear of GHSA-3g3m but inside GHSA-qxr8. npm 11.21.3, the
    latest 11.x, still pins `glob: ^13.0.6` and `minimatch: ^10.2.5`; npm 12
    declares `^22.22.2 || ^24.15.0 || >=26.0.0`.
  - minimatch 10.2.6 via npm, `@npmcli/*`, `@tufjs/models`, `ignore-walk`,
    and the locked eslint 10.0.2 / typescript-eslint 8.56.1. eslint 10.15+ and
    typescript-eslint 8.74 have moved to minimatch 11, but bumping them would
    not retire any ID while npm still holds 10.x.

  So they are retired only when the last of these chains moves. Exposure is
  nil: all of it globs repo-controlled patterns at dev or release time.

  `test/pnpm-compat` hit the same pair through `fsevents` → `node-gyp: latest`;
  it was cleared there by re-resolving to node-gyp 13.1.0, which has no
  cacache subtree. That tree never runs node-gyp, so its engines do not matter.

- **`sqlite3`.** 6.x moves to node-gyp 12.x but declares
  `engines.node: >=20.17.0`.

## Blocked on tar 8

- **`tar` 7.5.24** — 19 advisories (high, one moderate) from a single wave:
  symlink containment bypasses, PAX/GNU header parsing differentials and
  attribute injection, unbounded memory or CPU, and crashes. Every one is
  fixed only in **tar 8** (floor 8.0.2; 7.5.24 itself cleared a twentieth).

  tar 8 declares `engines.node: >=22`, and nothing in the root tree accepts
  it: npm 11 pins `^7.5.22` (npm 12 too), node-gyp 13 `^7.5.7`, pacote 22
  `^7.4.3`, and sqlite3 6 `^7.5.10`. The root `tar` resolution (see below)
  keeps every copy on the latest 7.x, which is the best available today.

  Exposure is nil: npm only unpacks what it packed itself, node-gyp and the
  sqlite3 source build never run here (both native modules ship prebuilt
  binaries), and no test extracts an archive.

  `test/pnpm-compat` is clear: its only consumer is an inert node-gyp, so it
  overrides tar to 8 instead (see below).

## Blocked on dropping Next < 15

- **`next` 14.2.35 in `test/next`** — 26 advisories (critical/high/moderate/low).
  Every fix landed in 15.5.x or later; the highest floor required is
  **15.5.29**.

  **14.2.35 is the last stable 14.x** — only canaries beyond it — so there is
  no headroom whatsoever within the major. It is the major bump or nothing.

  This workspace exists to cover the Next 14 instrumentation path
  (`loadConfig` + injected webpack loader). `test/next16` already covers the
  current line. Options: accept, drop Next 14 coverage, or add a
  `test/next15`.

## Blocked on dropping vitest < 3

- **`vitest` 0.34.6 / 1.6.1 / 2.1.9** (`test/vitest`, `test/vitest1`,
  `test/vitest2`) — GHSA-5xrq-8626-4rwp, **critical**, arbitrary file read and
  execution while the Vitest UI server is listening.

  **No fix exists on these lines.** Upstream fixed it in 3.2.6 and 4.1.0 only;
  each of 0.34.6, 1.6.1 and 2.1.9 is the final release of its major.
  `test/vitest3` and `test/vitest4` are already on fixed versions. Exposure is
  nil — the advisory requires the Vitest **UI** server to be listening, which
  these tests never start.

- **`vite` 5.4.21 and `esbuild` 0.21.5** — 9 advisories, strictly downstream of
  the above. `vitest` 1.6.1 pins `vite: ^5.0.0` and 0.34.6 pins
  `^3.1.0 || ^4.0.0 || ^5.0.0-0`, while the vite fixes land in 6.4.3+ (the
  latest wave needs 6.4.4). **5.4.21 is the last 5.x** and it pins
  `esbuild: ^0.21.3`. Resolves itself when vitest < 3 goes.

  Three of the newer entries are `launch-editor` issues, which vite bundles for
  the error overlay's open-in-editor action; two of those are Windows-only. The
  other two are dev-server file-serving issues. None of it is reachable from a
  `vitest run` in CI.

  Note this block is **not** a blanket vite suppression — the vitest 3 and 4
  chains took the same fixes (vite 7.3.7 and 8.3.5), and only the versions
  pinned below 6 are listed here. That is the whole point of suppressing by
  advisory ID rather than by package name.

## Blocked on dropping vitest < 4

- **`tinypool` 0.7.0 / 0.8.4 / 1.1.1** — GHSA-5gmw-xhrv-c9v3 and
  GHSA-85c8-ppgw-ccpr, both **critical**: prototype-pollution gadgets in worker
  options and in `run()` options, each reaching RCE.

  Fixed in **2.1.2**, which no vitest before 4 can take. `vitest` 0.34.6 pins
  `^0.7.0`, 1.6.1 `^0.8.3`, 2.1.9 `^1.0.1` and **3.2.7 — the latest 3.x —
  `^1.1.1`**, and 1.1.1 is the last 1.x. So unlike the vite/esbuild chain this
  is not retired by dropping vitest < 3; `test/vitest3` is affected too.
  vitest 4 dropped the `tinypool` dependency entirely, so `test/vitest4` is
  already clear.

  A `resolutions` override is blocked twice over: tinypool 2.x is a major API
  bump, and it declares `engines.node: ^20.0.0 || >=22.0.0` while we declare
  `>=18` and CI covers Node 18 — the same wall as `serialize-javascript`.

  Exposure is nil: both gadgets need attacker-controlled worker options, and
  these workspaces run fixed vitest configs.

- **`@vitest/mocker` 2.1.9 / 3.2.7** — code injection via unauthenticated
  manual mock registration. The fix exists only in **4.1.12**, so neither the
  vitest 2 nor the vitest 3 line can reach it (3.2.7 is the last 3.x).
  `test/vitest4` and `test/pnpm-compat` took 4.1.12 and are clear; their
  declared floors were raised to `^4.1.12` to pin that in.

  A second `vitest` advisory sits in the same bucket under its own
  `REMOVE WHEN: support for vitest < 4` block.

## Dead entries

Deleting blocks wholesale catches nothing while their trigger is still far
off, and advisories do go away underneath them: GitHub withdraws some outright
and re-issues others under a new npm ID when the affected range is corrected.
Either way the old ID silently stops matching. On review, list the IDs that
no longer fire by auditing with every numeric ID removed:

```
grep -oE '"[0-9]+"' .yarnrc.yml | tr -d '"' | sort -u > /tmp/listed
cp .yarnrc.yml /tmp/yarnrc.bak
sed -i '/^\s*- "[0-9]\+"$/d' .yarnrc.yml
yarn npm audit -AR --json | jq -r '.children.ID|tostring' | sort -u > /tmp/live
cp /tmp/yarnrc.bak .yarnrc.yml
comm -23 /tmp/listed /tmp/live
```

The 2026-12-03 review dropped four this way: the `braces` (GHSA-vfj7-8cjw-p6xm)
and `sprintf-js` (GHSA-hp3w-g68c-fv3c) advisories were withdrawn in
October 2026, one vite 5.4.21 entry no longer matches that version, and the
glob AbortSignal advisory (GHSA-3g3m-2fjr-6pw4) was re-issued under a new ID.

Before concluding that no fix is published for a live entry, check
`yarn config get npmMinimalAgeGate`. A non-zero gate (it can come from your
personal `~/.yarnrc.yml`, not just this repo) makes `yarn up` silently skip
releases younger than the window, which looks identical to no release
existing. Confirm against the registry itself:

```
curl -s https://registry.npmjs.org/<pkg> | jq '.["dist-tags"].latest, .time'
```

## Unfixable at any version floor

- **`prebuild-install` 7.1.3 (deprecation)** — unmaintained with no successor
  ("contact the author of the relevant native module"). 7.1.3 is the latest
  release and sqlite3 6.x depends on it too, so bumping sqlite3 will not help.

- **`inflight` 1.0.6 (deprecation)** via mocha's `glob` 8.1.0 — mocha 11 moves
  to `glob ^10.4.5`, which would drop `inflight` but only swaps it for the
  `glob` 10.5.0 notice above. Not worth a mocha major on its own.

## Active `resolutions` overrides

Four entries in the root `package.json` exist purely to fix advisories that
could not be reached by bumping:

- **`node-gyp: ^11.5.0`** — three different *optional* node-gyp entries (8.4.1
  via sqlite3, 9.4.0 via `fsevents`/`node-addon-api` declaring
  `node-gyp: latest`, 12.4.0 via npm's own tree) were dragging in a large
  deprecated subtree. `yarn npm audit -AR` reports optional lockfile entries
  even though nothing links them — sqlite3 and fsevents both ship prebuilt
  binaries, so node-gyp never runs here. Consolidating cleared `npmlog`,
  `gauge`, `are-we-there-yet`, `rimraf`, `@npmcli/move-file` and
  `@tootallnate/once`.

- **`postcss: ^8.5.26`** — `next@14.2.35` depends on `"postcss": "8.4.31"`, an
  *exact* pin, so the resolver has no range to move within. The override also
  pulls `nanoid` 3.3.18, clearing two high-severity advisories. Note that
  neither Next test app contains any CSS or postcss config, so postcss is
  loaded by the build pipeline without being meaningfully exercised.

- **`rollup: ^4.59.0`** — vite 5.4.21 and 7.3.7 take rollup `^4.x`; the floor
  pins in the GHSA-mw96-cpmx-2vgc fix.

- **`tar: ^7.5.24`** — sqlite3 5.1.7 declares `tar: ^6.1.11`, and every 6.x is
  affected by a long list of advisories. This moves it, together with npm's,
  pacote's and node-gyp's copies, to the latest 7.x. Was an exact `7.5.22`
  until 7.5.24 shipped a fix; it is now a floor so later 7.x security releases
  arrive with a plain `yarn up -R tar`. See [Blocked on tar 8](#blocked-on-tar-8).

All of them should be re-evaluated when the version floors move — the node-gyp pin in
particular becomes unnecessary once Node 18 is dropped.

`test/pnpm-compat` carries one override of its own, to stay clean without a
suppression list:

- **`tar: ^8.0.2`** — its only tar consumer is node-gyp 13.1.0 (optional, via
  `fsevents` → `node-gyp: latest`), which declares `tar: ^7.5.7`. Every tar 7.x
  is affected by the advisories under [Blocked on tar 8](#blocked-on-tar-8),
  so this forces tar across a major that node-gyp has not been tested
  against, and past tar 8's `engines.node: >=22`. Both are moot only
  because node-gyp never runs in that tree — fsevents ships a prebuilt binary.
  Drop the override once node-gyp itself takes tar 8.

## Dependabot

**Dependabot, not `yarn npm audit`, is the security signal for this repo.** It
runs unprompted and opens bump PRs when a fix exists. The yarn audit
suppressions above exist only so that an ad-hoc `yarn npm audit -AR` is
readable; they are not a second security process.

### Manual alert dismissal is the chosen approach

Dismiss accepted alerts in the Security tab (or via the REST API) with reason
`not_used` — accurate here, since the vulnerable code paths are never exercised
by hello-world test fixtures.

This is deliberately preferred over any in-repo config, because **dismissals
are self-cleaning**: they resolve on their own when the dependency moves, and
they live in GitHub's alert state rather than rotting in a file that someone has
to remember to prune. It is also already the established workflow here — the
`vite`, `vitest` and `serialize-javascript` alerts absent from the alert list as
of 2026-08-17 were absent because they had been manually dismissed earlier, and
they stayed quiet.

### Do not move test deps to `devDependencies` for this

The tempting fix is an auto-triage rule scoped to development dependencies, and
making it match by moving the private test fixtures' deps from `dependencies` to
`devDependencies`. **This was investigated and rejected.** Alert attribution as
of 2026-08-17:

| Manifest | Alerts | Packages |
| --- | --- | --- |
| `yarn.lock` | 24 | body-parser, esbuild, nanoid, next, postcss, sharp |
| `test/next/package.json` | 7 | next |

A lockfile carries no dev/runtime partition, so everything attributed there is
classified `runtime` regardless of how the manifests are written — and those 24
are transitive deps that will *always* be lockfile-attributed. The flip could
only affect the 7 direct `next` alerts, which are exactly the ones that
disappear when `test/next` moves off Next 14 anyway. Roughly 13 manifests
touched for a partial win on the subset already scheduled for deletion.

### Reference

- `ignore` rules in `.github/dependabot.yml` suppress Dependabot's *pull
  requests* only; they do **not** dismiss alerts in the Security tab. There is
  no `dependabot.yml` in this repo, and adding one would newly enable
  version-update PRs.
- Dismissing alerts requires the Security tab, the REST API, or auto-triage
  rules (repo/org Settings → Code security).
- Dependabot reports no deprecation notices at all; those are a yarn feature.
  So `glob`, `inflight` and `prebuild-install` will never appear as alerts.

## Why `yarn npm audit` is not in CI

Deliberate — please do not add it without revisiting this.

It would largely duplicate Dependabot, which already covers the same advisories
and additionally opens fix PRs. Worse, as a build gate it would fail CI on
findings we have explicitly decided to accept, turning every accepted risk into
either a red build or another suppression edit. The only things yarn audit adds
over Dependabot are deprecation notices and optional-lockfile entries — real,
but not worth gating on.

Run it ad hoc instead, and expect it to exit clean:

```
yarn npm audit -AR                             # accepted findings suppressed
yarn npm audit -R --environment production      # what we actually publish
```
