# M1 Plan — DSL, normalization, snapshot

**Status:** Ready for implementers (plan only; no code in this planning pass).  
**Issue:** [`docs/issues/M1-dsl-snapshot.md`](../issues/M1-dsl-snapshot.md)  
**Authority:** [`docs/decisions.md`](../decisions.md) (D-01, D-04…D-06, D-08, A-05, A-08, P-06, T-05), [`docs/architecture-and-plan.md`](../architecture-and-plan.md) §5.1–§5.2, §5.4 (note only), §9 M1.  
**Verification facts:** [`docs/m0-api-verification.md`](../m0-api-verification.md) (P-06 locales; REST-blocked flips; optional `defaultValue` no backfill).  
**M0 stubs:** `packages/core/src/index.ts`, `packages/core/package.json`, `packages/core/tests/smoke.test.ts`.  
**Round-trip fixture shape:** `examples/site/seed/seed.json`.  
**EmDash docs (validator parity):** field types / reserved slugs / indexable types / reference / blocks; seed collections & blockTypes; collection slug pattern — via `user-emdash-docs` `search_docs` during implementation if a rule is ambiguous.

Do **not** reopen locked decisions. Do **not** implement M2 diff/ops. Core stays pure (no network/fs I/O); round-trip HTTP/seed apply lives in tests (and later CLI).

---

## 0. Module seams (`@bbtgnn/emdash-schema-kit-core`)

Use deep-module vocabulary: small **Interface**, large **Implementation**, test through the same **Seam**. Prefer one deep facade for callers; keep internal seams for vertical TDD slices.

| Module | Interface (callers learn) | Implementation | Depth / locality |
|--------|---------------------------|----------------|------------------|
| **dsl** | `defineCollection`, `defineField`, `defineBlockType`, `defineRelation`, `defineSchema`; branded/input types; entry-shape inference helpers | Builder objects that capture declaration order + literal types | Deep for authors: one call site per entity; hide defaulting |
| **normalize** | `normalizeSchema(defs) → NormalizedSchema` | Resolve defaults, assign stable field `sortOrder`, canonicalize nested objects | Locality for “what snapshot means”; single place for EmDash defaults |
| **validate** | `validateSchema(normalized) → { ok } \| { ok:false, errors[] }` | Slug/reserved/indexable/reference/blocks/block-field rules; cross-entity refs | Deep: all EmDash-reject rules behind one result type |
| **snapshot** | `buildSnapshot(normalized) → SnapshotDocument`; `checksumSnapshot(body) → sha256 string` | Deterministic JSON serialize + checksum | Determinism lives here only |
| **seed-emit** | `emitSeed(snapshot, extras?) → SeedJson` | Map snapshot → seed v1 structure; merge `extras` (D-05/D-06) | Deep for bootstrap; no migrate |
| **compare** | `schemasEqual(a, b) → boolean` / structured diff for tests | Compare normalized bodies (ignore live-only ids/timestamps) | Shared by round-trip + later `check` |
| **live-adapter** | `liveSchemaToNormalized(live: LiveSchemaPayload) → NormalizedSchema` | Strip REST runtime fields (`id`, `createdAt`, …); map `supports`/`hasSeo`; order by slug/`sortOrder` | Pure transform; **Adapter** at the REST→kit seam. Fetching is **outside** core |

**Facade (recommended public entry for happy path):**

```ts
buildFromDefinitions(defs: SchemaDefinitions): {
  normalized: NormalizedSchema;
  snapshot: SnapshotDocument; // includes checksum
  seed: SeedJson;             // structure; pass extras separately via emitSeed
}
```

Internally: normalize → validate (throw/return errors) → snapshot → (optional) seed-emit.

**Seam discipline:** one HTTP **Adapter** is enough (tests/CLI). Do not put `fetch` or `fs` inside core. Do not invent a second transport.

**Depth check:** deleting `validate` would force every caller to re-encode EmDash rules → keep it. Deleting thin re-exports of OpenAPI types would not → don’t add them.

---

## 1. Public TypeScript API surface (to implement)

Export from `@bbtgnn/emdash-schema-kit-core` (`packages/core/src/index.ts`). Names are normative for M1 unless a conflict forces a rename (record in issue log).

### 1.1 DSL builders

| Symbol | Role |
|--------|------|
| `defineSchema(input)` | Root: `{ collections, blockTypes?, relations? }` |
| `defineCollection(input)` | Collection per architecture §5.1 |
| `defineField(input)` | Field; all 17 `FieldType` values |
| `defineBlockType(input)` | Block type + versions (D-08: create + compatible update later; M1 = express) |
| `defineRelation(input)` | Seed-emission relation (D-04); not REST-CRUD |
| `FIELD_TYPES` | Const tuple of 17 types |
| `RESERVED_FIELD_SLUGS` | EmDash reserved field slug set |
| `INDEXABLE_FIELD_TYPES` | Types allowed `indexed: true` |

### 1.2 Types (export)

| Type | Role |
|------|------|
| `FieldType` | Union of 17 EmDash types |
| `SchemaDefinitions` | Output of `defineSchema` |
| `CollectionDefinition` / `FieldDefinition` / `BlockTypeDefinition` / `RelationDefinition` | Author-facing inputs (partial defaults OK) |
| `NormalizedSchema` | Fully defaulted desired model (snapshot body without envelope) |
| `SnapshotDocument` | `{ format, formatVersion, checksum, …normalized }` |
| `SeedJson` | EmDash seed v1 document (structure-focused) |
| `SeedExtras` | Passthrough fragment: `taxonomies?`, `menus?`, `redirects?`, `widgetAreas?`, `sections?`, `bylines?`, `meta?`, `settings?`, `content?`, `defaultLocale?` |
| `ValidationError` | `{ path: string; code: string; message: string }` |
| `LiveSchemaPayload` | `{ collections: LiveCollection[]; blockTypes?: LiveBlockType[] }` where each collection includes `fields[]` as returned by REST |
| `InferEntryData<C>` / `InferSchemaEntries<S>` | Entry-shape inference from definitions (**do not** augment `EmDashCollections`) |

### 1.3 Pipeline functions

| Symbol | Role |
|--------|------|
| `normalizeSchema(defs)` | Defs → `NormalizedSchema` |
| `validateSchema(normalized)` | EmDash-parity checks |
| `assertValidSchema(normalized)` | Throws aggregated errors |
| `buildSnapshot(normalized)` | Envelope + deterministic body + checksum |
| `serializeCanonical(value)` (IsoNormalize) | Canonical JSON string (byte identity) for snapshots |
| `checksumOfCanonicalJson(json)` | `sha256:` + hex |
| `emitSeed(snapshot, extras?)` | Seed structure ⊕ extras |
| `liveSchemaToNormalized(live)` | REST payload → normalized for compare |
| `schemasEqual(a, b)` | Deterministic equality on normalized schema |
| `buildFromDefinitions(defs, extras?)` | Facade |

### 1.4 Explicit non-exports (M1)

- Diff, op classifier, migration builder (M2).
- Locale readers / Astro / `.emdash/migrations.json` I/O (P-06; CLI later).
- OpenAPI client / HTTP (stays in `@bbtgnn/emdash-schema-kit-cli` + tests).
- Anything that writes `EmDashCollections` module augmentation.

---

## 2. Concrete file tree under `packages/core`

```text
packages/core/
├── package.json                          # keep; add node:crypto usage only (Node 22)
├── tsconfig.json
├── src/
│   ├── index.ts                          # public exports (replace M0 smoke-only surface; keep PACKAGE_NAME if useful)
│   ├── dsl/
│   │   ├── types.ts                      # FieldType, definition input types
│   │   ├── constants.ts                  # reserved slugs, indexable types, supports enums
│   │   ├── define-field.ts
│   │   ├── define-collection.ts
│   │   ├── define-block-type.ts
│   │   ├── define-relation.ts
│   │   ├── define-schema.ts
│   │   └── infer.ts                      # InferEntryData / InferSchemaEntries
│   ├── normalize/
│   │   └── normalize-schema.ts
│   ├── validate/
│   │   ├── validate-schema.ts
│   │   ├── slug.ts                       # pattern + reserved collection/field
│   │   ├── field-rules.ts                # indexed, blocks limits, reference XOR rules
│   │   └── messages.ts                   # actionable message templates
│   ├── snapshot/
│   │   ├── build-snapshot.ts
│   │   ├── serialize.ts                  # sorted-key canonical JSON
│   │   └── checksum.ts                   # sha256
│   ├── seed/
│   │   ├── emit-seed.ts
│   │   └── merge-extras.ts
│   ├── live/
│   │   └── live-to-normalized.ts
│   ├── compare/
│   │   └── schemas-equal.ts
│   └── build-from-definitions.ts         # facade
└── tests/
    ├── smoke.test.ts                     # keep or fold into package identity test
    ├── dsl/
    │   ├── define-collection.test.ts
    │   ├── define-field-types.test.ts
    │   ├── define-reference.test.ts
    │   ├── define-blocks.test.ts
    │   └── infer-entry.test.ts           # expectTypeOf / type-level
    ├── normalize/
    │   └── defaults-and-order.test.ts
    ├── validate/
    │   ├── slug-and-reserved.test.ts
    │   ├── indexed.test.ts
    │   ├── reference.test.ts
    │   └── blocks.test.ts
    ├── snapshot/
    │   ├── determinism.test.ts
    │   └── checksum.test.ts
    ├── seed/
    │   └── emit-and-extras.test.ts
    ├── live/
    │   └── live-to-normalized.test.ts    # fixtures from recorded REST JSON
    └── round-trip/
        ├── fixtures/site-schema.ts       # DSL mirroring examples/site collections (+ optional blocks later)
        └── examples-site.round-trip.test.ts  # gated / integration
```

Optional later (not required for M1 acceptance): `examples/site/schema/index.ts` consumer definitions — only if round-trip wants to drive site seed from kit-owned defs in-repo. Prefer test fixture first; wire site when emit is stable.

---

## 3. Normative shapes (finalize in M1)

### 3.1 Snapshot envelope

Align with research brief illustrative format + architecture §5.2:

```ts
{
  format: "emdash-schema-kit.snapshot",
  formatVersion: 1,
  checksum: "sha256:<hex>",
  collections: NormalizedCollection[],  // sorted by slug
  blockTypes: NormalizedBlockType[],    // sorted by slug
  relations: NormalizedRelation[],      // sorted by slug; seed-facing (D-04)
}
```

- **No taxonomies in snapshot from DSL** (D-05). Extras may add them to **seed only**.
- Slug is identity for collections, fields, block types, relations.
- Keys align with seed / OpenAPI bodies where possible (`labelSingular`, `supports`, `validation`, …).

### 3.2 Defaults to resolve in normalize (explicit in snapshot)

| Property | Default (match EmDash docs) |
|----------|-----------------------------|
| `field.required` | `false` |
| `field.unique` | `false` |
| `field.searchable` | `false` |
| `field.indexed` | `false` |
| `field.translatable` | `true` |
| `field.validation` / `options` / `widget` / `defaultValue` | `null` or omit consistently (pick one; document in serialize rules) |
| `collection.routable` | `true` |
| `collection.hidden` | `false` |
| `collection.editLocking` | `true` |
| `collection.admin.quickCreate` | `true` when `admin` present; if omitted entirely, normalize may omit `admin` |
| `supports` | `[]` if omitted (authors should set explicitly for starters) |
| Field `sortOrder` | index in declaration array (0-based); snapshot fields sorted by `sortOrder` then slug |
| Reference `validation.multiple` | `false` when using `targetCollection` |

**M0 constraint notes (docs/comments only, not M2 classification):**

- DSL **may express** `required` / `unique` / `translatable` (create-time values).
- Validator/docs must **not** claim REST can flip `required`/`unique` or `translatable→false` in place ([`m0-api-verification.md`](../m0-api-verification.md) §2).
- Optional `defaultValue` does not backfill existing rows ([same](../m0-api-verification.md) §3) — seed/create semantics only in M1 messaging.

### 3.3 DSL surface checklist (architecture §5.1)

**Collection:** slug, label, labelSingular, description, icon, supports (`drafts` \| `revisions` \| `preview` \| `no-scheduling` \| `search` \| `seo`; accept legacy `scheduling` as no-op with warning optional), routable, urlPattern, hidden, group, sortOrder, titleField, dateField, commentsEnabled, editLocking, admin.listColumns / quickCreate, fields[].

**Field:** slug, label, type (17), required, unique, defaultValue, validation, options, widget, searchable, indexed, translatable; order via array position.

**Reference:** `validation.targetCollection` + `multiple` **or** `validation.relation` (+ `relationSide` when required).

**Relation (seed):** slug, parent/child collections, labels, maxChildrenPerParent / maxParentsPerChild.

**Block type:** slug, label, description?, icon?, category?, currentVersion, versions[{ version, fields[] }]; blocks fields with `validation.allowedTypes` / minItems / maxItems. Do not author `retiredTypes` (server-managed).

**Out of DSL:** taxonomies, menus, redirects, widget areas, sections, bylines (extras / seed passthrough only — D-05/D-06).

---

## 4. Validator rules (EmDash parity)

Actionable `ValidationError`: `path` like `collections.posts.fields.title`, stable `code`, human `message`.

| Rule | Source | Reject when |
|------|--------|-------------|
| Slug pattern | Collections concept / seed | Not `/^[a-z][a-z0-9_]{0,62}$/` (≤63) |
| Reserved field slugs | Field types “Reserved field slugs” | `id`, `slug`, `status`, `author_id`, `primary_byline_id`, `created_at`, `updated_at`, `published_at`, `scheduled_at`, `deleted_at`, `version`, `live_revision_id`, `draft_revision_id`, `terms`, `bylines`, `byline` |
| Reserved collection names | Docs: EmDash rejects reserved route/entry names | Maintain `RESERVED_COLLECTION_SLUGS`; seed with known collisions (`media`, etc.) and extend if `emdash seed --validate` / createCollection returns a specific reserved list during M1 |
| Duplicate slugs | Seed validate behavior | Dup collection / field-within-collection / blockType / relation |
| Indexable types | Field properties | `indexed: true` outside `{string,url,number,integer,boolean,datetime,select,reference,slug}` |
| Bound reference + indexed | Field types reference | `indexed: true` when relation/`targetCollection` binds a relation (no column) |
| Reference XOR | Field types reference | Neither or both of `targetCollection` and `relation`; invalid `relationSide` |
| Reference target exists | Cross-def | `targetCollection` / relation ends must name defined collections |
| Relation ends | D-04 / seed relations | Unknown collection slug; duplicate relation slug |
| Blocks field limits | Field types blocks | `required`/`unique`/`searchable`/`indexed`/custom `widget`; `maxItems > 100`; `allowedTypes` unknown blockType; nested forbidden field types inside block versions |
| Block version shape | Seed blockTypes | Versions contiguous from 1; `currentVersion` must exist |
| `admin.listColumns` | Seed validate | Unknown field slug; >4 columns |
| `titleField` / `dateField` | Seed collections | Must reference existing field or allowed system date tokens for `dateField` |
| Supports enum | Seed / OpenAPI CreateCollectionBody | Unknown support token |

Do **not** deeply type-check every validation/options blob beyond what EmDash seed rejects structurally — but **do** reject known illegal combinations above so kit fails before apply.

---

## 5. Determinism rules

1. **Canonical serialize:** UTF-8 JSON; stable key order at every object level (recursive sort by key); arrays of entities ordered as below; no insignificant whitespace variance → prefer `JSON.stringify(value)` on already-sorted structure (no pretty-print in checksum path).
2. **Entity order in snapshot body:**
   - `collections`: ascending `slug`
   - `fields` within collection: ascending `sortOrder`, then `slug`
   - `blockTypes`: ascending `slug`; `versions` ascending `version`; fields inside version by declaration `sortOrder`/slug
   - `relations`: ascending `slug`
3. **supports / allowedTypes / listColumns:** preserve author order (semantically ordered); do not alpha-sort these arrays.
4. **Default resolution:** always write explicit booleans/nulls per §3.2 so omission vs default cannot drift.
5. **Checksum:**
   - Compute over canonical JSON of snapshot **body without** the `checksum` field (include `format` + `formatVersion` + collections/blockTypes/relations).
   - Algorithm: SHA-256, encoding `sha256:` + lowercase hex (Node `crypto.createHash("sha256")`).
6. **Declaration order independence:** shuffling `defineSchema({ collections: [...] })` order or field declaration order that only differs by array order must still yield identical checksum **after** normalize assigns `sortOrder` from **each collection’s field array order**.  
   - **Clarify:** field order **is** significant (becomes `sortOrder`). “Any declaration order” in acceptance means **collection/blockType/relation map order** and reordering sibling top-level arrays, not silently reordering fields inside a collection.  
   - Tests: same fields with different **collection array** order → identical snapshot; same fields with different **field array** order → different `sortOrder` → different checksum (expected).

---

## 6. TDD slice order (red → green vertical)

Each slice: write the **first failing tests** at the listed seam, then implement until green. Do not bulk-author the full suite first.

| # | Slice | Test seam | First failing tests (examples) |
|---|-------|-----------|--------------------------------|
| 1 | Slug + reserved constants | `validate/slug` | `Title` invalid; `slug` reserved field; valid `featured_image` |
| 2 | Collection + string field DSL → normalize defaults | `dsl` + `normalize` | `translatable` defaults true; `required` defaults false; field `sortOrder` 0..n |
| 3 | validate wired into facade | `validate` + `buildFromDefinitions` | reserved field fails with path+code; duplicate field slug |
| 4 | Remaining scalar/media/json/select/repeater types | `dsl` + `validate` | each `FieldType` accepted; illegal `indexed` on `portableText` fails |
| 5 | Reference + relation defs | `validate` + `seed-emit` | XOR rule; `targetCollection` must exist; relation emitted in seed |
| 6 | Block types + blocks field | `validate` | `maxItems: 101` fails; blocks+`required` fails; allowedTypes must exist; forbidden nested `reference` in block version |
| 7 | Snapshot determinism + checksum | `snapshot` | two schemas with collections swapped → byte-identical `serializeCanonical`; checksum stable; mutating label changes checksum |
| 8 | Seed emit + extras merge | `seed-emit` | structure collections match snapshot; `extras.taxonomies` / `menus` passthrough without entering snapshot |
| 9 | Entry inference | `dsl/infer` | `expectTypeOf<InferEntryData<typeof posts>>().toMatchTypeOf<{ title: string; … }>()`; optional fields `| undefined`; no `EmDashCollections` augment |
| 10 | live-adapter unit | `live` + `compare` | fixture REST JSON → equals normalize(defs); strips `id`/`createdAt` |
| 11 | Round-trip `examples/site` | integration | §7 |

Keep `smoke.test.ts` green throughout (or replace with package name assertion once real exports exist).

---

## 7. Round-trip test design (`examples/site`)

### 7.1 Goal

Generated seed applied to a **fresh** `examples/site` → live schema (REST) equals kit snapshot (architecture §9 M1).

### 7.2 Fixture strategy

1. Author `tests/round-trip/fixtures/site-schema.ts` with `defineSchema` mirroring **schema** parts of current `examples/site/seed/seed.json` (`posts`, `pages` fields/supports/urlPattern).
2. Move taxonomies/menus/widgetAreas/content into `SeedExtras` (or `seed/extras.json` under examples when wiring the site) — D-05/D-06.
3. `emitSeed(snapshot, extras)` must be applyable by EmDash (`version: "1"`, `$schema` optional).

### 7.3 Apply path

Prefer first-setup seed (EmDash applies seed once):

```bash
# from examples/site — conceptual sequence for the test harness
# 1) Write generated seed.json (structure ⊕ extras) to examples/site/seed/seed.json
# 2) RESET_DB=1 KEEP_RUNNING=1 bash scripts/setup-noninteractive.sh   # content=0 enough for schema
# 3) bash scripts/create-api-token.sh
# 4) GET /_emdash/api/schema/collections
#    GET /_emdash/api/schema/collections/{slug}/fields  (each)
#    GET /_emdash/api/schema/block-types                (if any)
```

Alternative if rewriting committed seed is undesirable mid-test: write seed to a temp path and `pnpm exec emdash seed <path> --database ./data.db` **only** on a DB that has not already consumed a different seed — document which path the implementer picks; first-setup rewrite is simplest for acceptance.

### 7.4 Fetch + equality

1. Build `LiveSchemaPayload` from REST (`openapi/schema.ts` `Collection`, `Field`, `BlockType`).
2. `liveSchemaToNormalized(live)`:
   - Drop `id`, `collectionId`, `createdAt`, `updatedAt`, `source`, fingerprints, `blockTypes` nested on fields, etc.
   - Map `hasSeo` / `supports` consistently with normalize (e.g. `seo` in supports ↔ hasSeo).
   - Include `commentsEnabled` only if live returns it; Collection GET in 1.6.0 OpenAPI may omit it — compare intersection of kit-known props; treat missing live optional as default.
3. `schemasEqual(liveNormalized, snapshotNormalized)` **or** compare canonical JSON of both without checksum.
4. Also assert `buildSnapshot(defs).checksum` matches recomputation.

### 7.5 Relations caveat

Public OpenAPI has **no** relation-definition list (D-04). Round-trip equality is **collections + fields + blockTypes**. Relations appear in seed emit; verify indirectly via reference field `validation` on live fields when present. Do not fail M1 for lack of `GET /schema/relations`.

### 7.6 Test gating

- Mark integration test with Vitest tag/project `round-trip` (or `describe.skipIf(!process.env.EMDASH_ROUND_TRIP)`).
- CI: optional job later (M5); M1 acceptance may run locally/CI with site boot like M0 OpenAPI check.
- Keep unit tests pure and always-on in `pnpm test` for core.

---

## 8. Out of scope / deferred (M2+)

| Item | Where |
|------|--------|
| Diff two snapshots → ops; classification table §5.4 | M2 |
| `schema-kit generate` / migration files / checksum immutability of migrations | M2 |
| REST apply, ledger, lock, drift | M3–M4 |
| Locale file reading (P-06) | CLI when needed; not core M1 |
| Taxonomies in DSL / migrate | Post-MVP / backlog (D-05) |
| Menus/redirects/widgets/sections migrations | D-06 |
| Block version activation + `migrateBlocks` | Later (D-08) |
| `EmDashCollections` augmentation | Explicitly not v1 (§5.1) |
| Op classification of required/unique/translatable flips | M2 (use M0 verification: REST-blocked) |
| Content backfills for optional defaultValue | M7 |

---

## 9. Implementer split recommendation

**Prefer 2 agents** (context ≤150k each), sequential handoff — not 1 mega-agent and not >2 without need.

| Agent | Owns | Slices | Handoff |
|-------|------|--------|---------|
| **A — Pure pipeline** | `src/dsl/**`, `normalize/**`, `validate/**`, `snapshot/**`, `compare/**`, `build-from-definitions.ts`, unit tests 1–9 | 1→9 | Green unit suite; exported API frozen; short `HANDOFF.md` note in PR/issue log listing snapshot key conventions |
| **B — Seed + live + round-trip** | `src/seed/**`, `src/live/**`, round-trip tests, optional `examples/site/seed/extras.json` split, Vitest integration wiring | 8 (if unfinished), 10→11 | Must not change checksum rules without Agent A; may extend `live-to-normalized` only |

**Single-agent fallback:** OK if one implementer sequences A then B; still follow slice order.

**File ownership rule:** no parallel edits to `serialize.ts` / `checksum.ts` / `normalize-schema.ts`. Agent B treats those as read-only after handoff.

**Coordinator:** do not start M2 until acceptance checklist below is green.

---

## 10. Acceptance checklist → plan mapping

| Acceptance ([architecture §9 M1](../architecture-and-plan.md) / [issue](../issues/M1-dsl-snapshot.md)) | Plan sections |
|--------------------------------------------------------------------------------------------------------|---------------|
| DSL expresses full v1 surface (§5.1) with entry-shape inference; no `EmDashCollections` augment | §1, §3.3, slice 9 |
| Validator rejects what EmDash would reject (slug, reserved, indexable, reference, blocks) with actionable messages | §4, slices 1–6 |
| Snapshot deterministic: same defs / any top-level declaration order → byte-identical JSON + checksum | §5, slice 7 |
| Generated seed on fresh `examples/site` → live schema equals snapshot | §7, slices 10–11 |
| Respect M0: locales deferred; flips not pretended REST-ok; optional defaultValue no backfill | §3.2, §8 |
| Seed extras passthrough (D-05/D-06) for site round-trip | §1 `SeedExtras`, §7.2, slice 8 |

---

## 11. M2 follow-ups discovered while planning

1. **§5.4 classification:** hard-code M0 results — `required`/`unique` any flip and `translatable→false` → `needs-data-migration` / REST-blocked; only `translatable false→true` is in-place safe among those axes.
2. **Optional `defaultValue` expand:** schema op alone does not fill rows → M2/M7 may emit optional backfill hint when generating createField with optional default.
3. **Required + `defaultValue`:** EmDash fills existing rows on createField — classifier/docs should not treat it like optional default.
4. **`liveSchemaToNormalized`:** reuse in M3 drift + M5 `check` — keep pure in core.
5. **`commentsEnabled` / titleField / dateField:** present on UpdateCollection / seed; CreateCollection OpenAPI body is thinner — migrate apply order may be create then update (M2/M4).
6. **No public relations GET:** drift/check compare collections/fields/blockTypes; seed-only relations stay generate/baseline concern.
7. **P-06 locale reading:** implement at CLI seam when seed `defaultLocale` validation against site config is desired; not required for M1 snapshot checksum.
8. **Field reorder vs collection reorder:** snapshot already stores `sortOrder`; M2 ops `reorderFields` / `reorderCollections` consume that.

---

## 12. Risks / open questions (resolved in-plan where locks allow)

| Item | Resolution |
|------|------------|
| Exact reserved **collection** slug list incomplete in docs | Start with empty/minimal set; extend from EmDash reject messages during slice 1/11; do not block planning |
| “Any declaration order” vs field order | §5 item 6: top-level entity order independent; field array order is identity for `sortOrder` |
| Whether to commit generated `examples/site/seed/seed.json` in M1 | Yes if site remains the golden bootstrap; keep human extras in `seed/extras.json` and regenerate structure in CI/test |
| Type inference library | Prefer conditional types + `expectTypeOf` from Vitest; avoid extra deps unless necessary |
| Checksum pretty-print | Never pretty-print for checksum; pretty optional only for human-written committed snapshot in later CLI |

**Non-goals reminder:** no commits/pushes from this plan; no M2 code; no decision reopen.
