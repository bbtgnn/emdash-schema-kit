# M4 Plan — `migrate` (non-destructive) end to end

**Status:** Implemented (M4 done).  
**Issue:** [`docs/issues/M4-migrate.md`](../issues/M4-migrate.md)  
**Authority:** [`docs/decisions.md`](../decisions.md) (A-02, A-03, A-04, A-08, P-07, T-05), [`docs/architecture-and-plan.md`](../architecture-and-plan.md) §6–§7 (steps 1–4, 6; skip §7.5 destructive), §9 M4.  
**Depends on:** M2 (ops + migrations on disk), M3 (plugin lock/ledger/drift routes).  
**Verification:** [`docs/m0-api-verification.md`](../m0-api-verification.md).  
**Prior plans:** [`M2-plan.md`](./M2-plan.md), [`M3-plan.md`](./M3-plan.md) §9 follow-ups.  
**Out of scope:** Destructive gating / approval / staging rehearsal (M6); full CI workflows + PR `plan` comment (M5); content backfills (M7); `createRelation` REST (none exists — seed-only, M2 follow-up).

Do **not** reopen locked decisions. Schema writes **only** via documented OpenAPI REST (A-02). Plugin never writes schema. No commit/push in this milestone pass unless a human asks later.

---

## 0. Module seams (`@bbtgnn/emdash-schema-kit-cli`)

| Module | Interface (callers learn) | Implementation | Depth |
|--------|---------------------------|----------------|-------|
| **env** | Resolve `baseUrl`, `token`, `environment` label from flags + `EMDASH_URL` / `EMDASH_TOKEN` | Thin loader; optional `schema-kit.config.ts` later | Shallow |
| **plugin-client** | Lock acquire/renew/release/status; ledger get/record-migration/record-step; drift | HTTP POST to `/_emdash/api/plugins/schema-kit/<route>` with Bearer | Adapter over M3 routes |
| **schema-rest** | Typed GET/POST/PUT for collections, fields, block-types, reorder | `createSchemaKitClient` (`openapi-fetch` + `@bbtgnn/emdash-schema-kit-openapi`) | A-02 boundary |
| **op-apply** | `applyOp(op, ctx) → { alreadyHeld \| wrote }` | GET-before-write idempotency; map `MigrationOp` → REST; skip `createRelation` | Deep: all REST mapping |
| **apply-engine** | `runApply(migrations, deps) → ApplyResult` | Algorithm §7 steps 1–4 + 6 (safe ops only) | Deep: lock/checksum/baseline/steps/ledger |
| **migrate** | `runMigrate(ctx) → MigrateResult` | Load local migrations → call apply-engine → reporter | Facade |
| **check-env** | `runCheckEnv(ctx) → CheckEnvResult` | Ledger checksums vs local files + live schema vs snapshot (REST) | Read-only |

**Hard rules**

- Never call non-OpenAPI EmDash routes for schema writes.
- Skip REST for `createRelation` (and any relation edit/delete — those are unsupported at generate time anyway). Mark step `skipped` or `applied` as no-op with reason in engine logs; do not fail.
- Destructive / `needs-data-migration` ops: **refuse to auto-apply** in M4. If a pending migration contains them, exit non-zero with a clear “destructive / blocked — M6/M7” message (do not partially apply past them). Safe-only migrations proceed.
- Every ledger/step write carries the current fence token; renew lock periodically during long runs.
- TDD: unit-test apply-engine + op-apply with mocked plugin-client + schema-rest (no live site required for unit suite).

---

## 1. Public CLI surface

| Command | Behaviour |
|---------|-----------|
| `schema-kit migrate --env <label> [--root <path>] [--wait] [--holder-id <id>]` | Remote write: lock → checksum verify → baseline if needed → apply pending safe ops → drift check → release |
| `schema-kit check --env <label> [--root <path>]` | Read-only: ledger checksums match local migrations; live schema equals committed snapshot (collections + fields + blockTypes via OpenAPI GET) |
| `schema-kit check --local` | Unchanged (M2) |
| `schema-kit plan` | Still stub / “not yet implemented” (M5) unless trivial pending list falls out of apply-engine helpers — **prefer leave stub** |

Auth: `EMDASH_URL` + `EMDASH_TOKEN` (required for migrate/check --env). `--env` is the **ledger environment label** (e.g. `local`, `staging`), not the URL.

Exit codes (normative for tests):

| Code | Meaning |
|------|---------|
| 0 | Success |
| 1 | Generic failure (apply error, drift, checksum mismatch, usage) |
| 2 | Lock held (another migrator); optional if `--wait` times out |

---

## 2. File tree (CLI)

```text
packages/cli/src/
├── bin.ts                          # wire migrate + check --env
├── client.ts                       # existing OpenAPI factory
├── env/
│   └── resolve-auth.ts             # EMDASH_URL, EMDASH_TOKEN, validate
├── plugin/
│   └── plugin-client.ts            # lock + ledger + drift HTTP
├── apply/
│   ├── idempotent-schema-writer.ts # MigrationOp → REST + GET-before-write
│   ├── apply-engine.ts             # §7 algorithm (safe)
│   ├── baseline.ts                 # empty ledger + live≡snapshotN → baselined
│   ├── checksum-gate.ts            # ledger vs local migration checksums (P-07)
│   └── types.ts                    # ApplyResult, ApplyDeps
├── migrate/
│   └── run-migrate.ts
├── check/
│   ├── run-check-local.ts          # existing
│   └── run-check-env.ts            # new
└── fs/…                            # reuse listMigrationIds, readMigration, readSnapshot

packages/cli/tests/
├── apply/
│   ├── idempotent-schema-writer.test.ts # table: create/update/skip-if-exists; createRelation no REST
│   ├── checksum-gate.test.ts
│   ├── baseline.test.ts
│   └── apply-engine.test.ts        # resume, lock fail, checksum fail (mocked deps)
├── migrate/
│   └── run-migrate.unit.test.ts    # optional thin
└── e2e/                            # gated; needs live examples/site
    └── migrate-acceptance.e2e.test.ts  # or scripts under examples/site — see §8
```

No new core exports required unless a tiny pure helper helps (prefer keep HTTP out of core).

---

## 3. Apply algorithm (M4 subset of §7)

Pseudocode:

```
holderId = opts.holderId ?? randomUUID()
lock = plugin.lock.acquire({ holderId, ttlMs })
if !lock.acquired → exit locked (or wait/retry if --wait)
fence = lock.fenceToken
try {
  local = loadAllMigrations(root)           // sorted by id
  ledger = plugin.ledger.get({ environment })
  checksumGate(local, ledger.migrations)    // fail if applied/baselined id checksum ≠ local (P-07)
  // also: recompute local file checksum vs document.checksum field

  if ledger.migrations empty:
    live = fetchLiveNormalizedViaOpenAPI(client)
    snap = readSnapshot(root)
    if schemasEqual(live, snap.body):       // collections/fields/blockTypes
      for each local migration id (ordered):
        recordMigration({ status: "baselined", checksum, environment, fence })
      run drift/check; release; return baselined

  pending = local migrations whose id not in ledger as applied|baselined
  for mig in pending:
    if mig has destructive|needs-data-migration ops → fail fast (M6/M7)
    for i, op in mig.ops:
      if step (mig.id, i) already applied|skipped → continue
      renew lock periodically
      try:
        if op is createRelation → recordStep skipped; continue
        result = applyOp(op)                // GET then maybe write
        recordStep applied
      catch err:
        recordStep failed + recordMigration failed
        throw
    recordMigration applied
  driftCheck via OpenAPI live vs snapshot (and/or plugin drift)
} finally {
  plugin.lock.release({ holderId, fenceToken })
}
```

### 3.1 Checksum gate (P-07)

For every ledger migration with status `applied` | `baselined` | `failed` (if present locally):

1. Local file must exist.
2. Recomputed checksum of body (without checksum field) must equal file’s `checksum`.
3. File `checksum` must equal ledger `checksum`.

Mismatch → fail migrate **and** check --env with explicit message naming the id.

### 3.2 Baseline (A-08)

Only when ledger has **zero** migration rows for this environment (or globally empty — use env filter consistently). Compare live schema (OpenAPI list collections + fields + block types) to committed `schema/snapshot.json` via `liveSchemaToNormalized` + `schemasEqual` (ignore relations for live compare — D-04 / M1). If equal, mark **all** local migrations `baselined` in order; apply nothing.

If ledger empty but live ≠ snapshot → treat as fresh/partial site: apply pending from empty (all local migrations) with GET-before-write (seed may have partial overlap).

### 3.3 Resume / idempotency

- Steps already `applied`/`skipped` are not re-executed.
- Before write: GET resource; if desired state already present, record step `applied` without POST/PUT (handles killed process after REST success but before ledger write).
- “Already exists” HTTP 409/400 from EmDash: if GET shows target present, treat as success; else fail.

### 3.4 Lock

- Fail fast when `acquired: false` (exit 2).
- Optional `--wait`: poll acquire until TTL budget (document default e.g. 60s).
- Renew every ~60s or before each migration while holding fence.
- Always release in `finally` (best-effort).

---

## 4. Op → REST mapping (safe only)

Use OpenAPI operation IDs from committed `openapi/`. Bodies from normalized snapshot shapes; strip kit-only fields the API rejects (implementer: align with M0/M1 live fixtures and `liveSchemaToNormalized` inverse).

| Op | Idempotent probe | Write |
|----|------------------|-------|
| `createCollection` | `GET …/collections/{slug}` | `POST …/collections` |
| `updateCollection` | GET; compare patch props | `PUT …/collections/{slug}` |
| `createField` | `GET …/fields/{fieldSlug}` | `POST …/fields` |
| `updateField` | GET; compare | `PUT …/fields/{fieldSlug}` |
| `retypeField` (string/text/slug) | GET type | `PUT` with `type` |
| `reorderCollections` | optional GET list | `POST …/collections/reorder` |
| `reorderFields` | optional | `POST …/fields/reorder` |
| `createBlockType` | `GET …/block-types/{slug}` | `POST …/block-types` |
| `compatibleUpdateBlockType` | GET | `PUT …/block-types/{slug}` |
| `createRelation` | — | **no REST**; step `skipped` |
| delete* / needs-data / unsupported | — | **not applied in M4** |

Pointer fixtures: `packages/core/tests/live/fixtures/rest-shaped-posts-pages.json`, `packages/core/src/live/live-to-normalized.ts`.

---

## 5. Plugin client contract

Base: `{EMDASH_URL}/_emdash/api/plugins/schema-kit/<route>`  
Method: POST JSON body (match M3 zod inputs). Auth: `Authorization: Bearer`.  
Parse `{ ok: true, … }` / `{ ok: false, error: { code, message } }`.

Routes: see [`M3-plan.md`](./M3-plan.md) §3 and `packages/plugin/src/plugin.ts`.

Do **not** use openapi-fetch for plugin routes (not in OpenAPI). Plain `fetch` wrapper is fine.

---

## 6. `check --env`

1. Resolve auth + load local migrations + snapshot.
2. `ledger/get` (no lock required for read).
3. Checksum gate (P-07) for all ledger entries that exist locally.
4. Fetch live schema via OpenAPI; normalize; `schemasEqual` vs snapshot (collections/fields/blockTypes).
5. Optionally call plugin `drift` with snapshot checksum as secondary signal (collections-scoped).
6. Pass only if checksums OK and schemas equal.

Edited applied migration → fails at step 3 before/without needing live drift.

---

## 7. Ordered implementation steps

### Step 1 — Env + plugin client + unit tests for client parsing
**Do:** `resolve-auth.ts`, `plugin-client.ts` with injectable `fetch`.  
**Done when:** unit tests mock fetch for acquire/ledger envelopes.

### Step 2 — `op-apply` TDD
**Do:** Table tests with mock schema client; cover create-already-exists, update no-op, createRelation skip.  
**Done when:** tests green; no real network.

### Step 3 — checksum-gate + baseline helpers TDD
**Do:** Pure-ish helpers with fixture migrations/ledger.  
**Done when:** mismatch cases assert messages.

### Step 4 — `apply-engine` TDD
**Do:** Mock plugin + op-apply; scenarios: fresh apply, resume mid-migration, lock denied, checksum fail, baseline path.  
**Done when:** engine tests green.

### Step 5 — `runMigrate` + `runCheckEnv` + `bin.ts`
**Do:** Wire flags `--env`, `--wait`, `--holder-id`, `--root`; help text.  
**Done when:** `schema-kit migrate --help` documents; stub removed.

### Step 6 — E2E against `examples/site` (§8)
**Do:** Scripts or vitest e2e gated on `EMDASH_URL`/`EMDASH_TOKEN`; document commands in issue log.  
**Done when:** acceptance checklist can be run manually/CI-locally.

### Step 7 — Acceptance sweep
**Do:** `pnpm --filter @bbtgnn/emdash-schema-kit-cli test` + typecheck; biome; confirm no non-OpenAPI schema writes.  
**Done when:** §9 checklist complete.

---

## 8. E2E test plan (acceptance mapping)

Prereqs (from M0):

```bash
cd examples/site
RESET_DB=1 bash scripts/setup-noninteractive.sh
bash scripts/create-api-token.sh
export EMDASH_URL=http://127.0.0.1:4321
export EMDASH_TOKEN="$(cat .emdash-token)"
# ensure astro/dev or preview serves with sandboxed plugin
```

Consumer fixture: either commit a minimal `examples/site/schema/` + migrations for e2e **or** generate into a temp root that points at the same site (prefer **temp workspace** under `packages/cli/tests/e2e` that writes migrations then migrates against live URL — avoids forcing site schema/ into repo if seed already defines posts). For **fresh apply**, use empty DB **without** kit seed overlap, or a disposable collection slug prefix `sk_m4_*` migrations only.

| Criterion | How to prove |
|-----------|----------------|
| Fresh site migrate + check | Empty ledger; migrations with safe creates; `migrate --env local`; `check --env local` |
| Resume | Inject: applyOp succeeds once then throw before recordStep; or kill after N steps via test double; rerun → no duplicate / no already-exists fail |
| Concurrent | Two `migrate` with different holder ids; one exit locked; ledger one clean apply |
| Checksum edit | After apply, mutate local `migration.json` bytes; migrate + check fail |
| Baseline | Boot site from generated `seed/seed.json` matching snapshot; empty ledger; migrate → all `baselined`; no REST creates |

---

## 9. Acceptance mapping

| Criterion | Proof |
|-----------|--------|
| Fresh migrate; check passes | E2E + unit engine |
| Interrupted resume | `apply-engine.test.ts` + optional e2e |
| Concurrent lock | Engine unit (acquire false) + e2e two processes |
| Edited migration checksum | checksum-gate + e2e |
| Seed baseline | baseline.test.ts + e2e |

Cross-cutting: Biome/tsc clean; A-02 held; no `createRelation` REST; destructive not auto-applied.

---

## 10. M5 / M6 follow-ups (do not implement now)

- **M5:** `plan --env` markdown; CI PR workflow; richer drift details naming diffs; deploy workflow migrate→deploy→check.
- **M6:** §7.5 destructive gates, `--approved-by`, staging checksum rehearsal, backup-ref.
- **M2 leftover:** public relation CRUD if EmDash ever adds it; until then seed-only.
- Plugin drift remains collections-scoped; CLI check owns block types via REST.

---

## 11. Risks

| Risk | Mitigation |
|------|------------|
| Partial HTTP apply | Step ledger + GET-before-write + resume |
| Body shape mismatch vs OpenAPI | Fixtures from live normalize; map carefully |
| Seed vs migrate double-create | Baseline when equal; else idempotent GET |
| Long migrate lease expiry | Renew loop |
| E2E flaky site boot | Document setup scripts; gate e2e on env |
| examples/site has seed but no schema/ | E2E builds temp schema kit root or add example schema in step 6 |
