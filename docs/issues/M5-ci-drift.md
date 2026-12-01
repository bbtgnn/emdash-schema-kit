---
id: M5
title: Drift check & CI pipeline
status: done
depends_on: [M4]
plan: docs/plans/M5-plan.md
---

# M5 — Drift check & CI pipeline

## Goal

Fail deploy/CI on live≠snapshot; GitHub Actions PR + deploy workflows per architecture §8.

## Acceptance

- [x] Outside-kit schema change → `check --env` fails with named diffs
- [x] PR workflow: lint/typecheck/tests/`check --local`/e2e + `plan` PR comment
- [x] Deploy workflow: migrate → deploy → check per environment

## Log

- 2026-12-01: opened
- 2026-12-01: `docs/plans/M5-plan.md` written (Planner); status → implementing
- 2026-12-01: **Implementer A** completed plan steps **1, 2, 3, 7** (no workflow edits):
  - Step 1: `formatDriftDiff` + `diffNormalizedSchemas` in core; unit tests
  - Step 2: `runCheckEnv` emits named drift lines; `check-env-drift.test.ts`
  - Step 3: `schema-kit plan --env` (`runPlan` / `renderPlanMarkdown` / bin wire); unit tests
  - Step 7: gated e2e `drift-outside-kit.e2e.test.ts` + `mutateLiveAddField` helper
- 2026-12-01: Implementer B — steps 4–6: committed `packages/cli/tests/fixtures/ci-kit/` (empty→posts `check --local` chain); `scripts/schema-kit.mjs` + root `pnpm schema-kit` for CI CLI invoke; extended `.github/workflows/ci.yml` (check --local, e2e vitest, PR plan comment on ephemeral site); added `.github/workflows/deploy.yml` (dispatch staging|production, migrate→deploy stub→check, secrets fail-fast); `docs/ci-staging.md`
- 2026-12-01: Final review **PASS_WITH_NITS** → Fixer: Biome clean (incl. ci-kit JSON + pre-existing format); plan-comment `continue-on-error` + `always()` post; token redaction assertions; `schema-kit.mjs` awaits `main()`
- 2026-12-01: Coordinator verified `pnpm lint` / `typecheck` / core+cli unit tests / `check --local` on ci-kit; acceptance checked; status → **done**

### How to verify

```bash
pnpm lint && pnpm typecheck && pnpm test
pnpm schema-kit check --local --root packages/cli/tests/fixtures/ci-kit

# Outside-kit named drift (gated e2e — needs booted examples/site + token):
cd examples/site && RESET_DB=1 KEEP_RUNNING=1 bash scripts/setup-noninteractive.sh
bash scripts/create-api-token.sh
export EMDASH_URL=http://127.0.0.1:4321 EMDASH_TOKEN="$(cat .emdash-token)"
pnpm --filter @bbtgnn/emdash-schema-kit-cli exec vitest run tests/e2e

# Plan against ephemeral staging label:
pnpm schema-kit plan --env staging --root packages/cli/tests/fixtures/ci-kit
```

See also `docs/ci-staging.md` and workflow headers in `.github/workflows/{ci,deploy}.yml`.
