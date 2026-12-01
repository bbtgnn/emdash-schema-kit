---
id: spike-relation-delete-cascade
title: REST DELETE reference field — relation cascade?
status: done
depends_on: []
plan: docs/plans/spike-relation-field-delete-cascade.md
results: docs/spikes/relation-field-delete-cascade.md
---

# Spike — Relation field DELETE cascade

## Goal

Determine whether EmDash 1.6.0 public OpenAPI `DELETE .../fields/{fieldSlug}` on a reference field cascades the relation definition and links like the Admin “also delete the relationship” checkbox, or leaves orphans.

## Acceptance

- [x] Verdict: cascades / does not cascade / partial, with HTTP + before/after evidence
- [x] Scenario A (single-end) + Scenario B (both ends, delete one)
- [x] Schema-kit user playbook (3–5 bullets)
- [x] Results written; this issue → done

## Verdict

**Does not cascade.** REST deletes the field only; relation definition, content-reference links, and other-end fields remain.

## Log

- 2026-12-01: opened; plan written
- 2026-12-01: spike run against `examples/site` 1.6.0; results in `docs/spikes/relation-field-delete-cascade.md`
- 2026-12-01: final review — methodology gaps only (B link id parse mitigated by A); status → done
- 2026-12-01: fixer — gitignore `.spike-tmp*`; harness script corrected for re-runs
