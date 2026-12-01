# Post-MVP backlog (nice-to-have order)

MVP M0–M7 is `done`. Tracked as local issues:

| Priority | Issue | Notes |
|----------|-------|-------|
| 1 | [B1-block-versions.md](./B1-block-versions.md) | **done** — Breaking block changes need coordinated renderer deploy (D-08) |
| 2 | [B2-large-site-backfill.md](./B2-large-site-backfill.md) | **done** — batched HTTP executor + plugin checkpoints |
| 3 | [B3-idempotency-keys.md](./B3-idempotency-keys.md) | **done** — feature-request + flag-gated seam (OpenAPI transfer-only today) |

## Deferred (unordered)

- Taxonomies in DSL and migrations
- Relation definition updates/deletes once EmDash exposes public REST
- Bylines / menus / redirects as migrations (seed passthrough remains)
- npm publishing + Changesets (`"private": true` until then)
