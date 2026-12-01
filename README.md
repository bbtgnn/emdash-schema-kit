# emdash-schema-kit

Code-first TypeScript definitions for [EmDash](https://emdashcms.com) collections → checksummed migrations → apply via EmDash’s documented schema REST API as a deploy step.

A sandboxed plugin holds the migration **ledger**, **lease lock**, and **drift** reporting. It never writes the CMS schema. Target: **EmDash 1.6.0** (pinned).

## Status

Installable from **GitHub Packages** under `@bbtgnn/emdash-schema-kit-*` (scope matches the GitHub owner; the brand scope `@emdash-schema-kit` is not used on GHP). First live line ships when tag `v0.1.0` is pushed (see Versioning).

## Install (consumers)

Add a project `.npmrc`:

```ini
@bbtgnn:registry=https://npm.pkg.github.com
//npm.pkg.github.com/:_authToken=${NODE_AUTH_TOKEN}
```

Auth:

- Local / CI outside this repo: a GitHub PAT with `read:packages` (and `write:packages` only if you publish)
- GitHub Actions in this repo: `GITHUB_TOKEN` with `packages: write` (see publish workflow)

```bash
pnpm add @bbtgnn/emdash-schema-kit-core
pnpm add @bbtgnn/emdash-schema-kit-cli
pnpm add @bbtgnn/emdash-schema-kit-plugin
# optional typed OpenAPI surfaces used by the CLI:
pnpm add @bbtgnn/emdash-schema-kit-openapi
```

## Versioning

- First line: all four packages at **`0.1.0`**, released together on git tag **`v0.1.0`**.
- Tag `vX.Y.Z` must match `version` on all four packages before publish.
- **patch** — bugfixes / docs-in-package, no public API or CLI flag change
- **minor** — additive API / new CLI commands / non-breaking OpenAPI pin bumps
- **major** — breaking DSL, CLI, or plugin contract

Publish: push tag `v*` (or run **Publish packages** via `workflow_dispatch`).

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
| `@bbtgnn/emdash-schema-kit-core` | DSL, validate, snapshot, diff, migration builder, seed emit |
| `@bbtgnn/emdash-schema-kit-cli` | `schema-kit` bin: `generate`, `plan`, `migrate`, `check` |
| `@bbtgnn/emdash-schema-kit-plugin` | Ledger / lock / drift + admin widget |
| `@bbtgnn/emdash-schema-kit-openapi` | Pinned EmDash OpenAPI types + `openapi.json` |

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
pnpm build
pnpm lint && pnpm typecheck && pnpm test
pnpm --filter @bbtgnn/emdash-schema-kit-plugin validate
```

Policy: treat EmDash **Content Types** admin edits as forbidden; the kit is the source of truth. Drift fails `check` / CI.
