# Migrate content-feature test matrix

Maintainer map of **apply / backfill quality** coverage: migration ops × content features (locales, drafts, blocks, etc.). This is **not** the `--phase pre|post` selection matrix (see [migrate-phase-sandwich](./issues/migrate-phase-sandwich.md) and deploy sandwich in [getting-started](./getting-started.md#deploy-sandwich)).

Prefer **vertical slices** over a full cartesian product. Phase selection stays in pure unit tests + a thin live sandwich e2e; content behaviour lives in memory backfill tests and live CLI e2e.

## Seams

| Seam | Where | Catches | Misses |
|------|--------|---------|--------|
| Memory ContentPort / BackfillRunner | `packages/cli/tests/backfill/` | Step semantics, P-04 draft-preserved, locales, preconditions | Live REST / EmDash quirks |
| Local live CLI e2e | `packages/cli/tests/e2e/` vs `examples/site` | Schema writer + content + ledger on real EmDash | Slow; needs site boot |
| Remote staging | Deploy Environments | Staging rehearsal gate | **Out of matrix scope** |

Live e2e in CI is the `emdash-e2e` job ([ci-staging](./ci-staging.md)). Locally: `pnpm test:e2e` boots the example site, mints a PAT, runs `packages/cli` e2e with `--no-file-parallelism`, then stops the site (`scripts/emdash-live-harness.mjs`). Default boot is `pnpm dev` (same as CI); a built `astro build` + preview lane is optional host fidelity, not required for this matrix.

## Covered slices

| Slice | Op / workflow | Content features | Seam | Primary files |
|-------|---------------|------------------|------|----------------|
| P-04 set/map × locales | backfill `set`, `map` | draftPending en + publish fr | Memory | `tests/backfill/runner.test.ts` |
| Needs-data required flip | expand → copy → contract (`title` → `title_v2`) | published + draftPending | Live e2e (+ memory refuse elsewhere) | `tests/e2e/needs-data-required.e2e.test.ts` |
| Blocks × draft | activate + `migrateBlocks` | draftPending through migrate | Live e2e (memory P-04 in `migrate-blocks.test.ts`) | `tests/e2e/blocks-draft-preserved.e2e.test.ts` |
| deleteCollection × locales | destructive `deleteCollection` | en(+fr) seeded content | Live e2e | `tests/e2e/delete-collection-locales.e2e.test.ts` |
| Field rename copy | expand → copy → contract | en/fr, draft-preserved | Live e2e | `tests/e2e/rename-backfill.e2e.test.ts` |
| Block versions (published) | create/version/activate + migrateBlocks | published entry, `_key`/`_version` | Live e2e | `tests/e2e/block-versions.e2e.test.ts` |
| Phase sandwich | `--phase pre` / `post` | schema-only rename kit (menus preserved on tip) | Live e2e | `tests/e2e/migrate-phase-sandwich.e2e.test.ts` |

Shared live helpers: `live-fixtures.ts`, `snapshot-fixture.ts` (`tipSnapshot` must preserve live menus), `expand-copy-contract-scenario.ts`, `block-version-scenario.ts`, `seedPublishedEnFr`. Tips that omit seeded menus plan `deleteMenu` and trip the destructive gate.

## Related coverage (outside the matrix product)

- Apply orchestration / phase selection (memory): `tests/apply/apply-engine.test.ts`, `tests/migrate/migrate-phase.test.ts`
- Impact / approval / expand-prereq: `tests/apply/impact-counter.test.ts`, `approval-impact.test.ts`, …
- Transforms / preconditions (memory): `tests/backfill/transforms.test.ts`, `precondition.test.ts` (`getContent` required for working-revision hydration)

## Next expansions (priority)

High-value cells still thin or missing. Skip relation/`deleteBlockType` live paths until REST handlers support them.

1. **`retypeField` × locales/drafts** — classified in core; no live expand/backfill e2e.
2. **Backfill `custom` playbook × draft-preserved × multi-locale** — beyond `migrateBlocks` / rename `copy`.
3. **Collection rename (expand hints) × content** — core rename-expand exists; live only covers field rename.
4. **Unique / other needs-data flips × live** — required path landed; unique / translatable false→true expand recipes still thin on live.
5. **Sandwich × content** — phase e2e is schema-only; optional tracer: pre/post with seeded draft+locale (do not inflate into a product matrix).
6. **Built-site smoke** — optional `astro build` + Node start lane for host/plugin production fidelity (keep matrix on `pnpm dev`).
7. **CI harness parity** — optional: drive `emdash-e2e` through `scripts/emdash-live-harness.mjs` (local `test:e2e` already does).
8. **Wire CI to ContentPort `createContent` consumers** — already on the port; prefer new seeds through the port, not raw OpenAPI copies.

When adding a cell: confirm the seam first (memory vs live), one vertical slice, reuse fixtures above, keep `--phase` tests selection-only.
