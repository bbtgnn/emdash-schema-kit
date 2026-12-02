# Getting started

Install and run **emdash-schema-kit** against an EmDash **1.6.0** site.

**Prereqs:** Node **22+**, pnpm **10** (`packageManager` in root `package.json`).

---

## 0. Install from npm (consumers)

Packages are on **npmjs.org**. No `.npmrc` and no PAT for install (or for consumer CI).

Recommended (umbrella — core + CLI + plugin):

```bash
pnpm add @bbtgnn/emdash-schema-kit
```

```ts
import { buildFromDefinitions } from "@bbtgnn/emdash-schema-kit";
import schemaKit from "@bbtgnn/emdash-schema-kit/plugin";
```

```bash
pnpm exec schema-kit --help
```

Advanced: install individual packages (`@bbtgnn/emdash-schema-kit-core`, `-cli`, `-plugin`, `-openapi`) if you only need a subset.

Semver: packages ship as a set; first **npmjs** release is `0.1.1` on tag `v0.1.1`. See the root README for bump rules. (GitHub Packages is no longer the publish target.)

---

## 1. Install the monorepo (contributors)

```bash
git clone https://github.com/bbtgnn/emdash-schema-kit.git
cd emdash-schema-kit   # or your checkout path
pnpm install
pnpm build
```

Useful scripts from the repo root:

| Script | Purpose |
|--------|---------|
| `pnpm build` | Emit `dist/` for core/cli/openapi + plugin bundle |
| `pnpm schema-kit …` | CLI via `scripts/schema-kit.mjs` (uses `dist` when present) |
| `pnpm lint` / `typecheck` / `test` | Green suite |
| `pnpm openapi:gen` / `openapi:check` | Refresh / verify pinned OpenAPI |

---

## 2. Run the example EmDash site

The kit’s consumer harness is `examples/site` (Astro + EmDash 1.6.0 + SQLite + sandboxed plugin).

```bash
cd examples/site
pnpm setup          # RESET_DB=1 wipes DB; starts (or reuses) :4321; setup/dev-bypass
pnpm create-token   # PAT → .emdash-token (schema + content scopes)
```

```bash
export EMDASH_URL=http://127.0.0.1:4321
export EMDASH_TOKEN="$(cat examples/site/.emdash-token)"   # from repo root
```

More detail: [`examples/site/README.md`](../examples/site/README.md).

Confirm the plugin is loaded: `astro.config.mjs` already passes `sandboxed: [schemaKit]` from `@bbtgnn/emdash-schema-kit-plugin`.

---

## 3. Consumer layout (kit root)

Point `schema-kit --root` at a directory that looks like this:

```text
<kit-root>/
  schema/
    index.ts              # DSL: export default or `schema`
    snapshot.json         # generated — commit it
    migrations/
      <id>/migration.json # generated — immutable once applied
  seed/
    seed.json             # generated structure
    extras.json           # optional hand-maintained (taxonomies, menus, …)
```

Auth today is **environment variables**, not a required config file:

- `EMDASH_URL` — site origin  
- `EMDASH_TOKEN` — Bearer token (`schema:read` / `schema:write`, plus content scopes for impact counts and backfills)  
- Destructive apply also needs `BACKUP_REF` / `--backup-ref`  
- Production staging rehearsal: `STAGING_EMDASH_URL` / `STAGING_EMDASH_TOKEN` (see [`ci-staging.md`](./ci-staging.md))

`--env <label>` is the **ledger environment name** (`local`, `staging`, `production`), not a URL.

---

## 4. Define the schema (DSL)

Create `schema/index.ts` using `@bbtgnn/emdash-schema-kit-core`:

```ts
import {
  defineCollection,
  defineField,
  defineSchema,
} from "@bbtgnn/emdash-schema-kit-core";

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
});
```

In this monorepo, depend on workspace packages from the site or a kit package:

```json
"@bbtgnn/emdash-schema-kit-core": "workspace:*",
"@bbtgnn/emdash-schema-kit-cli": "workspace:*",
"@bbtgnn/emdash-schema-kit-plugin": "workspace:*"
```

From npm (consumer apps) — prefer the umbrella:

```bash
pnpm add @bbtgnn/emdash-schema-kit
```

Wire the plugin into EmDash (example already does this):

```ts
import schemaKit from "@bbtgnn/emdash-schema-kit-plugin";
import emdash from "emdash/astro";

emdash({
  // … database, storage, sandboxRunner …
  sandboxed: [schemaKit],
});
```

---

## 5. Generate → check → migrate

From the **repo root** (or any cwd), with `EMDASH_URL` / `EMDASH_TOKEN` set:

```bash
# First snapshot + migration from empty → your definitions
pnpm schema-kit generate --name init_posts --root <kit-root>

# Local consistency (defs ↔ snapshot ↔ migration chain ↔ seed)
pnpm schema-kit check --local --root <kit-root>

# Preview pending ops / impact (read-only)
pnpm schema-kit plan --env local --root <kit-root>

# Apply to the running site (plugin ledger + lock)
pnpm schema-kit migrate --env local --root <kit-root>

# Live schema must match committed snapshot
pnpm schema-kit check --env local --root <kit-root>
```

### Day-two changes

1. Edit `schema/index.ts`.  
2. `pnpm schema-kit generate --name <slug> --root <kit-root>`  
   - Destructive deletes need `--yes-destructive` and `--approved-impact`.  
   - Renames / flips / blocks: see [`backfills-playbook.md`](./backfills-playbook.md).  
3. Commit `schema/snapshot.json`, new `migrations/…`, and `seed/seed.json`.  
4. `migrate` then `check --env` per environment.

### Exit codes

| Code | Meaning |
|------|---------|
| 0 | OK |
| 1 | Failure |
| 2 | Lock held |
| 3 | Destructive approval required |

---

## 6. Policy that keeps this coherent

- **Code is source of truth.** Do not edit Content Types in admin; drift fails CI (`check --env`).  
- **Migrations are immutable** after apply (checksum vs ledger).  
- **Relations:** create via reference fields / seed; removing a reference field via REST does **not** delete the relation definition — see [`spikes/relation-field-delete-cascade.md`](./spikes/relation-field-delete-cascade.md).  
- **Fresh sites:** generated `seed.json` bootstraps the model; `migrate` **baselines** matching history instead of replaying HTTP creates.

---

## 7. CI sketch

PR: lint, typecheck, tests, `check --local`, boot example site / e2e, post `plan` comment.  
Deploy: `migrate` → deploy app → `check` (GitHub Environment gate when migrate exits `3`).  
Publish: trusted publishing (OIDC) — see [`npm-trusted-publishing.md`](./npm-trusted-publishing.md). Tag `vX.Y.Z` → `.github/workflows/publish-packages.yml` → npmjs.org (no `NPM_TOKEN`).

Details: [`ci-staging.md`](./ci-staging.md), workflows under `.github/workflows/`.

---

## 8. Next reads

| Topic | Doc |
|-------|-----|
| Architecture | [`architecture-and-plan.md`](./architecture-and-plan.md) |
| Locked decisions | [`decisions.md`](./decisions.md) |
| Backfills / renames / block versions | [`backfills-playbook.md`](./backfills-playbook.md) |
| Relation field delete (no cascade) | [`spikes/relation-field-delete-cascade.md`](./spikes/relation-field-delete-cascade.md) |
| Large-site backfill flags | `schema-kit migrate --help` (`--backfill-mode batched`, …) |
| Idempotency (flag-gated; EmDash FR) | [`feature-requests/emdash-idempotency-keys.md`](./feature-requests/emdash-idempotency-keys.md) |
| Deferred gaps | [`issues/backlog.md`](./issues/backlog.md) |
