# EmDash Schema Kit — Research Brief

**Date:** 2026-12-01  
**Workspace:** `emdash-cms-plugin-test`  
**Goal:** Code-first TypeScript schema DSL → snapshot → migrations → REST apply; optional sandboxed plugin for ledger/lock/drift.  
**Status:** Research only (no implementation). Synthesized from five parallel research threads (A–E).

---

## 1. Executive summary

Build **emdash-schema-kit** as a Directus-shaped pipeline (desired snapshot → diff → ordered REST ops) with Prisma/Atlas discipline (immutable migration history, checksums, CI gates) and Contentful/Sanity expand→migrate→contract for data. Do **not** own EmDash `ec_*` tables with an ORM.

**EmDash 1.6.0** is DB-first: seed bootstraps once; live evolution is admin / `emdash schema` / OpenAPI under `/_emdash/api/schema/...`. Plugins get **`schema:read` only**; token/MCP write scope is **`schema:write`**. OpenAPI is at `GET /_emdash/api/openapi.json`. Relation definition CRUD is **outside** the public REST contract—create via seed `relations` or field `targetCollection`.

Recommended stack: **pnpm workspaces + Biome 2 + TS project references + Vitest 4.1**; CLI client = **openapi-typescript + openapi-fetch**; runner = **umzug + HTTP storage** (or thin clone); ledger/lock in plugin **`ctx.storage` + `ctx.kv.compareAndSet`**; content backfills via content REST with cursor + `_rev`.

Hard constraints: no field rename; limited in-place type changes (`string`/`text`/`slug`); required/unique/translatable flips need content migration; multi-step schema HTTP apply is non-transactional and not auto-idempotent.

---

## 2. Recommended stack / libraries

| Concern | Primary recommendation | Why | Why-not alternatives |
|--------|------------------------|-----|----------------------|
| Schema pipeline model | Directus-style snapshot → diff → apply + Prisma/Atlas history | Matches HTTP schema promote; checksum/CI gates | Graphile idempotent SQL loop (wrong abstraction); Strapi boot sync (silent drops); PG migra/results → SQL |
| OpenAPI client | `openapi-typescript@7.13.0` + `openapi-fetch@0.17.0` | Types-only codegen, tiny fetch client, Node 20+ | `@hey-api/openapi-ts` (heavier, 0.x churn) as fallback; Orval (frontend-oriented); openapi-generator (Java) |
| Migration orchestrator | `umzug@3.8.3` + custom HTTP `UmzugStorage`, or thin custom runner | Framework-agnostic up/pending/executed | Knex migrate / node-pg-migrate as engines (SQL-bound); Temporal for v1 (overkill) |
| Lock / ledger storage | Plugin `ctx.storage` (ledger) + `ctx.kv.compareAndSet` (lease lock) | Documented CAS; sandboxed; CLI talks HTTP to plugin routes | File ledger (multi-instance unsafe); raw DB tables outside plugin API |
| Monorepo | pnpm workspaces (`packages/*`, `examples/*`), ESM-only, `workspace:*` | Fits decided layout; EmDash `allowBuilds.workerd` | Nested `pnpm-workspace.yaml` inside plugin (delete if scaffolded) |
| Lint/format | Biome **2.6.x** exact (`biome.jsonc`, root + overrides) | Monorepo support is v2 | Separate ESLint+Prettier |
| Tests | Vitest **^4.1** + `@emdash-cms/plugin-test` | Peer of plugin-test; EmDash pins 4.1 | Vitest 5 until verified against plugin-test |
| Plugin build | `emdash-plugin build` / `dev` / `validate` | Emits `dist/plugin.mjs` + manifest | Hand `tsc` emit for sandbox bundle |
| Publish (MVP) | All `"private": true` | No external consumers yet | Changesets later when publishing core/cli/plugin |

**Rejected (already decided, research confirms):** Drizzle/Kysely/Prisma/Atlas owning `ec_*`; native plugin calling undocumented SchemaRegistry for writes; seed redeploy as migration system.

---

## 3. Patterns to copy

### 3.1 Snapshot → diff → REST apply (Directus)

- Desired state JSON in VCS; diff vs previous committed snapshot; emit ordered ops; apply with optimistic hash/guard.  
- Sources: [Directus promote between envs](https://directus.com/docs/tutorials/migration/promoting-changes-between-environments-in-directus), [Directus schema API](https://directus.com/docs/api/schema).

### 3.2 Immutable history + checksums (Prisma / Atlas / Graphile)

- Migration folders with content checksum; refuse edited applied migrations; fail-stop on incomplete apply.  
- Atlas `atlas.sum`-style directory integrity optional for merge safety.  
- Sources: [Prisma migration histories](https://www.prisma.io/docs/orm/v6/prisma-migrate/understanding-prisma-migrate/migration-histories), [Atlas migration integrity](https://atlasgo.io/concepts/migration-directory-integrity), [Graphile Migrate](https://github.com/graphile/migrate).

### 3.3 Expand / contract + lint policy (Atlas / Contentful / Sanity / EmDash docs)

- Additive first; dual-read/dual-write; backfill; cutover; then destructive delete. EmDash docs already prescribe this ordering.  
- Sources: [EmDash schema evolution](https://docs.emdashcms.com/deployment/schema-evolution/), [Atlas analyzers](https://atlasgo.io/lint/analyzers), [Contentful CMS as code](https://www.contentful.com/help/cms-as-code/), [Sanity rename course](https://www.sanity.io/learn/course/handling-schema-changes-confidently/changing-a-field-name.md).

### 3.4 Rename UX adapted to EmDash

- Interactive/`--hints` for ambiguous delete+add pairs (drizzle/Atlas style), but **default plan = expand/contract**, not RENAME.  
- Sources: [drizzle-kit rename prompts](https://github.com/drizzle-team/drizzle-orm/blob/main/drizzle-kit/src/cli/views.ts), [Atlas renamed_from](https://atlasgo.io/changelog/declarative-schema-renames).

### 3.5 Default “extend” apply mode (PocketBase)

- Do not delete missing fields unless migration explicitly includes destructive ops / `--mirror`.  
- Source: [PocketBase JS migrations](https://pocketbase.io/docs/js-migrations/).

### 3.6 Non-transactional HTTP apply (Stripe idempotency + saga)

- Per-step markers; stable `Idempotency-Key`; lease lock + fencing token; prefer forward-fix over down migrations.  
- Sources: [Stripe idempotency](https://docs.stripe.com/api/idempotent_requests), [Kleppmann distributed locking](https://martin.kleppmann.com/2016/02/08/how-to-do-distributed-locking.html), [Temporal saga](https://docs.temporal.io/design-patterns/saga-pattern).

### 3.7 Illustrative formats (kit-owned — not EmDash official)

**Desired snapshot (`schema/snapshot.json`):**

```json
{
  "format": "emdash-schema-kit.snapshot",
  "formatVersion": 1,
  "checksum": "sha256:…",
  "collections": [
    {
      "slug": "posts",
      "label": "Posts",
      "fields": [
        {
          "slug": "title",
          "label": "Title",
          "type": "string",
          "required": true,
          "unique": false,
          "translatable": false
        }
      ]
    }
  ],
  "taxonomies": [],
  "blockTypes": [],
  "relations": []
}
```

Align keys with [seed format](https://docs.emdashcms.com/themes/seed-files/) / OpenAPI bodies where possible. Slug is identity.

**Migration (`migrations/20260501120000_add_subtitle/migration.json`):**

```json
{
  "id": "20260501120000_add_subtitle",
  "checksum": "sha256:…",
  "fromSnapshot": "sha256:…",
  "toSnapshot": "sha256:…",
  "ops": [
    {
      "op": "createField",
      "collection": "posts",
      "body": { "slug": "subtitle", "label": "Subtitle", "type": "string", "required": false }
    }
  ],
  "destructive": false
}
```

**Ledger + step markers (plugin storage, logical):**

```text
schema_migrations:     id PK, checksum, status(applied|failed), applied_at, last_error
schema_migration_steps: (migration_id, step_id) PK, status, idempotency_key UNIQUE, attempt_count
schema_migrate_lock (kv): holder_id, fence_token, lease_expires_at
```

---

## 4. EmDash integration constraints & affordances

### Constraints (verified)

| Fact | Implication for kit | Source |
|------|---------------------|--------|
| Schema is DB-first; seed schema applies **once** at first setup | Code deploy of seed does not evolve live sites | [schema evolution](https://docs.emdashcms.com/deployment/schema-evolution/) |
| Field slugs immutable; no rename | Rename = add + copy + delete | [content model](https://docs.emdashcms.com/concepts/content-model/), [collections](https://docs.emdashcms.com/concepts/collections/) |
| In-place type change only `string`/`text`/`slug` | Other retypes need new field + content migrate | [collections § changing fields](https://docs.emdashcms.com/concepts/collections/#changing-fields-later) |
| `required` / `unique` / translatable→non need content migration | Backfill before flipping | same |
| Deletes drop columns/data | Contract only after app cutover + backup | [schema evolution](https://docs.emdashcms.com/deployment/schema-evolution/) |
| Schema CLI ops **not** auto-idempotent | Ledger-gated apply; treat “already exists” carefully | [schema evolution](https://docs.emdashcms.com/deployment/schema-evolution/) |
| Plugin `schema:read` only (`ctx.schema.list/get`) | Plugin = ledger/lock/drift UI, not schema writer | [capabilities](https://docs.emdashcms.com/plugins/creating-plugins/capabilities/) |
| Token/MCP write scope = **`schema:write`** (not `schema:manage`) | CI PAT needs `schema:write` (+ `content:*` for backfills) | [MCP scopes](https://docs.emdashcms.com/reference/mcp-server/#scopes) |
| Relation definition CRUD **not** in public OpenAPI | Create via seed `relations` or field `targetCollection` / `validation.relation` | [REST public contract](https://docs.emdashcms.com/reference/rest-api/), [relations](https://docs.emdashcms.com/guides/relations/) |
| OpenAPI boundary | Unsupported admin-only routes must not be kit dependencies | [REST API](https://docs.emdashcms.com/reference/rest-api/) |

### Affordances

- **Schema REST:** collections/fields CRUD, reorder, orphans list/register, block-types CRUD + activate — [REST inventory](https://docs.emdashcms.com/reference/rest-api/).  
- **OpenAPI for codegen:** `GET /_emdash/api/openapi.json` (OpenAPI 3.1 from Zod).  
- **CLI:** `emdash schema …`, `emdash types` (writes `.emdash/types.ts` + `schema.json`), `emdash export-seed` (local SQLite), `emdash seed --on-conflict`, `emdash content …` — [CLI](https://docs.emdashcms.com/reference/cli/). CLI is thinner than REST (no documented reorder/orphans/block-types/update-field). Prefer kit → REST.  
- **Auth for CI:** `EMDASH_URL` + `EMDASH_TOKEN` / `--token`; localhost may bypass after setup. Default URL `http://localhost:4321`.  
- **MCP site tools:** schema list/get/create/update/delete/reorder (with `schema:write`) — useful parity check, not the primary apply path for the kit.  
- **Plugin storage:** declared collections + indexes; `getVersioned` / `compareAndSet` on storage and KV (single-key CAS, ≤1 MiB) — [storage](https://docs.emdashcms.com/plugins/creating-plugins/storage/).  
- **Plugin routes:** `/_emdash/api/plugins/<slug>/<route>`; private; Bearer with admin-ish scopes — [API routes](https://docs.emdashcms.com/plugins/creating-plugins/api-routes/).  
- **Drift UI:** Block Kit `admin.pages` / `admin.widgets` for sandboxed plugins.  
- **Content API:** cursor pagination (`limit` 1–100), `_rev` concurrency, locale rows, drafts/publish — [REST](https://docs.emdashcms.com/reference/rest-api/), [i18n](https://docs.emdashcms.com/guides/internationalization/).  
- **Seed completeness:** `blockTypes`, `collections`, `relations`, `taxonomies`, content, menus, etc. JSON Schema: [https://emdashcms.com/seed.schema.json](https://emdashcms.com/seed.schema.json). Note: published JSON Schema may lag docs (e.g. `supports` / `dateField` enums) — prefer docs + runtime OpenAPI for validation.

### CI local instance sketch

```text
1. examples/site: Astro + sqlite({ url: "file:./data.db" })
2. pnpm dev → http://localhost:4321
3. Setup complete OR setup/dev-bypass (schema-only) as documented
4. Create PAT with schema:write (+ content scopes for backfill jobs)
5. emdash-schema migrate/check against EMDASH_URL + EMDASH_TOKEN
6. Drift: GET /_emdash/api/schema/... vs committed snapshot
```

---

## 5. Risks & mitigations

| Risk | Severity | Mitigation |
|------|----------|------------|
| Non-transactional multi-op schema apply; partial failure | High | Step markers; resume; fail-stop; rehearsal on preview clone |
| Schema ops not idempotent | High | Ledger; GET-before-create; treat conflict as success only when declared safe |
| Concurrent deploys | High | Plugin KV lease lock + fence_token; document that without server fencing, safety is best-effort |
| Relation lifecycle gap (no public REST) | High | MVP: relations via seed / `targetCollection` on field create; document unsupported relation edits; track EmDash OpenAPI expansions |
| Accidental destructive deletes | High | Default extend mode; `destructive: true` flag; CI lint for drops; require allowlist |
| Admin UI drift vs code SoT | Medium | Policy + `check` fails on drift; optional plugin widget; forbid Content Types edits in ops runbooks |
| Content backfill clobbering drafts / wrong locale | Medium | Explicit publish policy; iterate all locales; `_rev` retry; dry-run reports |
| Plugin bundling `core` into sandbox | Medium | Prefer types + generated JSON in plugin; verify with `emdash-plugin bundle --validate-only` |
| Nested workspace / workerd build blocks | Medium | Single root `pnpm-workspace.yaml`; `allowBuilds.workerd` |
| Stale `seed.schema.json` vs runtime | Low | Validate against OpenAPI / docs; pin `emdash@1.6.0` |
| Large catalog HTTP backfill wall-clock | Medium (later) | Cursor jobs; later plugin/cron executor still via `ctx.content`, not SQL |

---

## 6. Suggested MVP scope vs later

### MVP (ship first)

1. **`@bbtgnn/emdash-schema-kit-core`:** TS DSL → normalized snapshot; diff engine; migration JSON generator; pure checksum helpers (no I/O).  
2. **`@bbtgnn/emdash-schema-kit-cli`:** `generate`, `migrate`, `check`; openapi-fetch client from pinned OpenAPI; apply additive collection/field ops + safe updates (label/validation/index/order; string↔text↔slug).  
3. **Ledger + lock:** either (a) plugin package with storage/KV + private routes, or (b) CLI-local file ledger for single-instance/dev only — prefer (a) if multi-instance is in first deploy story.  
4. **`check`:** committed snapshot vs live schema (and vs last migration tip).  
5. **Seed/type generators:** emit/refresh `seed.json` + types aligned with DSL (sibling to EmDash `emdash types` / `export-seed`).  
6. **`examples/site`:** EmDash + Astro SQLite e2e; CI apply + drift.  
7. **Monorepo tooling:** pnpm, Biome, TS references, Vitest; private packages.  
8. **Docs in kit:** expand/contract playbooks; “Admin Content Types forbidden.”

### Explicitly later

- Full content-migration runner (cursor backfill framework, dual-write helpers).  
- Relation definition lifecycle beyond create-via-field/seed.  
- Taxonomy / block-type advanced workflows (block version activate + `migrateBlocks`).  
- Compensating “down” migrations.  
- Plugin-side high-throughput backfill workers.  
- Atlas-style migration directory integrity file.  
- Publishing to npm / EmDash registry + Changesets.  
- Server-side `Idempotency-Key` / fence headers on schema endpoints (requires EmDash product support).

---

## 7. Open questions for the human

1. **Ledger location for v1:** require the sandboxed plugin from day one, or allow file-based ledger for local/CI single-instance and add plugin later?  
2. **Relation strategy:** accept “create only via `targetCollection`/seed” for MVP, or block on EmDash exposing public relation CRUD?  
3. **Should mutating schema endpoints accept Idempotency-Key / fencing?** Worth an EmDash feature request, or client-only idempotency forever?  
4. **Content backfills in MVP?** Schema-only kit first, or ship at least one supported data-op (rename-as-copy) in v1?  
5. **pnpm major pin:** 10.34.x vs 11.x (Node 22+ floor) for `allowBuilds`?  
6. **Plugin runtime dependency on `core`:** embed generated artifacts only, or bundle a slice of core into the sandbox?  
7. **Publish surface:** keep private until first external consumer, or publish early under `@emdash-schema-kit/*`?  
8. **Confirm field update API** can flip `required`/`unique`/`translatable` after data is clean via `PUT …/fields/{slug}` (docs imply migration required; exact payload needs OpenAPI inspection during implementation).  
9. **CLI vs REST default publish behavior** for content updates during backfills — which policy should the kit standardize?  
10. **Drift policy:** fail CI on any live≠snapshot, or allow annotated exceptions?

---

## 8. Appendix: per-subagent raw notes (short)

### A — Schema-as-code patterns  
[Schema-as-code patterns](254014d8-9520-4ef6-bb52-142e13575c56)

- Closest analogues: **Directus** (snapshot/diff/HTTP) + **Prisma/Atlas** (history/checksum/CI) + expand/contract.  
- Reject ORM ownership of `ec_*`, seed-as-migrate, Strapi silent sync, shared mutable `_journal.json` as sole registry.  
- Rename UX: hints/prompts OK; EmDash resolution must be expand/contract.  
- Format sketches: snapshot JSON + `migration.json` ops + ledger statuses.

### B — REST clients & migration runners  
[OpenAPI clients & runners](af91397b-602f-492a-b446-cb4a629162c7)

- Primary: openapi-typescript + openapi-fetch; fallback hey-api.  
- Umzug + HTTP storage; avoid Knex/node-pg-migrate as engines.  
- Ledger rows + step markers + lease lock with `fence_token`.  
- Stripe-style idempotency + saga; prefer forward-fix.

### C — EmDash deep dive  
[EmDash schema API](f39e4533-8449-40ff-acbd-5a26d0d8afbf)

- Verified 1.6.0; OpenAPI at `/_emdash/api/openapi.json`.  
- Seed root: collections, relations, taxonomies, blockTypes, …  
- **No public Relations REST**; plugins schema read-only; token scope `schema:write`.  
- Plugin CAS lock + storage ledger; Block Kit drift UI.  
- CI: local SQLite Astro + PAT; `emdash types` / `export-seed` for snapshots/seed refresh.

### D — Monorepo + Biome + plugin packaging  
[Monorepo packaging](b990e7b4-48ed-462b-9dfd-7276c8173df4)

- One root workspace; delete nested scaffold `pnpm-workspace.yaml`.  
- Biome 2.6.x `biome.jsonc`; ESM; CLI bin stub committed.  
- Plugin: `emdash-plugin build`; Vitest 4.1 + plugin-test; private MVP.  
- TS project references: `core` → `cli`; plugin typechecks via `tsc --noEmit`, emit via plugin CLI.

### E — Content migration / expand-contract  
[Content expand-contract](2212e8b9-4fb3-46fe-b247-93a35a598127)

- Playbooks: add optional/required, rename, retype, unique, translatable flip, delete.  
- Cursor + `_rev` + locale passes + explicit draft/publish policy.  
- Drift CI: normalize live schema vs committed snapshot.  
- Keep backfills on CLI until throughput forces plugin jobs (still no SQL).

---

## Ranked recommendations (for design kickoff)

1. **Adopt Directus-style snapshot → migration ops → REST apply**, with Prisma checksum/ledger discipline and PocketBase-like default non-destructive apply.  
2. **Generate clients from instance OpenAPI** via openapi-typescript + openapi-fetch; do not depend on undocumented admin routes.  
3. **Put apply lock + migration ledger in a sandboxed plugin** (`storage` + `kv.compareAndSet`); CLI is the only schema writer.  
4. **Treat renames and unsafe type/constraint changes as expand → content backfill → contract**; never emit “rename field” ops.  
5. **Ship monorepo as private ESM packages** with Biome 2, Vitest 4.1, `emdash-plugin` build for the plugin, and an `examples/site` CI harness that runs `migrate` + `check`.

---

## 9. Follow-up: content-model integration

Detailed research: [`emdash-content-model-integration.md`](./emdash-content-model-integration.md).

Deltas that refine this brief:

- **i18n is row-per-locale + Astro config**, not kit-owned locales. Content lists are single-locale (default locale when omitted); backfills must iterate every configured locale and prefer DB ids. `translatable` defaults **true**; → non-translatable needs content migration; non-translatable sync happens on **publish** (revision-enabled), while drafts can diverge.
- **References are translation-group scoped** and written under content `references` (not `data`). Relation-bound fields cannot be searchable/indexed; create relations via seed or field `targetCollection` / bind `relation`—public REST still has **no relation-definition CRUD** (unchanged, deepened).
- **Published updates stage drafts** on revision-enabled collections; publish/compare/discard-draft are separate ops. Kit clients should always send `_rev` even though REST makes it optional; MCP requires it. CLI update `--draft` vs auto-publish must become an explicit backfill policy.
- **Collection DSL must cover `supports`** (`drafts`, `revisions`, `preview`, `no-scheduling`, `search`, `seo`) plus `commentsEnabled` / `editLocking`—`no-scheduling` has no Content Types checkbox, so it is a natural kit-only flag.
- **Block types** are schema-REST + seed first-class (activate + `migrateBlocks: true` still later). **Taxonomies** have public REST (unlike relations) and should be considered for v1 snapshot/migrate, not seed-only.
- **Bylines** attach on content write but byline CRUD is MCP/seed, not public REST. **Menus / redirects / widget areas / sections** stay out of v1 schema migrate (seed passthrough only).
- **FTS:** toggling searchable/indexed is a safe field update, but SQLite-family sites may need `POST /_emdash/api/search/rebuild` (or search enable toggle) after searchable set changes; PostgreSQL search endpoints return `SEARCH_UNAVAILABLE`.
- **Edit locks / `ENTRY_LOCKED`:** CI backfills need an override-lock policy; co-editing increases `_rev` conflict rate without holding locks.
- **Seed vs REST reference wire shapes differ** (`$ref:` in seed `data` vs top-level REST `references`); `expected.references` / `LIST_CONFLICT` apply on content writes. Core **rejects** `translatable: true→false` until out-of-band migration (`FIELD_UPDATE_REQUIRES_MIGRATION`). Revision history restore is **MCP-only**. Reconcile EmDash version pin (brief **1.6.0** vs package digs **0.41.0**).

---

*End of brief. Primary citations throughout; items marked speculation or “illustrative” are kit design proposals, not EmDash guarantees.*
