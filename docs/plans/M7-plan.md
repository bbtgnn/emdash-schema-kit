# M7 Plan — Content backfills

**Status:** Implemented (M7 done).  
**Issue:** [`docs/issues/M7-backfills.md`](../issues/M7-backfills.md)  
**Authority:** [`docs/decisions.md`](../decisions.md) (D-07, A-06, P-04, P-05, P-06), [`docs/architecture-and-plan.md`](../architecture-and-plan.md) §9 M7, [`research/emdash-content-model-integration.md`](../../research/emdash-content-model-integration.md) §6–§8, [`docs/m0-api-verification.md`](../m0-api-verification.md).  
**Depends on:** M6 (destructive gate; `needs-data` still refused).  
**Prior plans:** [`M6-plan.md`](./M6-plan.md) §10 M7 follow-ups; M2 `deferredContract` / rename expand; M4 apply engine.  
**Out of scope:** In-process / large-site executor (backlog); server-side idempotency keys (EmDash feature request); taxonomies/blocks/relations content migrate; npm publish.

Do **not** reopen locked decisions. P-04 publish policy and P-05 i18n/`_rev`/ids/reference semantics are normative. Simple copy/transform are automated; complex backfills are human/agent-authored under the playbook.

---

## 0. Module seams

| Module | Interface | Implementation | Depth |
|--------|-----------|----------------|-------|
| **core/backfill types** | `BackfillStep`, `DataPrecondition` on `MigrationBody`; included in checksum | Extend `ops/types.ts` + `buildMigration` | Deep contract |
| **content/get-update** | `getContent`, `updateContent`, `publishContent`, `compareContent`, `listTranslations` | OpenAPI thin helpers next to `list-content.ts` | Adapter |
| **backfill/transforms** | Built-in `copy` / `set` / `map` (simple) | Pure functions over entry `data` (+ optional `references`) | Deep |
| **backfill/runner** | `runBackfillStep(step, ctx) → BackfillReport` | Locales × cursor pages × DB ids × `_rev` × conflict retry × P-04 × reference once/group | Deep (TDD) |
| **backfill/precondition** | `assertDataPrecondition(pre, ctx) → ok \| fail` | Cursor scan; fail closed | Deep |
| **apply-engine** | Expand creates → backfills → preconditions → rest; **refuse** leftover needs-data ops | Ledger steps for backfills; no in-place PUT | Deep |
| **generate** | Emit backfills; rewrite backed needs-data flips to expand→backfill→contract | Extend `run-generate` + rewrite helper | Deep |
| **docs/playbook** | Agent/human guide for complex backfills | `docs/backfills-playbook.md` | Docs |
| **e2e** | Rename-as-copy on live `examples/site` (i18n + revisions) | Gated like M4/M6 e2e | Acceptance |

**Hard rules**

- Always send `_rev` on content update/publish (P-05). REST allows omit — kit must not.
- Iterate **every** configured locale (P-06 resolver); never default-locale-only lists.
- Use **database ids** for mutating calls.
- Reference field writes: **once per translation group** (track seen `translation_group`).
- P-04: if entry has pending editor draft → write into draft, **do not publish**, list in report; else update + publish.
- `needs-data-migration` ops are **never** applied via REST PUT; generate rewrites backed flips to expand→backfill→contract; apply refuses leftovers (`needs-data`, exit 1).
- No commit/push in this milestone pass.

---

## 1. Public surface

### Migration body extensions (checksummed)

```ts
type BackfillStep = {
  id: string;                         // stable within migration
  collection: string;
  /** Simple automated kinds. Complex work uses kind:"custom" + playbook. */
  kind: "copy" | "set" | "map" | "custom";
  /** Field ops (data.*). For copy/map. */
  fromField?: string;
  toField?: string;
  /** kind:"set" — constant JSON value written to toField */
  value?: unknown;
  /** kind:"map" — named built-in: "trim" | "lowercase" | "uppercase" | "string" */
  map?: "trim" | "lowercase" | "uppercase" | "string";
  /** When true, treat write as references:{ [toField]: ... } once per translation group */
  reference?: boolean;
  /** kind:"custom" — relative path to a JS/TS module exporting `run(ctx)` (agent/human) */
  module?: string;
};

type DataPrecondition = {
  id: string;
  collection: string;
  /** Assert every entry (all locales) satisfies predicate before needs-data schema ops. */
  assert: "fieldNonEmpty" | "fieldUnique" | "fieldsEqualAcrossLocales";
  field: string;
  /** Optional second field for equality / rename readiness */
  otherField?: string;
};

type MigrationBody = {
  // …existing…
  backfills?: BackfillStep[];
  dataPreconditions?: DataPrecondition[];
};
```

`buildMigration` accepts optional `backfills` / `dataPreconditions`. Empty arrays omitted from body.

### Apply order (per pending migration)

1. P-03 / destructive gate (unchanged) if destructive.
2. If any `needs-data-migration` ops → refuse `needs-data` (no in-place PUT; generate must have rewritten).
3. Apply expand creates (`createField` / `createCollection` / `createBlockType`).
4. Run `backfills[]` (ledger stepIndex = `1_000_000 + i`) with resume.
5. Run `dataPreconditions[]` (fail closed → migration `failed`).
6. Apply remaining `ops[]`.
7. Drift check vs tip snapshot.

`isNeedsDataBacked` (generate eligibility): every needs-data op has a backfill with `toField` targeting the field (or collection-level custom) **and** the paired precondition assert (§4).

### CLI

- `schema-kit migrate` — runs backfills automatically; no new required flags.
- Optional report: stdout lines for P-04 “draft-preserved” entries (`backfill-report:` prefix).
- Generate: when plan has needs-data or rename deferredContract path, allow emitting a **backfill migration** (same snapshot checksum from→to) and/or rewrite backed needs-data flips to expand create + remapped backfills/preconditions via flags:

| Flag / input | Purpose |
|--------------|---------|
| `--backfill-copy <coll>:<from>:<to>` | Attach/emit copy step (repeatable) |
| `--backfill-set <coll>:<field>=<json>` | Attach set step |
| Hints JSON may include `backfills` / `dataPreconditions` | Agent-authored complex + simple |

Rename path (acceptance):

1. Generate expand (`--hints`) → createField + deferredContract.  
2. Author/generate backfill migration: `copy old→new` (fromSnapshot===toSnapshot = post-expand).  
3. Generate contract delete → expandsFrom + deleteField.  
4. `migrate` applies all three; e2e verifies content.

---

## 2. File tree (new/changed)

```text
packages/core/src/
├── ops/types.ts                    # BackfillStep, DataPrecondition, MigrationBody fields
├── migration/build-migration.ts    # pass-through + checksum
└── index.ts                        # export new types

packages/cli/src/
├── content/
│   ├── list-content.ts             # existing
│   ├── get-content.ts              # NEW GET by id → data, _rev, status, draftPending, translationGroup, references
│   ├── update-content.ts           # NEW PUT with _rev (+ references)
│   ├── publish-content.ts          # NEW POST publish with _rev
│   ├── compare-content.ts          # NEW detect pending draft (P-04)
│   └── translations.ts             # NEW list translations / translation_group
├── backfill/
│   ├── transforms.ts               # copy/set/map pure
│   ├── runner.ts                   # locale×cursor×_rev×retry×P-04×refs
│   ├── precondition.ts             # data precondition scanner
│   ├── needs-data-backed.ts        # isNeedsDataBacked(migration)
│   └── types.ts                    # BackfillCtx, BackfillReport
├── apply/
│   ├── apply-engine.ts             # integrate backfills + needs-data allow
│   └── types.ts                    # optional runBackfill dep inject for tests
├── generate/
│   └── run-generate.ts             # unblock when backfills+preconditions supplied; emit backfill mig
└── …

docs/
├── plans/M7-plan.md                # this file
├── backfills-playbook.md           # NEW agent/human complex backfill guide
└── issues/M7-backfills.md          # status + log

packages/cli/tests/
├── backfill/
│   ├── transforms.test.ts
│   ├── runner.test.ts              # TDD: locales, pagination, _rev, retry, P-04, refs
│   ├── precondition.test.ts
│   └── needs-data-backed.test.ts
├── apply/
│   └── apply-engine.test.ts        # needs-data allow/refuse; backfill step order
└── e2e/
    └── rename-backfill.e2e.test.ts # gated live rename-as-copy
```

---

## 3. Runner semantics (normative)

### Enumeration

For each `locale` in `resolveLocales(root).locales` (fallback list never invented by kit):

1. `listContent({ collection, locale, status: "all", limit: 100, cursor })` until no `nextCursor`.
2. For each item with non-empty `id` (DB id), `getContent(collection, id)`.

### Per entry

1. Capture `_rev`. Detect pending draft via `compare` (or get payload fields): `draftPending = compare has draft side`.
2. Compute patch via transform (`data` and/or `references`).
3. If no-op patch → skip write (still count visited).
4. `updateContent` with `_rev` + patch. On HTTP 409 conflict (stale rev, not `ENTRY_LOCKED`): re-get, retry up to **N=5**. On `ENTRY_LOCKED`: retry with backoff up to N; do **not** `overrideLock` by default.
5. **P-04:** if `!draftPending` **and** entry was published (or publishable) → `publishContent` with fresh `_rev` from update response (or re-get). If `draftPending` → skip publish; append `{ collection, id, locale }` to `preservedDrafts`.
6. **Reference steps:** after resolving `translation_group` (from get or translations API), skip write if group already written in this step run.

### Report

```ts
type BackfillReport = {
  stepId: string;
  visited: number;
  updated: number;
  published: number;
  skippedNoop: number;
  preservedDrafts: { collection: string; id: string; locale?: string }[];
  conflictsRetried: number;
  errors: { id: string; message: string }[];
};
```

Any `errors.length` → fail the migration step.

### Custom modules

`kind: "custom"` loads `module` relative to kit root via dynamic `import()`. Export:

```ts
export async function run(ctx: CustomBackfillContext): Promise<void>
// ctx: { client content helpers, locales, collection, step, report hooks }
```

Playbook documents required invariants (P-04/P-05). Runner still wraps locale iteration unless module sets `step.handlesEnumeration: true` (optional escape hatch — default false; MVP may require custom modules to be per-entry `mapEntry` instead):

**MVP custom shape (preferred):**

```ts
export function mapEntry(entry: ContentEntry, step: BackfillStep): ContentPatch | null
```

Runner owns enumeration/`_rev`/P-04/refs. Full `run()` only for advanced playbook cases; document as higher risk.

---

## 4. needs-data-migration enablement

**Amendment (M0 §2):** EmDash 1.6.0 **never** unlocks in-place `required` / `unique` / `translatable: true→false` via PUT. “Enable needs-data” means **rewrite to expand→backfill→contract**, not applying `updateField` needs-data via REST.

| Op | Required backfill | Required precondition |
|----|-------------------|----------------------|
| `required: true` flip | `set`/`copy`/`map` filling **replacement** field (or custom) | `fieldNonEmpty` on replacement |
| `unique: true` flip | custom or map ensuring uniqueness | `fieldUnique` on replacement |
| `translatable: false` flip | custom or copy reconciling locales | `fieldsEqualAcrossLocales` on replacement |

`isNeedsDataBacked` is structural generate-time eligibility (`toField` coverage + assert pairing) — not a live content proof. Apply **refuses** any leftover `needs-data-migration` ops.

Generate:

- Keep blocking bare needs-data plans.
- If caller passes `--backfill-*` / hints that satisfy `isNeedsDataBacked`, **rewrite** each flip to: `createField` on replacement slug (default `${field}_v2`, or `replacements` / `--replace-field`) with constraints set → remap backfills/preconditions onto replacement → `deferredContract` for old slug. Written migration must **not** contain `class: "needs-data-migration"`.
- Apply order when expand + backfill share a migration: **createField → backfills → dataPreconditions → remaining ops**.

---

## 5. Content OpenAPI helpers

Use existing `SchemaKitClient` paths:

| Helper | Method | Path |
|--------|--------|------|
| list | GET | `/_emdash/api/content/{collection}` |
| get | GET | `/_emdash/api/content/{collection}/{id}` |
| update | PUT | `/_emdash/api/content/{collection}/{id}` |
| publish | POST | `/_emdash/api/content/{collection}/{id}/publish` |
| compare | GET | `/_emdash/api/content/{collection}/{id}/compare` |
| translations | GET | `/_emdash/api/content/{collection}/{id}/translations` |

Parse `{ success, data }` envelopes like `list-content.ts`. Extract `_rev`, `status`, `locale`, `translationGroup` / `translation_group`, `data`, `references`, draft indicators from compare.

---

## 6. E2E acceptance (`examples/site`)

Gated on `EMDASH_URL` + `EMDASH_TOKEN` (skip if absent).

1. Disposable collection with `supports: ["drafts","revisions"]`, fields `old_title` + seed content in **en** and **fr** (translationOf), one entry with a pending draft.
2. Expand: add `new_title` (via kit migrate).
3. Backfill migration: `copy old_title → new_title`.
4. Contract: delete `old_title` (P-03: empty impact after copy, or approved path as needed).
5. Assert: both locales have `new_title` values; draft-preserved entry listed and not force-published; revisions collection still healthy (get `_rev` works).

Also unit-cover runner with mocks (mandatory TDD; e2e is gated).

---

## 7. Docs / playbook

`docs/backfills-playbook.md` must cover:

- When to use automated `copy`/`set`/`map` vs custom `mapEntry`.
- Expand → backfill → contract rename recipe (A-06).
- P-04 / P-05 checklist.
- needs-data flips + precondition pairing.
- Reference writes once per group.
- Auth scopes: content edit + `content:read_drafts` + publish.
- Agent checklist: never omit `_rev`; never default-locale-only; never publish over pending drafts; fail closed on precondition.
- Pointer to backlog: large-site executor, idempotency keys.

---

## 8. Tests

| Layer | Scope |
|-------|--------|
| **Unit (TDD)** | transforms; runner locales/pagination/`_rev`/retry/P-04/refs; preconditions; needs-data-backed; apply-engine allow/refuse + backfill-before-ops |
| **Unit** | buildMigration checksum includes backfills; generate emit/unblock |
| **E2E (gated)** | rename-as-copy i18n+revisions on live site |
| **CI** | unit suite only without secrets |

---

## 9. Implementation order (TDD)

1. Core types + buildMigration + checksum tests.  
2. Content helpers (thin) + transforms.  
3. **Runner TDD** (red→green): enumeration, `_rev`, retry, P-04, reference de-dupe.  
4. Preconditions + needs-data-backed.  
5. Apply-engine integration.  
6. Generate flags / emit.  
7. Playbook docs.  
8. E2E rename-as-copy.  
9. Update issue acceptance checkboxes + backlog handoff note.

---

## 10. Risks

| Risk | Mitigation |
|------|------------|
| Compare/draft detection shape drift | Spike against OpenAPI + defensive parsers; unit fixtures from real envelopes |
| Partial backfill on crash | Ledger resume on backfill step indices; re-get before write |
| Publishing syncs non-translatable siblings | Document; rename copy fields are usually translatable |
| Custom module arbitrary code | Playbook + `mapEntry` preferred; document trust boundary |
| Large catalogs | Cursor pagination; backlog in-process executor |
| Double-apply non-idempotent custom | Prefer noop detection; backlog idempotency keys |
| needs-data false “backed” | Preconditions fail closed at apply |

---

## 11. Decisions locked for implementers

1. **Backfills + preconditions live on `MigrationBody`** and are checksummed.  
2. **Apply order:** expand `createField`s → backfills → preconditions → remaining schema ops.  
3. **Backfill ledger `stepIndex`:** `1_000_000 + i` (ops keep `0..n-1`).  
4. **P-04** exact: pending draft → update draft, no publish, report; else publish after update.  
5. **P-05** exact: all locales, DB ids, always `_rev`, refs once/group, conflict retry.  
6. **Simple kinds only** automated: `copy` / `set` / `map`; complex → `mapEntry` custom + playbook.  
7. **needs-data** — generate rewrites backed flips to expand→backfill→contract; apply **always refuses** leftover needs-data ops (no in-place PUT).  
8. **No overrideLock** by default.  
9. **No commit/push.**

---

## 12. Backlog handoff (post M7)

Already in [`docs/issues/backlog.md`](../issues/backlog.md):

1. Block version activation + `migrateBlocks`  
2. **Large-site / in-process backfill executor** (blocked on M7 HTTP runner)  
3. **Server-side idempotency keys** (EmDash feature request; kit adopts when available)

After M7 `done`, note in backlog that item 2–3 are unblocked for scheduling.
