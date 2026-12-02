# Spike Results — Relation field DELETE cascade (EmDash 1.6.0)

**Status:** done  
**Plan:** [`docs/plans/spike-relation-field-delete-cascade.md`](../plans/spike-relation-field-delete-cascade.md)  
**Issue:** [`docs/issues/spike-relation-delete-cascade.md`](../issues/spike-relation-delete-cascade.md)  
**Date:** 2026-12-01  
**Harness:** `examples/site` (SQLite), Bearer PAT with `schema:*` + `content:*`; delete path matches schema-kit `deleteField` in `packages/cli/src/apply/op-write-handlers.ts` (bare `DELETE .../fields/{fieldSlug}`, no body/query cascade flag).

---

## Verdict

**Does not cascade.** Public REST field DELETE removes only that field. It does **not** delete the relation definition, does **not** clear `_emdash_content_references` rows for that relation, and does **not** remove a reference field on the other end. Behavior matches Admin UI with the “also delete the relationship” checkbox **cleared** (field-only), not the checked cascade path ([Relations guide](https://docs.emdashcms.com/guides/relations/)).

---

## How relation existence was observed

| Method | Public / documented? | Used |
|--------|----------------------|------|
| `GET /_emdash/api/schema/collections/{slug}/fields/{fieldSlug}` → `validation.relation` | Yes (OpenAPI) | Yes — create/bind proof |
| `emdash export-seed --database data.db` → top-level `relations[]` | CLI against local DB | Yes — before/after |
| `GET /_emdash/api/relations` → `{ relations: [...] }` with `boundFields`, `linkCount` | **Live 200**, **absent** from committed `openapi/openapi.json` | Yes — primary before/after API evidence; note OpenAPI gap |
| SQLite `_emdash_relations` / `_emdash_content_references` | Internal tables | Yes — corroboration only |

Committed OpenAPI has **no** `/relation` paths (D-04 still holds for relation **writes**; live read endpoint exists but is not in the pinned contract).

---

## Scenario A — Single-end reference + link

1. Created `spike_a_posts` / `spike_a_authors`, title fields, then  
   `POST .../spike_a_posts/fields` with `type: "reference"`, `validation: { targetCollection: "spike_a_authors", multiple: false }`.
2. Field create **HTTP 201**; `validation.relation` = `spike_a_posts_author`.
3. `GET /_emdash/api/relations` before delete included:

```json
{
  "slug": "spike_a_posts_author",
  "boundFields": [{ "collectionSlug": "spike_a_posts", "fieldSlug": "author", "side": "parent" }],
  "linkCount": 0
}
```

4. Created draft author + post; set `references.author` on create → row in `_emdash_content_references` (1 link).
5. `DELETE /_emdash/api/schema/collections/spike_a_posts/fields/author` → **HTTP 200** `{ success: true }`.
6. `GET` same field → **HTTP 404**.
7. After delete:

| Probe | Result |
|-------|--------|
| `GET /_emdash/api/relations` | Relation **still present**; `boundFields: []`; **`linkCount: 1`** |
| `export-seed` | `relations[]` still contains `spike_a_posts_author` |
| SQLite `_emdash_relations` | Row retained |
| SQLite `_emdash_content_references` | **Same link row retained** |

**Classification:** field deleted only; **orphan relation + orphan links**.

---

## Scenario B — Both ends; delete parent only (then child)

1. Created `spike_b_*` collections; parent reference via `targetCollection` → relation `spike_b_posts_author`.
2. Child field: `POST .../spike_b_authors/fields` with `validation: { relation: "spike_b_posts_author" }` → **HTTP 201**, `relationSide: "child"`.
3. Before delete, relations API showed both bound fields on `spike_b_posts_author`.
4. `DELETE .../spike_b_posts/fields/author` → **HTTP 200**.
5. After parent delete:

| Probe | Result |
|-------|--------|
| Parent field GET | **404** |
| Child field GET | **200**, still `validation.relation: "spike_b_posts_author"` |
| Relation | Still present; `boundFields` = child only |

6. `DELETE .../spike_b_authors/fields/posts` → **HTTP 200**.
7. After both fields gone: relation **`spike_b_posts_author` still in** relations API / export-seed / `_emdash_relations`, with `boundFields: []` (and `linkCount: 0` in this run — B link PUT used wrong id path; **link non-cascade already proven in A**).

**Classification:** other-end field is **not** removed; deleting the last bound field still **does not** remove the relation.

---

## Docs contrast (Admin vs REST)

Admin deleting a reference field **offers** to also delete the relationship (relation + links + other-end field). REST `deleteField` has **no** cascade parameter and never performs that cascade. Equivalent to leaving the Admin checkbox unchecked (field-only), with the added caveat that even when **no** fields remain bound, the relation (and any links) persist — there is no public `DELETE` relation operation in OpenAPI (D-04).

---

## Schema-kit user playbook (remove a relation from schema)

1. **Expect orphans:** `schema-kit` / OpenAPI `DELETE` on a reference field only drops that field; the relation slug and any content-reference links remain on the live site.
2. **Remove both ends first** if both collections expose the relation — delete each reference field explicitly; the other end will **not** disappear automatically.
3. **Do not assume links are gone** after field delete — leftover `_emdash_content_references` rows stay keyed by `relation_id` (Scenario A).
4. **Full relation removal today:** use Admin UI with “also delete the relationship” (or delete a relationship / content type per EmDash docs); public REST has no relation-delete. Seed/export will keep listing orphan relations until cleaned that way (or DB reset).
5. **Drift/`check`:** live vs snapshot comparisons that ignore relations (current D-04 posture) will **not** surface these orphans; treat orphan detection as a separate concern (recommended follow-up).

---

## Site / secrets

- Disposable spike collections/relations left on local `examples/site` SQLite; `RESET_DB=1 bash examples/site/scripts/setup-noninteractive.sh` wipes them.
- Stop site: kill LISTEN on port 4321 (`lsof -tiTCP:4321 -sTCP:LISTEN | xargs kill`).
- Token only in `examples/site/.emdash-token` (gitignored). Local harness output under `.spike-tmp*` (gitignored after fixer).

---

## Follow-up recommendation

File a kit issue: **`check` / drift should detect orphan relations** (e.g. live relations with empty `boundFields`, or relations present in live/export but unbound by any snapshot field) and warn that REST field delete does not cascade. Optional: track that live `GET /_emdash/api/relations` exists outside pinned OpenAPI.

---

## Final review (methodology only)

| Gap | Severity | Disposition |
|-----|----------|-------------|
| Scenario B content link PUT failed (id parsed as `data.id` instead of `data.item.id`) | minor | Mitigated: Scenario A proved link retention after field DELETE; B still proved other-end field + relation retention |
| Primary list API `GET /_emdash/api/relations` not in pinned OpenAPI | note | Documented; corroborated with `export-seed` + SQLite |
| Admin checkbox not exercised in browser | accepted | Plan allowed docs-only contrast |
| First harness pass used `status: published` (400) | fixed in re-run | Final evidence from corrected run |

No blockers. Verdict stands.
