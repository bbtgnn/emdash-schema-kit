# B3 Plan — Server-side idempotency keys

**Status:** Done (review APPROVE; no fixer changes).  
**Issue:** [`docs/issues/B3-idempotency-keys.md`](../issues/B3-idempotency-keys.md)  
**Authority:** [`docs/decisions.md`](../decisions.md) (A-01, A-03, P-05), [`docs/plans/B2-plan.md`](./B2-plan.md) §9 handoff, committed OpenAPI (`openapi/openapi.json`, `openapi/schema.ts`).  
**Depends on:** M4 migrate path (content/schema write helpers exist); B2 resume note (stable key tuples).  
**Out of scope:** Committing/pushing; changing B2 checkpoint semantics; depending on the server accepting keys on content/schema routes; transfer import/export usage; reopening locked decisions.

Do **not** reopen locked decisions. HTTP/OpenAPI remains the only supported mutate boundary (A-01 / A-03). Absent OpenAPI documentation for a header means **not supported**.

---

## Spike (recorded)

**Verdict:** EmDash **1.6.0** documents `Idempotency-Key` **only** for transfer import create / transfer export create. Content PUT/publish/lifecycle, schema create/update/activate, and block-version routes do **not**. Acceptance path for B3 is therefore **feature-request note + client adapter seam stubbed behind flag** — **not** live sending of keys on migrate/backfill writes.

### Evidence table

| Surface | Route / op (OpenAPI) | `Idempotency-Key` documented? | Conflict / notes |
|---------|----------------------|-------------------------------|------------------|
| Transfer import create | `POST /_emdash/api/admin/transfer/imports` (`createTransferImport`) | **Yes** (description: optional header; retry returns existing op) | `TRANSFER_IDEMPOTENCY_CONFLICT` when key reused with different package |
| Transfer export create | `POST /_emdash/api/admin/transfer/exports` (`createTransferExport`) | **Yes** (description: optional header; retry returns existing export) | Same family (`TRANSFER_IDEMPOTENCY_CONFLICT`) |
| Content update | `PUT /_emdash/api/content/{collection}/{id}` | **No** | Conflicts use `_rev` / `ENTRY_LOCKED` (P-05) |
| Content publish | `POST /_emdash/api/content/{collection}/{id}/publish` | **No** | `_rev`-gated |
| Content create / delete / unpublish / schedule / restore | Content lifecycle family | **No** | Docs MCP: lifecycle conflicts via `_rev`, not idempotency keys |
| Schema collection/field/block-type create/update/delete/reorder | `/_emdash/api/schema/...` used by `idempotent-schema-writer.ts` | **No** | — |
| Activate block-type version | `POST .../block-types/{slug}/versions/{version}/activate` | **No** | — |
| EmDash docs MCP (`user-emdash-docs`) | Transfer guide documents `Idempotency-Key`; content/schema mutate docs do not | Confirms OpenAPI boundary | Public contract = OpenAPI |

**Contract rule:** OpenAPI is the supported REST boundary. Header absent from the spec ⇒ kit must not send it by default (unknown-header rejection or silent no-op risk).

**B2 resume note (normative for key material):** Batched resume is **page-granular**; mid-page replay may re-PUT. Keys must be stable:

- Content writes: `(migrationId, stepIndex, entryId, locale)` (+ `op` discriminator — see §1.1)
- Schema steps: `(migrationId, stepIndex)` (+ `op` discriminator)

---

## 0. Module seams

| Module | Interface | Implementation | Depth |
|--------|-----------|----------------|-------|
| **idempotency/key** | `generateIdempotencyKey(parts) → string` | Pure, deterministic, stable | Deep (TDD) |
| **idempotency/resolve** | `resolveIdempotencyEnabled(options?) → boolean` | Env + options; default `false` | Adapter |
| **idempotency/headers** | `idempotencyHeaders(key \| null) → headers \| undefined` | Attaches `Idempotency-Key` only when enabled **and** key set | Adapter |
| **content helpers** | Optional `idempotencyKey` on update/publish params | Pass through to openapi-fetch `headers` when present | Thin seam |
| **schema apply** | `applyOp` accepts optional key context | Stub: generate key when flag on; pass headers on mutating REST calls | Thin seam |
| **backfill processEntry** | Uses `checkpointKey` + locale + entry id | Stub: generate content keys when flag on; pass into update/publish | Thin seam |
| **client factory** | `CreateSchemaKitClientOptions.idempotencyKeys?: boolean` | Plumb flag; does **not** auto-send (call sites decide key) | Integration |
| **feature-request doc** | Desired routes + Stripe-like semantics | `docs/feature-requests/emdash-idempotency-keys.md` | Docs |
| **playbook pointer** | Keys complement checkpoints; flag off until OpenAPI | Short note in `docs/backfills-playbook.md` | Docs |

**Hard rules**

- Default **OFF**. Enabling without OpenAPI support is unsupported.
- When flag off: **no** `Idempotency-Key` header on any content/schema request; `generateIdempotencyKey` still exported + tested.
- A-01 / A-03: HTTP/OpenAPI only; no undocumented internals.
- Do not change B2 checkpoint page granularity or ledger semantics — keys complement checkpoints.
- Do not wire transfer import/export in this issue.
- No commit/push in this pass.

---

## 1. Public surface

### 1.1 Key generation

```ts
/** Discriminator so update vs publish (and schema ops) never share a key. */
type IdempotencyOp =
  | "content.update"
  | "content.publish"
  | `schema.${string}`; // e.g. schema.createCollection, schema.activateBlockTypeVersion

type IdempotencyKeyParts = {
  migrationId: string;
  stepIndex: number;
  op: IdempotencyOp;
  /** Required for content writes; omit for schema steps. */
  entryId?: string;
  /** Required for content writes; use "" or "default" only if locale truly absent — prefer real locale string from list/get. */
  locale?: string;
};

/**
 * Stable, deterministic key. Same parts ⇒ same string across process restarts.
 * Format (v1): `skv1:{migrationId}:{stepIndex}:{op}:{entryId ?? "-"}:{locale ?? "-"}`
 * (ASCII, no spaces; truncate/hash only if a future EmDash max-length requires it — document in helper.)
 */
function generateIdempotencyKey(parts: IdempotencyKeyParts): string;
```

**Locked choices**

1. Include `op` in the key (B2 tuple alone would collide update vs publish for the same entry).
2. Schema steps use `(migrationId, stepIndex, op)` with `entryId`/`locale` placeholders `-`.
3. Content steps use full `(migrationId, stepIndex, op, entryId, locale)`.

### 1.2 Enablement + headers

```ts
type IdempotencyOptions = {
  /** Explicit override. When omitted, read env. */
  idempotencyKeys?: boolean;
};

/** true only when options.idempotencyKeys === true OR env EMDASH_SCHEMA_KIT_IDEMPOTENCY is "1"/"true". Default false. */
function resolveIdempotencyEnabled(options?: IdempotencyOptions): boolean;

/** Returns `{ "Idempotency-Key": key }` when enabled && key; otherwise undefined (caller spreads nothing). */
function idempotencyHeaders(
  key: string | undefined,
  enabled: boolean,
): { "Idempotency-Key": string } | undefined;
```

| Flag / env | Purpose |
|------------|---------|
| `idempotencyKeys: true` on client/apply options | Opt-in per run |
| `EMDASH_SCHEMA_KIT_IDEMPOTENCY=1` (or `true`) | Opt-in via env |

Default remains off even if a caller passes a key string — **call sites must not attach headers unless `resolveIdempotencyEnabled` is true** (helpers may attach only when `params.idempotencyKey` is set; flag gates whether call sites set it).

### 1.3 Content helpers

Extend params (optional field only):

```ts
// UpdateContentParams / PublishContentParams
idempotencyKey?: string;
```

In `updateContent` / `publishContent`, when `params.idempotencyKey` is set, pass:

```ts
headers: { "Idempotency-Key": params.idempotencyKey }
```

into the openapi-fetch call (alongside existing `params`/`body`). When unset, omit `headers` entirely (today’s behavior).

### 1.4 Client factory

```ts
export interface CreateSchemaKitClientOptions {
  baseUrl: string;
  token: string;
  /** Reserved: prefer resolveIdempotencyEnabled at apply/backfill call sites. Default false. */
  idempotencyKeys?: boolean;
}
```

Factory keeps Authorization headers as today. Idempotency is **per-request** via helpers, not a global middleware that invents keys (keys need migration/step/entry context).

### 1.5 Wire stubs (flag-gated; no live dependence on server)

| Call site | When enabled | Key parts |
|-----------|--------------|-----------|
| `process-entry.ts` → `updateContent` | `checkpointKey` present (apply supplies it) | `op: "content.update"`, entryId, listLocale |
| `process-entry.ts` → `publishContent` | same | `op: "content.publish"`, entryId, listLocale |
| `idempotent-schema-writer.ts` mutating REST | apply-engine passes `{ migrationId, stepIndex, enabled }` | `op: "schema.${op.op}"` (MigrationOp `op` field) |

When disabled or `checkpointKey` missing (unit tests without apply context): **do not** set `idempotencyKey` (no header).

After EmDash documents the header on these routes: flip default-on in a follow-up (new issue); this stub should need **OpenAPI pin bump + default true**, not a rewrite.

---

## 2. File tree (new/changed)

```text
packages/cli/src/
├── client.ts                          # + optional idempotencyKeys on options (plumb only)
├── idempotency/
│   ├── generate-key.ts                # NEW pure helper
│   ├── resolve.ts                     # NEW flag/env
│   ├── headers.ts                     # NEW header helper
│   └── index.ts                       # NEW re-exports
├── content/
│   ├── update-content.ts              # optional idempotencyKey → headers
│   └── publish-content.ts             # same
├── backfill/
│   ├── process-entry.ts               # stub: set keys when enabled + checkpointKey
│   └── types.ts                       # optional idempotencyEnabled on BackfillCtx (or read env)
├── apply/
│   ├── idempotent-schema-writer.ts    # stub: headers on mutating calls when context enabled
│   ├── apply-engine.ts                # pass idempotency context into applyOp / backfillCtx
│   └── types.ts                       # ApplyEngineOptions.idempotencyKeys?: boolean

packages/cli/tests/
├── idempotency/
│   ├── generate-key.test.ts           # NEW stability
│   └── headers-flag.test.ts           # NEW flag on/off + mock fetch header assert
└── content/                           # extend existing update/publish tests if present; else fold into headers-flag

docs/
├── plans/B3-plan.md                   # this file
├── feature-requests/
│   └── emdash-idempotency-keys.md     # NEW
├── backfills-playbook.md              # short B3 pointer (flag off; complements checkpoints)
└── issues/B3-idempotency-keys.md      # status planned + log
```

---

## 3. Semantics (normative)

### 3.1 Flag off (default — shipping behavior)

1. No `Idempotency-Key` on content update/publish or schema mutate requests.
2. `generateIdempotencyKey` remains available for tests and future enablement.
3. Resume safety unchanged from B2/M7: `_rev` retry, noop-safe transforms, page checkpoints.

### 3.2 Flag on (stub only — not production-supported until OpenAPI catches up)

1. Apply/backfill generate stable keys and pass them into helpers / `applyOp`.
2. Helpers attach the header.
3. **Do not** add special-case handling for unknown server responses in this issue (no production enablement). Feature-request doc describes desired replay / conflict semantics for when EmDash adds support.
4. Docs/CLI help may note the flag as **experimental / unsupported** until OpenAPI lists the header.

### 3.3 Interaction with `_rev` and checkpoints

- `_rev` (P-05) remains mandatory on update/publish regardless of keys.
- Idempotency keys do **not** replace checkpoints; they harden mid-page / mid-step HTTP replay once the server supports them.
- Stale-rev retry: regenerating the key with the **same** parts is correct (same logical write). Do not put `_rev` into the key.

---

## 4. Feature request doc

Create [`docs/feature-requests/emdash-idempotency-keys.md`](../feature-requests/emdash-idempotency-keys.md):

**Ask EmDash to document optional `Idempotency-Key` on:**

- `PUT /_emdash/api/content/{collection}/{id}`
- `POST /_emdash/api/content/{collection}/{id}/publish`
- Schema mutate routes used by migrate (`POST`/`PUT`/`DELETE` collections, fields, block-types, reorder, activate version)

**Desired semantics (Stripe-like, aligned with transfer):**

1. First request with key K stores request fingerprint + result.
2. Replay with same K + same fingerprint returns the original success envelope (no double-apply).
3. Same K + different fingerprint → `409` with a dedicated code (e.g. `IDEMPOTENCY_CONFLICT` or reuse `TRANSFER_IDEMPOTENCY_CONFLICT` pattern under a content/schema-specific code).
4. Keys are opaque strings; recommend documenting max length and TTL.
5. Orthogonal to `_rev`: missing/stale `_rev` still conflicts as today; idempotency covers **transport retry**, not lost-update detection.

**Kit usage note:** schema-kit will send stable keys derived from migration/backfill identity (see §1.1) once OpenAPI documents support; until then the client seam stays behind `EMDASH_SCHEMA_KIT_IDEMPOTENCY`.

---

## 5. Tests (TDD)

| Layer | Cases |
|-------|--------|
| **generateIdempotencyKey** | Same content tuple `(migrationId, stepIndex, content.update, entryId, locale)` → identical string; schema tuple `(migrationId, stepIndex, schema.createField)` stable; update vs publish differ; different entryId/locale/stepIndex differ |
| **resolveIdempotencyEnabled** | default false; `idempotencyKeys: true` → true; env `1`/`true` → true; env unset + option false → false |
| **Flag off + helpers** | Mock fetch / openapi client: `updateContent` / `publishContent` without `idempotencyKey` → request has **no** `Idempotency-Key` |
| **Flag on + helpers** | With `idempotencyKey` set: header present with exact value; second call with same key sends same header (replay) |
| **processEntry stub** | With `idempotencyEnabled` + `checkpointKey`, update/publish receive stable keys; with flag off, params lack `idempotencyKey` |
| **op-apply stub** | Optional thin test: when context enabled, mutating call includes header; when disabled, absent |

Use vitest; prefer injectable client/fetch mocks already used in CLI tests. No live EmDash required.

---

## 6. Implementation order (TDD)

1. `generateIdempotencyKey` + tests (red→green).  
2. `resolveIdempotencyEnabled` + `idempotencyHeaders` + tests.  
3. Extend `updateContent` / `publishContent` to forward optional key as header; flag-off/on header tests.  
4. Stub `process-entry.ts` (gated by enabled + `checkpointKey`).  
5. Stub `idempotent-schema-writer.ts` + apply-engine options plumbing.  
6. Feature-request doc + playbook pointer.  
7. Update B3 issue acceptance checkboxes + log when implementer finishes (planner sets status `planned` now).

---

## 7. Risks

| Risk | Mitigation |
|------|------------|
| Enabling flag against 1.6.0 sends unsupported header | Default off; docs mark experimental; feature-request is the supported path |
| Key collision update vs publish | Mandatory `op` discriminator |
| Putting `_rev` in key breaks retries | Forbidden; documented in §3.3 |
| Expanding scope into transfer | Explicitly out of scope |
| Changing B2 resume | Out of scope; keys complement page checkpoints |

---

## 8. Decisions locked for implementers

1. **Spike verdict: not supported** on content/schema mutate routes in EmDash 1.6.0 OpenAPI — ship feature-request + flag-gated seam only.  
2. **Default OFF** (`EMDASH_SCHEMA_KIT_IDEMPOTENCY` / `idempotencyKeys`).  
3. **Stable key material** per B2 + `op` discriminator (§1.1).  
4. **Helpers attach header only when `idempotencyKey` param set**; call sites set it only when enabled.  
5. **No transfer wiring.**  
6. **No B2 checkpoint changes.**  
7. **A-01 / A-03 honored** — OpenAPI/HTTP only.  
8. **No commit/push.**

---

## 9. Acceptance mapping

| Acceptance | Delivery |
|------------|----------|
| Spike recorded: support on relevant routes or not | §Spike evidence table + verdict (**not** on content/schema; transfer only) |
| If supported: kit sends keys; resume key-safe | **N/A** (not supported) — do not send by default |
| If not: docs feature-request + adapter seam stubbed behind flag | `docs/feature-requests/emdash-idempotency-keys.md` + `idempotency/*` + content/schema/backfill stubs, default off |
| Tests for key generation stability + replay behavior (mock or real) | `generate-key.test.ts` + flag on/off header/replay mock tests |

---

## 10. Open questions

None — decisions locked in §8.
