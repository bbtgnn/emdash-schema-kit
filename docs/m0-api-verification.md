# M0 API verification (EmDash 1.6.0)

**Date:** 2026-12-01 · **Target:** EmDash 1.6.0 (Node + SQLite), i18n `en` + `fr`  
**Method:** raw REST against `examples/site` (Bearer PAT / session cookie as noted).

Durable conclusions for kit classification and CI. Cited by playbook / decisions follow-ons.

---

## 1. P-06 — Locale source

**Prefer `.emdash/migrations.json` `i18n` when present** — it carries the locale list EmDash recorded for that build. Fall back to `astro.config` `i18n` only when the manifest is missing (e.g. never built / no sync).

| Environment | Availability |
|-------------|--------------|
| After `pnpm build` / Astro sync | `.emdash/migrations.json` present |
| Dev-only / no build artifact | Read `astro.config` `i18n` |
| Kit-owned locale list | **Forbidden** (P-06) |

---

## 2. Field flips — `required` / `unique` / `translatable`

| Attempt | Preconditions | HTTP | `error.code` |
|---------|---------------|------|--------------|
| `required` false → true | Empty collection, or dirty/clean values | **400** | `FIELD_UPDATE_REQUIRES_MIGRATION` |
| `required` true → false | Field created `required:true` | **400** | `FIELD_UPDATE_REQUIRES_MIGRATION` |
| `unique` false → true | Dupes or unique values | **400** | `FIELD_UPDATE_REQUIRES_MIGRATION` |
| `unique` true → false | Field created `unique:true` | **400** | `FIELD_UPDATE_REQUIRES_MIGRATION` |
| `translatable` true → false | Multi-locale entries | **400** | `FIELD_UPDATE_REQUIRES_MIGRATION` |
| `translatable` false → true | Field created `translatable:false` | **200** | — (accepted) |

**Conclusion:** On EmDash **1.6.0**, `PUT …/fields/{slug}` rejects all `required`/`unique` flips and `translatable: true→false` with `FIELD_UPDATE_REQUIRES_MIGRATION` — **even on an empty collection**. Clean data does not unlock the PUT. The only accepted direction is **`translatable: false → true`**.

**Kit direction:** classify those blocked flips as **`needs-data-migration`**; rewrite via **expand → backfill → contract** (replacement slug). Do not emit in-place `updateField` for them.

---

## 3. `createField` + `defaultValue` vs existing rows

| createField body | Existing entry `data` after create | Notes |
|------------------|------------------------------------|-------|
| `required:false`, `defaultValue:"…"` | key **absent** | Metadata only; rows not backfilled |
| `required:true`, `defaultValue:"…"` | key set to default | **Filled** on existing rows |
| `required:true`, no `defaultValue` | empty string | Column present; not a hard create failure |

**Conclusion:**
- **Optional + `defaultValue`:** no fill on existing rows — expand still needs an explicit content backfill if old rows must show the value.
- **Required + `defaultValue`:** EmDash does populate existing rows.
- **Required without default:** existing rows get `""`.

---

## 4. OpenAPI auth (CI)

`GET /_emdash/api/openapi.json` on 1.6.0:

| Auth | HTTP |
|------|------|
| Anonymous | 401 |
| Bearer PAT with `schema:*` + `content:*` only | **403** |
| Session cookie from `setup/dev-bypass` | **200** |

CI `openapi:check` must use the **setup cookie jar** (or a Bearer token that includes `admin`). Schema-scoped CI tokens alone are insufficient.
