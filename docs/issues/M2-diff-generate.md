---
id: M2
title: Diff & migration generation
status: done
depends_on: [M1]
plan: docs/plans/M2-plan.md
---

# M2 — Diff & migration generation

## Goal

Snapshot diff → classified ops → immutable checksummed migrations; `generate` / `check --local`.

## Acceptance

- [x] Diff yields ordered ops with correct §5.4 classification (table-driven tests)
- [x] `generate` writes migration + snapshot + seed; no-op when unchanged
- [x] Unsupported changes fail with guidance; rename → expand (+ later contract) via prompt/`--hints`
- [x] Destructive ops need generate-time confirmation + approved impact record
- [x] `check --local` proves replaying migrations from empty = committed snapshot

## Log

- 2026-12-01: opened
- 2026-12-01: plan written → `docs/plans/M2-plan.md` (2 implementers: A core diff/classify/migration slices 1–8; B CLI generate/check 9–12)
- 2026-12-01: status → implementing; spawning Agent A

## Agent A handoff (core slices 1–8)

**Status:** `pnpm --filter @bbtgnn/emdash-schema-kit-core test` and `typecheck` green (86 tests + existing M1).

### Exported API (`packages/core/src/index.ts`)

| Symbol | Notes |
|--------|--------|
| `diffSnapshots`, `DiffChange`, `DiffResult` | Slug-identity diff; field reorder → `fieldsReordered` |
| `classifyChange`, `classifyChanges`, `GUIDANCE` | §5.4 + M0 flip rules |
| `detectRenameCandidates`, `resolveRenameCandidates`, `renameCandidateGuidance` | A-06: never native rename; hints → expand (drop delete, keep create) + `deferredContract` |
| `orderOps` | Deterministic ordering per M2-plan §3.3 |
| `planMigration`, `PlanMigrationOptions`, `PlanMigrationResult` | Facade: `needsDataMigration` / `destructive` / `unsupported` / `renameCandidates` / `unresolvedRenames` separated |
| `buildMigration`, `BuildMigrationInput`, `MigrationDocument`, `MigrationBody` | Envelope + `destructive` flag |
| `checksumMigrationBody` | Uses IsoNormalize `serializeCanonical` (same rules as snapshot) |
| `emptySnapshot`, `applyOpsToSnapshot` | Pure replay; rejects `needs-data-migration` / `unsupported` classes |
| Op types: `MigrationOp`, `ClassifiedOp`, `OpClass`, `RenameHints`, `DeferredContractNote`, `UnsupportedChange`, `MigrationApproval` | |

### Op JSON shape (stable for Agent B)

- Every op: `{ op, class, ...payload }` where `class` is `safe` \| `destructive` \| `needs-data-migration` \| `unsupported`.
- Migration file: `format: "emdash-schema-kit.migration"`, `formatVersion: 1`, `checksum` covers body **without** `checksum` (reuse M1 `serializeCanonical`).
- `planMigration` returns **ordered** ops but does **not** filter out `needs-data-migration` (CLI must fail generate when `needsDataMigration.length > 0` or `unsupported.length > 0` or `unresolvedRenames.length > 0`).
- `createField` may include `hints.optionalDefaultNeedsBackfill: true` (non-blocking).

### Do not change (B reads this as contract)

- Classification table in `packages/core/tests/classify/classification-table.test.ts` (M0: all `required`/`unique` flips → `needs-data-migration`; `translatable` only `true→false`; `false→true` safe).
- Rename resolution semantics in `packages/core/tests/migration/rename-expand.test.ts`.
- `orderOps` ordering tests in `packages/core/tests/ops/order-ops.test.ts`.
- `applyOpsToSnapshot` only applies `safe` + `destructive` ops.

### Files added (core)

`src/diff/*`, `src/classify/*`, `src/ops/*`, `src/migration/*`, `src/plan-migration.ts`, tests under `tests/diff`, `tests/classify`, `tests/ops`, `tests/migration`, `tests/plan`.

## Agent B handoff (CLI slices 9–12)

**Status:** `pnpm --filter @bbtgnn/emdash-schema-kit-cli test` and `typecheck` green (10 tests + smoke); `pnpm --filter @bbtgnn/emdash-schema-kit-core test` green (86 tests).

### CLI commands

| Command | Entry |
|---------|--------|
| `schema-kit generate [--name] [--hints] [--yes-destructive] [--approved-impact] [--root]` | `packages/cli/src/bin.ts` → `runGenerate` |
| `schema-kit check --local [--root]` | `runCheckLocal` |
| `plan` / `migrate` / `check --env` | Stub: exit 1 with “not yet implemented” |

**Programmatic seams (tests + future tooling):** `runGenerate`, `runCheckLocal` accept `root`, inject `targetSnapshot` / `seedExtras` (no TS definitions import required in Vitest).

### Files added (cli)

`src/fs/paths.ts`, `src/fs/read-write.ts`, `src/fs/load-definitions.ts`, `src/generate/run-generate.ts`, `src/generate/hints.ts`, `src/generate/confirm-destructive.ts`, `src/generate/parse-approved-impact.ts`, `src/check/run-check-local.ts`, `src/bin.ts` (wired); tests under `tests/generate/*`, `tests/check/check-local.test.ts`, `tests/helpers/workspace.ts`.

### Behaviour notes

- Missing `schema/snapshot.json` → empty snapshot baseline.
- No-op when target equals committed (checksum or body via `schemasEqual`); no migration folder written.
- Generate **fails** on `unsupported`, `needsDataMigration`, or `unresolvedRenames` (prints core guidance / rename hints).
- Destructive ops require `--yes-destructive` + `--approved-impact` JSON (array of `{ collection, field?, maxNonEmptyValues }`); writes `approval` on migration.
- Rename: `--hints` JSON → expand + `deferredContract` on migration (never native rename).
- Writes `schema/migrations/<utc>_<name>/migration.json`, updates `schema/snapshot.json`, regenerates `seed/seed.json` from `emitSeed` + `seed/extras.json`.
- `check --local`: migration checksum verify, empty→replay chain, snapshot match, seed canonical match; migration chain `fromSnapshot`/`toSnapshot` links.

### Thin core export (B)

- Added `serializeCanonical` to `packages/core/src/index.ts` so CLI can compare seed JSON canonically in `check --local` (checksum path only; no semantic change).

### How to test locally

```bash
pnpm --filter @bbtgnn/emdash-schema-kit-cli test
pnpm --filter @bbtgnn/emdash-schema-kit-cli typecheck
pnpm --filter @bbtgnn/emdash-schema-kit-core test
```

### Follow-ups

- Interactive destructive/rename prompts (flags cover CI today).
- Optional integration test: `generate` via `schema/index.ts` dynamic import in a temp consumer project.
- Wire `examples/site` through `generate` once definitions path exists (out of scope for this pass).

- 2026-12-01: status → reviewing; final code reviewer → **request-changes**
- 2026-12-01: status → fixing; spawning fixer

### Final review findings (2026-12-01)

**Verdict:** request-changes

1. **blocker** — `classifyBlockUpdate`: `currentVersion`-only change yields empty ops instead of unsupported (block activation).
2. **major** — `runGenerate`: no guard when snapshots differ but `plan.ops` is empty.
3. **major** — classification table tests incomplete vs §5.4 catalog.
4. **minor** — unsupported ops get generic guidance instead of `GUIDANCE.*`.
5. **minor** — multi pair rename candidates only 1:1; document or fail ambiguous.
6. **minor** — plan lists `--force` but CLI does not implement it.

**Deferred OK:** interactive prompts; M3/M4 stubs; pretty JSON + canonical checksum; examples/site generate.

### Fixer handoff (2026-12-01)

| # | Status | Notes |
|---|--------|--------|
| 1 **blocker** | **fixed** | `classifyBlockUpdate`: `currentVersion` alone → `unsupported` + `GUIDANCE.unsupportedBlockBreaking` (table test in `classification-table.test.ts`). |
| 2 **major** | **fixed** | `runGenerate` fails when snapshots differ and `plan.ops.length === 0` with `GUIDANCE.emptyMigrationPlan`; CLI test `generate-blocked.test.ts`. |
| 3 **major** | **fixed** | Extended `classification-table.test.ts` with `it.each` rows: deleteCollection, createRelation, relation edit/delete, reference target, reorderCollections/Fields, block label vs versions/currentVersion, optionalDefaultNeedsBackfill. |
| 4 **minor** | **fixed** | `plan-migration.ts` `unsupportedOpGuidance()` maps `deleteBlockType` / relation ops to `GUIDANCE.*`; test in `plan-migration.test.ts`. |
| 5 **minor** | **fixed** | `detectAmbiguousRenameScopes()` + `GUIDANCE.renameAmbiguous` surfaced via `planMigration.unsupported`; test in `rename-expand.test.ts`. |
| 6 **minor** | **wontfix** | No `--force` on `generate` in M2 acceptance; flag had no agreed semantics (bypass destructive? ignore unsupported?). Defer until M3+ if product defines behavior. |

**Verification:** `pnpm --filter @bbtgnn/emdash-schema-kit-core test` → 99 passed (+1 skipped); `pnpm --filter @bbtgnn/emdash-schema-kit-cli test` → 11 passed; both typechecks green.

- 2026-12-01: coordinator post-fix lint cleanup (Biome format / noImplicitAnyLet / noNonNullAssertion in M2 paths)
- 2026-12-01: status → **done** (acceptance green + review findings resolved; `pnpm lint` + core/cli test+typecheck green; no commit/push)

### M3/M4 follow-ups

1. `applyOpsToSnapshot` stays pure in core; M4 HTTP apply maps the same op types to OpenAPI with GET-before-write.
2. Migration `approval.impact` consumed by P-03 live count checks (M6).
3. `deferredContract` notes → M7 backfill + contract migration generator.
4. Seed-only `createRelation` ops: M4 apply skips REST; drift compare collections/fields/blockTypes only.
5. First empty→full generate creates baseline migration; M4 ledger baselines seed-bootstrapped envs without re-apply.
6. Interactive prompts for destructive/rename (optional; flags suffice for CI).
