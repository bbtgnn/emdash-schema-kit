# Content backfills playbook

**Authority:** [`docs/decisions.md`](./decisions.md) (D-07, A-06, P-04, P-05, P-06).  
**Audience:** humans and agents authoring or reviewing content migrations.

---

## When to use simple vs custom

| Kind | Use when | How |
|------|----------|-----|
| `copy` | Rename-as-copy / dual-write: value moves field→field | `--backfill-copy coll:from:to` or hints `backfills[]` |
| `set` | Fill a constant (e.g. required flip prep) | `--backfill-set coll:field=<json>` |
| `map` | Built-in string transform (`trim` / `lowercase` / `uppercase` / `string`) | hints `backfills[]` with `kind:"map"` |
| `migrateBlocks` | After block version **activate**, bump stored blocks to the active version | `--backfill-migrate-blocks coll[:blockTypeSlug]` or hints `backfills[]` with `kind:"migrateBlocks"` |
| `custom` + `mapEntry` | Non-trivial per-entry patch; runner still owns locales/`_rev`/P-04/refs | Module relative to kit root exporting `mapEntry(entry, step)` |
| `custom` + `run` + `handlesEnumeration: true` | Advanced only — you own enumeration | Higher risk; still must honor P-04/P-05 |

Prefer automated `copy` / `set` / `map` / `migrateBlocks`. Reach for `mapEntry` only when a built-in cannot express the transform. Full `run()` is an escape hatch — document why in the PR.

---

## Rename recipe (A-06 expand → backfill → contract)

EmDash has no native field rename. Always:

1. **Expand** — `schema-kit generate --hints '{"fields":{"posts.old_title":"new_title"}}'`  
   Emits `createField` for `new_title` and a `deferredContract` note for later delete of `old_title`. Deploy dual-read app code.
2. **Backfill** — same tip snapshot (`fromSnapshot === toSnapshot`), copy values:  
   `schema-kit generate --backfill-copy posts:old_title:new_title --name copy_old_to_new`  
   Or author `backfills:[{ kind:"copy", fromField:"old_title", toField:"new_title", … }]` in hints.
3. **Contract** — remove `old_title` from definitions; generate with destructive confirmation / approved impact (P-03). `expandsFrom` should point at the expand migration.
4. **Apply** — in migration order: expand ops → backfill ledger steps → contract delete. On **local**, plain `migrate` applies all pending steps in one run. When expand, backfill-only, and contract are **all still pending** on the environment you ship in the same release train, orchestrate deploy around the kit’s phase split ([deploy sandwich](./getting-started.md#deploy-sandwich)): `migrate --phase pre` (expand + backfill), deploy app code that reads `new_title` only, then `migrate --phase post` (contract). Splitting across PRs (expand/backfill merged and applied earlier, contract later) is fine too — use the sandwich when multiple pending migrations would otherwise run in a single `migrate`.

Apply order **inside** a migration that also carries schema ops: **expand creates → activate → backfills → dataPreconditions → remaining ops**.

---

## Block versions (B1 / D-08)

**EmDash facts** ([Build pages with blocks](https://docs.emdashcms.com/guides/blocks/)):

- Compatible changes amend the **active** version (same version number).
- Breaking changes create an **inactive** version via schema `PUT` with `{ expectedFingerprint, fields, breaking: true }`.
- **Activate** is a separate `POST …/versions/{version}/activate` with `{ expectedFingerprint }` (current active fingerprint).
- Schema activate does **not** rewrite stored blocks. Content `PUT` with `migrateBlocks: true` does.
- Preserve each block `_key` while changing `_version` and version-specific fields.
- Old versions are **retained** for revisions/drafts — EmDash has **no hard-delete** for block types or versions. “Contract” means stop writing the old version (activation + migrate + dual renderer), not schema delete.

### Kit ops mapping

| DSL / EmDash step | Kit surface |
|-------------------|-------------|
| New inactive version (contiguous max+1) | `createBlockTypeVersion` (safe) |
| Flip `currentVersion` to an existing version | `activateBlockTypeVersion` (safe) |
| Compatible amend of active fields / meta | `compatibleUpdateBlockType` (PUT **without** `breaking`) |
| Content rewrite after activate | `BackfillStep.kind: "migrateBlocks"` + `updateContent({ migrateBlocks: true })` |

Generate **does not** auto-emit migrate backfills. Activate plans record `deferredMigrateBlocks` notes (checksummed soft guidance).

### Recipe (renderer → activate → migrate)

1. **Generate/migrate** — DSL adds version N, keep `currentVersion` at N−1 → `createBlockTypeVersion`.
2. **Deploy renderer** that handles `_version` N−1 and N.
3. **Generate/migrate** — bump `currentVersion` to N → `activateBlockTypeVersion`.
4. **Backfill migrate** — same or follow-up migration:  
   `schema-kit generate --backfill-migrate-blocks pages:hero`  
   or hints `backfills:[{ kind:"migrateBlocks", collection:"pages", blockTypeSlug:"hero", … }]`.

Apply order: **createBlockTypeVersion → activateBlockTypeVersion → migrateBlocks backfills → remaining**.

### Bare `migrateBlocks` vs `module` mapEntry

- **Bare flag** (`{_rev, migrateBlocks: true}`): use when EmDash can reshape/bump `_version` server-side for the stored shape (additive / auto-migratable changes). Kit always sends `_rev` (P-05).
- **`module` mapEntry + flag**: required when you rename/remove fields or otherwise need an explicit `data` patch. **Preserve `_key`** on every block; set `_version` + new fields in the patch. Runner still owns locales / `_rev` / P-04 / conflict retry.
- **Noop limitation:** kit client-side skip (`skippedNoop`) only runs when the step has `blockTypeSlug` **and** the apply context can resolve that type’s active version. A bare `migrateBlocks` step without `blockTypeSlug` always PUTs (`migrateBlocks: true`) even if content is already current — treat that as an intentional always-write, or pass `blockTypeSlug` for idempotent skips.

### Auth scopes

Schema write (create/activate) **plus** content edit, `content:read_drafts`, and publish (same as other backfills).

### Spike notes (B1 implementer)

- Activate `expectedFingerprint` = **current active** version fingerprint (same concurrency token as compatible updates).
- Whether `{_rev, migrateBlocks: true}` alone remaps renamed/removed fields is server-defined; prefer `mapEntry` whenever the shape change is not obviously additive. Confirm on a live site if unsure.

---

## P-04 / P-05 checklist

### P-04 — publish policy

- After a successful update: if the entry had a **pending editor draft** → leave it draft, **do not publish**, list in report (`backfill-report: draft-preserved …`).
- Otherwise → **publish** with the fresh `_rev` from the update response (or re-get).
- Never discard or overwrite an editor’s unfinished draft by force-publishing.

### P-05 — i18n / revisions / ids / references

- Always send `_rev` on update and publish (kit helpers enforce this).
- Iterate **every** locale from `resolveLocales` (manifest / astro config). Never invent locales; never default-locale-only lists.
- Mutate by **database id**, not slug alone.
- Reference field writes: **once per translation group** (`reference: true` on the step).
- On HTTP 409 stale rev: re-get and retry (up to 5). On `ENTRY_LOCKED`: backoff retry; **no `overrideLock` by default**.

---

## needs-data flips (expand → backfill → contract)

**Authority:** [`docs/m0-api-verification.md`](./m0-api-verification.md) §2 — EmDash **1.6.0 never unlocks** in-place `required` / `unique` / `translatable: true→false` via `PUT …/fields/{slug}` (even after backfill or on an empty collection). The kit must **not** apply those flips as REST `updateField`.

Enablement is a **rewrite** to the same expand→backfill→contract pattern as rename:

1. **Expand** — `createField` on a **replacement slug** with the desired constraint already set (create-time works on EmDash). Default staging slug is `${field}_v2`; override with hints `replacements: { "posts.title": "title_required" }` or `--replace-field posts:title:title_required`. Generate records `deferredContract` for the old slug.
2. **Backfill** — `copy` / `set` / `map` into the **replacement** (`toField` remapped). Preconditions run against the replacement (`fieldNonEmpty` / `fieldUnique` / `fieldsEqualAcrossLocales`).
3. **Contract** — later migration deletes the old slug (`expandsFrom` + P-03), after definitions drop it.

Apply order inside a migration that carries expand + backfill: **createField (expand) → backfills → dataPreconditions → remaining ops**. Apply **refuses** any leftover `class: "needs-data-migration"` ops (do not PUT).

| Desired flip | Backfill | Precondition (on replacement) |
|--------------|----------|-------------------------------|
| `required: true` | `set` / `copy` / `map` (or custom) filling the replacement | `fieldNonEmpty` |
| `unique: true` | custom or map ensuring uniqueness | `fieldUnique` |
| `translatable: false` | custom or copy reconciling locales | `fieldsEqualAcrossLocales` |

Generate stays **blocked** on bare needs-data plans. With covering `--backfill-*` / hints, generate **rewrites** (no `needs-data-migration` ops in the written migration).

---

## Reference writes (once per group)

Set `reference: true` on the step when writing `references.{toField}`. The runner tracks `translation_group` and skips subsequent locales/entries in the same group for that step.

---

## Auth scopes

Backfill tokens need:

- Content edit (update)
- `content:read_drafts` (draft `_rev` / compare)
- Publish (when auto-publishing non-draft-pending entries)
- Schema write remains separate for schema ops in the same migrate run

---

## Agent checklist

- [ ] Never omit `_rev` on update/publish
- [ ] Never list/mutate default-locale-only when multiple locales are configured
- [ ] Never publish over pending editor drafts (P-04)
- [ ] Fail closed on data precondition violations
- [ ] Prefer `mapEntry` custom over full `run()` enumeration
- [ ] For rename: expand → backfill-only copy → contract — three checksummed migrations
- [ ] For required/unique/translatable→false: same expand→backfill→contract via replacement slug — never in-place PUT
- [ ] For block breaking changes: create inactive version → deploy dual renderer → activate → `--backfill-migrate-blocks` (preserve `_key`; no hard-delete)
- [ ] Do not rewrite applied migration checksums; append new migrations instead
- [ ] Report draft-preserved entries; leave them for editors
- [ ] For large catalogs: prefer `--backfill-mode batched` + tune concurrency/page size; keep HTTP default otherwise

---

## Large-site / batched mode (B2)

**Default remains HTTP sequential** (M7 cursor loop). Use batched mode only when catalogs are large enough that a single backfill step is slow or fragile to interrupt.

| Mode | When | How |
|------|------|-----|
| `http` (default) | Small/medium catalogs, local/dev, CI smoke | No flags needed |
| `batched` | Large entry×locale counts; need higher throughput + mid-step resume | `--backfill-mode batched` or `SCHEMA_KIT_BACKFILL_MODE=batched` |

Tune (batched only):

| Flag / env | Default | Meaning |
|------------|---------|---------|
| `--backfill-concurrency` / `SCHEMA_KIT_BACKFILL_CONCURRENCY` | `8` | Max in-flight entry processors per page |
| `--backfill-page-size` / `SCHEMA_KIT_BACKFILL_PAGE_SIZE` | `100` | `listContent` page size (lower if memory or rate limits bite) |

**Semantics (unchanged vs M7):** every locale, DB ids, always `_rev`, P-04 draft-aware publish, reference writes once per translation group, conflict retry. All backfill kinds including `migrateBlocks` go through the same per-entry path.

**Checkpoints:** batched mode persists locale/cursor progress (+ counters + written groups) in plugin storage after each completed page under the migrate lease. An interrupted `migrate` resumes the unfinished page range instead of re-scanning from the first locale. Crash mid-page may re-PUT that page’s entries — simple kinds noop; keep custom `mapEntry` idempotent. Server-side idempotency keys (B3) further harden mid-page replay **once EmDash documents the header** on content/schema routes.

**Not a DB executor:** batched still uses documented content REST from the CLI process (A-01/A-03). It is “in-process” concurrency + checkpoints, not ORM access to `ec_*`.

---

## Idempotency keys (B3)

EmDash **1.6.0** documents `Idempotency-Key` only on transfer import/export — **not** on content update/publish or schema mutate routes. schema-kit ships a **flag-gated adapter seam** (default **OFF**):

| Flag / env | Effect |
|------------|--------|
| `idempotencyKeys: true` on apply options | Opt-in per run |
| `EMDASH_SCHEMA_KIT_IDEMPOTENCY=1` (or `true`) | Opt-in via env |

When enabled, apply/backfill generate stable keys (`skv1:{migrationId}:{stepIndex}:{op}:…`) and attach `Idempotency-Key` on update/publish/schema mutates. **Do not enable against 1.6.0 in production** — unknown-header rejection or silent no-op risk. See [`docs/feature-requests/emdash-idempotency-keys.md`](./feature-requests/emdash-idempotency-keys.md). Keys **complement** page checkpoints; they do not replace `_rev` (P-05) or B2 resume semantics.

---

## Deferred gaps

B2/B3 are shipped (batched mode + flag-gated idempotency seam). Remaining product gaps: [`docs/issues/backlog.md`](./issues/backlog.md).
