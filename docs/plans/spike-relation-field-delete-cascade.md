# Spike Plan — Relation field DELETE cascade (REST vs Admin)

**Status:** Done (results in [`docs/spikes/relation-field-delete-cascade.md`](../spikes/relation-field-delete-cascade.md)).  
**Issue:** [`docs/issues/spike-relation-delete-cascade.md`](../issues/spike-relation-delete-cascade.md)  
**Question:** When EmDash **1.6.0** deletes a reference field via public OpenAPI  
`DELETE /_emdash/api/schema/collections/{slug}/fields/{fieldSlug}`, does it cascade-delete the **relation definition** and content-reference links the way the Admin UI does when the user checks “also delete the relationship” — or does it leave an unused/orphan relation?

**Known context (do not re-decide):**

- Admin UI: deleting a reference field *offers* cascade (relation + links + other-end field); clearing the checkbox keeps the relation/links ([Relations guide](https://docs.emdashcms.com/guides/relations/)).
- Public OpenAPI has **no** relation-definition CRUD (D-04). Schema-kit delete path is bare DELETE with no body/query cascade flag (`packages/cli/src/apply/op-write-handlers.ts` → `deleteField`).
- Prefer public evidence; if relation list is not public, document that and use `emdash export-seed` / field payloads / content `references` as proof.

---

## 0. Environment

| Item | Value |
|------|--------|
| Site | `examples/site` (EmDash **1.6.0**, SQLite) |
| Boot | `RESET_DB=1 KEEP_RUNNING=1 bash examples/site/scripts/setup-noninteractive.sh` |
| Token | `bash examples/site/scripts/create-api-token.sh` → Bearer in `.emdash-token` |
| Base URL | `http://127.0.0.1:4321` (or `EMDASH_URL`) |
| Client path | Same as schema-kit: `DELETE .../fields/{fieldSlug}` with Bearer only (no cascade param) |

Do **not** commit `.emdash-token`, cookies, or DB dumps. Leave the site stoppable (`KEEP_RUNNING=1` is fine; note how to stop).

---

## 1. Procedure

### 1.1 Probe public relation visibility

1. With Bearer token, attempt any OpenAPI path that might list relations (expect none per D-04 / REST schema tag).
2. Record: **no public relation list** (or the path that worked).
3. Confirm observation methods for the rest of the spike:
   - `GET .../fields/{fieldSlug}` → `relation` / `targetCollection` / `relationSide` on the field.
   - `pnpm exec emdash export-seed --database data.db` (from `examples/site`) → top-level `relations[]` (+ optional `--with-content` for links).
   - Content API: create entries, set `references`, then re-read after field DELETE.

### 1.2 Scenario A — Single-end reference (orphan-relation risk)

1. Via REST only:
   - `POST /_emdash/api/schema/collections` → `spike_posts` (or similar unique slug).
   - `POST .../collections` → `spike_authors`.
   - `POST .../spike_posts/fields` with `type: "reference"`, `validation: { targetCollection: "spike_authors", multiple: false }`.
2. **Before DELETE — evidence pack:**
   - `GET` the field; note `relation` slug (docs: typically `{collection}_{field}`).
   - `export-seed` → confirm relation present in `relations[]`.
   - Create one post + one author entry; set post references to author; `GET` entry with references / export-seed `--with-content` showing links.
3. `DELETE /_emdash/api/schema/collections/spike_posts/fields/{fieldSlug}` (schema-kit path; no body).
4. **After DELETE — evidence pack:**
   - Field GET → 404.
   - `export-seed` → is the relation still in `relations[]`?
   - Are content-reference links still present under `--with-content` / DB observation?
   - Other collection fields unchanged (authors had no reverse field).
5. Classify: **cascades** / **does not cascade** / **partial** (e.g. field gone, relation remains, links remain or gone).

### 1.3 Scenario B — Both ends have reference fields; delete one end

1. Fresh pair (or reset) of collections; create parent reference with `targetCollection`.
2. On child collection, `POST` reference field with `validation: { relation: "<same-slug>" }` (bind existing relation).
3. Create entries + at least one link.
4. DELETE **only** the parent-end field via REST.
5. Observe:
   - Parent field gone?
   - Child (other-end) field still present? Still bound to same `relation`?
   - Relation still in export-seed?
   - Links still present?
6. Optionally DELETE the remaining field and re-check relation/links (document if cascade differs when last bound field is removed).

### 1.4 Docs contrast (no browser required)

Cite Admin UI checkbox behavior from EmDash docs vs REST outcome in one short paragraph. Browser automation optional only if already easy.

### 1.5 Cleanup

- Delete spike collections via REST if left behind, or leave on disposable RESET_DB site.
- Do not stop documenting until acceptance below is met.
- Note server PID / stop command for the parent coordinator.

---

## 2. Success criteria (acceptance)

| # | Criterion |
|---|-----------|
| S1 | Written verdict: **cascades / does not cascade / partial**, with HTTP statuses and before/after field or seed snippets. |
| S2 | Scenario A and Scenario B both executed (or blocked with clear reason). |
| S3 | Observation method for “relation exists” documented (public GET vs export-seed vs justified fallback). |
| S4 | 3–5 bullet **schema-kit user playbook** for “remove a relation from schema” recorded in results. |
| S5 | Results in `docs/spikes/relation-field-delete-cascade.md`; local issue `docs/issues/spike-relation-delete-cascade.md` → **done**. |
| S6 | No secrets committed; site left stoppable. |

---

## 3. Out of scope

- Changing EmDash or schema-kit product behavior (tiny harness OK only if needed to run the spike).
- Browser-driven Admin UI verification (docs contrast is enough).
- Implementing orphan-relation detection in `check` (recommend follow-up issue only).

---

## 4. Deliverables for coordinator return

1. Status `done` / `blocked`
2. This plan path + results doc path
3. One-sentence verdict
4. Evidence summary
5. Recommended kit/user guidance
6. Whether a follow-up issue should be filed (e.g. detect orphan relations in `check`)
