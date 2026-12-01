# Post-MVP backlog (nice-to-have order)

Do not start until M0–M7 are `done`.

| Priority | Item | Notes |
|----------|------|-------|
| 1 | Block version activation + `migrateBlocks` | Breaking block changes need coordinated renderer deploy (D-08) |
| 2 | Large-site / in-process backfill executor | For sites too large for naive HTTP pagination loops |
| 3 | Server-side idempotency keys | EmDash feature request; kit adopts when available |

## Deferred (unordered)

- Taxonomies in DSL and migrations
- Relation definition updates/deletes once EmDash exposes public REST
- Bylines / menus / redirects as migrations (seed passthrough remains)
- npm publishing + Changesets (`"private": true` until then)
