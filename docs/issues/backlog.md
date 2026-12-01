# Post-MVP backlog (nice-to-have order)

MVP M0–M7 is `done`. Tracked as local issues:

| Priority | Issue | Notes |
|----------|-------|-------|
| 1 | [B1-block-versions.md](./B1-block-versions.md) | **done** — Breaking block changes need coordinated renderer deploy (D-08) |
| 2 | [B2-large-site-backfill.md](./B2-large-site-backfill.md) | **done** — batched HTTP executor + plugin checkpoints |
| 3 | [B3-idempotency-keys.md](./B3-idempotency-keys.md) | **done** — feature-request + flag-gated seam (OpenAPI transfer-only today) |
| 4 | [B4-github-packages.md](./B4-github-packages.md) | **done** — `@bbtgnn/emdash-schema-kit-*` on GitHub Packages; tag `v*` publish workflow |
| 5 | [B5-npmjs-publish.md](./B5-npmjs-publish.md) | **done** — npmjs.org publish path; GHP removed from workflow/docs; live tag pending `NPM_TOKEN` |
| 6 | [B6-umbrella-package.md](./B6-umbrella-package.md) | **done** — `@bbtgnn/emdash-schema-kit` umbrella; publish last; live tag pending `NPM_TOKEN` |

## Active / scheduled

_None — B1–B6 complete (live `v0.1.1` npm publish may still need human `NPM_TOKEN` + tag)._

## Deferred (unordered)

- Taxonomies in DSL and migrations
- Relation definition updates/deletes once EmDash exposes public REST
- Bylines / menus / redirects as migrations (seed passthrough remains)
- Changesets automation (packages already on npmjs via B5)
