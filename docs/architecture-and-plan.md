# Architecture

**Status:** Locked (2026-12-01). Must not contradict [`decisions.md`](./decisions.md).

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

## 5.4 Operation catalog & classification (v1)

| Class | Ops | Behaviour |
|------|-----|-----------|
| **safe** | createCollection, createField, createBlockType, compatible updateBlockType, updateCollection (non-identity props), updateField (label, description, validation, options, widget, searchable, indexed, defaultValue), string↔text↔slug type change, reorderCollections, reorderFields, createMenu, updateMenu, replaceMenuItems | Auto-applied |
| **destructive** | deleteField, deleteCollection, deleteMenu | Gated (P-02/P-03, §7) |
| **needs-data-migration** | required/unique flips, `translatable: true→false` | **Blocked via REST** on EmDash 1.6.0 (`FIELD_UPDATE_REQUIRES_MIGRATION`, even on empty collections). Kit rewrites to **expand → backfill → contract** (replacement slug); apply refuses leftover needs-data ops. Only `translatable: false→true` is accepted in-place. |
| **unsupported** | rename, retype outside string/text/slug, changing a reference's target, relation edits/deletes, inplace/retained block version amends | `generate` fails with guidance (expand/contract / block-versions playbook) |

Rename detection: when one field is deleted and another added in the same diff, `generate` asks (interactively or via `--hints`) and turns it into an expand migration now plus a contract migration later, never a single rename.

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
