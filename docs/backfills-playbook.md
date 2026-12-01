# Content backfills playbook

**Authority:** [`docs/decisions.md`](./decisions.md) (D-07, A-06, P-04, P-05, P-06), [`docs/plans/M7-plan.md`](./plans/M7-plan.md).  
**Audience:** humans and agents authoring or reviewing content migrations.

---

## When to use simple vs custom

| Kind | Use when | How |
|------|----------|-----|
| `copy` | Rename-as-copy / dual-write: value moves field→field | `--backfill-copy coll:from:to` or hints `backfills[]` |
| `set` | Fill a constant (e.g. required flip prep) | `--backfill-set coll:field=<json>` |
| `map` | Built-in string transform (`trim` / `lowercase` / `uppercase` / `string`) | hints `backfills[]` with `kind:"map"` |
| `custom` + `mapEntry` | Non-trivial per-entry patch; runner still owns locales/`_rev`/P-04/refs | Module relative to kit root exporting `mapEntry(entry, step)` |
| `custom` + `run` + `handlesEnumeration: true` | Advanced only — you own enumeration | Higher risk; still must honor P-04/P-05 |

Prefer automated `copy` / `set` / `map`. Reach for `mapEntry` only when a built-in cannot express the transform. Full `run()` is an escape hatch — document why in the PR.

---

## Rename recipe (A-06 expand → backfill → contract)

EmDash has no native field rename. Always:

1. **Expand** — `schema-kit generate --hints '{"fields":{"posts.old_title":"new_title"}}'`  
   Emits `createField` for `new_title` and a `deferredContract` note for later delete of `old_title`. Deploy dual-read app code.
2. **Backfill** — same tip snapshot (`fromSnapshot === toSnapshot`), copy values:  
   `schema-kit generate --backfill-copy posts:old_title:new_title --name copy_old_to_new`  
   Or author `backfills:[{ kind:"copy", fromField:"old_title", toField:"new_title", … }]` in hints.
3. **Contract** — remove `old_title` from definitions; generate with destructive confirmation / approved impact (P-03). `expandsFrom` should point at the expand migration.
4. **`migrate`** applies all three in order: expand ops → backfill ledger steps → contract delete.

Apply order **inside** a migration that also carries schema ops: **expand creates → backfills → dataPreconditions → remaining ops**.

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
- [ ] Do not rewrite applied migration checksums; append new migrations instead
- [ ] Report draft-preserved entries; leave them for editors

---

## Backlog pointer

After M7, scheduling can pick up (see [`docs/issues/backlog.md`](./issues/backlog.md)):

1. Large-site / in-process backfill executor (HTTP cursor loops are the MVP path)
2. Server-side idempotency keys (EmDash feature request; kit adopts when available)
