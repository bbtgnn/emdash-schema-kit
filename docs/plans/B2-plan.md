# B2 Plan — Large-site / in-process backfill executor

**Status:** Implemented (B2 done).  
**Issue:** [`docs/issues/B2-large-site-backfill.md`](../issues/B2-large-site-backfill.md)  
**Authority:** [`docs/decisions.md`](../decisions.md) (P-04, P-05, A-01, A-03, A-04), [`docs/plans/M7-plan.md`](./M7-plan.md) §3 runner semantics, [`docs/plans/B1-plan.md`](./B1-plan.md) §12 (treat `migrateBlocks` like any other kind).  
**Depends on:** M7 HTTP runner; B1 `migrateBlocks` kind (must be supported).  
**Out of scope:** Direct ORM/SQL on `ec_*` (A-01); undocumented EmDash internals (A-03); server-side idempotency keys (B3); npm publish; changing P-04/P-05.

Do **not** reopen locked decisions. HTTP remains the **default** executor. “In-process” means a CLI-process batched/concurrent HTTP executor with mid-step checkpoints — **not** in-process DB mutation.

---

## 0. Module seams

| Module | Interface | Implementation | Depth |
|--------|-----------|----------------|-------|
| **backfill/executor** | `BackfillExecutor.run(step, ctx) → BackfillReport` | Pluggable; factory selects mode | Deep contract |
| **http executor** | Same semantics as today’s `runBackfillStep` | Sequential locale×cursor; default | Deep (preserve) |
| **batched executor** | Concurrent entry workers + page size | Same `processEntry` path; pool | Deep (TDD) |
| **entry processor** | Shared per-entry P-04/P-05/`migrateBlocks` | Extract from `runner.ts` | Deep |
| **checkpoint store** | `load` / `save` / `clear` mid-step progress | Plugin storage + memory (tests) | Adapter |
| **plugin ledger** | Persist checkpoints under fence | New storage collection + routes | Adapter |
| **apply-engine** | Wire executor + checkpoint + options | Deps injection; CLI flags/env | Integration |
| **docs/playbook** | When to use large-site mode | Section + backlog pointer update | Docs |

**Hard rules**

- P-04 / P-05 unchanged: draft-aware publish; all locales; DB ids; always `_rev`; refs once per translation group; conflict retry; no `overrideLock` by default.
- Support **all** `BackfillStep` kinds (`copy` \| `set` \| `map` \| `custom` \| `migrateBlocks`).
- A-01/A-03: no direct table access; batched mode still uses documented content REST via `BackfillContentClient`.
- Default executor = HTTP sequential (M7 behavior). Large-site mode is opt-in.
- Mid-step checkpoints must survive process interrupt; resume must not skip unfinished work or violate ref-once-per-group.
- No commit/push in this pass.

---

## 1. Public surface

### 1.1 Executor

```ts
type BackfillExecutorMode = "http" | "batched";

type BackfillExecutorOptions = {
  mode?: BackfillExecutorMode;       // default "http"
  /** Max concurrent entry processors (batched only). Default 8. Min 1. */
  concurrency?: number;
  /** listContent page size. Default 100 (M7). Batched may use smaller for memory. */
  pageSize?: number;
  /**
   * Persist progress after each completed page (batched).
   * Required for interrupt-safe resume when mode === "batched".
   */
  checkpoints?: BackfillCheckpointStore;
};

type BackfillExecutor = {
  readonly mode: BackfillExecutorMode;
  run(step: BackfillStep, ctx: BackfillCtx): Promise<BackfillReport>;
};

function createBackfillExecutor(options?: BackfillExecutorOptions): BackfillExecutor;
```

`runBackfillStep(step, ctx)` remains the stable facade and delegates to `createBackfillExecutor({ mode: "http" })` (or reads `ctx.executor` if injected). Apply-engine selects via options.

### 1.2 Checkpoint

```ts
type BackfillCheckpoint = {
  migrationId: string;
  stepIndex: number;
  stepId: string;
  /** Locale currently in progress (or next to start). */
  locale: string;
  /** Cursor for the *next* listContent page; omit/undefined = start of locale. */
  cursor?: string;
  /** Locales fully completed (in resolveLocales order). */
  completedLocales: string[];
  /** Translation groups already written for reference steps. */
  writtenGroups: string[];
  /** Partial counters merged into final report. */
  counters: Pick<
    BackfillReport,
    "visited" | "updated" | "published" | "skippedNoop" | "conflictsRetried"
  >;
  preservedDrafts: BackfillReport["preservedDrafts"];
  updatedAt: string;
};

type BackfillCheckpointStore = {
  load(migrationId: string, stepIndex: number): Promise<BackfillCheckpoint | null>;
  save(checkpoint: BackfillCheckpoint): Promise<void>;
  clear(migrationId: string, stepIndex: number): Promise<void>;
};
```

`BackfillCtx` gains optional:

```ts
executor?: BackfillExecutor;
checkpointStore?: BackfillCheckpointStore;
/** When set, checkpoint keys use this pair (apply-engine supplies). */
checkpointKey?: { migrationId: string; stepIndex: number };
pageSize?: number;
concurrency?: number;
```

### 1.3 Plugin routes (A-04 storage)

New storage collection `backfill_checkpoints` (indexes: `migrationId`, `stepIndex`).

| Route | Body | Result |
|-------|------|--------|
| `ledger/put-backfill-checkpoint` | `{ fenceToken, checkpoint }` | `{ ok, checkpoint }` |
| `ledger/get-backfill-checkpoint` | `{ migrationId, stepIndex }` | `{ ok, checkpoint \| null }` |
| `ledger/clear-backfill-checkpoint` | `{ fenceToken, migrationId, stepIndex }` | `{ ok, cleared: boolean }` |

Put/clear require active fence (same as `recordStep`). Get is read-only (no fence) so diagnose is possible; apply still holds the lock while running.

CLI `PluginClient` gains matching methods. Factory `createPluginBackfillCheckpointStore(plugin, fenceToken)`.

### 1.4 CLI / env

| Flag / env | Purpose |
|------------|---------|
| `--backfill-mode http\|batched` / `SCHEMA_KIT_BACKFILL_MODE` | Executor selection (default `http`) |
| `--backfill-concurrency <n>` / `SCHEMA_KIT_BACKFILL_CONCURRENCY` | Batched worker pool (default `8`) |
| `--backfill-page-size <n>` / `SCHEMA_KIT_BACKFILL_PAGE_SIZE` | list page size (default `100`) |

Invalid mode → usage error exit 1.

---

## 2. File tree (new/changed)

```text
packages/cli/src/backfill/
├── types.ts                 # + executor / checkpoint / ctx fields
├── runner.ts                # extract processEntry; facade → executor
├── process-entry.ts         # NEW shared per-entry (all kinds)
├── executors/
│   ├── http.ts              # NEW sequential M7 loop
│   ├── batched.ts           # NEW concurrency + checkpoints
│   └── create.ts            # NEW factory
├── checkpoint.ts            # NEW MemoryCheckpointStore + types re-export
└── …

packages/cli/src/plugin/plugin-client.ts   # checkpoint routes
packages/cli/src/apply/apply-engine.ts     # wire executor + store
packages/cli/src/apply/types.ts            # ApplyEngineOptions + deps
packages/cli/src/migrate/run-migrate.ts    # pass flags
packages/cli/src/bin.ts                    # flags + help

packages/plugin/
├── emdash-plugin.jsonc                    # storage.backfill_checkpoints
├── src/types.ts                           # BackfillCheckpointRecord
├── src/ledger.ts                          # get/put/clear checkpoint
├── src/plugin.ts                          # routes
└── tests/ledger.test.ts                   # checkpoint cases

docs/
├── plans/B2-plan.md                       # this file
├── backfills-playbook.md                  # large-site section
└── issues/B2-large-site-backfill.md       # status + log

packages/cli/tests/backfill/
├── runner.test.ts                         # keep; still pass via http facade
├── executor-http.test.ts                  # NEW thin parity if needed
├── executor-batched.test.ts               # NEW concurrency + resume + large catalog
├── process-entry-migrate-blocks.test.ts   # NEW or fold into batched (kind coverage)
└── checkpoint.test.ts                     # NEW memory store
```

---

## 3. Semantics (normative)

### 3.1 HTTP executor (default)

Identical to M7 §3:

1. For each locale → cursor pages with `limit = pageSize` (default 100).
2. Sequential `processEntry` per DB id.
3. No mid-step checkpoint (whole step resumes from start via ledger; noop-safe for simple kinds).

### 3.2 Batched executor

1. Load checkpoint if `checkpointKey` + store present; seed counters, `writtenGroups`, resume locale/cursor.
2. For each remaining locale (skip `completedLocales`):
   - Page with `limit = pageSize`.
   - Process page entries with a worker pool of size `concurrency` (bounded memory: one page of ids at a time).
   - After page completes successfully → `save` checkpoint with `nextCursor` (or mark locale complete when no cursor).
3. On full success → `clear` checkpoint; return merged report.
4. On entry errors → same as M7 (accumulate `errors`; apply fails the step). Checkpoint retained so a later retry resumes after last good page (failed page re-runs; noop / conflict retry keep safety).
5. Reference de-dupe: shared `Set` across workers; check-and-add must be synchronous on the set before awaiting network write (single-threaded JS is enough if check+add is not separated by `await`).

### 3.3 Shared `processEntry`

Move M7/B1 logic unchanged: get → compare (P-04) → patch (`copy`/`set`/`map`/`custom`/`migrateBlocks`) → ref once/group → update+`_rev` retry → publish or preserve draft.

### 3.4 Apply integration

1. Resolve executor from options/env; inject into `backfillCtx`.
2. For each backfill step, set `checkpointKey: { migrationId, stepIndex: 1_000_000+i }`.
3. If mode `batched`, create plugin-backed checkpoint store with current `fenceToken`.
4. After successful step ledger record → store already cleared by executor; if clear failed, still ok (idempotent clear on next run after applied step is skipped).
5. Existing step-level ledger resume unchanged: applied steps skipped entirely.

---

## 4. Docs

`docs/backfills-playbook.md` — new section **Large-site / batched mode**:

- Use default HTTP for small/medium catalogs and local/dev.
- Use `--backfill-mode batched` when entry count × locales makes sequential runs long or fragile to interrupt.
- Tune `--backfill-concurrency` / `--backfill-page-size` for API rate limits and memory.
- Checkpoints live in plugin storage; require the migrate lease (same as ledger writes).
- Still honors P-04/P-05; not a bypass of draft publish policy.
- Pointer: B3 idempotency keys will further harden mid-entry replay.

---

## 5. Tests (TDD)

| Layer | Cases |
|-------|--------|
| **Memory checkpoint** | save/load/clear; overwrite |
| **Batched executor** | configurable page size; concurrency >1 still visits all; interrupt mid-run → resume from cursor without double-counting completed pages; reference once/group under concurrency; P-04 preservedDrafts; `_rev` on update/publish; `migrateBlocks` kind still sends flag |
| **Large catalog sim** | ≥500–1000 mock ids across 2 locales, multiple pages; bounded peak in-flight ≤ concurrency; final visited/updated totals correct |
| **HTTP default** | Existing `runner.test.ts` green; factory default mode `http` |
| **Plugin ledger** | put/get/clear checkpoint under fence; stale fence rejected |
| **CLI wiring** | Optional unit: mode parsing / invalid mode |

---

## 6. Implementation order (TDD)

1. Checkpoint types + `MemoryBackfillCheckpointStore` (red→green).  
2. Extract `processEntry` (+ helpers) from `runner.ts`; keep `runBackfillStep` green.  
3. `HttpBackfillExecutor` wrapping extracted loop; facade delegates.  
4. `BatchedBackfillExecutor` red→green: page size, concurrency, resume, refs, migrateBlocks, large catalog.  
5. Factory + `BackfillCtx` options.  
6. Plugin storage + routes + client + tests.  
7. Apply-engine / migrate / bin wiring.  
8. Playbook docs.  
9. Update B2 issue acceptance + log; B3 notes in plan §8.

---

## 7. Risks

| Risk | Mitigation |
|------|------------|
| Concurrent ref writes double-apply | Sync check-and-add on `writtenGroups` before await |
| Resume double-updates | Page-level checkpoint after full page success; transforms noop-safe; migrateBlocks version noop |
| Checkpoint without fence | Put/clear require fence; apply holds lock |
| Changing default behavior | Default mode `http`; opt-in batched |
| Plugin storage schema bump | Add collection; existing installs gain empty collection on plugin rebuild |
| A-01 confusion (“in-process”) | Docs: still HTTP; no ORM |

---

## 8. Decisions locked for implementers

1. **Pluggable `BackfillExecutor`; default `http`.**  
2. **Batched = concurrent HTTP + checkpoints in CLI process (not DB).**  
3. **Checkpoints in plugin storage** (A-04), fence-guarded writes.  
4. **Shared `processEntry` for all kinds including `migrateBlocks`.**  
5. **P-04 / P-05 normative and unchanged.**  
6. **CLI flags + env vars** for mode/concurrency/pageSize.  
7. **No commit/push.**

---

## 9. B3 handoff notes

- Batched resume is **page-granular**; a crash mid-page may re-PUT already-updated entries in that page. Simple kinds noop; custom modules must stay idempotent.
- When EmDash exposes idempotency keys (B3), wire them into `updateContent` / `publishContent` using stable key `(migrationId, stepIndex, entryId, locale)` so mid-page replay is key-safe.
- Checkpoint store seam stays; B3 does not replace checkpoints — keys complement them.

---

## 10. Acceptance mapping

| Acceptance | Delivery |
|------------|----------|
| Pluggable executor; HTTP default | `BackfillExecutor` + factory; mode `http` default |
| In-process/batched + concurrency/page size | `BatchedBackfillExecutor` + flags |
| Resumable progress survives interrupt | Plugin checkpoints after each page |
| Same locale/`_rev`/draft/group semantics | Shared `processEntry` |
| Docs + large-catalog tests | Playbook section + simulated ≥500-entry tests |
