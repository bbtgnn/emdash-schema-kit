# Issue: menus as migrations

**Status:** done  
**Date:** 2026-12-03  
**Audience:** core DSL + classify/generate + CLI apply + seed emit  
**Origin:** backlog “Bylines / menus / redirects as migrations”; consumer need for versioned nav

---

## Problem

Menus exist only as seed passthrough (`extras.json` → `seed.json`). Fresh sites get them at bootstrap; live sites never see menu create/update/delete through `migrate`. D-06 kept them out of v1 as site data. EmDash already exposes full menu REST (list/create/get/update/delete + items + reorder) and seed treats menus as structural (applied even when `includeContent` is false).

Maintainers who want code-owned nav must hand-edit live menus or re-seed throwaway environments.

---

## Goal

Menus are first-class in the kit:

1. Typed DSL for menus (and items) in definitions.
2. Generate/classify emits migration ops from desired vs live (or desired vs previous snapshot).
3. `migrate` applies those ops via documented REST.
4. Seed emit still includes menus for first-time bootstrap (same dual path as collections).
5. Record a new decision: menus in migrations; redirects / widget areas / sections / bylines remain seed-only (D-06 rest intact).

Code owns menu **structure** (stable `name`, label, ordered item tree). Migrate reconciles live menus to code (D-01/D-02 spirit). Editor overrides are overwritten on migrate — not editor-owned after create.

---

## Locked decisions

### Scope (this issue)

- **In:** create / update / delete menu; set/replace ordered items (including nest via parent).
- **Out:** bylines, redirects, widget areas, sections, taxonomies.
- **Out:** changing EmDash core or inventing non-REST write paths.

### Decision record

- Add **D-xx** (next free ID): menus participate in DSL + migrations + seed emit; redirects, widget areas, sections, and bylines stay seed passthrough only.
- Amend backlog bullet accordingly (menus removed from the “passthrough only” gap).

### Authoring

- Typed DSL surface for menus (names TBD in plan — match glossary / existing `define*` patterns).
- DSL → normalized snapshot includes menus.
- Seed emit continues to write `menus` into `seed.json` for bootstrap.
- `extras.json` menus: either migrate callers off extras into DSL in docs, or keep extras merge as a transitional escape — plan picks one; prefer DSL-only once typed.

### Ops / apply

- New migration ops (names TBD in plan), classified:
  - create/update menu + replace items → **safe** (or **needs-data-migration** only if item rewrite can orphan references — default **safe** unless spike shows otherwise).
  - delete menu → **destructive**.
- Apply via OpenAPI REST: `POST/PUT/DELETE /_emdash/api/menus…`, item create/update/delete/reorder (or atomic replace if a single documented path exists; MCP `menu_set_items` is not the CLI path — CLI uses REST).
- Idempotent steps; same lease/ledger/gates as other schema ops.
- Delete menu participates in destructive gating like other destructive ops.

### Ownership / drift

- Live admin menu edits are not a supported divergence; `check` / generate treat code as desired.
- Content-linked items (`page`/`post`/`ref`) that point at missing entries: follow EmDash seed behaviour (warning / unresolved ref) — do not invent new semantics.

### Granularity

- Prefer coarse “replace items for menu X” over per-item micro-ops when generating, unless per-item is required for idempotent apply. Plan chooses; document in PLAN.md.

---

## Acceptance criteria

1. New decision recorded in `docs/decisions.md`; backlog updated (menus no longer “passthrough only”).
2. Typed menu DSL compiles into normalized model + seed `menus`.
3. Diff/classify/generate can emit create/update/delete menu (+ item replace) ops; unit tests cover add, change items, delete.
4. CLI apply handlers call EmDash menu REST; integration or handler tests with mocked client cover happy path + delete destructive class.
5. Docs: getting-started (or DSL section) shows defining a menu in code and migrating it; notes that redirects/bylines/etc. remain extras.
6. Monorepo checks pass on the branch tip (`pnpm lint`, `build`, `typecheck`, `test`, plugin `validate`, `schema-kit check --local` on ci-kit).

---

## Out of scope

- Redirects, bylines, widget areas, sections as migrations (backlog: redirects next).
- Taxonomies (D-05).
- Plugin ledger schema changes.
- Forbidding admin menu UI at the EmDash product level (policy is kit-side reconcile).

---

## Open questions

_None locked open._ Optional plan detail: exact DSL helper names and whether extras `menus` remain accepted during a deprecation window.
