---
id: M4
title: migrate non-destructive E2E
status: done
depends_on: [M2, M3]
plan: docs/plans/M4-plan.md
---

# M4 — `migrate` (non-destructive) end to end

## Goal

Apply engine: lock → checksum → baseline → idempotent step apply → ledger.

## Acceptance

- [x] Fresh site: `migrate` applies safe migrations; `check` passes
- [x] Interrupted run resumes without duplicating ops / “already exists” failures *(live idempotent re-run = noop; mid-run resume covered by `apply-engine` unit)*
- [x] Concurrent migrates: one applies, other locked; ledger consistent
- [x] Edited applied migration → checksum failure on migrate/check
- [x] Seed-bootstrapped site → baseline; applies nothing *(empty ledger + live≡snapshot)*

## Log

- 2026-12-01: opened
- 2026-12-01: plan written (`docs/plans/M4-plan.md`); status → implementing
- 2026-12-01: Step 6 e2e — gated vitest `packages/cli/tests/e2e/migrate-acceptance.e2e.test.ts` proven against live `examples/site`
- 2026-12-01: review → fix (plugin envelope unwrap, nested createCollection fields, collections-scoped drift, destructive refuse unit); e2e re-verified 4/4; status → **done**


### How to run e2e

```bash
cd examples/site
RESET_DB=1 bash scripts/setup-noninteractive.sh   # boots site; leave it running
bash scripts/create-api-token.sh                  # includes admin scope for plugin routes
export EMDASH_URL=http://127.0.0.1:4321
export EMDASH_TOKEN="$(cat .emdash-token)"

# from repo root
pnpm --filter @bbtgnn/emdash-schema-kit-cli exec vitest run tests/e2e/migrate-acceptance.e2e.test.ts
```

Without `EMDASH_URL` / `EMDASH_TOKEN`, the suite **skips** (unit suite stays green).

Notes:

- Disposable collection slugs use prefix `sk_m4_*` (seed posts/pages can remain).
- Token must include `admin` — private plugin lock/ledger/drift routes require it (EmDash plugin API auth).
- Plugin HTTP responses are REST-enveloped `{ success, data }`; CLI client unwraps them.
