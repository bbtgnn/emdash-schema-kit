# Spike — Relation field DELETE cascade (EmDash 1.6.0)

**Status:** done · **Date:** 2026-12-01

## Verdict

**Does not cascade.** Public REST field DELETE removes only that field. It does **not** delete the relation definition, does **not** clear `_emdash_content_references` rows for that relation, and does **not** remove a reference field on the other end. Behavior matches Admin UI with the “also delete the relationship” checkbox **cleared** (field-only), not the checked cascade path ([Relations guide](https://docs.emdashcms.com/guides/relations/)). Deleting the last bound field still leaves the relation (and any links) behind; there is no public relation DELETE in OpenAPI (D-04).

## Schema-kit user playbook

1. **Expect orphans:** OpenAPI `DELETE` on a reference field only drops that field; the relation slug and any content-reference links remain.
2. **Remove both ends first** if both collections expose the relation — delete each reference field explicitly; the other end will **not** disappear automatically.
3. **Do not assume links are gone** after field delete — leftover `_emdash_content_references` rows stay keyed by `relation_id`.
4. **Full relation removal today:** use Admin UI with “also delete the relationship”; public REST has no relation-delete. Seed/export keep listing orphan relations until cleaned that way (or DB reset).
5. **Drift/`check`:** live vs snapshot comparisons that ignore relations (D-04) will **not** surface these orphans; treat orphan detection as a separate concern.

## OpenAPI gap

Live `GET /_emdash/api/relations` returns `{ relations: [...] }` (including `boundFields`, `linkCount`) but is **absent** from the pinned `openapi/openapi.json`. Useful for diagnostics; not a kit write surface (D-04).
