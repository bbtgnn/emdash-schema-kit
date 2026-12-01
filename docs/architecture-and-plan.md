# emdash-schema-kit — Architecture & Milestone Plan

**Status:** Locked (2026-12-01). The detailed implementation plan is produced separately per milestone and must not contradict this document or [`decisions.md`](./decisions.md).
**Research:** [`../research/schema-kit-research-brief.md`](../research/schema-kit-research-brief.md), [`../research/emdash-content-model-integration.md`](../research/emdash-content-model-integration.md).

---

## 1. Goal

Developers define EmDash content collections in TypeScript. The kit turns those definitions into versioned, checksummed migrations, applies them to any EmDash 1.6.0 site through the public schema REST API as a deploy step, keeps fresh environments bootstrapping to the same model through a generated seed, and fails CI whenever the live schema and the code disagree.

## 2. System overview

```text
 Developer repo                                         EmDash site (any env)
 ─────────────────────────────────────────              ─────────────────────────────────
 schema/*.ts  (DSL definitions)                          /_emdash/api/schema/*   (REST, OpenAPI)
     │                                                   /_emdash/api/content/*  (read: impact counts)
     ▼  @bbtgnn/emdash-schema-kit-core (pure)                   /_emdash/api/plugins/schema-kit/*
 normalized snapshot ──diff── previous snapshot                 │  (ledger, lock, drift)
     │                                                          ▼
     ▼                                                    schema-kit plugin (sandboxed)
 schema/migrations/<id>/migration.json (immutable)        ├─ ctx.storage: ledger + step markers
 schema/snapshot.json, seed/seed.json (generated)         ├─ ctx.kv: lease lock (CAS + fence)
     │                                                    ├─ ctx.schema (read): drift report
     ▼  @bbtgnn/emdash-schema-kit-cli                            └─ admin widget: drift / ledger status
 schema-kit generate | migrate | check | plan ──HTTP (Bearer token)──▶
```

Boundaries:
- **core** is pure (no network or filesystem I/O beyond what the caller passes in) and deterministic.
- **cli** is the only component that writes the schema, and only through documented REST endpoints of the pinned OpenAPI document.
- **plugin** stores state and reports; it never writes the CMS schema (it only has `schema:read`).

## 3. Repository layout

```text
emdash-schema-kit/
├── packages/
│   ├── core/       # DSL, normalizer, validator, snapshot, checksum, diff, op classifier,
│   │               # migration builder, seed emitter, type inference helpers
│   ├── cli/        # `schema-kit` bin: generate, plan, migrate, check; OpenAPI client;
│   │               # apply engine; ledger client; impact + destructive checks; reporters
│   └── plugin/     # sandboxed EmDash plugin: ledger/lock/drift routes, admin widget
├── examples/
│   └── site/       # Astro + EmDash 1.6.0 on SQLite; consumer of the kit; e2e + CI target
├── openapi/        # committed openapi.json of EmDash 1.6.0 + generated TS types
├── docs/           # decisions, this plan, playbooks
├── research/
├── biome.json · pnpm-workspace.yaml · tsconfig.base.json · .github/workflows/
```

## 4. Consumer project layout (what a site using the kit contains)

```text
schema-kit.config.ts          # site URL envs, token env names, staging env for rehearsal, paths
schema/
  index.ts                    # exports all collection + blockType definitions
  snapshot.json               # generated, committed: normalized desired state + checksum
  migrations/
    20261201120000_add_specs/migration.json   # generated, committed, immutable
seed/
  extras.json                 # optional hand-maintained seed fragment (taxonomies, menus, …)
  seed.json                   # generated = definitions ⊕ extras (structure only)
```

## 5. Core concepts & formats (normative shape; exact fields finalized in M1/M2)

### 5.1 DSL (v1 surface)

- **Collection**: slug, labels, description, icon, `supports` (`drafts`, `revisions`, `preview`, `no-scheduling`, `search`, `seo`), `routable`, `urlPattern`, `hidden`, `group`, `sortOrder`, `titleField`, `dateField`, `commentsEnabled`, `editLocking`, admin list columns.
- **Field**: slug, label, type (all 17 EmDash types), `required`, `unique`, `defaultValue`, `validation`, `options`, `widget`, order, `searchable`, `indexed`, `translatable` (default `true`, matching EmDash).
- **Reference field**: `targetCollection` + `multiple`, **or** `relation` + `relationSide`.
- **Relation** (seed emission only): slug, ends, side labels, cardinality limits.
- **Block type**: slug, version definition; blocks fields with `allowedTypes`.
- Entry types are **inferred from the DSL** (TypeScript inference). v1 does not augment EmDash's `EmDashCollections` module, to avoid colliding with EmDash's own dev typegen.

Out of v1: taxonomies, menus, redirects, widget areas, sections, bylines, comment moderation beyond `commentsEnabled`.

### 5.2 Snapshot

A deterministic, normalized JSON of the desired state (sorted keys, explicit defaults resolved) with format version and a `sha256` checksum. Slug is identity. Keys align with the seed format and OpenAPI bodies where possible.

### 5.3 Migration

`migration.json`: `id` (timestamp + name), `checksum`, `fromSnapshot`, `toSnapshot`, ordered `ops[]`, `destructive` flag, and for destructive migrations an `approval` record (who, when, approved impact per op). It is immutable once committed: editing an applied migration fails `migrate`/`check` (P-07).

### 5.4 Operation catalog & classification (v1)

| Class | Ops | Behaviour |
|------|-----|-----------|
| **safe** | createCollection, createField, createBlockType, compatible updateBlockType, updateCollection (non-identity props), updateField (label, description, validation, options, widget, searchable, indexed, defaultValue), string↔text↔slug type change, reorderCollections, reorderFields | Auto-applied |
| **destructive** | deleteField, deleteCollection | Gated (P-02/P-03, §7) |
| **needs-data-migration** | required/unique flips, translatable flips | **Blocked in MVP** unless M2 verification shows the API accepts them once data is clean; then allowed behind a read-only data precondition check |
| **unsupported** | rename, retype outside string/text/slug, changing a reference's target, relation edits/deletes, inplace/retained block version amends | `generate` fails with guidance (expand/contract / block-versions playbook) |

Rename detection: when one field is deleted and another added in the same diff, `generate` asks (interactively or via `--hints`) and turns it into an expand migration now plus a contract migration later, never a single rename.

### 5.5 Ledger & lock (plugin)

- `migrations`: id, checksum, status (`applied` | `failed` | `baselined`), applied_at, environment label, last_error.
- `steps`: (migration_id, step_index), status, attempt_count, last_error, used to resume after a partial apply.
- Lock: a KV key holding holder_id, fence_token and lease expiry; acquired by compare-and-set, renewed during the run, and every ledger write carries the current fence token.
- Routes (private, Bearer): get ledger, record step/migration, acquire/renew/release lock, drift report (live schema from `ctx.schema` compared with a submitted snapshot checksum or body).

## 6. CLI surface

| Command | I/O | Purpose |
|---------|-----|---------|
| `schema-kit generate [--name] [--hints]` | local only | Load definitions → snapshot → diff against the previous snapshot → write a migration and the new snapshot, regenerate `seed.json`. Interactive destructive confirmation. |
| `schema-kit plan --env <env>` | read-only remote | Pending migrations, per-op classification, destructive impact (counts per locale), check results; markdown output for PR comments. |
| `schema-kit migrate --env <env>` | remote write | Lock → checksum verification → baseline if needed → apply pending ops step by step with GET-before-write idempotency → record ledger → release. |
| `schema-kit check --env <env>` | read-only remote | Fail if the live schema ≠ the committed snapshot, or if ledger checksums ≠ local migrations. |
| `schema-kit check --local` | local only | Definitions ↔ snapshot ↔ migration chain consistent (replaying the migrations yields the snapshot); seed up to date. |

Auth: `EMDASH_URL` + `EMDASH_TOKEN` per environment (token scopes: `schema:write`, plus read access needed for drift and impact counts).

## 7. Apply algorithm & destructive gating

1. Acquire the lease lock (fail fast if held; `--wait` optional).
2. Verify every ledger entry's checksum matches the local migration files.
3. **Baseline**: if the ledger is empty and the live schema equals snapshot N, mark migrations ≤ N as `baselined` (this covers environments bootstrapped from the generated seed).
4. For each pending migration and op: skip if the step is already recorded; GET the current state; if the target state already holds, mark the step done (idempotent); otherwise call REST and record the step.
5. **Destructive op**: auto-approve only if all P-03 checks pass:
   - an approval record exists in the migration (generate-time confirmation);
   - live non-empty value count (all locales) ≤ approved impact;
   - the expand migration that introduced the replacement was applied in an earlier `migrate` run;
   - the deleted element is absent from the definitions (the type-check of the consumer project passes in CI);
   - the same migration id and checksum is `applied` on the configured staging environment;
   - a backup reference is supplied (`--backup-ref` / env). The kit records it but doesn't take backups.

   If any check fails, the CLI exits with a distinct "approval required" status. CI then routes the job through a GitHub Environment with required reviewers. After approval, it reruns with `--approved-by <run>`, which is recorded in the ledger.
6. After the migrations, run drift `check`; release the lock. On failure, record the failed step and error, release the lock, exit non-zero; a rerun resumes from the failed step.

## 8. CI/CD (GitHub Actions)

- **PR**: Biome, typecheck, unit tests, `check --local`, e2e (boot `examples/site` on SQLite, fresh-apply all migrations, `check`), then post the `plan` against staging as a PR comment.
- **Deploy (per env)**: build → `migrate` (Environment gate only when it exits "approval required") → deploy app → `check`.
- The production environment requires the staging rehearsal (P-03).

## 9. Milestones & acceptance criteria

Each milestone is done when **all** its acceptance criteria pass in CI. Cross-cutting criteria for every milestone: Biome clean, `tsc` strict clean, tests for new behaviour, no use of non-OpenAPI EmDash routes, decisions respected.

### M0 — Foundation
Monorepo, tooling, a pinned EmDash test site, and an OpenAPI client.
- `pnpm install && pnpm lint && pnpm typecheck && pnpm test` pass on Node 22 / pnpm 10 from a clean clone.
- `examples/site` boots EmDash **1.6.0** on SQLite non-interactively in CI (setup completed by script) and an API token with the required scopes is created by script.
- The committed `openapi/openapi.json` equals the running site's `/_emdash/api/openapi.json`; generated TS types are committed; CI fails when they diverge.
- The plugin package scaffold builds and validates with `emdash-plugin`; there's no nested `pnpm-workspace.yaml`.
- Verified and recorded in `docs/`: where locale config is available (P-06), whether field updates accept `required`/`unique`/`translatable` flips, and whether `createField` with `defaultValue` fills existing rows.

### M1 — DSL, normalization, snapshot (core)
- The DSL expresses the full v1 surface (§5.1) with full TypeScript inference of entry shapes.
- The validator rejects what EmDash would reject (slug rules, reserved names, indexable types, reference rules, blocks field limits), with actionable messages.
- The snapshot is deterministic: the same definitions in any declaration order produce byte-identical JSON and checksum.
- A generated seed applied to a fresh `examples/site` produces a live schema that equals the snapshot (round-trip test).

### M2 — Diff & migration generation
- Diffing two snapshots yields an ordered op list with correct classification for every row of §5.4 (table-driven tests).
- `generate` writes an immutable migration with checksum, updates the snapshot, and regenerates the seed; running it again with no changes produces nothing.
- Unsupported changes fail with guidance; rename candidates produce an expand migration (plus a documented later contract step) via prompt or `--hints`.
- Destructive ops require generate-time confirmation and record the approved impact.
- `check --local` proves that replaying all migrations from an empty snapshot equals the committed snapshot.

### M3 — Plugin: ledger, lock, drift
- The sandboxed plugin installs on `examples/site` and declares only the capabilities it needs (`schema:read`, its own storage/KV).
- Ledger and step routes persist and read records; every write rejects a stale fence token.
- Lock: concurrent acquirers → exactly one succeeds; an expired lease can be taken over; renewal works (plugin-test host tests).
- The drift route reports differences between live schema and a submitted snapshot; the admin widget shows drift and ledger status.

### M4 — `migrate` (non-destructive) end to end
- On a fresh site, `migrate` applies all safe migrations; afterwards `check` passes.
- A run interrupted mid-migration (killed process or simulated 5xx) resumes on rerun without duplicating ops or failing on "already exists".
- Two concurrent `migrate` runs: one applies, the other exits locked; the ledger is consistent.
- An applied migration edited locally → `migrate` and `check` fail with a checksum error.
- Baseline: a site bootstrapped from the generated seed → `migrate` marks history `baselined` and applies nothing.

### M5 — Drift check & CI pipeline
- Any live schema change made outside the kit (e.g. via the admin or `emdash schema`) makes `check --env` fail, naming the differences.
- The GitHub Actions PR workflow runs everything in §8 and posts the `plan` comment.
- The deploy workflow runs migrate → deploy → check per environment.

### M6 — Destructive changes with automated checks and a human gate
- `plan` reports destructive ops with per-locale impact counts.
- With all P-03 checks passing, a destructive op is applied without human intervention and the evidence is recorded in the ledger.
- With any check failing, `migrate` exits with the "approval required" status, CI pauses on the GitHub Environment gate, and an approved rerun applies it and records the approver.
- Production `migrate` refuses migrations that aren't applied with the same checksum on staging.

**MVP = M0–M7** (D-07).

### M7 — Content backfills
- Backfill steps (copy/transform field values) can be declared in a migration between expand and contract.
- The runner iterates every configured locale with cursor pagination, uses database ids, always sends `_rev`, retries on conflicts, and handles reference writes once per translation group.
- Publish policy P-04: entries with no pending draft are published after the update; entries with a pending draft get the update in the draft, aren't published, and are listed in the run report.
- Rename-as-copy (expand → backfill → contract) works end to end on `examples/site`, including i18n and revision-enabled collections.
- needs-data-migration ops (required/unique/translatable) are enabled when backed by a backfill and a data precondition.

### Later (not scheduled)
Taxonomies in DSL and migrations · ~~block version activation + `migrateBlocks`~~ (B1) · relation edits once EmDash exposes them publicly · bylines/menus/redirects · npm publishing + Changesets · in-process backfill executor for large sites · server-side idempotency keys (EmDash feature request).

## 10. Key risks (owners: implementation planner)

| Risk | Mitigation in plan |
|------|--------------------|
| Partial apply (non-transactional HTTP) | Step ledger + GET-before-write + resume (M4) |
| Concurrent deploys | Lease lock with fence tokens (M3/M4) |
| OpenAPI drift on EmDash upgrade | Pinned version, committed spec, CI equality check (M0) |
| Unknown API behaviour for flips/defaults | M0 verification spikes; classification adjustable in M2 |
| Data loss | Destructive gating + staging rehearsal + backup reference (M6) |
| Admin edits | Policy + drift fails deploy (M5) |
