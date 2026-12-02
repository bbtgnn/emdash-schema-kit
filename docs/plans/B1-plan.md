# B1 Plan — Block version activation + migrateBlocks

**Status:** Implemented / done.  
**Issue:** [`docs/issues/B1-block-versions.md`](../issues/B1-block-versions.md)  
**Authority:** [`docs/decisions.md`](../decisions.md) (D-08; do not reopen M0–M7 except extending block support as D-08 allows), [`docs/architecture-and-plan.md`](../architecture-and-plan.md) § backlog, [`docs/backfills-playbook.md`](../backfills-playbook.md) (M7).  
**Verified EmDash facts:** OpenAPI `UpdateBlockTypeBody` / `ActivateBlockTypeVersionBody` / `ContentUpdateBody.migrateBlocks`; docs [Build pages with blocks](https://docs.emdashcms.com/guides/blocks/) (“Change a block schema”); seed version rules in [Seed files — Block types](https://docs.emdashcms.com/themes/seed-files/).  
**Depends on:** M0–M7 (MVP).  
**Prior plans:** M2 classify/ops (blocks deferred), M4 apply, M7 backfill runner.  
**Out of scope:** Hard-delete of block types/versions (EmDash has none); taxonomies; B2 large-site executor; npm publish; inventing non-OpenAPI endpoints.

Do **not** reopen locked MVP decisions. B1 **extends** D-08’s deferred path: create inactive version → deploy dual renderer → activate → content `migrateBlocks`. No commit/push in the planning pass.

---

## 0. Module seams

| Module | Interface | Implementation | Depth |
|--------|-----------|----------------|-------|
| **classify (blocks)** | Deep version/currentVersion rules → ops or unsupported | Extend `classifyBlockUpdate`; helper `classifyBlockVersionDelta` | Deep (table-driven) |
| **ops / order** | `createBlockTypeVersion`, `activateBlockTypeVersion` | `ops/types.ts`, `order-ops.ts`, `apply-ops.ts` replay | Contract |
| **apply (schema)** | Activate + breaking PUT mapped 1:1 to OpenAPI | `idempotent-schema-writer.ts` + fingerprint GET | Adapter |
| **backfill migrateBlocks** | `BackfillStep.kind: "migrateBlocks"` via M7 runner | Extend runner + `updateContent({ migrateBlocks: true })` | Deep (reuse M7) |
| **generate / hints** | Classify cleanly; **hint** migrate; optional `--backfill-migrate-blocks` | `run-generate`, hints, guidance strings | CLI |
| **docs/playbook** | Renderer → activate → migrate → retain old version | Section in `backfills-playbook.md` | Docs |
| **tests** | Classification flip + apply idempotency + gated e2e | Unit + `examples/site` e2e | Acceptance |

**Hard rules**

- Use **only** documented OpenAPI:  
  - Breaking create: `PUT /_emdash/api/schema/block-types/{slug}` body `{ expectedFingerprint, fields, breaking: true }` (`UpdateBlockTypeBody`).  
  - Activate: `POST /_emdash/api/schema/block-types/{slug}/versions/{version}/activate` body `{ expectedFingerprint }` (`ActivateBlockTypeVersionBody`).  
  - Content migrate: content create/update bodies’ `migrateBlocks?: boolean` (`ContentUpdateBody` / related — **not** on `UpdateBlockTypeBody`).
- Compatible changes amend the **active** version (no new number). Breaking changes add an **inactive** version; activation is a separate POST ([blocks guide](https://docs.emdashcms.com/guides/blocks/)).
- Schema activate does **not** migrate stored blocks; content PUT with `migrateBlocks: true` does (preserve `_key`, change `_version` + version-specific fields).
- Always send `_rev` on content updates (P-05). Always use active-version `fingerprint` as `expectedFingerprint` concurrency token (same pattern as today’s `compatibleUpdateBlockType`).
- No commit/push in implementer “plan-only” confusion — commits only when the human asks.

---

## 1. Public surface

### 1.1 New `MigrationOp` variants

```ts
| {
    op: "createBlockTypeVersion";
    class: "safe";
    blockTypeSlug: string;
    /** Contiguous next version (must equal max(existing)+1). */
    version: number;
    fields: NormalizedField[];
  }
| {
    op: "activateBlockTypeVersion";
    class: "safe";
    blockTypeSlug: string;
    version: number;
  }
```

| Op | OpClass | Why |
|----|---------|-----|
| `createBlockTypeVersion` | **safe** | Schema-only; creates **inactive** version; no content rewrite |
| `activateBlockTypeVersion` | **safe** | Schema pointer flip; stored blocks keep old `_version` until migrate |
| (existing) `compatibleUpdateBlockType` | **safe** | Metadata and/or **compatible** amend of **active** version fields |

`migrateBlocks` is **not** a schema op. It is a `BackfillStep` (below). Do **not** invent `needs-data-migration` for activate.

### 1.2 Backfill step extension

```ts
type BackfillStep = {
  // …existing copy|set|map|custom…
  kind: "copy" | "set" | "map" | "custom" | "migrateBlocks";
  /**
   * kind:"migrateBlocks" — PUT each entry with migrateBlocks:true (+ optional data patch).
   * Runner still owns locales / _rev / P-04 / conflict retry.
   */
  /** Optional: limit work to entries that reference this block type in a blocks field */
  blockTypeSlug?: string;
  /** Optional mapEntry module to rewrite block arrays (preserve _key) before PUT */
  module?: string;
};
```

Extend `UpdateContentParams` / `updateContent` to pass `migrateBlocks?: boolean` through to `ContentUpdateBody`.

### 1.3 Apply order (amendment to M7)

Per pending migration:

1. P-03 / destructive gate (unchanged).  
2. Refuse leftover `needs-data-migration` ops (unchanged).  
3. **Expand creates:** `createField` / `createCollection` / `createBlockType` / **`createBlockTypeVersion`**.  
4. **Pre-backfill schema:** **`activateBlockTypeVersion`** (must run before content migrate).  
5. Run `backfills[]` (incl. `migrateBlocks`) — ledger `1_000_000 + i`.  
6. `dataPreconditions[]`.  
7. Remaining `ops[]` (updates/deletes/compatible block meta, etc.).  
8. Drift check.

Rationale: EmDash playbook is create inactive → (renderer) → **activate** → **migrateBlocks**. Putting activate before backfills keeps a single-migration path correct when hints supply migrate steps. Preferred human workflow remains **two migrations** with a renderer deploy between them (see §6).

### 1.4 `orderOps` ranks

| Op | Rank (suggest) | Sort key |
|----|----------------|----------|
| `createBlockTypeVersion` | 35 (after `createBlockType` 30, before `createField` 40) | `35:bt:{slug}:{version}` |
| `activateBlockTypeVersion` | 45 (after creates, before generic updates 50) | `45:bt:{slug}:{version}` |

Apply-engine phase split (expand vs pre-backfill vs remaining) is authoritative for migrate ordering; `orderOps` keeps stable checksum/plan readability.

### 1.5 CLI / generate

| Input | Behaviour |
|-------|-----------|
| Diff with new inactive version only | Emit `createBlockTypeVersion`; generate succeeds |
| Diff with `currentVersion` bump to existing version | Emit `activateBlockTypeVersion`; generate succeeds |
| Diff with both | Emit create then activate; generate succeeds |
| `--backfill-migrate-blocks <coll>[:blockTypeSlug]` | Attach `kind:"migrateBlocks"` step (repeatable) |
| hints `backfills:[{ kind:"migrateBlocks", … }]` | Same |
| Auto-emit migrate backfill? | **No** (decision D below) |

On any `activateBlockTypeVersion` in the plan, generate prints / records a **deferred migrate note** (checksum-optional metadata or stdout + playbook pointer) — not a blocking unsupported.

Update `GUIDANCE.unsupportedBlockBreaking` to point at the B1 playbook path for remaining unsupported cases (inplace breaking amend, version delete, multi-jump versions).

---

## 2. File tree (new/changed)

```text
packages/core/src/
├── classify/
│   ├── classify.ts                 # rewrite classifyBlockUpdate
│   ├── block-version-delta.ts      # NEW: version diff + compatible/breaking field rules
│   └── messages.ts                 # refreshed guidance
├── ops/
│   ├── types.ts                    # new ops + BackfillStep kind
│   └── order-ops.ts
├── migration/
│   └── apply-ops.ts                # pure replay for new ops
└── index.ts                        # export types if needed

packages/cli/src/
├── apply/
│   ├── idempotent-schema-writer.ts # breaking PUT + activate POST + alreadyHeld
│   └── apply-engine.ts             # expand / pre-backfill activate / backfills order
├── content/
│   └── update-content.ts           # migrateBlocks?: boolean
├── backfill/
│   ├── runner.ts                   # kind migrateBlocks branch
│   └── …                           # transforms unchanged
└── generate/
    ├── run-generate.ts             # deferred migrate note; unblock former unsupported
    ├── backfill-flags.ts           # --backfill-migrate-blocks
    └── hints.ts                    # accept new kind

docs/
├── plans/B1-plan.md                # this file
├── backfills-playbook.md           # NEW section: block versions
├── issues/B1-block-versions.md     # status planned → done later
└── architecture-and-plan.md        # optional one-line backlog tick when done

packages/core/tests/classify/
└── classification-table.test.ts    # flip currentVersion/versions rows; add matrix

packages/cli/tests/
├── apply/idempotent-schema-writer-block-versions.test.ts
├── backfill/migrate-blocks.test.ts
└── e2e/block-versions.e2e.test.ts  # gated live
```

---

## 3. Classification rules (decision A — normative)

Input: `blockTypeUpdated` with `before` / `after` / `changedKeys`. **Do not** treat bare `"versions" ∈ changedKeys` as unsupported. Deep-diff versions by `version` number.

### 3.1 Helpers

`diffBlockVersions(before, after)` → `{ added, removed, amendedActive, amendedInactive, currentChanged }`.

`isCompatibleBlockFields(beforeFields, afterFields)` — align with EmDash guide:

| Compatible (amend active, same version #) | Breaking |
|-------------------------------------------|----------|
| Add optional field | Remove field |
| Add / change `defaultValue` | Change field `type` |
| Loosen validation (e.g. max↑, min↓, widen options, `required` true→false) | Add required field / narrow validation |
| Field label-only (and similar non-shape) | |

Exact narrowing heuristics: implement conservatively (unknown validation key change → treat as breaking). Table-drive in unit tests.

### 3.2 Decision table

| Diff shape | Ops | Else |
|------------|-----|------|
| Metadata only (`label` / `description` / `icon` / `category`) | `compatibleUpdateBlockType` | — |
| Active version fields amended, **compatible** only; `currentVersion` unchanged | `compatibleUpdateBlockType` including fields (PUT **without** `breaking`) | — |
| Active version fields amended **breaking**, no new version number | — | unsupported `block-breaking-inplace` |
| Inactive/retained version fields amended | Compatible amend of non-active: allow only if EmDash-compatible; prefer unsupported in v1 kit if ambiguous → **unsupported** `block-retained-amend` (seed allows compatible amend; kit may defer) | Default B1: **unsupported** retained amends — keep blast radius small |
| Exactly one new version = `max(from)+1`; `currentVersion` **unchanged** | `createBlockTypeVersion` | — |
| Exactly one new version = `max(from)+1`; `currentVersion` **equals new** | `createBlockTypeVersion` + `activateBlockTypeVersion` | — |
| `currentVersion` changes to a version **already in from**; versions set unchanged | `activateBlockTypeVersion` | — |
| Compatible active-field amend **and** `currentVersion` flip in one diff | — | unsupported `block-amend-and-activate` (apply activates before remaining ops — combo would silently amend the new active) |
| `currentVersion` changes to a version **not** in after.versions | — | unsupported (invalid DSL; validate should catch) |
| Version removed / renumbered / gap / >1 new versions in one diff | — | unsupported `block-version-shape` |
| New version number ≠ max+1 | — | unsupported (must be contiguous) |

**Both create + activate in one diff:** emit both (ordered). Playbook still recommends splitting around renderer deploy; kit must not silently unsupported a combined DSL diff.

**Field changes that are compatible vs breaking:** see §3.1. Adding a **new version number** always maps to `createBlockTypeVersion` via `breaking: true` PUT — do not fold into compatible update even if the delta looks “additive.”

### 3.3 Classification tests that must flip

`classification-table.test.ts` rows today:

- `unsupported currentVersion activation` → **safe** `activateBlockTypeVersion`
- `unsupported versions breaking` → split into:  
  - additive optional on **active** → `compatibleUpdateBlockType`  
  - new version retaining old → `createBlockTypeVersion`  
  - activate-only → `activateBlockTypeVersion`

Add rows for create+activate combo, non-contiguous version, inplace breaking, multiple new versions.

---

## 4. Apply mapping (OpenAPI only)

### 4.1 `createBlockTypeVersion`

1. `GET /_emdash/api/schema/block-types/{slug}`.  
2. If `versions` already contains `op.version` with equivalent fields → `{ alreadyHeld: true }`.  
3. If version exists with different fields → throw (conflict).  
4. `expectedFingerprint` = active version’s `fingerprint` (same as compatible update).  
5. `PUT` with `{ expectedFingerprint, fields: fieldBody(op.fields), breaking: true }`.  
6. Assert response `data.item.versions` includes `version === op.version` (EmDash assigns next integer — must match DSL). On mismatch → fail closed (do not rewrite snapshot silently).

### 4.2 `activateBlockTypeVersion`

1. GET block type.  
2. If `currentVersion === op.version` (or target version `active: true`) → `{ alreadyHeld: true }` (**decision E**).  
3. Else POST `.../versions/{version}/activate` with `{ expectedFingerprint }` from **current** active fingerprint.  
4. Confirm response `currentVersion === op.version`.

### 4.3 `compatibleUpdateBlockType` (fields extension)

When patch includes active-version fields: PUT `{ expectedFingerprint, fields, …meta }` **without** `breaking`. Keep metadata-only path as today.

### 4.4 Pure replay (`applyOpsToSnapshot`)

- `createBlockTypeVersion`: append `{ version, fields }` to block type; leave `currentVersion`.  
- `activateBlockTypeVersion`: set `currentVersion`.  
- Compatible field amend: replace active version’s fields / meta via existing spread.

---

## 5. migrateBlocks orchestration (decision C)

**Chosen approach:** dedicated `BackfillStep.kind: "migrateBlocks"` on the M7 runner — **not** a schema op, **not** inventing UpdateBlockTypeBody fields.

**Why not only custom mapEntry?** Reusing the runner’s locale/`_rev`/P-04 loop is mandatory; a first-class kind avoids every consumer re-implementing the flag. Custom `module` remains available when the server flag alone cannot reshape renamed fields.

**Runner behaviour**

1. Enumerate locales × cursor × DB ids (unchanged).  
2. Optional filter: entry `data` contains a blocks array item with `_type === step.blockTypeSlug` (if provided).  
3. Optional `mapEntry` from `module` → `ContentPatch` (must preserve each block `_key`; may set `_version` + fields).  
4. `updateContent({ _rev, migrateBlocks: true, data? })`.  
5. P-04 publish / draft-preserved (unchanged).  
6. No-op detection: if get shows all matching blocks already at active version and no mapEntry patch → `skippedNoop`.

**Spike (implementer, live EmDash):** confirm whether `migrateBlocks: true` alone remaps renamed/removed fields or only bumps `_version` when shapes are auto-migratable. Document result in playbook. If renames need explicit `data`, require `module` mapEntry + flag together.

**Collections:** step is per-collection (same as other backfills). Author one step per collection that stores the block type (discover from DSL `blocks` fields’ `allowedTypes` / `retiredTypes` manually or via future helper — B1 may ship a small `collectionsUsingBlockType(snapshot, slug)` helper for generate hints, optional).

---

## 6. Generate / hints (decision D)

**Do not auto-emit** `migrateBlocks` backfills.

Reasons: D-08 renderer deploy gate; collection targeting is content-topology; silent content writes are unsafe.

**Do:**

1. Classify create/activate as supported ops.  
2. When plan contains `activateBlockTypeVersion`, attach `deferredMigrateBlocks` note (mirror `deferredContract` shape) listing `blockTypeSlug` + playbook pointer.  
3. Accept explicit `--backfill-migrate-blocks` / hints.  
4. Allow activate migration with `fromSnapshot === toSnapshot` false (schema tip moves) **plus** optional backfills in the same file when the operator opts in.

Recommended operator sequence (playbook):

1. **Generate/migrate** — DSL adds version N, `currentVersion` stays N−1 → `createBlockTypeVersion`.  
2. **Deploy renderer** that handles `_version` N−1 and N.  
3. **Generate/migrate** — bump `currentVersion` to N → `activateBlockTypeVersion`.  
4. **Backfill migrate** — same or follow-up migration with `--backfill-migrate-blocks` / hints; old versions remain for revisions (no contract delete — EmDash retains versions).

“Contract old version” in acceptance means **operational contract**: stop writing old version for new blocks (activation), not schema delete.

---

## 7. Docs / playbook

Add section to `docs/backfills-playbook.md`:

- EmDash facts (compatible amend vs breaking inactive version; activate POST; content `migrateBlocks`).  
- Kit ops mapping table.  
- Renderer → activate → migrate recipe (four steps above).  
- Preserve `_key`; change `_version` + fields.  
- When to use bare `migrateBlocks` vs `module` mapEntry.  
- Auth scopes: schema write + content edit + drafts + publish.  
- Pointer: versions are not hard-deleted.  
- Link: https://docs.emdashcms.com/guides/blocks/

Refresh `GUIDANCE.unsupportedBlockBreaking` text accordingly.

Optional: one-line tick in `docs/architecture-and-plan.md` backlog when B1 lands (implementer).

---

## 8. Tests matrix

| Layer | Scope |
|-------|--------|
| **Unit classify** | Flip former unsupported rows; compatible active amend; create inactive; activate; create+activate; inplace breaking; multi-version / gap unsupported |
| **Unit apply-ops replay** | create version / activate / compatible fields update snapshot equality |
| **Unit order-ops** | createBlockTypeVersion before activate; ranks stable |
| **Unit op-apply** | Mock client: breaking PUT body; activate POST; alreadyHeld when active; fingerprint missing throws |
| **Unit backfill** | `migrateBlocks` sends flag; skip when already current; mapEntry + flag; P-04 still applied |
| **Unit generate** | Activate plan unblocked; no auto backfill; `--backfill-migrate-blocks` attaches step; deferred note present |
| **E2E (gated)** | On live site: create inactive v2 → activate → content with `migrateBlocks` → assert stored `_version` / `_key` stability |
| **CI** | Unit only without secrets |

---

## 9. Implementation order (TDD)

1. Core op types + `orderOps` + `applyOpsToSnapshot` + checksum fixtures.  
2. `block-version-delta` + `classifyBlockUpdate` rewrite — red/green on classification table.  
3. `op-apply` create/activate + alreadyHeld tests.  
4. Apply-engine phase: expand includes createVersion; pre-backfill activate.  
5. `updateContent(migrateBlocks)` + runner kind + unit tests.  
6. Generate flags / deferred note / guidance.  
7. Playbook section.  
8. Gated e2e on `examples/site` (or disposable fixture collection + block type).  
9. Mark issue acceptance checkboxes; backlog note.

---

## 10. Risks

| Risk | Mitigation |
|------|------------|
| EmDash assigns version ≠ DSL `version` on breaking PUT | Fail closed after PUT; require contiguous max+1 |
| `expectedFingerprint` semantics on activate unclear | Reuse active fingerprint; spike if 409; adjust once |
| `migrateBlocks` alone insufficient for field renames | Spike; playbook + optional mapEntry module |
| Combined create+activate+migrate without renderer | Docs + deferred note; do not block schema ops |
| Retained-version amend ambiguity | Unsupported in B1 |
| Partial content migrate on crash | M7 ledger resume; noop when already migrated |
| OpenAPI drift | D-03 pin; only cited bodies |

---

## 11. Decisions locked for implementers

1. **Classify** per §3 (deep version diff; not blanket unsupported on `versions`).  
2. **Ops:** `createBlockTypeVersion` + `activateBlockTypeVersion`, both **`safe`**.  
3. **migrateBlocks:** `BackfillStep.kind: "migrateBlocks"` via M7 runner + `updateContent` flag; OpenAPI content bodies only.  
4. **Generate:** classify/apply schema path; **no** auto-emitted migrate backfill; optional flag/hints + deferred note.  
5. **Idempotency:** activate when already current → `alreadyHeld`; create when version present+equivalent → `alreadyHeld`.  
6. **Apply order:** expand `createBlockTypeVersion` → **activate** → backfills (migrate) → preconditions → remaining.  
7. **One new version per block type per migration** (contiguous max+1).  
8. **No hard-delete** of versions; “contract” = activation + migrate + dual renderer.  
9. **No commit/push** unless explicitly requested by the human.

---

## 12. B2 / backlog notes

- **B2** (large-site executor) should treat `migrateBlocks` like any other backfill kind once the HTTP runner gains a pluggable executor — no B1-specific API.  
- After B1 `done`, update [`docs/issues/backlog.md`](../issues/backlog.md) row status.  
- Remaining deferred: taxonomies, relation edits, version hard-delete (EmDash limitation).

---

## 13. Open questions (non-blocking; spike during implement)

1. Does content PUT with **only** `{ _rev, migrateBlocks: true }` (no `data`) perform server-side reshape for renamed fields, or only when `data` supplies new shapes?  
2. Exact fingerprint choice on activate if multiple versions exist (assume current active — confirm on 200/409).  
3. Whether compatible amend of **non-active** retained versions should be supported later (seed allows; B1 leaves unsupported).
