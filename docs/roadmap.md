# emdash-schema-kit — Roadmap

**Status:** Active (2026-12-01)  
**Authority:** [`decisions.md`](./decisions.md), [`architecture-and-plan.md`](./architecture-and-plan.md)  
**Tracker:** [`issues/`](./issues/)

## Scope

| Phase | Milestones | Goal |
|-------|------------|------|
| **MVP (mandatory)** | M0 → M7 sequential | Code-first schema → checksummed migrations → REST apply + ledger/lock/drift plugin + CI gates + content backfills |
| **Next** | See [`issues/backlog.md`](./issues/backlog.md) | Nice-to-haves after MVP ships |

## Execution protocol

1. One local issue per milestone (`docs/issues/M0-….md` … `M7-….md`).
2. Parent coordinator runs milestones **strictly in order**.
3. Per issue: spawn a **tier-2 coordinator** that:
   - spawns a **planner** first (writes `docs/plans/M<n>-plan.md`, ≤150k context);
   - then one or more **implementers** against that plan (each ≤150k context);
   - then a **final code reviewer** (reads plan + acceptance + diff; reports findings only — no fixes);
   - then a **fixer** that addresses every actionable review finding (or records wontfix with rationale);
   - closes the issue only when acceptance criteria in `architecture-and-plan.md` §9 pass **and** review findings are resolved.
4. Do not reopen locked decisions unless the user explicitly changes them (record in `decisions.md`).
5. No commits/pushes unless the user asks (except the initial docs baseline already approved).

## MVP order

| ID | Issue | Depends on |
|----|-------|------------|
| M0 | [Foundation](./issues/M0-foundation.md) | — |
| M1 | [DSL, normalization, snapshot](./issues/M1-dsl-snapshot.md) | M0 |
| M2 | [Diff & migration generation](./issues/M2-diff-generate.md) *(done)* | M1 |
| M3 | [Plugin: ledger, lock, drift](./issues/M3-plugin.md) | M0 (scaffold); hard dep before M4 |
| M4 | [`migrate` non-destructive E2E](./issues/M4-migrate.md) | M2, M3 |
| M5 | [Drift check & CI](./issues/M5-ci-drift.md) | M4 |
| M6 | [Destructive + human gate](./issues/M6-destructive.md) | M5 |
| M7 | [Content backfills](./issues/M7-backfills.md) | M6 |

## Post-MVP backlog (priority)

Same pipeline as MVP: planner → implementers → reviewer → fixer; sequential.

| ID | Issue | Depends on |
|----|-------|------------|
| B1 | [Block version activation + migrateBlocks](./issues/B1-block-versions.md) | M0–M7 |
| B2 | [Large-site / in-process backfill executor](./issues/B2-large-site-backfill.md) | M7, B1 optional |
| B3 | [Server-side idempotency keys](./issues/B3-idempotency-keys.md) | M4+; EmDash API availability |

Deferred further: taxonomies in DSL, relation edits (when public API exists), bylines/menus/redirects migrations, npm publish + Changesets. Details in [`issues/backlog.md`](./issues/backlog.md).
