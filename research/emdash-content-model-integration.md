# EmDash Content-Model Integration — Research Brief

**Date:** 2026-12-01  
**Workspace:** `emdash-cms-plugin-test`  
**Companion to:** [`schema-kit-research-brief.md`](./schema-kit-research-brief.md)  
**Goal:** Document EmDash content-model features that **emdash-schema-kit** (DSL → snapshot/migrations/seed/types → REST apply) must respect for schema ops and content backfills.  
**Status:** Research only (no implementation). Primary sources: EmDash docs MCP `search_docs`, docs.emdashcms.com. Speculative kit design called out as **SPECULATION:**.

---

## 1. Executive summary

EmDash’s content model is **DB-first and row-per-locale**. Schema kit must treat collections/fields/taxonomies/block-types as the migrateable surface, but content backfills must also respect **independent per-locale status/revisions**, **shared non-translatable fields and reference selections**, and the **draft/live/`_rev` lifecycle**.

Hard integration constraints for the kit:

1. **i18n is Astro-config + EmDash storage**, not a DSL locale list. Locales live in Astro `i18n`; EmDash stores one content row per locale linked by `translation_group`. List APIs are single-locale; backfills must iterate locales explicitly.
2. **`translatable: false` flips need content migration** (docs: same class as required/unique). Non-translatable values sync on **publish** (revision-enabled collections); drafts can diverge until publish.
3. **Relations are first-class seed objects**; public REST has **no relation-definition CRUD**. Create via seed `relations` or field `validation.targetCollection` / bind via `validation.relation`. Content writes use top-level `references`, not `data`.
4. **Updating published content stages a draft**; publish is a separate op. Backfills that “just PUT” will either leave unpublished drafts or require an explicit publish policy. MCP requires `_rev`; REST `_rev` is optional (unconditional write possible—dangerous for CI).
5. **Block-type evolution** has its own activate + `migrateBlocks: true` path; taxonomy/byline/menu translation surfaces are uneven across REST vs MCP.
6. **Menus / redirects / widget areas / sections** belong in seed completeness and optional generators, but are **out of schema-kit v1 migrate apply** unless the human expands scope—they are not “collection field” schema.

Reuse EmDash’s documented REST/OpenAPI content + schema surfaces, seed format, and CLI/MCP for parity checks. The kit must implement: locale iteration, draft-safe backfill policy, relation expression in DSL without inventing undocumented relation REST, expand/contract playbooks for translatable flips and reference rebinds, and FTS/search rebuild awareness when searchable flags change.

**Wire-shape gotcha:** seed content expresses bound links as `$ref:…` **inside `data`**; live REST uses top-level `references`. Emitters must not confuse the two. ([Seed content references](https://docs.emdashcms.com/themes/seed-files/); [REST reference selections](https://docs.emdashcms.com/reference/rest-api/))

**Registry hard-stop:** `translatable: true → false` is rejected in-core with `FIELD_UPDATE_REQUIRES_MIGRATION` until content is migrated out-of-band (**verified** against `emdash@0.41.0` SchemaRegistry source; confirm on pinned kit target).

---

## 2. Internationalization (i18n)

### Behavior

- Astro `i18n` supplies `defaultLocale`, `locales`, and `fallback`. EmDash reads the same block; without it, EmDash is single-language (`en` effective). ([Internationalization](https://docs.emdashcms.com/guides/internationalization/))
- **Do not** use `prefixDefaultLocale: true` / `prefix-always` — admin at `/_emdash/admin` 404s. APIs under `/_emdash/api/*` are unaffected. ([same](https://docs.emdashcms.com/guides/internationalization/))
- **Row-per-locale:** each translation is its own row with own `id`, `slug`, `status`, revision history; linked by `translation_group`. Per-locale publish/draft/schedule is intentional. ([same](https://docs.emdashcms.com/guides/internationalization/))
- Identifiers: `entry.id` may be locale-prefixed for routing; `entry.data.slug` is bare slug; `entry.data.id` is DB id for APIs/`getTranslations`. ([same](https://docs.emdashcms.com/guides/internationalization/))
- **Fallback** applies to **single-entry** queries only, not lists. Fallback matches the same `id`/slug argument—different localized slugs do not discover each other; use `getTranslations`. ([same](https://docs.emdashcms.com/guides/internationalization/))
- Field `translatable` defaults **`true`**. Translatable fields pre-fill on translation create; non-translatable are copied and kept in sync. On revision-enabled collections: **publishing** copies changed non-translatable values to siblings; **saving a draft** changes only that entry. A sibling draft that already diverged keeps its draft until that translation is published. System fields (`status`, `published_at`, `author_id`) never sync. ([same](https://docs.emdashcms.com/guides/internationalization/#choose-which-fields-are-translatable))
- Reference selections are **shared by translation group** (not “synced columns”). ([same](https://docs.emdashcms.com/guides/internationalization/); [Relations](https://docs.emdashcms.com/guides/relations/))
- Changing a field from **translatable → non-translatable requires content migration**. ([Collections](https://docs.emdashcms.com/concepts/collections/#changing-fields-later); [Content model](https://docs.emdashcms.com/concepts/content-model/)). Core SchemaRegistry **rejects** the in-place flip until that migration is done (`FIELD_UPDATE_REQUIRES_MIGRATION`). Prefer setting `translatable: false` at field **create**.
- Slug uniqueness is per `(slug, locale)`. ([Architecture](https://docs.emdashcms.com/contributing/architecture/) via subagent source dig)
- Taxonomies/terms and menus are also per-locale with shared identity / translation groups; content term assignments store term `translation_group`. ([Taxonomies](https://docs.emdashcms.com/guides/taxonomies/#translate-taxonomies-and-terms); [i18n](https://docs.emdashcms.com/guides/internationalization/))
- Blocks field may be `translatable` at field level; **per-subfield localization inside block definitions is not supported**. ([Blocks](https://docs.emdashcms.com/guides/blocks/))

### Public APIs

| Surface | Capability | Source |
|--------|------------|--------|
| REST | `GET …/content/{collection}?locale=`; create with `locale` + `translationOf`; `GET …/{id}/translations` | [i18n API](https://docs.emdashcms.com/guides/internationalization/#use-the-content-api), [REST](https://docs.emdashcms.com/reference/rest-api/) |
| CLI | `emdash content … --locale`, `--translation-of`, `--draft` | [i18n CLI](https://docs.emdashcms.com/guides/internationalization/#use-the-cli) |
| Seed | `locale`, `translationOf`, root `defaultLocale`; source before translations | [Seed localization](https://docs.emdashcms.com/themes/seed-files/#localization), [Seed multilingual](https://docs.emdashcms.com/guides/internationalization/#seed-multilingual-content) |
| Runtime | `getTranslations`, `getEmDashEntry({ locale })`, Astro fallback | [i18n](https://docs.emdashcms.com/guides/internationalization/) |
| Plugin | `create(…, { locale, translationOf })`; non-translatable override ignored on create | [Capabilities](https://docs.emdashcms.com/plugins/creating-plugins/capabilities/) |

### Schema-kit implications

- DSL should express **`translatable` per field** (default true to match EmDash). Do **not** invent a kit-owned locale registry that diverges from Astro config—document that locales are site config.
- Snapshot/diff must treat `translatable` flips as **migration-gated**, especially → non-translatable.
- Seed emitter must order source locale before `translationOf` dependents; emit `defaultLocale`.
- Generated types/helpers: prefer DB ids for cross-locale ops; never assume one row == one “content identity.”

### Pitfalls

- List without `locale` → **default locale only**; silent incomplete backfills.
- Slug + missing `locale` on mutating ops → `AMBIGUOUS_LOCALE`. ([REST translations](https://docs.emdashcms.com/reference/rest-api/))
- Publishing one locale can overwrite siblings’ non-translatable fields (and their pending draft intent for those fields is subtle).
- Taxonomy locale mismatches vs `i18n.locales` need manual SQL repair (docs prescribe DB updates)—kit should not own that path. ([i18n taxonomies](https://docs.emdashcms.com/guides/internationalization/))

---

## 3. Relations / references

### Behavior

- A **relation** joins two collections, owns link storage, side names, and cardinality limits. A **reference field** views one end. ([Relations](https://docs.emdashcms.com/guides/relations/))
- Links live in `_emdash_content_references`, keyed by **translation group**—one selection shared across locales. ([Field types — reference](https://docs.emdashcms.com/reference/field-types/#reference))
- Create field with `validation.targetCollection` (+ optional `multiple`) → EmDash creates relation `{collection}_{field}` with field as parent. Or bind `validation.relation` (+ `relationSide` for self-relations). One field per relation end. Target collection fixed after create. ([same](https://docs.emdashcms.com/reference/field-types/#reference))
- Relation-bound reference fields **cannot** be `indexed`/`searchable` (no column). Legacy unbound references keep a TEXT/JSON column of IDs and **can** be indexed; binding clears searchable/indexed. ([same](https://docs.emdashcms.com/reference/field-types/#reference); [Updating](https://docs.emdashcms.com/deployment/updating/#changed-reference-fields-bind-to-relations))
- Content reads return linked entries under **`references`**, not `data`. Writes accept `references: { fieldSlug: string[] }` (≤1000 IDs). Child-end selections unordered. Limits enforced both ends; staged with drafts when revisions enabled. Single-entry reads page linked entries (first **50**, `nextCursor`). List endpoints omit references. Optimistic `expected.references` → `409 LIST_CONFLICT`. ([REST reference selections](https://docs.emdashcms.com/reference/rest-api/))
- **Seed** expresses the same links as `$ref:seed-local-id` (or arrays) under **`data` on the parent end only** — no top-level seed `references` property. ([Seed](https://docs.emdashcms.com/themes/seed-files/); [seed.schema.json](https://emdashcms.com/seed.schema.json))
- Relation cardinality in seed: `maxChildrenPerParent` / `maxParentsPerChild` (`null` = unlimited). Auto-create via `targetCollection` does not expose full limit control on the reverse side. ([seed.schema.json](https://emdashcms.com/seed.schema.json); Relations guide)
- **Relation definition CRUD is admin-only / outside public OpenAPI.** MCP has **no** dedicated relation tools (schema field tools only). Seed `relations` + field bind, or create-via-`targetCollection`. ([REST](https://docs.emdashcms.com/reference/rest-api/); [Relations seed](https://docs.emdashcms.com/guides/relations/#declare-a-relation-in-a-seed); [MCP](https://docs.emdashcms.com/reference/mcp-server/))
- Public `createField` for `reference` expects `targetCollection` **or** `relation` (unbound create rejected in `emdash@0.41.0` handlers).

### Public APIs

| Concern | Public path | Gap |
|--------|-------------|-----|
| Field create with relation | Schema REST `POST …/fields` with `targetCollection` / `relation` | Relation object edit/delete not in OpenAPI |
| Seed | Top-level `relations[]`; field binds by slug | First-setup / explicit seed only |
| Content link CRUD | Content create/update `references` | List endpoints omit references |
| Orphans | Schema `GET/POST …/schema/orphans` | Collection tables, not relation orphans |
| MCP | Schema field tools; content update with references | **SPECULATION:** confirm relation tools absent—align with REST gap |

### Schema-kit implications

- DSL should model **relations as first-class** (slug, ends, labels, limits) plus **reference fields** that either create (`targetCollection`) or bind (`relation` + side).
- Emit seed `relations` for greenfield; for live migrate MVP: **createField with `targetCollection`** only (matches prior brief). Document that renaming sides / changing limits after create may require admin or future OpenAPI.
- Content seed/backfill: write `references`, never put IDs in `data` for bound fields.
- Diff engine: changing target collection = delete field + add (EmDash rule).

### Pitfalls

- Multi-locale **disagreeing** legacy column values block auto-bind on upgrade—must reconcile before binding. ([Updating](https://docs.emdashcms.com/deployment/updating/#changed-reference-fields-bind-to-relations))
- Deleting a relation removes links and bound fields; deleting a field can optionally keep relation. ([Relations](https://docs.emdashcms.com/guides/relations/))
- Lowering cardinality leaves excess links until save refuses—backfills must trim before enforce. ([same](https://docs.emdashcms.com/guides/relations/))

---

## 4. Revisions, drafts, publishing, scheduling, preview, edit locking

### Behavior

- Collection `supports` (seed): `drafts`, `revisions`, `preview`, `no-scheduling`, legacy `scheduling` (no effect), `search`, `seo`. Separate flags: `commentsEnabled`, `editLocking` (default true), `routable`, `hidden`, etc. ([Seed collections](https://docs.emdashcms.com/themes/seed-files/); [Collections](https://docs.emdashcms.com/concepts/collections/#collection-behavior))
- Canonical lifecycle: save → draft pointer (revision-enabled) while live stays public; publish promotes draft; unpublish clears live; schedule sets `scheduledAt`; discard-draft clears draft. ([Content lifecycle](https://docs.emdashcms.com/reference/content-lifecycle/))
- Without revisions, saves/publishes mutate the content row directly. ([same](https://docs.emdashcms.com/reference/content-lifecycle/))
- `no-scheduling`: cannot create/change schedules via seed/schema/MCP; existing schedules still run/can be removed; **no Content Types checkbox**. ([Collections](https://docs.emdashcms.com/concepts/collections/); [Working with content](https://docs.emdashcms.com/guides/working-with-content/#publish-or-schedule-changes))
- Preview: HMAC-SHA256 `_preview` query tokens when `preview` in supports; `getEmDashEntry` returns draft + `isPreview` when valid. Tokens expire (admin mint max 7d); not individually revocable. Astro must render preview state. Preview-url minting is thinly documented relative to OpenAPI inventory—confirm per instance. ([Collections](https://docs.emdashcms.com/concepts/collections/); [Preview](https://docs.emdashcms.com/guides/preview/))
- Edit lock: applies in **single-editor** mode (often collections without revisions / co-edit off); ~7 min TTL. REST/MCP writes return `ENTRY_LOCKED` unless override. Co-edit rooms: **no** lock but `_rev` churn every few seconds. Lock is per entry+locale. ([Content lifecycle](https://docs.emdashcms.com/reference/content-lifecycle/); [Working with content](https://docs.emdashcms.com/guides/working-with-content/); [MCP](https://docs.emdashcms.com/reference/mcp-server/#content-lifecycle-and-bylines))
- Setting `status: "draft"` on a published/scheduled update **saves then unpublishes** (needs unpublish permission). ([Content lifecycle](https://docs.emdashcms.com/reference/content-lifecycle/))
- **Revision list/restore** are MCP (`revision_list`, `revision_restore`), **not** in public REST content inventory. ([MCP](https://docs.emdashcms.com/reference/mcp-server/); [REST](https://docs.emdashcms.com/reference/rest-api/))
- CLI `content create` auto-publishes unless `--draft`. CLI `content update` documents `--draft` as “instead of auto-publishing” — treat CLI update publish default as a **footgun** until confirmed against OpenAPI; prefer REST PUT + explicit publish. ([CLI](https://docs.emdashcms.com/reference/cli/))

### Public APIs

Content REST (prefix `/_emdash/api`): create/list/get/update/delete, publish, unpublish, schedule, unschedule, duplicate, restore, permanent, compare, discard-draft, lock get/acquire/release, translations, terms. ([REST inventory](https://docs.emdashcms.com/reference/rest-api/))

| Concern | REST `_rev` | MCP `_rev` |
|--------|-------------|------------|
| Save/publish/unpublish/schedule/discard | Optional | Required |
| Unschedule / trash / restore / permanent | Not accepted (per lifecycle table) | Varies—see lifecycle |

([Content lifecycle](https://docs.emdashcms.com/reference/content-lifecycle/))

CLI: `--rev` required on update; `--draft` keeps update as draft vs auto-publish; `--override-lock`. ([CLI](https://docs.emdashcms.com/reference/cli/))

### Schema-kit implications

- DSL collection options should cover **`supports`**, `commentsEnabled`, `editLocking`, `titleField`, `dateField`, `urlPattern`, `routable`, `hidden`, `group`, `icon`, admin list columns.
- Backfill runner must declare policy: **draft-only** vs **publish-after-update** vs **compare-then-publish**. Default recommendation: update with `_rev` → leave draft for editorial, or publish only with explicit `--publish` / migration flag.
- Never assume PUT updates live content on revision-enabled collections.
- `no-scheduling` / `preview` / `revisions` are schema surface; preview token minting is **not** a migrate concern beyond enabling the flag.

### Pitfalls

- Omitting REST `_rev` = unconditional write—can clobber concurrent editors.
- Publishing during backfill can sync non-translatable fields across locales unexpectedly.
- Scheduled entries + backfill: schedule cleared on publish; unschedule semantics differ for draft vs published. ([Content lifecycle](https://docs.emdashcms.com/reference/content-lifecycle/))
- `ENTRY_LOCKED` during admin sessions—CI needs `overrideLock` policy.

---

## 5. Related model features

### 5.1 Taxonomies + terms

**Behavior:** Definitions + terms are per-locale; `name` / `hierarchical` / `collections` shared; labels per locale; term parent/position shared across locales; assignments via term translation group. ([Taxonomies](https://docs.emdashcms.com/guides/taxonomies/#translate-taxonomies-and-terms))

**APIs:** REST taxonomy CRUD + terms + translations + content term get/set; CLI `emdash taxonomy`; MCP taxonomy tools; seed `taxonomies` with terms when `includeContent`. ([REST](https://docs.emdashcms.com/reference/rest-api/); [Seed](https://docs.emdashcms.com/themes/seed-files/#taxonomies))

**Kit:** v1 DSL should include taxonomy definitions (name, labels, hierarchical, collections) in snapshot/seed. Term content + assignments: seed generator + later backfill helpers. Deleting a taxonomy deletes all locales/terms/assignments. Locale-aware updates need explicit `locale` (update without locale hits lowest locale code—dangerous). ([REST translations](https://docs.emdashcms.com/reference/rest-api/))

### 5.2 Bylines / credits

**Behavior:** Presentation credits; content create/update accept `bylines`; responses include primary + ordered credits. Translation create inherits byline user unless overridden. ([REST](https://docs.emdashcms.com/reference/rest-api/); [MCP](https://docs.emdashcms.com/reference/mcp-server/#content-lifecycle-and-bylines))

**APIs:** Bylines managed via **MCP** (and seed); **not** full public REST byline CRUD. Content REST accepts byline IDs on write. Seed `bylines[]` with `includeContent`.

**Kit:** Seed emit for bylines in generators; content backfills may set `bylines` on content PUT. Full byline lifecycle via MCP/seed—not schema migrate MVP. On revision-enabled collections, bylines are **live** list values: do not mix `expected.bylines` with draft `data`/`references` in one save. ([REST](https://docs.emdashcms.com/reference/rest-api/); [Content lifecycle research](https://docs.emdashcms.com/reference/content-lifecycle/))

### 5.3 Block types / blocks fields

**Behavior:** Versioned block types; compatible edits amend active version; breaking = new inactive version → deploy renderer → activate → content update with `migrateBlocks: true`, preserve `_key`. No hard-delete of types/versions. Blocks field: `allowedTypes` / `retiredTypes`, not required/unique/searchable/indexed. Nested refs/JSON/slugs/blocks unsupported. ([Blocks](https://docs.emdashcms.com/guides/blocks/); [Field types](https://docs.emdashcms.com/reference/field-types/#blocks))

**APIs:** Schema REST block-types CRUD + activate; seed `blockTypes` before collections.

**Kit:** v1 snapshot should include `blockTypes` + blocks fields. Activate + migrateBlocks = explicit later workflow (prior brief already marked later). Order: create block types before fields that reference them.

### 5.4 SEO built-in fields

**Behavior:** `"seo"` in `supports` adds SEO panel (title, description, image, canonical, noindex) and sitemap inclusion (routable only). Not ordinary custom fields in the same sense—panel + head helpers. ([SEO](https://docs.emdashcms.com/guides/seo/))

**Kit:** Express as collection `supports` flag; do not invent parallel `seo.*` field slugs in DSL unless OpenAPI shows them as fields. Content backfills that touch SEO must understand panel storage (**SPECULATION:** confirm exact payload keys via OpenAPI during implementation). **Pitfall:** SEO panel saves can affect live metadata immediately and may skip revision-restore paths—treat SEO backfills as higher-risk than ordinary field PUTs. ([Working with content / revisions research notes](https://docs.emdashcms.com/guides/working-with-content/))

### 5.5 Comments settings

**Behavior:** `commentsEnabled` on collection; moderation settings in admin (auto-approve authenticated, first-time, all require approval). Editorial comments (private threads) are separate REST/MCP surface. ([Collections](https://docs.emdashcms.com/concepts/collections/); [REST editorial comments](https://docs.emdashcms.com/reference/rest-api/))

**Kit:** v1: boolean `commentsEnabled` on collection DSL. Seed JSON Schema exposes **only** that boolean—moderation / closed-after / auto-approve exist at runtime (hooks) but are **not** seed properties. Fine-grained policy: later / OpenAPI `updateCollection` confirmation.

### 5.6 Menus, redirects, widget areas, sections

**Behavior:** All seedable (`menus`, `redirects`, `widgetAreas`, `sections`). Menus per-locale with translation groups. Redirects have public REST. ([Seed](https://docs.emdashcms.com/themes/seed-files/); [SEO redirects](https://docs.emdashcms.com/guides/seo/#redirects-and-the-404-log); [i18n menus](https://docs.emdashcms.com/guides/internationalization/))

**Kit recommendation:** **Out of schema-kit v1 migrate/diff.** Optional seed passthrough/generators for theme completeness. Do not block schema pipeline on menu/widget parity. Seed note: menus/redirects/widgetAreas/sections are **structural** (apply even when `includeContent: false`); taxonomy **terms** and **bylines** require `includeContent: true`. ([Seed files](https://docs.emdashcms.com/themes/seed-files/))

### 5.7 Searchable / indexed + FTS

**Behavior:** Collection `supports: ["search"]` + per-field `searchable`. `indexed` for scalar filter/sort types (incl. unbound `reference`; **not** relation-bound references). Searchable/index flags can change without replacing the field. ([Collections](https://docs.emdashcms.com/concepts/collections/); [Field types](https://docs.emdashcms.com/reference/field-types/))

**APIs:** `POST /_emdash/api/search/enable`, `…/rebuild`, stats; PG returns `SEARCH_UNAVAILABLE`. ([REST search](https://docs.emdashcms.com/reference/rest-api/))

**Kit:** Allow toggling searchable/indexed in safe field updates. After searchable set changes on SQLite-family, document **rebuild** step. Broken searchable reference history: toggle collection search off/on to rebuild. ([Updating](https://docs.emdashcms.com/deployment/updating/#fixed-searchable-reference-fields))

---

## 6. Content lifecycle API surface for backfills

### Behavior & endpoints

| Op | Path | Notes |
|----|------|-------|
| List | `GET /_emdash/api/content/{collection}` | `locale`, status, cursor; limit 1–100 (prior brief / REST) |
| Get | `GET …/{id}` | `_rev` when readable; `--published` / draft visibility by scope |
| Create | `POST …` | `locale`, `translationOf`, `data`, `references`, `bylines` |
| Update | `PUT …` | Partial `data`; optional `_rev`; stages draft if published+revisions |
| Publish / unpublish / schedule / unschedule / discard-draft / compare | dedicated routes | Separate state transitions |
| Translations | `GET …/{id}/translations` | Group + locale variants |
| Terms | `GET/POST …/{id}/terms/{taxonomy}` | Assignment |

([REST](https://docs.emdashcms.com/reference/rest-api/); [Content lifecycle](https://docs.emdashcms.com/reference/content-lifecycle/))

**Auth scopes (CI):** `schema:write` for schema; content backfills need edit + typically `content:read_drafts` (for `_rev`) and publish scopes if auto-publishing. MCP content tools require `_rev`. ([MCP](https://docs.emdashcms.com/reference/mcp-server/); prior brief scopes)

**MCP for CI:** Useful for agentic checks; prefer **REST + openapi-fetch** as kit primary path (typed, scriptable, same contract).

### Safe expand/contract patterns (i18n + revisions + relations)

1. **Expand:** add optional field / new reference field / new locale rows as needed; deploy dual-read app code.
2. **Enumerate:** for each configured locale, cursor-list entries (`locale=` required). Prefer DB `id` for updates.
3. **Read versioned:** GET with draft-read scope; capture `_rev`, status, whether draft pending (`compare` if needed).
4. **Dual-write policy:**
   - Prefer writing **only the new field** (partial update).
   - If entry is published with pending draft: either merge into draft (default PUT behavior) **or** abort and report—do not discard drafts silently.
   - Non-translatable field backfill: update **one** locale then **publish** that locale to sync, or update every locale’s draft intentionally—document choice.
   - Reference backfill: set `references` once per translation group (any locale write affects all); avoid per-locale duplicate logic.
5. **Publish policy:** explicit. Options: (a) leave drafts for editors; (b) publish immediately with `_rev`; (c) publish only if no pre-existing draft (`compare` empty).
6. **Conflicts:** on `CONFLICT` / stale `_rev`, re-GET and retry; on `ENTRY_LOCKED`, retry with backoff or `overrideLock` if migration policy allows.
7. **Contract:** only after app cutover + verification; delete old field via schema migrate.

### Pitfalls

- CLI create auto-publishes unless `--draft`; REST translation create starts draft. ([i18n](https://docs.emdashcms.com/guides/internationalization/))
- Connection drop after write: re-read before retry. ([Content lifecycle](https://docs.emdashcms.com/reference/content-lifecycle/))
- Large catalogs: cursor jobs; do not SQL `ec_*`.

---

## 7. Recommended DSL surface

### v1 (include)

| Area | DSL / snapshot |
|------|----------------|
| Collections | slug, labels, description, icon, supports[], routable, urlPattern, hidden, group, sortOrder, titleField, dateField, commentsEnabled, editLocking, admin.listColumns / quickCreate |
| Fields | slug, label, type, required, unique, defaultValue, validation, options, widget, sortOrder, searchable, indexed, **translatable** |
| Reference fields | `targetCollection` + `multiple` **or** bind `relation` + `relationSide` |
| Relations | First-class list for seed emit; live create via field create |
| Taxonomies | name, labels, hierarchical, collections (definitions) |
| Block types | slug, versions, currentVersion; blocks fields with allowedTypes |
| SEO / search / preview / revisions / drafts / no-scheduling | via `supports` |
| Seed extras | `defaultLocale`, ordered translated content stubs optional |

### Later / out of v1 migrate

- Full content backfill framework (still design rules now).
- Relation definition update/delete over HTTP.
- Block activate + `migrateBlocks` orchestration.
- Bylines CRUD, menu/redirect/widget/section migrate.
- Comments moderation detail beyond `commentsEnabled`.
- Taxonomy term trees + assignment migrations as first-class ops.
- Preview token utilities.

---

## 8. Content backfill rules (checklist)

When i18n, relations, or revisions are involved:

1. Iterate **every** configured locale for list/update; never rely on default-locale-only lists.
2. Use **database ids** for mutating calls; pass `locale` when using slugs.
3. Always send **`_rev`** in kit-generated clients (even though REST allows omit).
4. Detect pending drafts (`compare` / draft fields) before publish; default = **do not clobber**.
5. Treat **reference writes as translation-group scoped** (one write updates all locales’ selection).
6. For **translatable→non-translatable**: reconcile divergent locale values **before** flipping the flag; then backfill/sync; then schema update.
7. For **non-translatable→translatable**: **SPECULATION:** less destructive (columns already per-row); still verify OpenAPI field update and whether historical sync expectations change—test on clone.
8. Publishing mid-migration syncs non-translatable siblings—sequence carefully.
9. After searchable changes on SQLite-family, plan **search rebuild**.
10. Honor edit locks or document override for maintenance windows.

---

## 9. Gaps in public API / workarounds

| Gap | Workaround |
|-----|------------|
| No public Relation definition CRUD | Seed `relations` + createField `targetCollection` / `relation`; admin for edits |
| Bylines CRUD not in public REST | Seed + MCP; content PUT accepts byline ids; `expected.bylines` for concurrency |
| Menu / term / byline translation listing mostly MCP | Prefer seed/MCP; content + taxonomy-definition translations exist on REST |
| REST `_rev` optional | Kit always sends `_rev` |
| Revision history REST | Use MCP `revision_*` or admin; don’t invent REST |
| Seed `$ref:` vs REST `references` | Dual emitters |
| `no-scheduling` / comment moderation beyond boolean | Seed/schema gaps; kit DSL + post-bootstrap admin/API |
| Schema ops non-transactional / not idempotent | Prior brief: ledger + step markers |
| PG search unavailable | Don’t assume rebuild works cross-DB |
| Taxonomy update locale fallback to lowest code | Always pass `locale` |
| CLI update auto-publish semantics | Prefer REST for backfills until verified |
| Published seed JSON Schema may lag (`supports` enums) | Prefer docs + runtime OpenAPI (prior brief) |
| Package pin | Prior brief cites EmDash **1.6.0**; relation/registry digs used npm **0.41.0** — **reconcile pin** before implementation |

---

## 10. Open questions for the human

1. **Default backfill publish policy:** leave drafts, always publish, or publish-only-if-no-prior-draft?
2. **Relation MVP:** create-only via `targetCollection` acceptable, or require first-class relation objects in live migrate even without REST delete/update?
3. **Should schema kit v1 emit/manage taxonomies** in migrate apply (REST exists) or seed-only like relations historically?
4. **Block-type activate + migrateBlocks** in v1.x or strictly later?
5. **Menus/redirects/widgets/sections:** seed generator only, or ever part of `migrate`?
6. **Override locks in CI backfills**—allowed by default or require `--force`?
7. **Locales:** should the kit read Astro config to validate seed locales, or remain EmDash-API-only?
8. **Translatable→false automation:** kit-provided reconcilers (pick canonical locale / fail on divergence) vs manual playbook only?
9. Confirm via OpenAPI during impl: exact field-update payload for `translatable`, `supports` including `no-scheduling`, and SEO panel field keys on content resources.
10. **EmDash version pin:** prior brief `1.6.0` vs npm digs `0.41.0` — which package version is the kit target?
11. Does CLI `content update` without `--draft` call publish? Exact REST equivalent?
12. After `createField` with `defaultValue`, do **existing** rows (live + draft) get the default, or only NULL until PUT?
13. Can a migration patch **live** content on revision-enabled collections without staging a draft (`skipRevision` or equivalent)?
14. Exact activate + `migrateBlocks: true` request shape / collection scope?
15. Are custom `unique` field constraints scoped per-locale like slugs? (not verified in docs)
16. Does flipping a single field’s `searchable` alone rebuild FTS, or only Search toggle / `POST …/search/rebuild` / tokenizer change?
17. REST wire encoding for `fieldFilters` / `orderBy` on `listContent` (OpenAPI during impl)?

---

## 11. Source appendix

- [Internationalization](https://docs.emdashcms.com/guides/internationalization/)
- [Relations](https://docs.emdashcms.com/guides/relations/)
- [Field types](https://docs.emdashcms.com/reference/field-types/) (reference, blocks, common props)
- [Collections & fields](https://docs.emdashcms.com/concepts/collections/)
- [Content model](https://docs.emdashcms.com/concepts/content-model/)
- [Content lifecycle](https://docs.emdashcms.com/reference/content-lifecycle/)
- [REST API](https://docs.emdashcms.com/reference/rest-api/)
- [CLI](https://docs.emdashcms.com/reference/cli/)
- [MCP server](https://docs.emdashcms.com/reference/mcp-server/)
- [Seed files](https://docs.emdashcms.com/themes/seed-files/) (+ [seed.schema.json](https://emdashcms.com/seed.schema.json))
- [Taxonomies](https://docs.emdashcms.com/guides/taxonomies/)
- [Blocks](https://docs.emdashcms.com/guides/blocks/)
- [SEO](https://docs.emdashcms.com/guides/seo/)
- [Working with content](https://docs.emdashcms.com/guides/working-with-content/)
- [Schema evolution](https://docs.emdashcms.com/deployment/schema-evolution/)
- [Updating EmDash](https://docs.emdashcms.com/deployment/updating/) (reference bind migration)
- [Plugin capabilities](https://docs.emdashcms.com/plugins/creating-plugins/capabilities/)
- Companion: [schema-kit-research-brief.md](./schema-kit-research-brief.md)

---

*Primary citations throughout. Items marked **SPECULATION:** are kit design hypotheses pending OpenAPI/runtime confirmation.*
