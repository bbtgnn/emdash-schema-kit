# emdash-schema-kit

Code-first TypeScript definitions for [EmDash](https://emdashcms.com) collections → checksummed migrations → apply via EmDash’s documented schema REST API as a deploy step.

A sandboxed plugin holds the migration **ledger**, **lease lock**, and **drift** reporting. It never writes the CMS schema. Target: **EmDash 1.6.0** (pinned).

## Status

Private monorepo (`@emdash-schema-kit/*`). Not published to npm yet. Use from this workspace or `workspace:` / `file:` links.

## Quick start (example site)

Requires **Node 22+** and **pnpm 10**.

```bash
pnpm install
cd examples/site
pnpm setup          # boots SQLite site non-interactively
pnpm create-token   # writes .emdash-token (gitignored)

export EMDASH_URL=http://127.0.0.1:4321
export EMDASH_TOKEN="$(cat .emdash-token)"

# from repo root — once you have a schema/ tree (see getting started)
pnpm schema-kit check --local --root <kit-root>
pnpm schema-kit migrate --env local --root <kit-root>
pnpm schema-kit check --env local --root <kit-root>
```

Full walkthrough: **[docs/getting-started.md](docs/getting-started.md)**.

## Packages

| Package | Role |
|---------|------|
| `@emdash-schema-kit/core` | DSL, validate, snapshot, diff, migration builder, seed emit |
| `@emdash-schema-kit/cli` | `schema-kit` bin: `generate`, `plan`, `migrate`, `check` |
| `@emdash-schema-kit/plugin` | Ledger / lock / drift + admin widget |

## Docs map

| Doc | When to read |
|-----|----------------|
| [Getting started](docs/getting-started.md) | Install, wire site, first migration |
| [Architecture & plan](docs/architecture-and-plan.md) | System shape, CLI, gates, milestones |
| [Locked decisions](docs/decisions.md) | Product/ops constraints |
| [Backfills playbook](docs/backfills-playbook.md) | Renames, block versions, custom transforms |
| [CI staging](docs/ci-staging.md) | PR/deploy workflows |
| [Relation DELETE spike](docs/spikes/relation-field-delete-cascade.md) | Removing references vs orphan relations |
| [Roadmap](docs/roadmap.md) | MVP + backlog status |

## Develop this repo

```bash
pnpm install
pnpm lint && pnpm typecheck && pnpm test
pnpm --filter @emdash-schema-kit/plugin validate
```

Policy: treat EmDash **Content Types** admin edits as forbidden; the kit is the source of truth. Drift fails `check` / CI.
