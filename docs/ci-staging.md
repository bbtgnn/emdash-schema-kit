# CI staging & deploy notes (M5 / M6)

## What “staging” means in PR CI

PR workflows treat **staging** as the ephemeral `examples/site` booted in GitHub Actions:

- `EMDASH_URL=http://127.0.0.1:4321`
- Token from `examples/site/scripts/create-api-token.sh` (no GitHub staging secrets)

The plan PR comment header must state: *Rehearsal target: ephemeral local site (no remote staging secrets).*

## Future remote staging

When GitHub Environment `staging` has:

- `STAGING_EMDASH_URL`
- `STAGING_EMDASH_TOKEN`

…wire them in `.github/workflows/ci.yml` / `deploy.yml` to override the ephemeral URL/token for PR rehearsal. Until then, leave them unused in PR jobs.

For **production** migrate, those same secrets are the hard staging-rehearsal gate (see below) — configure them on the Environments that run production migrate.

## CLI in CI / local

Workspace packages export TypeScript; the `schema-kit` package bin (`--experimental-strip-types`) cannot resolve `.js` import paths against `.ts` sources. Use the Vite SSR runner:

```bash
pnpm schema-kit check --local --root packages/cli/tests/fixtures/ci-kit
pnpm schema-kit plan --env staging --root packages/cli/tests/fixtures/ci-kit
pnpm schema-kit migrate --env staging --root packages/cli/tests/fixtures/ci-kit
pnpm schema-kit check --env staging --root packages/cli/tests/fixtures/ci-kit
```

## Deploy workflow

`.github/workflows/deploy.yml` is `workflow_dispatch` only. Jobs:

| Job | Role |
|-----|------|
| `migrate` | `schema-kit migrate --env`; soft-continues on exit **3** (`approval_required=true`) |
| `migrate-approved` | Runs only when approval is required; GitHub Environment `destructive-approval`; re-runs migrate with `--approved-by` + `--backup-ref` |
| `deploy-check` | Deploy placeholder + `schema-kit check --env` after migrate (and migrate-approved when gated) |

Kit `--root` is the committed `ci-kit` fixture until a real consumer schema root exists.

### Environments & reviewers

Create GitHub Environments:

| Environment | Reviewers | Secrets / vars |
|-------------|-----------|----------------|
| `staging` | **None** (routine auto P-03 must not wait on humans) | `EMDASH_URL`, `EMDASH_TOKEN`; optional `BACKUP_REF` |
| `production` | **None** (same) | `EMDASH_URL`, `EMDASH_TOKEN`; **`STAGING_EMDASH_URL`**, **`STAGING_EMDASH_TOKEN`** for production hard gate; `BACKUP_REF` |
| `destructive-approval` | **Required reviewers** | Target-site `EMDASH_*` (or org/repo secrets), `BACKUP_REF`, and staging secrets when approving production |

Do **not** put required reviewers on `staging` / `production`. Reviewers live only on `destructive-approval` so exit-3 destructive paths pause for humans while safe / auto-gated migrates proceed.

### Secrets reference

| Name | Where | Purpose |
|------|-------|---------|
| `EMDASH_URL` / `EMDASH_TOKEN` | staging & production Environments | Target site for migrate/check |
| `BACKUP_REF` | Environment var or secret | Recorded on destructive apply; required for any destructive migrate (auto or approved) |
| `STAGING_EMDASH_URL` / `STAGING_EMDASH_TOKEN` | production (and migrate-approved when approving prod) | Read staging ledger for production rehearsal hard gate — `--approved-by` does **not** bypass a failed staging check |

Local equivalent for gated destructive:

```bash
export BACKUP_REF=manual-backup-ref
pnpm schema-kit migrate --env production --root "$KIT_ROOT" \
  --approved-by "you@local" --backup-ref "$BACKUP_REF"
```
