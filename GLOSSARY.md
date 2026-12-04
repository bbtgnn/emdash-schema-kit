# Glossary

Domain and architecture language for emdash-schema-kit. Prefer these names in code and docs.

## Apply pipeline

| Term | Meaning |
|------|---------|
| **ApplySession** | Deep module that applies pending migrations under a lease lock. Callers learn `createApplySession(…).apply(migrations, snapshot) → ApplyResult`. Owns baseline, DestructiveGate, phase ordering, ledger writes; uses MigrationInventory for checksum, pending, and post-apply drift. |
| **ApplySessionPorts** | External substitution points for an ApplySession: plugin (lock/ledger), schema client, `applyOp`, `fetchLiveNormalized`, optional staging ledger. Production callers supply only these. |
| **ApplySessionHooks** | Internal seam for tests (and clock/id): override DestructiveGate, BackfillRunner, preconditions, ContentPort factory, `now` / `randomUUID` / `sleep`. Not part of the production interface. |
| **PlanSession** | Deep read-side twin of ApplySession: ledger pending plan without a lock. Callers learn `createPlanSession(…).plan(migrations, snapshot) → PlanResult`. Owns op summaries, destructive impact attachment, checksum/ledger summary, drift, and markdown/json report assembly; uses MigrationInventory for checksum, pending, and drift. |
| **PlanSessionPorts** | External substitution points for a PlanSession: plugin (ledger), `fetchLiveNormalized`, content (impact counts). Production callers (`runPlan`) supply only these. |
| **RemoteEnvContext** | Deep shared bootstrap for remote plan / check / migrate facades. Callers learn `openRemoteEnv(…) → { auth, snapshot, migrations, plugin, client, locales, content, fetchLiveNormalized, loadInventory }`. Hides auth → snapshot → migrations → client wiring; feeds PlanSession / ApplySession without replacing them. Staging auth and backfill flags stay in migrate. |
| **StagingLedgerLoader** | Deep migrate-side bootstrap for production P-03 staging rehearsal. Callers learn `loadStagingLedger(…) → MigrationRecord[] \| null`. Hides resolveStagingAuth → PluginClient → ledgerGet; null means unavailable. `runMigrate` wires the result into ApplySessionPorts; assertStagingApplied stays in staging-rehearsal. Not part of RemoteEnvContext. |
| **PlanResult** | Observable outcome of a PlanSession plan: success (`report` + `markdown` + `json`) or failure errors + exit code. Distinct from MigrationPlanResult (generate). |
| **DestructiveGate** | Deep P-03 module: evaluate six checks then decide proceed \| refuse (approved-by override, production staging hard gate, backup-ref). Callers learn `runDestructiveGate(ctx) → DestructiveGateDecision`; ApplySession only maps refuse → ApplyResult. |
| **ApprovalImpact** | Pure shared module for `MigrationApproval.impact` matching: `covers` / `resolveMax` (plan display) / `bindDeletes` (exclusive bind). PlanSession, DestructiveGate (P-03), and generate-time confirm-destructive share this interface so cover/max rules do not fork. CLI flat `--approved-impact` normalizes to match entries before bind. |
| **PhaseRunner** | Internal ApplySession seam: `runPhases(migration, sessionCtx)`. Owns expand → activate → backfill → dataPreconditions → remaining ops order, step-ledger fail/record patterns, and backfill wiring (`hooks.backfillRunner ?? createBackfillRunner`). Callers learn migration + session ctx — not fail helpers, step keys, or idempotency/module resolution. |
| **ApplyResult** | Observable outcome of an apply: success (`applied` / `baselined` / `noop`) or failure code + exit code. |
| **MigrationInventory** | Deep shared module for plan / apply / check: `createMigrationInventory(local, ledger)` yields checksum (P-07), pending migrations, and `assessDrift(live, snapshot)`. Also owns `loadLocalMigrations`. Callers learn inventory — not terminal-status filters, checksum loops, or drift diff helpers. |

## Content REST

| Term | Meaning |
|------|---------|
| **ContentPort** | Deep module interface for EmDash content REST (list/get/update/publish/compare/translations). Callers learn one port; envelope unwrap and entry shaping stay behind adapters. |
| **OpenApiContentPort** | Production ContentPort adapter over the typed OpenAPI `SchemaKitClient`. |
| **MemoryContentPort** | In-memory ContentPort adapter for tests (seedable store, no HTTP). |

## Plugin lock / ledger

| Term | Meaning |
|------|---------|
| **PluginClient** | Deep module interface for schema-kit plugin routes (lock / ledger / drift / backfill checkpoints). Callers learn one client; transport and store stay behind adapters. Two adapters justify the seam. |
| **HttpPluginClient** | Production PluginClient adapter (`createPluginClient`): POST JSON + Bearer over EmDash plugin routes. |
| **MemoryPluginClient** | In-memory PluginClient adapter for tests (`createMemoryPluginClient`): seedable ledger/lock/drift, fence-gated writes, no HTTP. |

## Schema op apply

| Term | Meaning |
|------|---------|
| **OpBodyMapper** | Pure module that maps normalized MigrationOp payloads to schema REST bodies and decides live-vs-desired equivalence (`alreadyHeld`). Uses EmDashAbsence for null→absent keys. No I/O. |
| **OpWritePolicy** | Internal IdempotentSchemaWriter seam: shared GET-before-write strategies (`createIfAbsent`, `updateIfChanged`, `deleteIfPresent`, `writeAlways`) plus HTTP result helpers. Handlers bind paths/bodies; policies own probe/compare/write control flow. |
| **IdempotentSchemaWriter** | Deep module that applies a MigrationOp over `SchemaKitClient` with GET-before-write / conflict-probe idempotency and optional Idempotency-Key headers. Dispatches an exhaustive op→handler table over OpWritePolicy + OpBodyMapper. Callers still use `applyOp` (stable ApplySession port). |
| **applyOp** | Thin stable entry used by ApplySession / PhaseRunner: `(op, client, idempotency?) → ApplyOpResult`. Implemented by IdempotentSchemaWriter. |

## Live normalize / drift

| Term | Meaning |
|------|---------|
| **IsoNormalize** | Pure isomorphic module (`packages/core/src/iso`, export `@bbtgnn/emdash-schema-kit-core/iso`): live→NormalizedSchema, canonical JSON, ordered snapshot body equality. No hashing, no I/O, no Node APIs. CLI imports the package export; plugin drift bundles the same sources via relative import (A-09). |
| **EmDashAbsence** | Pure isomorphic twin of IsoNormalize concerns (`omitNullAbsences` in the same iso slice): kit snapshot/normalized optional absences are JSON `null` for checksums; EmDash seed and schema REST expect those keys **absent**. Deep-omits object nulls (arrays recurse but keep null slots; `undefined` kept). Seed emit and OpBodyMapper share one rule so it does not fork. |
| **ChecksumAdapter** | Environment-specific SHA-256 of canonical JSON (`sha256:` + hex). Core uses Node `crypto` (sync); plugin uses Web Crypto (async). Two adapters justify the seam; hashing stays out of IsoNormalize. |

## Local check

| Term | Meaning |
|------|---------|
| **LocalKitIntegrity** | Deep pure module for `check --local`: callers learn `assessLocalKitIntegrity(kitState) → CheckLocalResult`. Owns migration body checksums, fromSnapshot/toSnapshot chain, empty→tip replay vs committed snapshot, and emitSeed parity. FS load (`loadLocalKitState`) is an edge adapter; `runCheckLocal` is a thin facade. |
| **LocalKitState** | Loaded kit materials for LocalKitIntegrity: committed snapshot \| null, ordered migrations, seedExtras, and seed load result. Tests pass fixtures in-memory without FS. |

## Generate pipeline

| Term | Meaning |
|------|---------|
| **GenerateSession** | Deep write-side twin of PlanSession: local generate without a remote env. Callers learn `createGenerateSession(…).generate(target) → GenerateResult`. Owns flag/hint merge, migration id allocation, earlier-migration load, MigrationPlanner, and MigrationWriter; FS is local-substitutable via kit root (no ports). |
| **GenerateSessionHooks** | Internal seam for tests (and clock/seed): override `now` / `seedExtras`. Not part of the production interface. |
| **GenerateResult** | Observable outcome of a GenerateSession generate: success (`noop` \| `written`) or blocked messages (blocked may also carry structured `pending` for overlay/CLI consumers). Distinct from MigrationPlanResult (planner-only). |
| **MigrationPlanner** | Deep pure module behind GenerateSession that turns from/to snapshots plus declared backfills/flags into a generate outcome: `noop` \| `blocked` \| `ready` (migration document + tip snapshot). Owns block messages, needs-data rewrite eligibility, destructive confirmation, and `expandsFrom`. |
| **MigrationPlanResult** | Observable outcome of MigrationPlanner: noop message, blocked messages, or a ready migration + tip snapshot (optional deferred migrate-blocks notes). |
| **MigrationWriter** | Thin FS adapter behind GenerateSession that persists a ready plan: migration.json, tip snapshot, and regenerated seed. No planning rules. |
| **planMigration** | Core facade (diff → classify → rename resolve → order). Internal seam used by MigrationPlanner; not the generate CLI interface. |

## Backfill

| Term | Meaning |
|------|---------|
| **BackfillRunner** | Deep module that runs one backfill step: locales × cursor pages × entries × `_rev` × conflict retry × P-04 × reference once/group. Callers learn `createBackfillRunner(…).run(step, ctx) → BackfillReport`. Http and batched adapters share EntryProcessor; ApplySessionHooks inject one runner. |
| **EntryProcessor** | Deep per-entry module behind BackfillRunner adapters: `processEntry(step, id, locale, ctx, tryClaimGroup?) → EntryOutcome`. Owns P-04 draft publish, `_rev` conflict retry, migrateBlocks noop detection, transforms/custom mapEntry, and reference once-per-group claim-before-write. Runners fold outcomes into reports/checkpoints. |
| **EntryOutcome** | Immutable observable result of one EntryProcessor call (visited/updated/published/skippedNoop/conflictsRetried/preservedDrafts/errors). Folded by runners via `foldEntryOutcome`; not a side-effect on a shared report. |
| **HttpBackfillRunner** | Default sequential BackfillRunner adapter (M7 locale × cursor loop). |
| **BatchedBackfillRunner** | Concurrent BackfillRunner adapter with page-granular checkpoints (large-site mode). |

## Related (existing)

| Term | Meaning |
|------|---------|
| **P-03** | Destructive auto-approval checks (approval, impact, expand, definitions, staging, backup-ref). See `docs/decisions.md`. |
| **Ledger** | Plugin-stored migration and step records for an environment. |
| **Fence token** | Lock CAS token required on ledger writes while the apply lease is held. |
