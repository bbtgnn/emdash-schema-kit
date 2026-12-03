# Monorepo CI & deploy (maintainers)

Notes for **this repository’s** GitHub Actions — not a consumer site guide. Site authors: [CI setup](./getting-started.md#7-ci-setup) in getting started.

## PR CI

`.github/workflows/ci.yml` on pull_request / push to `main`.

| Job | Role |
|-----|------|
| `monorepo` | lint, build, typecheck, test, plugin validate, `check --local` on the **ci-kit fixture** |
| `emdash-e2e` | boot `examples/site`, OpenAPI sync, CLI e2e; on PRs, post `plan --env staging` as a comment. Content-feature coverage map: [migrate-content-matrix](./migrate-content-matrix.md). |

**“Staging” in PR jobs** means the ephemeral site on `http://127.0.0.1:4321` (token from `examples/site/scripts/create-api-token.sh`). No remote staging secrets. Plan comments must say: *Rehearsal target: ephemeral local site (no remote staging secrets).*

Kit root for fixture check/plan: `packages/cli/tests/fixtures/ci-kit`.

```bash
pnpm schema-kit check --local --root packages/cli/tests/fixtures/ci-kit
pnpm schema-kit plan --env staging --root packages/cli/tests/fixtures/ci-kit
```

Use `pnpm schema-kit` (Vite SSR runner). Do not invoke the package bin against raw workspace TypeScript.

### Remote staging (optional later)

When GitHub Environment `staging` has `STAGING_EMDASH_URL` / `STAGING_EMDASH_TOKEN`, wire them in `ci.yml` / `deploy.yml` to override the ephemeral URL/token for PR rehearsal. Until then, leave them unused in PR jobs. Production migrate still uses those secrets as the staging-rehearsal hard gate (below).

## Deploy

`.github/workflows/deploy.yml` — `workflow_dispatch` only.

| Job | Role |
|-----|------|
| `migrate` | `schema-kit migrate --env`; soft-continues on exit **3** (`approval_required=true`) |
| `migrate-approved` | Only when approval required; Environment `destructive-approval`; `--approved-by` + `--backup-ref` |
| `deploy-check` | Deploy placeholder + `schema-kit check --env` |

`--root` is still the ci-kit fixture until a real consumer schema root exists in-repo.

### Environments

| Environment | Reviewers | Secrets / vars |
|-------------|-----------|----------------|
| `staging` | **None** | `EMDASH_URL`, `EMDASH_TOKEN`; optional `BACKUP_REF` |
| `production` | **None** | `EMDASH_URL`, `EMDASH_TOKEN`; **`STAGING_EMDASH_*`** for rehearsal gate; `BACKUP_REF` |
| `destructive-approval` | **Required** | Target `EMDASH_*`, `BACKUP_REF`, staging secrets when approving prod |

Do not put required reviewers on `staging` / `production`. Exit-3 paths pause on `destructive-approval` only.

| Name | Where | Purpose |
|------|-------|---------|
| `EMDASH_URL` / `EMDASH_TOKEN` | staging & production | Target site |
| `BACKUP_REF` | Environment | Required for any destructive migrate |
| `STAGING_EMDASH_URL` / `STAGING_EMDASH_TOKEN` | production (and migrate-approved for prod) | Staging ledger for production rehearsal — `--approved-by` does **not** bypass a failed staging check |

```bash
export BACKUP_REF=manual-backup-ref
pnpm schema-kit migrate --env production --root "$KIT_ROOT" \
  --approved-by "you@local" --backup-ref "$BACKUP_REF"
```
