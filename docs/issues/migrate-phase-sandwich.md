# Issue: migrate `--phase` sandwich (pre → deploy → post)

**Status:** locked for implementation  
**Date:** 2026-12-03  
**Audience:** kit CLI + consumer deploy docs  
**Origin:** consumer CI / spaghettiabc `schema:apply --phase pre|post` gap

---

## Problem

`schema-kit migrate` applies **all** pending migrations in one run. Expand → backfill → contract are separate migrations (good), but if they are all pending, one migrate applies the contract delete before the site has deployed dual-support (or post-contract) app code.

Old spaghettiabc-website deploy sandwich:

1. `schema:apply --phase pre` (additive)
2. deploy Worker
3. `schema:apply --phase post` (destructive deletes)
4. `schema:verify`

The kit has no equivalent. Maintainers must keep contract off the tip until the app is ready — easy to get wrong once both migrations are pending on `main`.

Quiet-hour “briefly break the site” is not a substitute for the sandwich (editors, APIs, incomplete backfill).

---

## Goal

Consumer deploy can:

1. `check --local [--forbid-wip]`
2. `migrate --phase pre`
3. deploy app
4. `migrate --phase post`
5. `check --env`

Default `migrate` (no `--phase`) stays “apply all pending” for local/dev and simple sites.

---

## Locked decisions

### Surface

- Flag: **`--phase pre | post`** on `schema-kit migrate` (and later `plan`, same filter).
- Omit `--phase` → current behavior (all pending).
- Invalid / missing value with `--phase` → usage error, exit 1.

### Granularity

- **Migration-grained**, not op-grained.
- Never partially apply a migration.
- Generate recipes already keep expand / backfill-only / contract as separate migrations; do not invent mid-migration splits.

### Classification

A pending migration is:

| Phase | When |
|-------|------|
| **post** | `migration.destructive === true` **or** any op has `class === "destructive"` (e.g. `deleteField`, `deleteCollection`) |
| **pre** | everything else (safe schema ops, backfill-only same-tip migrations, activate / createBlockTypeVersion, etc.) |

Backfill-only migrations are **pre** (must run before contract delete).

### Selection

- `--phase pre`: walk pending in order; apply while classifier is pre; **stop** at first post (leave it and later pendings untouched).
- `--phase post`: walk pending in order; **skip** pre; apply post. If a pre is still pending before a post, **fail** with a clear error (“run `--phase pre` first”) — do not skip over an unapplied expand to delete.
- Default (no phase): apply all pending in order (unchanged).

### Lock, ledger, gates

- Same lease lock, ledger, idempotent steps, P-03, staging rehearsal, backup-ref as today.
- `--phase post` still runs full destructive gating on those migrations.
- Expand prerequisite for contract: expand must already be `applied`/`baselined` on the target ledger (satisfied if `--phase pre` ran earlier in the same deploy, or in a prior deploy).

### Exit / noop

- Phase with nothing to apply for that selection → success noop (exit 0), message that phase had no pending work.
- `--phase post` blocked because earlier pre still pending → failure (exit 1), not silent skip.

### Out of scope (this issue)

- Plugin / ledger schema changes.
- Changing expand → backfill → contract **generate** recipes.
- EmDash core migrations / wrangler / D1 Time Travel (site owns backup bookmark; kit still records `BACKUP_REF`).
- Op-grained pre/post inside one migration.
- Auto-pausing migrate mid-run to wait for deploy (CI/CD orchestrates the sandwich).
- Full throwaway `schema:rehearse` equivalent.

---

## Acceptance criteria

1. CLI: `migrate --phase pre|post` documented in `--help`.
2. Unit/integration tests:
   - pending expand + backfill + contract → `pre` applies expand+backfill, leaves contract pending;
   - then `post` applies contract;
   - `post` while expand still pending → error;
   - no `--phase` applies all three;
   - empty phase → noop exit 0.
3. Optional follow: `plan --phase pre|post` uses the same classifier/selection (can be same PR or immediate follow-up).
4. Consumer docs: getting-started (or dedicated consumer CI section) shows PR forbid-WIP workflow **and** deploy sandwich YAML (pre → deploy → post → `check --env`).
5. Backfills playbook rename recipe: note deploy between pre and post when contract is pending in the same release train; do not claim maintainers must only split by keeping contract off the branch.

---

## Implementation sketch (non-binding)

- Shared helper: `classifyMigrationPhase(doc) → "pre" | "post"` + `selectPendingForPhase(pending, phase)`.
- Wire into apply session / migrate facade before the apply loop.
- Bin: `--phase <pre|post>` on migrate (and plan when added).
- Reuse existing `destructive` / op.class checks already used by apply-engine.

---

## Consumer deploy sketch

```text
check --local --forbid-wip
migrate --env <label> --phase pre
# deploy Worker / app
migrate --env <label> --phase post   # may exit 3 → destructive-approval Environment
check --env <label>
```

---

## Open questions

_None locked open._ Optional later: should `pre` apply pre migrations that appear *after* a post in the chain (should not happen if generate order is correct)? Locked answer: **stop at first post** — do not apply later pres in that run.
