---
id: M1
title: DSL, normalization, snapshot
status: done
depends_on: [M0]
plan: docs/plans/M1-plan.md
---

# M1 — DSL, normalization, snapshot (core)

## Goal

v1 DSL with TS inference, validator, deterministic snapshot, seed round-trip.

## Acceptance

- [x] DSL expresses full v1 surface (architecture §5.1) with entry-shape inference
- [x] Validator rejects what EmDash would reject (actionable messages)
- [x] Snapshot deterministic: any declaration order → byte-identical JSON + checksum
- [x] Generated seed on fresh `examples/site` → live schema equals snapshot

## Log

- 2026-12-01: opened
- 2026-12-01: plan written → `docs/plans/M1-plan.md` (2 implementers: A pure pipeline slices 1–9; B seed/live/round-trip 10–11)
- 2026-12-01: status → implementing; spawning Agent A
- 2026-12-01: **Agent A handoff (slices 1–9)** — pure pipeline green; seed/live left for B

### Agent A handoff (2026-12-01)

**Exported API (frozen for B):** `defineSchema` / `defineCollection` / `defineField` / `defineBlockType` / `defineRelation`; `FIELD_TYPES`, `RESERVED_FIELD_SLUGS`, `INDEXABLE_FIELD_TYPES` (+ helpers); `normalizeSchema`, `validateSchema`, `assertValidSchema`, `buildSnapshot`, `serializeCanonical` (IsoNormalize), `checksumOfCanonicalJson`, `schemasEqual`, `buildFromDefinitions`; types incl. `NormalizedSchema`, `SnapshotDocument`, `SeedJson`, `SeedExtras`, `ValidationError`, `LiveSchemaPayload`; `InferEntryData` / `InferSchemaEntries` (no `EmDashCollections` augment). Not exported yet: `emitSeed`, `liveSchemaToNormalized`.

**Snapshot / normalize conventions:**
- Envelope: `format: "emdash-schema-kit.snapshot"`, `formatVersion: 1`, `checksum`, then `collections` / `blockTypes` / `relations`.
- Optional object props written as **`null`** when absent (`defaultValue`, `validation`, `options`, `widget`, collection labelSingular/description/icon/urlPattern/group/sortOrder/titleField/dateField/commentsEnabled/admin, relation singular labels / max* limits). Booleans always explicit.
- `admin` omitted entirely → `admin: null`; if `admin` present → `quickCreate` defaults `true`, `listColumns` defaults `[]`.
- Reference + `targetCollection` → normalize injects `validation.multiple: false` when omitted.
- Entity order in snapshot: collections/blockTypes/relations by slug; fields by `sortOrder` then slug; block versions by `version`. `supports` / `allowedTypes` / `listColumns` keep author order.
- Checksum: SHA-256 over canonical JSON of body **without** `checksum` field; value is `sha256:` + lowercase hex. Canonical = recursive key sort + `JSON.stringify` (no pretty-print).

**Do not change (Agent B read-only):** `normalize/normalize-schema.ts`, `snapshot/serialize.ts`, `snapshot/checksum.ts`, `snapshot/build-snapshot.ts` checksum rules; validator codes used by unit tests.

**Gaps for B:** implement `src/seed/**` (`emitSeed` + `merge-extras`); implement `src/live/live-to-normalized.ts`; wire real seed into `buildFromDefinitions`; round-trip `examples/site` (slices 10–11).

- 2026-12-01: Agent B landed seed/live/round-trip scaffolding (interrupted before close-out).
- 2026-12-01: Coordinator notes for B resume: REST `data.items` envelope; kill port 4321; generated seed boots when port clean; reviewing→fixing required before done.
- 2026-12-01: **Agent B handoff (slices 8/10–11 close-out)** — round-trip green

### Agent B handoff (2026-12-01)

**Outcome:** Round-trip acceptance passes. Default unit suite stays pure/fast (round-trip skipped without `EMDASH_ROUND_TRIP=1`).

**Fixes landed:** REST `data.items` unwrap; port-4321 cleanup; Vitest env scrub for Astro boot; live `commentsEnabled: false`→`null`; seed backup restore+unlink.

**How to run:**
- Units: `pnpm --filter @bbtgnn/emdash-schema-kit-core test`
- Round-trip: `EMDASH_ROUND_TRIP=1 pnpm --filter @bbtgnn/emdash-schema-kit-core exec vitest run tests/round-trip/examples-site.round-trip.test.ts`

- 2026-12-01: status → reviewing; final code reviewer → **request-changes**
- 2026-12-01: status → fixing; fixer resolved actionable findings

### Fixer handoff (2026-12-01)

1. **fixed** — Block version fields reject `unique` / `indexed` / custom `widget` / `translatable: true`; block-field `translatable` defaults `false`.
2. **fixed** — `commentsEnabled`: omit + explicit `false` → `null` (matches live); only `true` distinct.
3. **fixed** — Validator unit coverage for reserved/slug/listColumns/titleField/dateField/supports/relations/blocks codes.
4. **fixed** — Checksum recomputation assert on site-schema unit path.
5. **wontfix (M1)** — Committed sparse `seed.json` vs full `emitSeed` defaults → defer to M2/CLI generate.

**Verify:** 60 unit pass / 1 skipped; typecheck+lint green; round-trip re-run PASS after fixes.

- 2026-12-01: status → **done** (acceptance green + review findings resolved; no commit/push)
