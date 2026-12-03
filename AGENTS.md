# AGENTS.md

## Sessions

Ask before a breaking change to the DSL, CLI commands or flags, the migration file format, or the plugin contract (routes, storage collections, KV keys, capabilities). Preserve unrelated work in a dirty tree. Commit, push, publish, and touch live EmDash sites only when the person asked.

## Working here

- **Minimal changes, sound seams.** Keep changes minimal and localized. Match established patterns after reading the relevant code. Before fixing or extending behavior, judge whether the existing seam fits the change. Signs that it doesn't include special cases, flags threaded through layers, duplicated logic, or a fix that lands far from the cause. When the seam is wrong, stop and propose the restructure: say which seam moves, why, and what the patch would cost instead, then let the person choose. For seam vocabulary, see the `codebase-design` skill.
- **Comments are _why_, never _what_.** Keep a comment only when deleting it would lose intent, a constraint, or a gotcha the code cannot express. In every region you touch, delete comments that restate identifiers, types, or control flow. Prefer rename or restructure over narrating the obvious.
- **Titles:** commits, issues, and PRs use [Conventional Commits](https://www.conventionalcommits.org/): `type(optional-scope): imperative summary` (lowercase type; typical `feat`, `fix`, `docs`, `refactor`, `test`, `chore`, `ci`, `build`, `perf`). Enforce this; do not infer style from recent `git log`.
- **Commits:** when asked to commit, partition the dirty tree by independent *why* (separately reviewable or revertable), not by path; leave unrelated dirty work untouched. One Conventional Commit per concern—stage with path or hunk adds, in dependency order. Keep mechanically coupled edits together (feature + its test, DSL change + snapshot + migration + seed). Split when concerns would differ in Conventional type/scope or review story, not per file. Each commit leaves the tree buildable. On an ambiguous partition, propose the commit list once and wait. One commit only when the person explicitly asks for a single commit.
- **Markdown:** flow prose; do not hard-wrap at a column. Keep intentional blank lines, lists, tables, and fences.
- **Done** means every step of the `monorepo` job in `.github/workflows/ci.yml` passes locally.

## Source guidance

- **Decisions:** before changing scope, architecture, policy, or tooling → [`docs/decisions.md`](docs/decisions.md). Entries are locked; propose a new recorded decision rather than coding around one.
- **Architecture:** package boundaries, op classification, apply algorithm → [`docs/architecture-and-plan.md`](docs/architecture-and-plan.md).
- **Glossary:** before naming a module, port, session, or result type → [`GLOSSARY.md`](GLOSSARY.md).
- **Backfills:** writing a backfill or an expand → contract sequence → [`docs/backfills-playbook.md`](docs/backfills-playbook.md).
- **Consumer flow:** generate / migrate / check / plan / WIP / finalize as a site sees it → [`docs/getting-started.md`](docs/getting-started.md).
- **CI and staging:** workflows, staging rehearsal, PR plan comments → [`docs/ci-staging.md`](docs/ci-staging.md).
- **Content test matrix:** apply/backfill ops × locales/drafts/blocks coverage and next cells → [`docs/migrate-content-matrix.md`](docs/migrate-content-matrix.md).
- **Releases:** versions, tags, publishing → [`README.md`](README.md#versioning) and [`docs/npm-trusted-publishing.md`](docs/npm-trusted-publishing.md).
- **Plugin:** anything under `packages/plugin/` → [`packages/plugin/AGENTS.md`](packages/plugin/AGENTS.md).
- **OpenAPI:** `openapi/schema.ts` is generated from the committed `openapi.json` of pinned EmDash 1.6.0; regenerate with `pnpm openapi:gen`, verify with `pnpm openapi:check`.

## Invariants

- **Schema writer:** only `packages/cli` writes the CMS schema, and only through documented REST endpoints (A-02, A-03). The plugin holds `schema:read` only (A-04).
- **Pure core:** `packages/core` takes all I/O from its caller and stays deterministic.
- **Immutable history:** applied migrations never change; a checksum mismatch fails `migrate` and `check` (P-07). Iterate through the WIP migration and `finalize` before merge.
- **No native rename:** renames and blocked changes go expand → backfill → contract (A-06).
- **Iso slice:** the plugin imports `packages/core/src/iso` by relative source path, never by package name (A-09).
