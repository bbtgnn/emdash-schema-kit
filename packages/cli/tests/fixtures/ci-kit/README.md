# ci-kit fixture

Minimal committed kit root for CI `schema-kit check --local` (M5).

- `schema/snapshot.json` — one `posts` collection with a `title` string field
- `schema/migrations/20260601120000_schema_change/` — empty → snapshot (`createCollection`)
- `seed/seed.json` — `emitSeed` of the snapshot

Regenerate (from repo root) if the generate/check pipeline changes:

```bash
# Prefer extending packages/cli/tests/check/check-local.test.ts “fresh generate”
# then copy a verified temp workspace here, or re-freeze via a one-off vitest.

node scripts/schema-kit.mjs check --local --root packages/cli/tests/fixtures/ci-kit
```
