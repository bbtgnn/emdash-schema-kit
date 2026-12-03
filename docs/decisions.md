# emdash-schema-kit — Locked Decisions

**Status:** Locked (2026-12-01). Changing any entry requires an explicit new decision recorded here.
**Architecture:** [`architecture-and-plan.md`](./architecture-and-plan.md).

## Product scope

| ID | Decision | Rationale |
|----|----------|-----------|
| D-01 | EmDash collections, fields and block types are defined in TypeScript code; code is the single source of truth. | EmDash's admin and seed workflow has weak, unversioned schema evolution. |
| D-02 | Admin **Content Types** editing is forbidden by policy. Only the CI token changes the schema. | Code-as-source-of-truth is only coherent if humans don't edit the live schema. |
| D-03 | Target **EmDash 1.6.0**, pinned exactly. Upgrades are deliberate and re-verified against the OpenAPI document. | Undocumented behaviour and fast release cadence (1.0 → 1.6 in two months). |
| D-04 | **Relations**: created only through reference fields (`validation.targetCollection` + `multiple`, or binding an existing `validation.relation`) and seed `relations`. No relation-definition updates or deletes. | The public REST contract has no relation-definition CRUD. |
| D-05 | **Taxonomies are out of v1** DSL and migrations. Hand-maintained seed fragments may still carry them. | Scope control; taxonomies have their own per-locale lifecycle. |
| D-06 | Menus, redirects, widget areas, sections and bylines are out of v1 migrations (seed passthrough only). | They're site data, not content-model schema. |
| D-07 | **MVP = M0–M7** (schema pipeline + content backfills). Simple backfills are automated; complex ones may be human/agent-authored under kit guidance. | Schema-only first was provisional; backfills are required for expand→contract renames and needs-data-migration ops. |
| D-08 | Block types: create plus compatible update in MVP; **B1 delivered** version activation (`activateBlockTypeVersion`) and content `migrateBlocks` backfills (renderer → activate → migrate). Do not reopen broader MVP wording beyond this extension. | Breaking block changes need a coordinated renderer deploy. |
| D-09 | **Menus** participate in typed DSL (`defineMenu` / `defineMenuItem`), normalized snapshots, migration ops (`createMenu` / `updateMenu` / `replaceMenuItems` / `deleteMenu`), CLI REST apply, and seed emit. Redirects, widget areas, sections, and bylines remain seed passthrough only. **D-06 stays on record** as the prior exclusion; D-09 opens **menus only** and does not reopen the rest of D-06. | EmDash exposes full menu REST; seed already treats menus as structural. Maintainers need code-owned nav on live sites without re-seeding. |

## Architecture

| ID | Decision | Rationale |
|----|----------|-----------|
| A-01 | Do **not** let an ORM (Drizzle, Kysely, Prisma) own EmDash `ec_*` tables. | EmDash's `SchemaRegistry` owns the tables and their metadata; external DDL desynchronizes them. |
| A-02 | Schema changes are applied by a **CLI through EmDash's documented schema REST API** (OpenAPI), as a deploy step. | It's the stable public contract and the REST handlers do the relation and cache work; this mirrors `emdash migrate`. |
| A-03 | No native plugin calling undocumented internals (`SchemaRegistry`, handlers) for schema writes. | REST handler logic (relations, cache invalidation) isn't exported; there's breakage risk. |
| A-04 | A **sandboxed EmDash plugin** is required from day one for the migration **ledger** (plugin storage) and **lease lock** (KV compare-and-set with a fence token), plus drift reporting. It never writes the schema. | Multi-instance-safe state stored inside EmDash, using public plugin APIs only. |
| A-05 | Pipeline shape: TS definitions → normalized **snapshot** → **diff** against the previous committed snapshot → immutable, checksummed **migration** files of ordered REST operations. | Directus (snapshot/diff/HTTP) plus Prisma/Atlas (immutable history, checksums, CI gates). |
| A-06 | Renames and unsupported changes use **expand → (backfill) → contract**. The kit never emits a native rename. | EmDash has no field rename. |
| A-07 | Typed REST client: **openapi-typescript + openapi-fetch**, generated from the OpenAPI document of the pinned EmDash version, committed to the repo. | Lightweight and typed, with no runtime codegen. |
| A-08 | The kit also **generates `seed.json`** (structure) from the definitions so fresh environments bootstrap to the current model. Fresh environments are baselined in the ledger, not re-migrated. | Seed only applies at first setup; it must match code. |
| A-09 | Live→normalized + canonical JSON + **EmDashAbsence** (`omitNullAbsences`) live in a **Node-free isomorphic module** under `packages/core/src/iso` (also exported as `@bbtgnn/emdash-schema-kit-core/iso` for Node callers). The sandboxed plugin **bundles that slice via relative source import** — it must not import the core package name / main entry / Node checksum (bundlers leave package imports external). Checksum stays as package-local adapters (Node vs Web Crypto). | Keeps drift, migrate, seed emit, and REST body mapping on one pure iso slice without pulling full core / `node:crypto` into workerd (refines M3 packaging; does not reopen A-04). EmDashAbsence concentrates the snapshot-null → wire-absence rule so core seed and CLI OpBodyMapper do not fork it. |
| A-10 | The plugin supports **two registration modes with one code path**: sandboxed (`sandboxed: [schemaKit]`, default) and **trusted in-process** (`plugins: [schemaKitPlugin()]`, for hosts without sandbox support such as Cloudflare Workers Free). Both register the same standard-format descriptor (`format: "standard"`, plugin id `schema-kit`, same storage collections/indexes, KV keys, routes, capabilities) over the same `dist/plugin.mjs` handlers; EmDash wraps it with `adaptSandboxEntry` for `plugins: []`. We do **not** add a native-format (`definePlugin`/`createPlugin`) variant. A site may switch modes without losing its ledger or lock, but must register the plugin in exactly one array. Trusted mode runs with full worker privileges (no isolate); capabilities are still enforced by `PluginContextFactory`, so A-03/A-04 (no schema writes) hold by contract, not isolation. | Cloudflare sandboxing needs a `worker_loaders` binding (Workers Paid), and sandboxed routes are capped at 50 ms CPU / 30 bridge subrequests. A native variant would fork route and handler code, cannot be sandboxed or published, and changes nothing about data layout. The trade-off is isolation: trusted installs must trust this package's code. |

## Operational policy

| ID | Decision | Rationale |
|----|----------|-----------|
| P-01 | **Drift**: any difference between the live schema and the committed snapshot fails CI and the deploy. No exceptions. | Follows from D-02. |
| P-02 | **Destructive operations** (delete a field or collection, or any data loss) are auto-approved only when all automated checks pass; otherwise they pause for **human approval through a GitHub Environments manual gate**, with the plan posted as a PR comment. | Safety without blocking routine contract steps. |
| P-03 | Destructive auto-approval checks: the developer confirmed at generate time; live impact ≤ the approved impact; the expand migration was applied in an earlier deploy; the field or collection is gone from the definitions (type-checked); the migration was rehearsed with the same checksum on staging; a backup reference is supplied. | Defined during planning; see the architecture doc. |
| P-04 | **Backfill publish policy (post-MVP)**: auto-publish. If an entry already has an unpublished editor draft, write into the draft, do **not** publish, and report the entry. | Never publish editors' unfinished work. |
| P-05 | Backfills always send `_rev`, iterate every configured locale, use database ids, and treat reference writes as scoped to the translation group. | EmDash i18n and revision semantics. |
| P-06 | **Locales** are read from EmDash's build manifest (`.emdash/migrations.json`) if it carries the locale config; otherwise from `astro.config`. The kit never declares its own locale list. | Single source of locale truth; to be verified in M0. |
| P-07 | Applied migrations are immutable: a checksum mismatch against the ledger fails `migrate` and `check`. | Prevents silent history rewrites. |

## Tooling

| ID | Decision |
|----|----------|
| T-01 | pnpm **10** workspaces monorepo; one root `pnpm-workspace.yaml` (delete any nested one the plugin scaffolder creates). |
| T-02 | Node **22 LTS**; ESM only. |
| T-03 | **Biome** for lint and format (single root config; `.astro` formatting excluded or partial). |
| T-04 | TypeScript strict, with project references across packages. |
| T-05 | **Vitest** for core and CLI; `@emdash-cms/plugin-test` for the plugin. |
| T-06 | Plugin built with `@emdash-cms/plugin-cli` (`emdash-plugin build/validate`). |
| T-07 | Publishable packages on **npmjs.org**: umbrella `@bbtgnn/emdash-schema-kit` plus `@bbtgnn/emdash-schema-kit-*` siblings; root + example-site stay private. (GHP interim via B4; B5→npmjs; B6 umbrella.) |

| T-08 | Hosting and CI: **GitHub** + GitHub Actions; approvals through GitHub Environments. |
