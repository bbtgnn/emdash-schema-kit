# M6 Plan — Destructive changes + human gate

**Status:** Implemented.  
**Issue:** [`docs/issues/M6-destructive.md`](../issues/M6-destructive.md)  
**Authority:** [`docs/decisions.md`](../decisions.md) (P-02, P-03, P-06, P-07, T-05, T-08), [`docs/architecture-and-plan.md`](../architecture-and-plan.md) §7 step 5, §8 deploy, §9 M6.  
**Depends on:** M5 (`plan`, `deploy.yml`, named drift, CI).  
**Prior plans:** [`M5-plan.md`](./M5-plan.md) §11 M6 follow-ups; [`M4-plan.md`](./M4-plan.md) destructive refuse.  
**Verification:** [`docs/m0-api-verification.md`](../m0-api-verification.md) (P-06 locales), OpenAPI `listContent` / `deleteField` / `deleteCollection`.  
**Out of scope:** M7 backfills / `needs-data-migration` apply; taking actual backups (kit only records `--backup-ref`); npm publish / Changesets; interactive generate prompts beyond existing flags.

Do **not** reopen locked decisions. Destructive auto-apply only when **all** P-03 automated checks pass; otherwise exit **approval-required** and route CI through a GitHub Environment with reviewers. **Production staging rehearsal is a hard gate** (acceptance) — `--approved-by` does **not** bypass it. P-07 checksum immutability unchanged.

---

## 0. Module seams (`@bbtgnn/emdash-schema-kit-core` + `@bbtgnn/emdash-schema-kit-cli` + `.github`)

| Module | Interface (callers learn) | Implementation | Depth |
|--------|---------------------------|----------------|-------|
| **resolve-locales** | `resolveLocales(root) → { defaultLocale, locales }` | P-06: `.emdash/migrations.json` `i18n` if present, else `astro.config` `i18n`; never kit-owned | Deep policy, thin IO |
| **impact-counter** | `countDestructiveImpact(op, locales, client) → { perLocale, total }` | `listContent` cursor pages; `status=all` | Deep: content semantics |
| **destructive-gate** | `evaluateP03(ctx) → { ok } \| { failed: CheckFailure[] }` | Six checks (§3); pure-ish over injected deps | Deep: P-03 |
| **expand-prereq** | `resolveExpandPrerequisites(migration, localMigrations) → string[] \| "n/a"` | `expandsFrom` / heuristic / N/A (§3.3) | Deep convention |
| **definitions-absent** | `assertDeletedAbsentFromSnapshot(op, tipSnapshot)` | Tip `schema/snapshot.json` lacks deleted field/collection | Thin |
| **staging-rehearsal** | `assertStagingApplied(id, checksum, stagingLedger)` | Same id+checksum `applied`\|`baselined` | Thin |
| **op-apply** | `deleteField` / `deleteCollection` GET-before-write + DELETE | OpenAPI delete ops; 404 after GET-missing = alreadyHeld | Extend M4 deep |
| **apply-engine** | Destructive path: gate → apply → ledger `approvedBy`/`backupRef`; exit 3 | Replace hard refuse; keep needs-data refuse | Deep |
| **plan / plan-markdown** | Per-locale impact table in report + markdown | Call impact-counter; drop M6 placeholder | Extend M5 |
| **migrate / bin** | `--approved-by`, `--backup-ref`; env `BACKUP_REF`, staging auth | Wire into `runMigrate` / `ApplyEngineOptions` | Facade |
| **workflows** | `deploy.yml` approval-required branch | Exit 3 → Environment reviewers → rerun | Ops |

**Hard rules**

- `needs-data-migration` ops: still **refuse** (exit 1, code `needs-data`) until M7 — do not enter approval-required path.
- Kit never takes backups; only records `backupRef`.
- Staging hard gate for `--env production` (or label `production`): always enforced, even with `--approved-by`.
- Migrate does **not** run consumer `tsc`; definitions-absent uses committed tip snapshot (§3.4). CI typecheck remains the human-facing proof that defs compile.

---

## 1. Public CLI surface

| Command | Behaviour |
|---------|-----------|
| `schema-kit plan --env <label> …` | Unchanged entry; destructive pending ops gain **per-locale impact counts** (+ total) via content API |
| `schema-kit migrate --env <label> [--root] [--wait] [--holder-id] [--approved-by <who>] [--backup-ref <ref>] [--staging-env <label>]` | Applies safe + gated destructive; see exit codes |
| `schema-kit check --env` / `--local` | Unchanged (P-07 still fails on edited applied migrations) |

**Auth / env**

| Var / flag | Purpose |
|------------|---------|
| `EMDASH_URL` / `EMDASH_TOKEN` | Target env (existing) |
| `--backup-ref` / `BACKUP_REF` | Required for any destructive apply (auto or human) |
| `--approved-by <who>` | Human override after Environment gate; recorded in ledger |
| `--staging-env` (default `staging`) | Ledger label on staging site |
| `STAGING_EMDASH_URL` / `STAGING_EMDASH_TOKEN` | Staging plugin ledger read for production rehearsal |

Help text: document that `--approved-by` bypasses failed **auto** P-03 checks except production staging hard gate; `BACKUP_REF` still required for destructive.

### Exit codes (normative)

| Code | Meaning |
|------|---------|
| 0 | Success |
| 1 | Generic failure (apply, drift, checksum, usage, plugin, **needs-data refuse**) |
| 2 | Lock held |
| 3 | **Approval required** (distinct; structured stderr) |

### `ApplyResult` codes

- Add `"approval-required"` with `exitCode: 3` and `failedChecks: […]`.
- Add `"needs-data"` (exit 1) for M7-blocked ops.
- Remove hard `"destructive"` refuse for gated deletes (replace with gate → apply or approval-required). Keep `"destructive"` only if needed as alias — **prefer drop** once gate lands; update M4 tests accordingly.

---

## 2. File tree (new/changed)

```text
packages/core/src/ops/
└── types.ts                         # optional expandsFrom?: string[] on MigrationBody

packages/cli/src/
├── env/
│   ├── resolve-auth.ts              # optional staging auth helper export
│   └── resolve-locales.ts           # NEW (P-06)
├── content/
│   └── list-content.ts              # NEW thin OpenAPI listContent helper (optional)
├── apply/
│   ├── impact-counter.ts            # NEW
│   ├── destructive-gate.ts          # NEW evaluateP03
│   ├── expand-prereq.ts             # NEW
│   ├── definitions-absent.ts        # NEW
│   ├── staging-rehearsal.ts         # NEW
│   ├── idempotent-schema-writer.ts  # deleteField / deleteCollection
│   ├── apply-engine.ts              # §7.5 gate + exit 3 + ledger evidence
│   └── types.ts                     # exit 3, approval-required, options flags
├── migrate/
│   └── run-migrate.ts               # pass approvedBy, backupRef, staging client
├── plan/
│   ├── plan-report.ts               # impact fields on pending ops
│   ├── run-plan.ts                  # call impact-counter
│   └── render-plan-markdown.ts      # replace M6 placeholder
└── bin.ts                           # flags + help + exit 3
├── generate/
│   └── run-generate.ts              # set expandsFrom when deferredContract → later contract (§3.3)

packages/cli/tests/
├── env/resolve-locales.test.ts
├── apply/
│   ├── impact-counter.test.ts
│   ├── destructive-gate.test.ts     # matrix each P-03 fail/pass
│   ├── expand-prereq.test.ts
│   ├── staging-rehearsal.test.ts
│   ├── idempotent-schema-writer-delete.test.ts
│   └── apply-engine.test.ts         # extend: auto / approval-required / approved-by / prod staging
├── plan/
│   └── render-plan-markdown.test.ts # locale impact table
└── e2e/
    └── destructive-empty-impact.e2e.test.ts  # gated optional

.github/workflows/
└── deploy.yml                       # migrate → (exit 3) migrate-approved → deploy → check

docs/
├── ci-staging.md                    # document destructive Environment + staging secrets
└── issues/M6-destructive.md         # status planned (this milestone)
```

No plugin schema/ledger shape change required — `approvedBy` / `backupRef` already on record + zod routes.

---

## 3. P-03 destructive gate (algorithm)

When a pending migration has `destructive` ops (or any `class === "destructive"`), **before** applying its ops:

```
backupRef = opts.backupRef ?? env.BACKUP_REF
approvedByFlag = opts.approvedBy

checks = evaluateP03({ migration, localMigrations, tipSnapshot, locales,
                       contentClient, targetLedger, stagingLedger?, isProduction })

if all checks pass:
  apply ops (op-apply deletes)
  recordMigration(applied, approvedBy: "p03-auto", backupRef)
else if approvedByFlag present:
  # bypass failed auto-checks EXCEPT production staging hard gate
  if isProduction && staging check failed → fail exit 1 (not 3)
  if !backupRef → fail exit 1 usage
  apply ops
  recordMigration(applied, approvedBy: approvedByFlag, backupRef)
else:
  release lock; return approval-required exit 3 + failedChecks on stderr
```

Safe migrations in the same pending queue: apply as today. If a later migration is destructive and fails gate, earlier safe ones in this run may already be applied (resume-safe) — document; do not partially apply ops inside the failing destructive migration.

`needs-data-migration` anywhere in a pending migration → fail fast exit 1 `needs-data` (unchanged intent from M4 refuse).

### 3.1 Check #1 — Approval record (generate-time)

Pass iff `migration.approval` exists with non-empty `impact[]` covering every destructive op (ApprovalImpact `bindDeletes` / `covers`; generate-time confirm normalizes CLI impact then binds the same way).

### 3.2 Check #2 — Live impact ≤ approved

For each `approval.impact` row:

1. Resolve locales via `resolveLocales(root)`.
2. Count non-empty values **per locale**, sum → `total`.
3. Pass iff `total ≤ maxNonEmptyValues`.

**Counting rules**

| Op | Per locale |
|----|------------|
| `deleteField` | Page `listContent` (`status=all`, `locale`, `limit=100`, cursor). Count items where `data[field]` is non-empty: not `null`/`undefined`/`""`; arrays/objects non-empty; numbers/booleans always count. |
| `deleteCollection` | Always page to completion and count items; treat response `total` as consistency hint only (do not short-circuit). |

If `total` is absent, always page to completion. Cap pages defensively (e.g. 10k items) with clear error if exceeded.

### 3.3 Check #3 — Expand migration applied (convention)

**Generate-time (preferred, forward path):** when a later `generate` produces a contract/delete whose target matches an earlier local migration’s `deferredContract` note (same field/collection slug), set on the **new** destructive migration body:

```ts
expandsFrom?: string[]  // prerequisite migration ids (expand that introduced replacement)
```

Checksum of that new file includes the field (normal body hashing). Do **not** rewrite already-committed migrations (P-07).

**Fallback heuristic (M6, for migrations without `expandsFrom`):**

1. For each delete target, scan earlier local migrations (id &lt; current) for `deferredContract` notes whose `target` matches the deleted field/collection **or** for `createField`/`createCollection` that introduced a rename replacement referenced in an expand migration’s `deferredContract` message/metadata.
2. Collect those earlier migration ids as prerequisites.
3. Each prerequisite must be `applied` or `baselined` on the **target** ledger.

**Pure delete (no replacement):** if neither `expandsFrom` nor heuristic finds a prerequisite → treat expand-check as **N/A / pass**. Document in gate result as `expand: n/a`. Other P-03 checks still apply.

### 3.4 Check #4 — Deleted element absent from definitions

Migrate cannot run consumer `tsc`. Normative migrate check:

- Load committed tip `schema/snapshot.json` at `--root`.
- For `deleteField`: tip must **not** contain that field on the collection.
- For `deleteCollection`: tip must **not** contain that collection slug.

This proves generate already removed the element from definitions→snapshot. CI `pnpm typecheck` remains the compile-time consumer proof; document in `ci-staging.md` / plan comment footer — migrate does not invoke tsc.

### 3.5 Check #5 — Staging rehearsal

| Target `--env` | Behaviour |
|----------------|-----------|
| `production` (exact label, case-sensitive) | **Required.** Fetch staging ledger via `STAGING_EMDASH_URL` + `STAGING_EMDASH_TOKEN` + `--staging-env` (default `staging`). Pass iff staging has same `id` + same `checksum` with status `applied` \| `baselined`. Missing staging auth → fail check (auto → exit 3; with `--approved-by` → still **exit 1** hard refuse). |
| Any other label | N/A / pass unless staging URL+token **both** set — then optionally verify (soft); default **skip** to avoid surprising local runs. |

**Hard gate:** for production, staging failure is **never** bypassed by `--approved-by` (acceptance: “Production migrate refuses migrations not applied with same checksum on staging”).

### 3.6 Check #6 — Backup reference

Pass iff `--backup-ref` or `BACKUP_REF` is non-empty string. Kit records only; no backup API calls.

### 3.7 Human override (`--approved-by`)

Bypasses failed checks **#1–#4 only**. Still requires **#6** (`backup-ref` / `BACKUP_REF`). **Never** bypasses production **#5**. When override applies, ledger `approvedBy` = flag value (e.g. `github-actor` or run id). Auto success uses `approvedBy: "p03-auto"`.

Stderr for exit 3 (machine-friendly + human):

```
approval-required: migration <id>
- approval: pass|fail — …
- impact: fail — posts.legacy total=12 > max=0 (en=5, fr=7)
- expand: n/a|pass|fail — …
- definitions: …
- staging: …
- backup-ref: …
```

---

## 4. Op → REST (destructive)

| Op | Idempotent probe | Write |
|----|------------------|-------|
| `deleteField` | `GET …/fields/{fieldSlug}`; if 404 → alreadyHeld | `DELETE …/collections/{slug}/fields/{fieldSlug}` |
| `deleteCollection` | `GET …/collections/{slug}`; if 404 → alreadyHeld | `DELETE …/collections/{slug}` |

On DELETE 404 after probe said exists: treat as race → re-GET; if gone, success. Other errors fail step.

---

## 5. `plan` impact section

Replace `_Destructive impact counts: M6_` with:

```markdown
#### Impact (`deleteField` posts.legacy)
| locale | non-empty |
| --- | ---: |
| en | 5 |
| fr | 7 |
| **total** | **12** (approved max: 0)
```

If content API fails, show error line but still render plan (exit 0 for PR comment job). Non-destructive pending migrations: omit impact table.

---

## 6. Deploy workflow (Environment gate only when exit 3)

**Normative pattern** (update `.github/workflows/deploy.yml`):

```text
jobs:
  migrate:
    # Use Environment for secrets ONLY — repo setting: do NOT put required
    # reviewers on staging/production for routine migrate. Reviewers live on
    # destructive-approval (or <env>-destructive-approval).
    environment: ${{ inputs.environment }}
    outputs:
      approval_required: ${{ steps.mig.outputs.approval_required }}
    steps:
      - … checkout, pnpm, require secrets …
      - id: mig
        run: |
          set +e
          pnpm schema-kit migrate --env "$ENV" --root "$KIT_ROOT"
          code=$?
          set -e
          if [ "$code" -eq 0 ]; then
            echo "approval_required=false" >> "$GITHUB_OUTPUT"
            exit 0
          fi
          if [ "$code" -eq 3 ]; then
            echo "approval_required=true" >> "$GITHUB_OUTPUT"
            exit 0   # soft-continue to gated job
          fi
          exit "$code"

  migrate-approved:
    needs: migrate
    if: needs.migrate.outputs.approval_required == 'true'
    environment: destructive-approval   # required reviewers configured in GitHub
    env:
      BACKUP_REF: ${{ vars.BACKUP_REF || secrets.BACKUP_REF }}
      STAGING_EMDASH_URL: ${{ secrets.STAGING_EMDASH_URL }}
      STAGING_EMDASH_TOKEN: ${{ secrets.STAGING_EMDASH_TOKEN }}
    steps:
      - … same setup …
      - run: >
          pnpm schema-kit migrate --env ${{ inputs.environment }} --root "$KIT_ROOT"
          --approved-by "${{ github.actor }}@${{ github.run_id }}"
          --backup-ref "$BACKUP_REF"

  deploy-check:
    needs: [migrate, migrate-approved]
    if: |
      always() &&
      needs.migrate.result == 'success' &&
      (needs.migrate.outputs.approval_required != 'true' || needs.migrate-approved.result == 'success')
    environment: ${{ inputs.environment }}
    steps:
      - deploy placeholder
      - schema-kit check --env …
```

Document in `docs/ci-staging.md`: create GitHub Environment `destructive-approval` with required reviewers; keep `staging`/`production` reviewer-free for auto P-03 path; production Environment secrets must include staging URL/token for hard gate.

---

## 7. Ordered implementation steps

| Step | Do | Done when |
|------|-----|-----------|
| 1 | `resolveLocales` + unit tests (fixture `.emdash/migrations.json` + astro fallback) | P-06 table covered |
| 2 | `impact-counter` + listContent helper; unit with mocked client | Field + collection counts; pagination; empty |
| 3 | `expand-prereq` + optional `expandsFrom` on generate when linking deferredContract→contract | Unit: explicit / heuristic / N/A |
| 4 | `definitions-absent` + `staging-rehearsal` helpers | Unit pass/fail |
| 5 | `destructive-gate` matrix (each check fail alone + all pass) | Table tests green |
| 6 | `op-apply` deleteField/deleteCollection GET-before-write | Unit mock OpenAPI |
| 7 | `apply-engine`: gate path, exit 3, `--approved-by`, ledger `approvedBy`/`backupRef`, needs-data still exit 1; production staging hard refuse | Engine tests replace old hard destructive refuse |
| 8 | `runMigrate` + `bin.ts` flags; help; process exit 3 | CLI smoke |
| 9 | `plan` impact + markdown tests | Placeholder gone; locale table present |
| 10 | `deploy.yml` + `ci-staging.md` Environment docs | Workflow expresses approval branch |
| 11 | Optional gated e2e: empty-impact destructive auto-apply | Acceptance #2 reproducible when site available |
| 12 | Acceptance sweep: biome, tsc, unit CI green | §9 checklist |

---

## 8. Acceptance mapping

| Criterion | Proof |
|-----------|--------|
| `plan` reports destructive ops with per-locale impact counts | `render-plan-markdown.test.ts` + `run-plan` unit with mocked listContent |
| All P-03 checks pass → destructive applied without human gate; evidence in ledger | `destructive-gate` all-pass + `apply-engine` asserts `approvedBy === "p03-auto"` and `backupRef` on `ledgerRecordMigration` |
| Any check fails → distinct approval-required; CI Environment path; approved rerun records approver | Engine exit 3 + `failedChecks`; `deploy.yml` `migrate-approved`; unit with `--approved-by` records flag value |
| Production migrate refuses migrations not applied with same checksum on staging | `staging-rehearsal` + engine: production + missing/mismatched staging → fail even with `--approved-by` |

Cross-cutting: P-07 unchanged; A-02 OpenAPI-only schema writes; no needs-data apply; T-03/T-04/T-05.

---

## 9. Tests

| Layer | Scope |
|-------|--------|
| **Unit** | Locales; impact counter; expand-prereq; definitions-absent; staging-rehearsal; **destructive-gate matrix**; op-apply deletes; apply-engine auto / exit 3 / approved-by / prod staging hard / needs-data refuse |
| **Unit** | plan markdown impact table |
| **E2E (gated)** | Empty approved impact + empty content → auto-apply destructive if feasible on `examples/site` |
| **CI** | Existing quality jobs; deploy workflow structurally includes approval job (may soft-skip without secrets) |

---

## 10. M7 follow-ups (do not implement in M6)

- Apply `needs-data-migration` when backed by backfill + precondition.
- Expand → backfill → contract runner (locales, `_rev`, P-04 publish policy).
- Optional: persist richer impact evidence on ledger steps.
- Optional: `expandsFrom` backfill tool for old migrations (manual regenerate — never rewrite applied checksums).

---

## 11. Risks

| Risk | Mitigation |
|------|------------|
| `listContent.total` missing / wrong | Always page; treat `total` as hint only when consistent |
| Large content slow in plan/migrate | Shared counter; document timeout; page cap with explicit error |
| GitHub Environment reviewers on every production deploy | Separate `destructive-approval` env; document repo settings |
| Staging secrets absent in local prod dry-run | Clear exit 1 / check fail messages naming `STAGING_EMDASH_*` |
| Old migrations lack `expandsFrom` | Heuristic + N/A for pure deletes |
| Partial apply before exit 3 | Gate **before** first op of destructive migration; lock released; resume after approval |
| `--approved-by` misuse locally | Still need backup-ref; prod staging hard gate; CI records actor@run_id |
| Non-empty definition for weird field types | Document counting rules; prefer false-positive (count) over silent undercount |

---

## 12. Decisions locked for implementers (minimize open questions)

1. **Exit 3** = approval-required; status code `approval-required`.
2. **Production staging rehearsal is a hard gate** — `--approved-by` does not bypass.
3. **`approvedBy`:** `p03-auto` vs `--approved-by` value; always set `backupRef` on destructive apply.
4. **`expandsFrom?: string[]`** optional on migration body; heuristic + N/A as specified.
5. **Definitions check** = tip snapshot absence, not tsc-in-migrate.
6. **`--env production`** exact label triggers staging requirement.
7. **Deploy:** soft-continue on exit 3 → `destructive-approval` Environment job → rerun with `--approved-by`.
