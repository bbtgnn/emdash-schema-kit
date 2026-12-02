# M2 Plan — Diff & migration generation

**Status:** Ready for implementers (plan only; no code in this planning pass).  
**Issue:** [`docs/issues/M2-diff-generate.md`](../issues/M2-diff-generate.md)  
**Authority:** [`docs/decisions.md`](../decisions.md) (A-05, A-06, A-08, P-02, P-03, P-07, T-05), [`docs/architecture-and-plan.md`](../architecture-and-plan.md) §5.3–§5.4, §6 (`generate` / `check --local`), §9 M2.  
**Verification facts:** [`docs/m0-api-verification.md`](../m0-api-verification.md) (REST-blocked flips; optional `defaultValue` no backfill).  
**Prior plan:** [`docs/plans/M1-plan.md`](./M1-plan.md) (+ M1 issue log follow-ups).  
**EmDash docs:** MCP `user-emdash-docs` — schema evolution / field change rules (confirm string↔text↔slug; no native rename).

Do **not** reopen locked decisions. Do **not** implement M3 ledger/lock or M4 remote `migrate`. Core stays pure (no `fs`/`fetch`); CLI owns filesystem + prompts.

---

## 0. Module seams

Use deep-module vocabulary: small **Interface**, large **Implementation**, test through the same **Seam**.

| Module | Package | Interface (callers learn) | Implementation | Depth / locality |
|--------|---------|---------------------------|----------------|------------------|
| **diff** | core | `diffSnapshots(from, to) → DiffResult` | Entity/field pairing by slug; emit raw change events | Locality for “what changed” |
| **classify** | core | `classifyChange(change) → ClassifiedOp` / table-driven rules | §5.4 + M0 flip rules; rename **candidate** detection (not native rename) | Deep: all classification behind one result type |
| **ops** | core | Op types + `orderOps(ops) → Op[]` | Stable apply order (collections before fields; creates before updates before deletes; …) | Ordering lives here only |
| **migration** | core | `buildMigration(input) → MigrationDocument`; `checksumMigration(body) → string`; `applyOpsToSnapshot(snapshot, ops) → SnapshotDocument` | Envelope, checksum, pure replay | Determinism + immutability helpers |
| **rename-hints** | core | `resolveRenameCandidates(diff, hints) → { expandOps, deferredContract[], unresolved[] }` | Match delete+add pairs via hints; never emit native rename (A-06) | Expand-now / contract-later contract |
| **generate** | cli | `runGenerate(ctx) → GenerateResult` | Load defs → snapshot → diff → confirm → write migration/snapshot/seed | Side effects at CLI seam |
| **check-local** | cli | `runCheckLocal(ctx) → CheckLocalResult` | Replay empty→all migrations; compare snapshot + seed | Proves chain integrity |
| **fs-adapter** | cli | `SchemaKitPaths` + read/write helpers | Paths for `schema/`, `seed/`, config | One filesystem **Adapter** |

**Facade (core, happy path for tests):**

```ts
planMigration(from: SnapshotDocument, to: SnapshotDocument, options?: {
  hints?: RenameHints;
  // classification only — confirmation/impact are CLI concerns
}): {
  ops: ClassifiedOp[];
  unsupported: UnsupportedChange[];
  renameCandidates: RenameCandidate[];
  needsDataMigration: ClassifiedOp[]; // detectable; blocked for apply until M7
  destructive: ClassifiedOp[];
}
```

Internally: diff → classify → rename resolution (if hints) → order.

**Depth check:** deleting `classify` would force CLI + tests to re-encode §5.4 → keep it. Do not put prompts or `fs` in core.

**Seam discipline:** CLI may call core facades; tests for classification are **table-driven at the classify/planMigration seam**, not against private matchers.

---

## 1. Public API surface

### 1.1 Core exports (`packages/core/src/index.ts`)

| Symbol | Role |
|--------|------|
| `diffSnapshots(from, to)` | Structural diff of two snapshots (normalized bodies) |
| `planMigration(from, to, options?)` | Diff + classify + order (+ optional hints) |
| `buildMigration(input)` | Build `MigrationDocument` with checksum |
| `serializeCanonical(value)` (IsoNormalize) | Canonical JSON for migrations/snapshots |
| `checksumMigrationBody(bodyWithoutChecksum)` | `sha256:` + hex |
| `applyOpsToSnapshot(snapshot, ops)` | Pure replay of **safe** schema ops onto a snapshot (for `check --local`) |
| `emptySnapshot()` | Empty `SnapshotDocument` (no collections/blockTypes/relations) for replay start |
| Op / classification types | See §3 |

**Explicit non-exports (M2):** HTTP apply, impact counting against live content, ledger, lock, remote `check --env`.

### 1.2 CLI commands (`packages/cli`)

| Command | Behaviour |
|---------|-----------|
| `schema-kit generate [--name <slug>] [--hints <json|path>] [--yes-destructive] [--approved-impact <json|path>] [--force]` | Local: defs → new snapshot → diff vs committed snapshot → write migration + update snapshot + regenerate seed; no-op if equal |
| `schema-kit check --local` | Replay all migrations from empty → equals committed snapshot; seed equals `emitSeed(snapshot, extras)`; fail on checksum mismatch of any migration file vs recomputed |

Keep `--help` / `--version`. Stub message for `plan` / `migrate` / `check --env` may remain “not yet implemented” (M4+).

### 1.3 Config / paths (CLI)

Minimal M2 config (file optional; defaults relative to cwd / `--root`):

```ts
// schema-kit.config.ts (optional for M2; implementer may use flags + conventions)
{
  schemaDir: "schema",          // index.ts + snapshot.json + migrations/
  seedDir: "seed",              // seed.json + extras.json
  definitionsExport: "schema/index.ts", // default import path for defs
}
```

M2 may load definitions via dynamic `import()` of a TS entry that exports `schema` / `default` as `SchemaDefinitions` **or** accept a prebuilt snapshot path for unit tests. Prefer: consumer exports `defineSchema(...)` result as default from `schema/index.ts`. If TS load is heavy, tests can call core APIs directly; CLI integration tests may write temp dirs with JSON snapshots + a tiny loader shim.

**Pragmatic M2 loader:** support (1) JSON snapshot path for tests; (2) import of definitions module when present. Document in CLI help.

---

## 2. Concrete file tree

```text
packages/core/src/
├── diff/
│   ├── diff-snapshots.ts
│   └── types.ts                 # DiffChange events
├── classify/
│   ├── classify.ts              # table of rules
│   ├── rename-candidates.ts
│   └── messages.ts              # guidance strings for unsupported / needs-data
├── ops/
│   ├── types.ts                 # SchemaOp union + classification enum
│   └── order-ops.ts
├── migration/
│   ├── build-migration.ts
│   ├── apply-ops.ts             # pure replay
│   ├── empty-snapshot.ts
│   ├── serialize.ts             # reuse snapshot serialize helpers
│   └── checksum.ts              # thin wrapper or shared
└── plan-migration.ts            # facade

packages/core/tests/
├── classify/
│   └── classification-table.test.ts   # §5.4 table-driven (acceptance)
├── diff/
│   └── diff-snapshots.test.ts
├── migration/
│   ├── build-and-checksum.test.ts
│   ├── apply-ops-replay.test.ts
│   └── rename-expand.test.ts
└── plan/
    └── plan-migration.test.ts

packages/cli/src/
├── bin.ts                       # route generate / check --local
├── generate/
│   ├── run-generate.ts
│   ├── confirm-destructive.ts   # prompt or --yes-destructive + impact record
│   └── hints.ts                 # parse --hints
├── check/
│   └── run-check-local.ts
├── fs/
│   ├── paths.ts
│   ├── read-write.ts            # snapshot, migrations, seed, extras
│   └── load-definitions.ts
└── client.ts                    # unchanged OpenAPI stub for later

packages/cli/tests/
├── generate/
│   ├── generate-noop.test.ts
│   ├── generate-writes-migration.test.ts
│   ├── generate-destructive.test.ts
│   └── generate-rename-hints.test.ts
└── check/
    └── check-local.test.ts
```

---

## 3. Normative shapes

### 3.1 Migration document (§5.3)

```ts
{
  format: "emdash-schema-kit.migration",
  formatVersion: 1,
  id: string,                    // `${timestamp}_${name}` e.g. 20261201120000_add_specs
  checksum: string,              // sha256:… over body without checksum
  fromSnapshot: string,          // checksum of previous snapshot
  toSnapshot: string,            // checksum of new snapshot
  destructive: boolean,          // true if any op class === "destructive"
  approval?: {
    confirmedAt: string;         // ISO
    confirmedBy: string;         // "cli-user" | env / flag
    impact: Array<{              // approved impact per destructive op
      opIndex: number;
      op: "deleteField" | "deleteCollection";
      target: { collection: string; field?: string };
      maxNonEmptyValues: number; // developer-asserted upper bound at generate time
    }>;
  },
  ops: MigrationOp[],            // ordered; each carries class
  deferredContract?: DeferredContractNote[], // rename expand → later contract (documented)
}
```

**Checksum:** same canonical JSON rules as M1 snapshot (recursive key sort, no pretty-print); hash body **without** `checksum` field.

**Immutability:** once written, files must not be edited; `check --local` recomputes checksum and fails on mismatch (P-07 prep; full ledger check is M4).

### 3.2 Op catalog & classification (lock §5.4 + M0)

| Class | Ops / changes | Generate behaviour | Apply (later) |
|-------|---------------|--------------------|---------------|
| **safe** | `createCollection`, `createField`, `createBlockType`, `compatibleUpdateBlockType`, `updateCollection` (non-identity), `updateField` (label, description, validation, options, widget, searchable, indexed, defaultValue), `retypeField` only for `{string,text,slug}`↔each other, `reorderCollections`, `reorderFields`, `createRelation` (seed-only; no REST in M4) | Emit | Auto |
| **destructive** | `deleteField`, `deleteCollection` | Require confirmation + `approval.impact` | Gated P-02/P-03 (M6) |
| **needs-data-migration** | `required` any flip; `unique` any flip; `translatable: true→false` | **Detect and include in plan as blocked ops** OR fail generate with guidance — **normative for M2:** fail `generate` with actionable guidance listing the flips; still unit-test classifier returns `needs-data-migration`. Do **not** emit REST updateField for these. `translatable: false→true` is **safe** `updateField`. | Blocked until M7 |
| **unsupported** | native rename; retype outside string/text/slug; reference target change; relation edits/deletes; block version activation / breaking block changes | `generate` **fails** with expand/contract playbook guidance | — |

**A-06:** kit **never** emits a native rename op.

**Rename candidates:** same-collection (or same parent) deleteField + createField (or deleteCollection + createCollection) in one diff → `RenameCandidate`. Resolution:

1. Interactive prompt **or** `--hints` JSON: `{ "fields": { "posts.old": "posts.new" }, "collections": { "old": "new" } }`
2. On accept: emit **expand** only (`createField` / `createCollection` keeping old until contract); attach `deferredContract` notes documenting later delete of old slug after backfill (M7).
3. Without hints/confirmation: fail generate listing candidates (do not guess).

**Compatible block update:** additive optional fields / label / non-breaking validation on **current** version → `compatibleUpdateBlockType`. Breaking (remove field, retype, add required, narrow validation, version activation) → **unsupported** with guidance (D-08).

**Relations:** snapshot includes seed relations (D-04). `createRelation` may appear as safe **seed-only** op (affects seed emit + snapshot replay). Relation edit/delete → unsupported. Replay must update snapshot `relations[]`; REST apply ignores them in M4.

**Optional defaultValue on createField:** classifier may attach `hints.optionalDefaultNeedsBackfill: true` when `required:false` && `defaultValue != null` (M0); do not block generate.

### 3.3 Op ordering (deterministic)

1. `createCollection` (by slug)
2. `createRelation` (after both ends exist; by slug)
3. `createBlockType` (by slug)
4. `createField` (by collection slug, then field sortOrder/slug)
5. `compatibleUpdateBlockType` / `updateCollection` / `updateField` / `retypeField` / `reorder*`
6. `deleteField` (by collection, then slug)
7. `deleteCollection` (by slug)

Creates before deletes so expand-before-contract holds within one migration when both appear (rename expand keeps delete in `deferredContract`, not in same migration’s destructive deletes of the “old” field).

### 3.4 Diff identity

- Collection / field / blockType / relation identity = **slug** (and field scoped by collection slug; block version by `version` number).
- Field reorder: `sortOrder` changes → `reorderFields` (safe), not delete+create.
- Collection `sortOrder` changes → `reorderCollections`.
- Ignoring envelope `checksum` / `format` when comparing bodies for equality short-circuit.

---

## 4. `generate` behaviour (CLI)

1. Resolve paths; load previous `schema/snapshot.json` (if missing → treat as empty snapshot; first migration may baseline full schema).
2. Load definitions → `buildFromDefinitions` → `toSnapshot` (+ seed from extras).
3. If `schemasEqual(from.normalized, to.normalized)` (or checksum equal): print “No changes.” exit 0; write nothing.
4. `planMigration(from, to, { hints })`.
5. If `unsupported.length` or unresolved rename candidates or `needs-data-migration` flips: exit non-zero with guidance (print paths + suggested expand/contract / M7). **Exception:** rename candidates resolved via hints/prompt proceed.
6. If any destructive ops: require interactive confirmation **or** `--yes-destructive` plus `--approved-impact` matching each delete target with `maxNonEmptyValues`. Record `approval` on migration.
7. `buildMigration({ id, from, to, ops, approval })`.
8. Write `schema/migrations/<id>/migration.json` (canonical or pretty for humans — **checksum path must use canonical**; pretty-write OK if checksum computed on canonical body).
9. Write updated `schema/snapshot.json`.
10. Write `seed/seed.json` = `emitSeed(toSnapshot, extras)`.
11. Idempotent re-run: no new migration.

**Migration id:** UTC `YYYYMMDDHHmmss` + `_` + `--name` (default `schema_change`). If folder exists, append numeric suffix or fail clearly.

**Destructive impact at generate time:** developer supplies asserted max counts (M2 does not call live content API — that is `plan`/`migrate` in M4/M6). Store what they confirmed.

---

## 5. `check --local` behaviour (CLI)

1. Load committed snapshot + all `schema/migrations/*/migration.json` sorted by `id`.
2. For each migration: recompute checksum; fail if mismatch.
3. `let current = emptySnapshot()`; for each migration in order: `current = applyOpsToSnapshot(current, migration.ops)` (only ops that mutate snapshot; skip/ignore seed-only metadata).
4. Assert `current.checksum === committedSnapshot.checksum` (or schemasEqual bodies).
5. Optionally verify `fromSnapshot`/`toSnapshot` chain links (migration[i].toSnapshot === migration[i+1].fromSnapshot; last.to === committed checksum; first.from === empty checksum).
6. Load extras; `emitSeed(committed, extras)` equals committed `seed/seed.json` (canonical compare).
7. Exit 0 / non-zero with clear errors.

**applyOpsToSnapshot:** must understand every **emitted** op class that generate can write (`safe` + `destructive`). It must **not** apply `needs-data-migration` / unsupported (those are never written). Replay is structural JSON transform, not HTTP.

---

## 6. TDD slice order (red → green)

| # | Slice | Seam | First failing tests |
|---|-------|------|---------------------|
| 1 | Diff equal / createCollection / deleteCollection | `diffSnapshots` | empty→one collection; one→empty; equal → [] |
| 2 | Diff fields + reorder | `diffSnapshots` | createField; deleteField; sortOrder change → reorder event |
| 3 | Classification table §5.4 | `classify` / `planMigration` | One row per catalog line: safe updateField label; destructive delete; needs-data required flip; unsupported retype image→string; safe string→text; safe translatable false→true; needs-data translatable true→false |
| 4 | Op ordering | `orderOps` | createCollection before createField; createField before deleteField |
| 5 | Migration build + checksum | `buildMigration` | Stable checksum; mutating op changes checksum |
| 6 | applyOps replay | `applyOpsToSnapshot` | create+update+delete round-trip to expected snapshot |
| 7 | Rename expand via hints | `resolveRenameCandidates` + plan | delete a + create b + hint → create only + deferredContract; no hint → unresolved |
| 8 | planMigration facade | `planMigration` | unsupported fails aggregation; mixed safe+destructive |
| 9 | CLI generate no-op + write | `runGenerate` (temp dir) | equal snapshots no files; add field writes migration+snapshot+seed; second run no-op |
| 10 | CLI destructive gate | `runGenerate` | without confirm → fail; with yes+impact → approval on disk |
| 11 | CLI rename hints | `runGenerate` | `--hints` expand |
| 12 | CLI `check --local` | `runCheckLocal` | green chain; tampered migration checksum fails; seed drift fails |

Keep existing M1 tests green. Use Vitest; table-driven `it.each` for slice 3.

---

## 7. Implementer split (≤150k context)

**Prefer 2 agents**, sequential handoff.

| Agent | Owns | Slices | Handoff |
|-------|------|--------|---------|
| **A — Core diff/classify/migration** | `packages/core` diff/classify/ops/migration + unit tests 1–8 | 1→8 | Green core suite; exported API frozen; note op JSON shape in issue log |
| **B — CLI generate + check --local** | `packages/cli` generate/check/fs + tests 9–12 | 9→12 | Treat core API as read-only; may add thin exports only if A missed a needed symbol (record in log) |

**File ownership:** A owns core; B owns cli. No parallel edits to `classify.ts` / `apply-ops.ts`.

**Single-agent fallback:** sequence A then B.

---

## 8. Acceptance checklist → plan mapping

| Acceptance ([§9 M2](../architecture-and-plan.md) / issue) | Plan |
|-----------------------------------------------------------|------|
| Diff → ordered ops with correct §5.4 classification (table-driven) | §3.2, §3.3, slices 1–4 |
| `generate` writes immutable migration + checksum, updates snapshot, regenerates seed; no-op if unchanged | §3.1, §4, slices 5, 9 |
| Unsupported fail with guidance; rename → expand (+ later contract) via prompt/`--hints` | §3.2 rename, slices 7, 11 |
| Destructive → generate-time confirmation + approved impact record | §4 step 6, slice 10 |
| `check --local` replay empty→committed snapshot | §5, slice 12 |

---

## 9. Out of scope / deferred

| Item | Where |
|------|--------|
| Live impact counts / remote plan | M4 / M6 |
| REST apply, ledger, lock | M3–M4 |
| GitHub Environment gate | M6 |
| Content backfills for expands / needs-data-migration | M7 |
| Block version activation + migrateBlocks | Backlog (D-08) |
| Committing regenerated `examples/site/seed/seed.json` via generate | Optional follow-up; CLI works on temp or example paths |
| P-06 locale file reading | Only if seed `defaultLocale` check desired; not required for M2 acceptance |

---

## 10. M3/M4 follow-ups to record when closing

1. `applyOpsToSnapshot` vs REST apply engine: keep pure replay in core; M4 HTTP engine maps the same op types to OpenAPI calls with GET-before-write.
2. Migration `approval.impact` consumed by P-03 live count checks (M6).
3. `deferredContract` notes → M7 backfill + contract migration generator.
4. Seed-only `createRelation` ops: M4 apply skips REST; drift compare still collections/fields/blockTypes only.
5. First empty→full generate creates baseline migration; M4 baseline ledger marks seed-bootstrapped envs without re-apply.

---

## 11. Risks / in-plan resolutions

| Item | Resolution |
|------|------------|
| Architecture §5.4 lists all translatable flips as needs-data-migration | **Override with M0:** only `true→false` is needs-data; `false→true` is safe (do not reopen decisions.md; architecture note already allowed M0 adjustment) |
| Whether needs-data flips are written into migration files | **No** — detect + fail generate; classifier tests still assert class |
| Interactive prompts in CI | `--yes-destructive` + `--approved-impact` + `--hints` for non-interactive |
| Pretty vs canonical migration files | Checksum always canonical; on-disk may be pretty-printed if loaders re-canonicalize before hash |
| TS definitions load in Vitest | Prefer testing CLI against JSON fixtures + core; one optional integration import test if cheap |

**Non-goals:** no commits/pushes; no decision reopen; no M3/M4 code.
