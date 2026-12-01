# Post-MVP backlog (nice-to-have order)

Do not start until M0–M7 are `done`.

| Priority | Item | Notes |
|----------|------|-------|
| 1 | Block version activation + `migrateBlocks` | Breaking block changes need coordinated renderer deploy (D-08) |
| 2 | Large-site / in-process backfill executor | **Unblocked by M7** HTTP runner; for sites too large for naive pagination loops |
| 3 | Server-side idempotency keys | EmDash feature request; kit adopts when available (**unblocked to schedule** after M7) |

## Deferred (unordered)

- Taxonomies in DSL and migrations
- Relation definition updates/deletes once EmDash exposes public REST
- Bylines / menus / redirects as migrations (seed passthrough remains)
- npm publishing + Changesets (`"private": true` until then)
