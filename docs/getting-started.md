# Getting started

Wire **emdash-schema-kit** into an EmDash **1.6.0** site, then iterate on schema locally.

**Prereqs:** Node **22+**, pnpm **10**.

---

## 1. Install

```bash
pnpm add @bbtgnn/emdash-schema-kit
```

That pulls core, the `schema-kit` CLI, and the plugin. Individual packages (`-core`, `-cli`, `-plugin`, `-openapi`) are optional if you only need a subset.

```bash
pnpm exec schema-kit --help
```

---

## 2. Kit root and auth

Point `--root` at a directory shaped like this:

```text
<kit-root>/
  schema/
    index.ts              # DSL — source of truth
    snapshot.json         # generated — commit it
    migrations/
      <id>/migration.json # generated — immutable once applied
  seed/
    seed.json             # generated structure
    extras.json           # optional hand-maintained (taxonomies, redirects, bylines, …)
```

Auth is environment variables (no required config file):

| Variable | Role |
|----------|------|
| `EMDASH_URL` | Site origin |
| `EMDASH_TOKEN` | Bearer with `schema:read` / `schema:write` (plus content scopes for impact counts and backfills) |
| `BACKUP_REF` | Required for destructive apply (`--backup-ref` also works) |
| `STAGING_EMDASH_URL` / `STAGING_EMDASH_TOKEN` | Staging site auth for production migrate rehearsal |

`--env <label>` is the **ledger environment name** (`local`, `staging`, `production`), not a URL.

---

## 3. Register the plugin

<a id="register-the-plugin-pick-one-mode"></a>

Plugin id is always `schema-kit`. Register it in **exactly one** place — `plugins` (below) or `sandboxed` ([extras](#sandboxed-plugin)) — never both. Handlers, storage, KV, and routes are the same either way, so the CLI and ledger survive a later switch.

No sandbox runner and no Cloudflare `LOADER` binding. Works on Node and on Cloudflare **Free**. The plugin runs in-process with the worker’s full privileges — pin the version and review upgrades. EmDash still enforces `schema:read` / `schema:write` via its context factory.

```ts
import { schemaKitPlugin } from "@bbtgnn/emdash-schema-kit/plugin";
import emdash from "emdash/astro";

emdash({
  // … database, storage …
  plugins: [schemaKitPlugin()],
});
```

Standalone package: `import { schemaKitPlugin } from "@bbtgnn/emdash-schema-kit-plugin/trusted"`.

Have a sandbox runner? See [Sandboxed plugin](#sandboxed-plugin).

---

## 4. Define the schema

```ts
import {
  defineCollection,
  defineField,
  defineMenu,
  defineMenuItem,
  defineSchema,
} from "@bbtgnn/emdash-schema-kit";

export default defineSchema({
  collections: [
    defineCollection({
      slug: "posts",
      label: "Posts",
      labelSingular: "Post",
      urlPattern: "/posts/{slug}",
      supports: ["drafts", "revisions", "preview", "search", "seo"],
      fields: [
        defineField({
          slug: "title",
          label: "Title",
          type: "string",
          required: true,
          searchable: true,
        }),
        defineField({
          slug: "content",
          label: "Content",
          type: "portableText",
          searchable: true,
        }),
      ],
    }),
  ],
  menus: [
    defineMenu({
      name: "primary",
      label: "Primary Navigation",
      items: [
        defineMenuItem({ type: "custom", label: "Home", url: "/" }),
        defineMenuItem({ type: "custom", label: "Posts", url: "/posts" }),
      ],
    }),
  ],
});
```

Do not edit Content Types in admin; `check --env` treats that as drift. Menus are code-owned the same way — `migrate` reconciles live menus to the DSL (D-09). Prefer `custom` URLs for portable nav; content `ref`s must resolve in each environment.

Redirects, widget areas, sections, and bylines remain hand-maintained in `extras.json` (seed passthrough only).

No snapshot or migrations yet? See [First setup](#first-setup).

---

## 5. Local WIP loop (dev)

Day-to-day: edit `schema/index.ts` under `astro dev`. The Vite plugin keeps one **WIP migration** (`wip: true`) on disk, rewrites it on save, and applies it locally when the change is all-safe. When the set is right, [finalize before merge](#6-finalize-before-merge).

```ts
import { defineConfig } from "astro/config";
import { schemaKitAstro } from "@bbtgnn/emdash-schema-kit/vite";

export default defineConfig({
  integrations: [
    schemaKitAstro({
      // root?, env? ("local"), debounceMs?, watch?, enableMigrate?
    }),
  ],
});
```

Prefer `schemaKitAstro()` in Astro sites (registers the Vite plugin and injects the status-chip client on every page). Plain `schemaKitDev()` is the Vite-only plugin (`vite.plugins`) — use it outside Astro; Astro SSR skips `transformIndexHtml`, so the chip will not mount without `schemaKitAstro` or a manual client import. Not an EmDash `sandboxed` / `plugins` entry.

Serve-only (no-op on `astro build`). Set `EMDASH_URL` and `EMDASH_TOKEN` in the dev shell so migrate can run. Watches `schema/` except `migrations/**` and `snapshot.json`. On change: regenerate the WIP, then `migrate --env local` only when that generate is **all-safe** and wrote a WIP. Blocked or destructive plans log and skip auto-migrate — use the [WIP CLI](#wip-cli), then finalize when ready. `enableMigrate: false` regenerates WIP only. During serve, a corner status chip updates over Vite HMR with the latest generate and migrate outcomes; when generate is blocked on rename hints or destructive confirmation, the chip expands into controls that collect answers (equivalent to `--hints` / `--yes-destructive` + `--approved-impact`) and re-kick the WIP loop.

---

## 6. Finalize before merge

The Vite loop leaves a real migration marked `wip: true` (folder name usually ends in `_wip`). That is fine while you iterate and even fine to commit on a branch — but before merge, promote it to a normal migration id so review and other environments see a finished artifact.

```bash
pnpm schema-kit finalize [--name <slug>] --root <kit-root>
```

- Strips `wip` and renames the folder/id (default name `schema_change`). Ops are unchanged.
- Requires exactly one WIP on disk.
- Does not re-apply the site; your local ledger already applied the WIP while you developed. Other envs run `migrate` against the finalized id like any other migration.

Then commit `schema/snapshot.json`, the finalized `migrations/…`, and `seed/seed.json`. Optional sanity: `pnpm schema-kit check --local --root <kit-root>`. Gate merges with [CI setup](#7-ci-setup).

Stuck without the watcher or blocked on destructive generate? [WIP CLI](#wip-cli). Empty kit? [First setup](#first-setup).

---

## 7. CI setup

<a id="forbid-wip-on-main"></a>

Feature branches may commit a `wip: true` migration. The default branch must not.

Add a required check that fails when any migration still has `wip: true`. Example for a site repo that uses pnpm and keeps the kit at the repo root (change `KIT_ROOT` if yours lives elsewhere):

```yaml
# .github/workflows/schema-kit.yml
name: schema-kit

on:
  pull_request:
    branches: [main]
  push:
    branches: [main]

concurrency:
  group: schema-kit-${{ github.workflow }}-${{ github.ref }}
  cancel-in-progress: true

env:
  KIT_ROOT: . # directory that contains schema/ and seed/

jobs:
  check:
    name: check --local --forbid-wip
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4

      - uses: pnpm/action-setup@v4
        with:
          version: 10

      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: pnpm

      - run: pnpm install --frozen-lockfile

      - name: Forbid WIP migrations
        run: pnpm exec schema-kit check --local --forbid-wip --root "$KIT_ROOT"
```

In GitHub → Settings → Branches → branch protection for `main`, require this job (`check --local --forbid-wip` / `schema-kit / check`) before merge.

On feature branches you can still run plain `check --local` (WIP is a notice, exit 0). Optional: the same `--forbid-wip` step before `migrate` on staging/production so a bad tip cannot apply.

<a id="deploy-sandwich"></a>

### Deploy sandwich (staging / production)

When expand, backfill-only, and contract migrations are all pending on the tip you deploy, one `migrate` runs the contract delete before the site can ship dual-read or post-contract app code. Split production and staging deploys with `migrate --phase pre | post`: **pre** applies every pending migration that is not destructive (expand, backfill-only, activate, and similar); **post** applies destructive migrations (contract deletes). Deploy application code between the two steps so runtime matches the schema (dual-read after expand, no reads of the old field after backfill, before contract).

```text
pnpm schema-kit check --local --forbid-wip --root <kit-root>
pnpm schema-kit migrate --env <label> --phase pre --root <kit-root>
# deploy Worker / app
pnpm schema-kit migrate --env <label> --phase post --root <kit-root>
pnpm schema-kit check --env <label> --root <kit-root>
```

Replace `<label>` with the ledger environment (`staging`, `production`, …). The post step still runs destructive gating (`--yes-destructive`, approved impact, backup ref) when the planner requires it.

Plain `migrate` without `--phase` still applies **all** pending migrations in order — the right default for `local` dev and for pipelines where only one migration is pending at deploy time.

Example GitHub Actions job after install (same `KIT_ROOT` as [above](#forbid-wip-on-main); wire secrets for `EMDASH_URL`, `EMDASH_TOKEN`, and `BACKUP_REF` on migrate):

```yaml
  deploy-schema:
    name: migrate sandwich + check
    runs-on: ubuntu-latest
    needs: check
    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@v4
        with:
          version: 10
      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: pnpm
      - run: pnpm install --frozen-lockfile
      - name: migrate --phase pre
        run: pnpm exec schema-kit migrate --env staging --phase pre --root "$KIT_ROOT"
      - name: Deploy app
        run: echo "deploy your Worker or site here"
      - name: migrate --phase post
        run: pnpm exec schema-kit migrate --env staging --phase post --root "$KIT_ROOT"
      - name: check --env
        run: pnpm exec schema-kit check --env staging --root "$KIT_ROOT"
```

---


## 8. Next

| Topic | Doc |
|-------|-----|
| Architecture / apply gating | [`architecture-and-plan.md`](./architecture-and-plan.md) |
| Locked decisions | [`decisions.md`](./decisions.md) |
| Backfills / renames | [`backfills-playbook.md`](./backfills-playbook.md) |

---

## Extras

### Sandboxed plugin

<a id="sandboxed-plugin"></a>

Isolate + capability bridge. Needs `@emdash-cms/sandbox-workerd` on Node, or Cloudflare `worker_loaders` / `LOADER` on the Workers **Paid** plan. On Cloudflare, sandboxed routes are capped at 50 ms CPU and 30 bridge subrequests per invocation — large ledgers can exceed that; stay on trusted (`plugins`) instead.

```ts
import schemaKit from "@bbtgnn/emdash-schema-kit/plugin";
import emdash from "emdash/astro";

emdash({
  // … database, storage …
  sandboxRunner: "@emdash-cms/sandbox-workerd/sandbox",
  sandboxed: [schemaKit],
});
```

Standalone: `import schemaKit from "@bbtgnn/emdash-schema-kit-plugin"`. Do not also pass `schemaKitPlugin()` in `plugins`.

### WIP CLI

<a id="wip-cli"></a>

Same WIP the Vite plugin writes. Use when the watcher is off, or when generate is blocked (destructive / approval). Promote with [finalize](#6-finalize-before-merge) before merge.

```bash
pnpm schema-kit generate --wip --root <kit-root>
# destructive / approval when the planner asks:
#   --yes-destructive --approved-impact …
```

- Creates the WIP or **rewrites the same one in place**.
- Plain `generate` (no `--wip`) is blocked while a WIP exists.
- **Clear a stale WIP** when defs again match the last finalized tip: run `generate --wip` again — removes the obsolete WIP and restores tip/seed. There is no `abandon` command.

### First setup

<a id="first-setup"></a>

From an empty kit root (layout in [§2](#2-kit-root-and-auth), defs in [§4](#4-define-the-schema)), create the first snapshot and migration, then apply once:

```bash
pnpm schema-kit generate --name init_posts --root <kit-root>
pnpm schema-kit check --local --root <kit-root>
pnpm schema-kit migrate --env local --root <kit-root>
pnpm schema-kit check --env local --root <kit-root>
```

Commit the generated `snapshot.json`, `migrations/…`, and `seed/seed.json`. After that, use the [WIP loop](#5-local-wip-loop-dev) and [finalize before merge](#6-finalize-before-merge).
