# M3 Plan — Plugin: ledger, lock, drift

**Status:** Ready for implementers.  
**Issue:** [`docs/issues/M3-plugin.md`](../issues/M3-plugin.md)  
**Authority:** [`docs/decisions.md`](../decisions.md) (A-03, A-04, P-01, T-05, T-06), [`docs/architecture-and-plan.md`](../architecture-and-plan.md) §5.5, §9 M3.  
**Depends on:** M0 plugin scaffold (`packages/plugin`), M1 `liveSchemaToNormalized` / `schemasEqual` (reuse or thin adapter).  
**Out of scope:** CLI `migrate` / apply engine (M4); destructive gates (M5); schema writes from the plugin (forever — A-03/A-04).

---

## 0. Module seams (`@bbtgnn/emdash-schema-kit-plugin`)

| Module | Interface (callers learn) | Implementation | Depth |
|--------|---------------------------|----------------|-------|
| **manifest** | Trust contract: `schema:read` + storage collections; admin widget | `emdash-plugin.jsonc` | Operator-visible consent surface |
| **lock** | Acquire / renew / release / status with fence token | `ctx.kv` CAS on `state:migrate-lock` | Deep: all concurrency lives here |
| **ledger** | List + record migrations/steps; fence-gated writes | `ctx.storage.migrations` + `ctx.storage.steps` | Deep for resume (M4) |
| **drift** | Compare live schema vs submitted snapshot body/checksum | `ctx.schema` → normalize → `schemasEqual` / checksum | Adapter; no schema writes |
| **admin** | Block Kit widget: ledger summary + drift status | `admin` route + `admin.widgets` | Thin UI over ledger/drift helpers |
| **routes** | Private HTTP surface for CLI (M4) | `src/plugin.ts` route table + zod inputs | Facade only |

**Hard rules**

- Never call schema write APIs; never declare `schema:write` / `content:*`.
- Storage/KV only for this plugin’s namespace (sandbox-enforced).
- Every ledger/step **write** requires a live fence token matching the current lock holder.
- **Packaging (resolved):** do **not** import `@bbtgnn/emdash-schema-kit-core` into the sandbox (external resolve + Node `crypto` break workerd). Use thin adapters under `src/drift/` (Web Crypto checksum). Do **not** import `@emdash-cms/blocks` at runtime (pulls React/`process`); emit plain Block Kit JSON.

---

## 1. Manifest & site install

### 1.1 `emdash-plugin.jsonc`

```jsonc
"capabilities": ["schema:read"],
"allowedHosts": [],
"storage": {
  "migrations": { "indexes": ["status", "appliedAt", "environment"] },
  "steps": { "indexes": ["migrationId", "status", "stepIndex"] }
},
"admin": {
  "widgets": [{ "id": "schema-kit-status", "title": "Schema kit", "size": "half" }]
}
```

Bump `packages/plugin/package.json` `version` (minor) because trust contract + routes change (scaffold rule).

Keep `health` public for smoke; all ledger/lock/drift routes **private** (default).

### 1.2 Install on `examples/site`

1. Workspace dep: `"@bbtgnn/emdash-schema-kit-plugin": "workspace:*"`.
2. Add `@emdash-cms/sandbox-workerd` (Node runner) so `sandboxed: []` loads.
3. `astro.config.mjs`:

```js
import schemaKit from "@bbtgnn/emdash-schema-kit-plugin";
// …
emdash({
  // …existing database/storage…
  sandboxRunner: "@emdash-cms/sandbox-workerd/sandbox",
  sandboxed: [schemaKit],
})
```

**Done when:** site config typechecks; plugin validates/builds; health still works under plugin-test.

---

## 2. Data model

### 2.1 Lock (KV)

- Key: `state:migrate-lock`
- Value JSON:

```ts
type LockRecord = {
  holderId: string;
  fenceToken: number; // monotonic; bump on every successful acquire (incl. takeover)
  expiresAt: string;  // ISO
  acquiredAt: string;
};
```

- Default lease TTL: **300_000 ms** (5 min); overridable via `ttlMs` on acquire/renew (clamp 1_000…1_800_000).
- **Acquire:** `getVersioned` → if missing or `expiresAt <= now`, `compareAndSet(key, rev|null, next)` with `fenceToken = (prev?.fenceToken ?? 0) + 1`. On CAS failure, re-read once and return held-by-other.
- **Renew:** only if `holderId` + `fenceToken` match and lease not already expired; CAS extend `expiresAt`.
- **Release:** only if holder+fence match; `compareAndDelete` (or CAS-clear). Idempotent release by non-holder → `{ released: false }`.
- **Status:** read-only; report holder, fence, expiry, `heldByCaller` if `holderId` supplied.

### 2.2 Migrations (storage)

Record id = migration `id` (string).

```ts
type MigrationRecord = {
  id: string;
  checksum: string;
  status: "applied" | "failed" | "baselined";
  appliedAt: string;
  environment: string;
  lastError: string | null;
  approvedBy?: string | null;
  backupRef?: string | null;
};
```

### 2.3 Steps (storage)

Record id = `${migrationId}:${stepIndex}`.

```ts
type StepRecord = {
  migrationId: string;
  stepIndex: number;
  status: "applied" | "failed" | "skipped";
  attemptCount: number;
  lastError: string | null;
  updatedAt: string;
};
```

### 2.4 Fence gate (writes)

Shared helper `assertFence(ctx, fenceToken)`:

1. Load lock; if absent or expired → `{ ok:false, code: "LOCK_REQUIRED" }`.
2. If `lock.fenceToken !== fenceToken` → `{ ok:false, code: "STALE_FENCE" }`.
3. Else proceed. (Do not auto-renew here; CLI renews explicitly in M4.)

---

## 3. Routes (private unless noted)

Mount base: `/_emdash/api/plugins/schema-kit/<route>`.

| Route | Input (zod) | Behaviour |
|-------|-------------|-----------|
| `health` | — | **public**; `{ ok, pluginId }` (existing) |
| `lock/acquire` | `{ holderId, ttlMs? }` | CAS acquire; `{ acquired, fenceToken?, lock }` |
| `lock/renew` | `{ holderId, fenceToken, ttlMs? }` | Extend if match |
| `lock/release` | `{ holderId, fenceToken }` | Release if match |
| `lock/status` | `{ holderId? }` | Current lock snapshot |
| `ledger/get` | `{ environment? }` | All migrations (+ optional env filter) + all steps |
| `ledger/record-migration` | migration fields + `fenceToken` | Upsert migration; reject stale fence |
| `ledger/record-step` | step fields + `fenceToken` | Upsert step (bump `attemptCount`); reject stale fence |
| `drift` | `{ snapshot?: object, checksum?: string }` (at least one) | Live via `ctx.schema` vs submitted; `{ equal, liveChecksum?, submittedChecksum?, details? }` |
| `admin` | Block Kit interaction | Widget `page_load` for `widget:schema-kit-status` |

Error shape for handlers: `{ ok: false, error: { code, message } }` (and success `{ ok: true, ... }`) so CLI can branch without HTTP status gymnastics under plugin-test.

---

## 4. Drift algorithm

1. `collections = await ctx.schema.listCollections()` (requires `schema:read`).
2. Optionally enrich via `getCollection` if list omits fields (use list if fields already present — `CollectionSchemaInfo` includes `fields`).
3. Build `LiveSchemaPayload`: `{ collections, blockTypes: [] }`.  
   **Note:** plugin `SchemaAccess` has no block-type API in EmDash 1.6.0 — document that drift is **collections-scoped** in M3; M4/M5 CLI `check` can still use full REST OpenAPI for block types.
4. `liveNormalized = liveSchemaToNormalized(payload)`.
5. If body submitted: treat as snapshot document or normalized body → normalize/compare with `schemasEqual`. If only checksum: compare `buildSnapshot(live).checksum` (or core equivalent) to submitted string.
6. Return booleans + checksums; keep `details` minimal (e.g. collection slug set diff) — full structured diff is M5.

Admin widget: on `page_load` with `page === "widget:schema-kit-status"`, read ledger counts + lock status; show text blocks (no submitted snapshot → “Drift: submit via CLI / drift route”). Optional: show last known equal flag only if stored — **do not** invent KV for drift cache in M3 unless needed; status from live ledger/lock is enough.

---

## 5. File tree (plugin)

```text
packages/plugin/
├── emdash-plugin.jsonc          # capabilities + storage + admin.widgets
├── package.json                 # version bump; deps: zod, @emdash-cms/blocks; core workspace
├── src/
│   ├── plugin.ts                # route table wiring
│   ├── types.ts                 # LockRecord, MigrationRecord, StepRecord
│   ├── lock.ts                  # acquire/renew/release/status
│   ├── ledger.ts                # get + record helpers + fence assert
│   ├── drift.ts                 # live load + compare
│   ├── admin-widget.ts          # Block Kit response builder
│   └── errors.ts                # error codes
└── tests/
    ├── plugin.test.ts           # health (keep)
    ├── lock.test.ts             # concurrency, expiry takeover, renew
    ├── ledger.test.ts           # persist + stale fence reject
    ├── drift.test.ts            # equal / unequal vs seeded collections
    └── admin.test.ts            # widget page_load blocks
```

`examples/site/astro.config.mjs` + `package.json` as in §1.2.

---

## 6. Ordered implementation steps

### Step 1 — Manifest, deps, site wiring
**Do:** Update jsonc; add zod + `@emdash-cms/blocks`; workspace `core`; bump version; wire examples/site sandbox.  
**Done when:** `emdash-plugin validate` passes; site imports resolve.

### Step 2 — Lock module + concurrency tests
**Do:** Implement lock helpers + routes; tests with `Promise.all` acquire (exactly one `acquired: true`); short TTL + wait → takeover; renew extends; wrong fence renew fails.  
**Done when:** lock tests green under `@emdash-cms/plugin-test`.

### Step 3 — Ledger + fence gating
**Do:** Storage writes/reads; record routes require fence; stale/missing fence rejected; get returns persisted rows.  
**Done when:** ledger tests green.

### Step 4 — Drift route
**Do:** Adapter from `ctx.schema` → core compare; tests with `host.createCollection` then matching/mismatching snapshot.  
**Done when:** drift tests green.

### Step 5 — Admin widget
**Do:** `admin` route handles `widget:schema-kit-status`; returns header + section/text for lock + ledger counts.  
**Done when:** admin test asserts block types/text; validate/build still pass.

### Step 6 — Acceptance sweep
**Do:** `pnpm --filter @bbtgnn/emdash-schema-kit-plugin test`, validate, build, typecheck; confirm capabilities list is only `schema:read`; no schema write symbols in `src/`.  
**Done when:** §7 checklist complete.

---

## 7. Acceptance mapping

| Criterion | Proof |
|-----------|--------|
| Installs on examples/site; only needed caps | Site config + manifest `capabilities: ["schema:read"]` + storage |
| Ledger/step persist; stale fence rejected | `ledger.test.ts` |
| Lock: one winner; expired takeover; renew | `lock.test.ts` via plugin-test |
| Drift route + admin widget | `drift.test.ts` + `admin.test.ts` |

Cross-cutting: Biome/tsc clean for touched packages; no non-OpenAPI schema writes; A-03/A-04 held.

---

## 8. Test plan (commands)

```sh
pnpm --filter @bbtgnn/emdash-schema-kit-plugin validate
pnpm --filter @bbtgnn/emdash-schema-kit-plugin test
pnpm --filter @bbtgnn/emdash-schema-kit-plugin build
pnpm --filter @bbtgnn/emdash-schema-kit-plugin typecheck
# optional: boot examples/site after setup and curl health
```

---

## 9. M4 follow-ups (do not implement now)

- CLI ledger client over these routes; acquire → apply → record step → renew → release.
- Full REST drift including block types (plugin schema API gap).
- Baseline empty-ledger path; checksum mismatch fail; `--wait` on lock.
- Concurrent migrate e2e on examples/site.

---

## 10. Risks / decisions for implementers

| Risk | Mitigation |
|------|------------|
| Core package won’t bundle into sandbox | Thin local adapter; log in issue |
| CAS race on acquire | Single retry then return lock holder |
| Clock skew on expiry | Use `Date.now()` consistently in plugin; short TTL + renew |
| Widget interaction shape | Host sends `page_load` with `page: "widget:<id>"` (admin 1.6.0) |
| `SchemaAccess` has no block types | Collections-only drift in M3; document |
