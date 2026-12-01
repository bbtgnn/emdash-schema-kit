# M0 API verification (EmDash 1.6.0)

**Date:** 2026-12-01  
**Target:** `examples/site` pinned `emdash@1.6.0` (Node + SQLite), i18n `en` + `fr`  
**Auth:** `Authorization: Bearer <redacted>` from `examples/site/scripts/create-api-token.sh`  
**Base URL:** `http://127.0.0.1:4321`  
**Method:** raw REST (not `emdash schema` CLI)

Tokens and cookie values are redacted below as `<TOKEN>` / `<SESSION>`.

---

## Prereqs used

```bash
cd examples/site
RESET_DB=1 bash scripts/setup-noninteractive.sh
bash scripts/create-api-token.sh
export EMDASH_URL=http://127.0.0.1:4321
export EMDASH_TOKEN="$(cat .emdash-token)"   # value redacted in this doc
```

Content creates on 1.6.0 accept `status: "draft"` only; publish via
`POST /_emdash/api/content/{collection}/{id}/publish`.

---

## 1. P-06 — Locale source

### Commands

```bash
# astro.config.mjs already has:
#   i18n: { defaultLocale: "en", locales: ["en", "fr"], fallback: { fr: "en" } }

cd examples/site
pnpm build   # writes .emdash/migrations.json (gitignored)
node -e 'console.log(JSON.stringify(require("./.emdash/migrations.json").i18n,null,2))'
```

### Evidence (redacted)

Build produced `.emdash/migrations.json` with:

```json
{
  "defaultLocale": "en",
  "locales": ["en", "fr"],
  "fallback": { "fr": "en" },
  "prefixDefaultLocale": false
}
```

`astro.config.mjs` `i18n` matches `defaultLocale` / `locales` / `fallback`
(`prefixDefaultLocale` is Astro’s default and appears only in the manifest).

Manifest also records `emdashVersion: "1.6.0"` plus the core migration set.

### Conclusion (P-06)

**Prefer `.emdash/migrations.json` `i18n` when present** — it carries the
locale list EmDash recorded for that build. Fall back to `astro.config`
`i18n` only when the manifest is missing (e.g. never built / no sync).

| Environment | Availability |
|-------------|--------------|
| After `pnpm build` / Astro sync | `.emdash/migrations.json` present |
| Dev-only / no build artifact | Read `astro.config` `i18n` |
| Kit-owned locale list | **Forbidden** (P-06) |

---

## 2. Field updates — `required` / `unique` / `translatable` flips

Disposable collection: `spike`. Field: `spike_flag` created as
`required:false`, `unique:false`, `translatable:true`. Additional fields
created with target constraint set at create time for opposite-direction tests.

### Commands (pattern)

```bash
curl -s -H "Authorization: Bearer <TOKEN>" -H "Content-Type: application/json" \
  -X PUT "$EMDASH_URL/_emdash/api/schema/collections/spike/fields/spike_flag" \
  -d '{"required":true}'
# same for {"unique":true} and {"translatable":false}
```

### Evidence

| Attempt | Preconditions | HTTP | `error.code` |
|---------|---------------|------|--------------|
| `required` false → true | Entry with empty `spike_flag` | **400** | `FIELD_UPDATE_REQUIRES_MIGRATION` |
| `required` false → true | Same entry backfilled to `"filled"` | **400** | `FIELD_UPDATE_REQUIRES_MIGRATION` |
| `required` false → true | Empty collection (no rows) — earlier probe | **400** | `FIELD_UPDATE_REQUIRES_MIGRATION` |
| `required` true → false | Field created with `required:true` | **400** | `FIELD_UPDATE_REQUIRES_MIGRATION` |
| `unique` false → true | Duplicate values across entries | **400** | `FIELD_UPDATE_REQUIRES_MIGRATION` |
| `unique` false → true | Values made unique | **400** | `FIELD_UPDATE_REQUIRES_MIGRATION` |
| `unique` true → false | Field created with `unique:true` | **400** | `FIELD_UPDATE_REQUIRES_MIGRATION` |
| `translatable` true → false | Multi-locale entries (`en` + `fr` via `translationOf`) | **400** | `FIELD_UPDATE_REQUIRES_MIGRATION` |
| `translatable` false → true | Field created `translatable:false` | **200** | — (accepted) |

Example error body:

```json
{
  "success": false,
  "error": {
    "code": "FIELD_UPDATE_REQUIRES_MIGRATION",
    "message": "Changing required for field \"spike_flag\" requires a manual content migration."
  }
}
```

(Messages for `unique` / non-translatable are analogous.)

No-op PUTs that leave the flag unchanged return **200** (not useful for classification).

### Conclusion (flips)

On EmDash **1.6.0**, `PUT …/fields/{slug}` **rejects all constraint-tightening and
loosening of `required` and `unique`**, and rejects **`translatable: true → false`**,
with `FIELD_UPDATE_REQUIRES_MIGRATION` — **independent of content cleanliness**.
The only accepted direction observed is **`translatable: false → true`**.

**M2 implication:** classify `required` / `unique` changes and
`translatable → false` as **`needs-data-migration` / blocked via REST** (expand→contract
or out-of-band), not as precondition-gated in-place updates. Do not assume clean data
unlocks the PUT.

---

## 3. `createField` + `defaultValue` vs existing rows

Disposable collection: `spike_defaults`. Created **≥2 published entries**, then
`POST …/fields`.

### Commands

```bash
# after two entries exist:
curl -s -H "Authorization: Bearer <TOKEN>" -H "Content-Type: application/json" \
  -X POST "$EMDASH_URL/_emdash/api/schema/collections/spike_defaults/fields" \
  -d '{"slug":"spike_default","label":"Spike Default","type":"string","required":false,"defaultValue":"from-create"}'

curl -s -H "Authorization: Bearer <TOKEN>" \
  "$EMDASH_URL/_emdash/api/content/spike_defaults/<id>"
```

### Evidence

| createField body | Existing entry `data` after create | Notes |
|------------------|------------------------------------|-------|
| `required:false`, `defaultValue:"from-create"` | `{}` (key **absent**) | Field metadata stores `defaultValue`; rows not backfilled |
| `required:true`, `defaultValue:"req-from-create"` | `{ "spike_req_default": "req-from-create" }` | **Filled** on existing rows |
| `required:true`, no `defaultValue` | `{ "need_val": "" }` | Column present as empty string |

New entries after an optional+default field still omit the key until set (defaults apply
as starting values on create/edit paths per product docs; not re-verified beyond
existing-row behaviour).

### Conclusion (`defaultValue`)

- **Optional + `defaultValue`:** column/metadata only for existing rows — **no fill**.
  Expand-with-default still needs an explicit content backfill if old rows must show the value.
- **Required + `defaultValue`:** EmDash **does** populate existing rows with the default.
- **Required without default:** existing rows get an empty string (API), not a hard create failure.

**M2/M7 guidance:** treat optional defaulted expands as **schema op + optional backfill**;
required+default may rely on EmDash fill but still plan locale iteration / publish policy (P-04/P-05).

---

## 4. OpenAPI auth note (CI)

`GET /_emdash/api/openapi.json` on 1.6.0:

| Auth | HTTP |
|------|------|
| Anonymous | 401 |
| Bearer PAT with `schema:*` + `content:*` only | **403** |
| Session cookie from `setup/dev-bypass` | **200** |

CI `openapi:check` must use the **setup cookie jar** (or a Bearer token that includes
`admin`). Schema-scoped CI tokens alone are insufficient for the OpenAPI document.

---

## 5. Summary for M2

1. **Locales:** read `.emdash/migrations.json` → else `astro.config` (P-06 confirmed).
2. **Constraint flips:** REST in-place updates for `required`/`unique` and
   `translatable→false` are **hard-blocked**; only `translatable false→true` works.
3. **Defaults on expand:** optional `defaultValue` does **not** fill existing rows;
   required+`defaultValue` does.
