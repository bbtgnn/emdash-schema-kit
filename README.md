# emdash-schema-kit

Code-first TypeScript definitions for [EmDash](https://emdashcms.com) collections → checksummed migrations → apply via EmDash’s documented schema REST API as a deploy step.

A sandboxed plugin holds the migration **ledger**, **lease lock**, and **drift** reporting. It never writes the CMS schema. Target: **EmDash 1.6.0** (pinned).

## Status

Installable from **[npmjs.org](https://www.npmjs.com)** (no `.npmrc`, no PAT). Prefer the umbrella **`@bbtgnn/emdash-schema-kit`**. First npmjs line is **`0.1.1`** (tag `v0.1.1`). Older GitHub Packages builds are **no longer published**.

## Install (consumers)

```bash
pnpm add @bbtgnn/emdash-schema-kit
```

That pulls **core**, **cli** (`schema-kit` bin), and **plugin**. Usage:

```ts
import { buildFromDefinitions } from "@bbtgnn/emdash-schema-kit";
import schemaKit from "@bbtgnn/emdash-schema-kit/plugin";

emdash({ sandboxed: [schemaKit] });
```

```bash
pnpm exec schema-kit check --local --root <kit-root>
```

Advanced: install individual packages (`@bbtgnn/emdash-schema-kit-core`, `-cli`, `-plugin`, `-openapi`) if you need a subset.

Consumer CI needs **no** package-registry token. Maintainers publish with **npm trusted publishing (OIDC)** — no long-lived `NPM_TOKEN` in Actions. Setup: [`docs/npm-trusted-publishing.md`](docs/npm-trusted-publishing.md) or `bash scripts/setup-npm-trusted-publishing.sh`.

## Versioning

- First **npmjs** line: umbrella + siblings at **`0.1.1`**, released together on git tag **`v0.1.1`**.
- Tag `vX.Y.Z` must match `version` on all publishable packages before publish.
- **patch** — bugfixes / docs-in-package, no public API or CLI flag change
- **minor** — additive API / new CLI commands / non-breaking OpenAPI pin bumps
- **major** — breaking DSL, CLI, or plugin contract

Publish: configure trusted publishers on npmjs, then push tag `v*` (or **Publish packages** via `workflow_dispatch`).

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

Full walkthrough: **[docs/getting-started.md](docs/getting-started.md)** (including [local WIP + Vite dev loop](docs/getting-started.md#5-local-wip-loop-dev)).

## Packages

| Package | Role |
|---------|------|
| `@bbtgnn/emdash-schema-kit` | **Umbrella** — depends on core + cli + plugin; `.` → core, `./plugin` → plugin, `schema-kit` bin |
| `@bbtgnn/emdash-schema-kit-core` | DSL, validate, snapshot, diff, migration builder, seed emit |
| `@bbtgnn/emdash-schema-kit-cli` | `schema-kit` bin: `generate`, `plan`, `migrate`, `check` |
| `@bbtgnn/emdash-schema-kit-plugin` | Ledger / lock / drift + admin widget |
| `@bbtgnn/emdash-schema-kit-openapi` | Pinned EmDash OpenAPI types + `openapi.json` |

## Docs map

| Doc | When to read |
|-----|----------------|
| [Getting started](docs/getting-started.md) | Consumer: install, plugin, WIP → finalize, CI gate |
| [Architecture](docs/architecture-and-plan.md) | System overview, op classes, apply/destructive gating |
| [Locked decisions](docs/decisions.md) | Product/ops constraints |
| [Glossary](GLOSSARY.md) | Domain / architecture terms |
| [Backfills playbook](docs/backfills-playbook.md) | Renames, block versions, custom transforms |
| [CI setup (forbid WIP)](docs/getting-started.md#7-ci-setup) | Consumer merge gate after finalize |
| [Monorepo CI & deploy](docs/ci-staging.md) | This repo’s Actions / Environments |
| [npm trusted publishing](docs/npm-trusted-publishing.md) | OIDC publish setup (no `NPM_TOKEN`) |
| [Relation DELETE spike](docs/spikes/relation-field-delete-cascade.md) | Removing references vs orphan relations |
| [Deferred backlog](docs/issues/backlog.md) | Gaps not yet in the kit |

## Develop this repo

```bash
pnpm install
pnpm build
pnpm lint && pnpm typecheck && pnpm test
pnpm --filter @bbtgnn/emdash-schema-kit-plugin validate
```

Policy: treat EmDash **Content Types** admin edits as forbidden; the kit is the source of truth. Drift fails `check` / CI.
