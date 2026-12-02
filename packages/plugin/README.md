# `@bbtgnn/emdash-schema-kit-plugin`

Sandboxed EmDash plugin for the schema-kit **ledger**, **lease lock**, and **drift** reporting. It never writes the CMS schema.

## Install

```bash
pnpm add @bbtgnn/emdash-schema-kit-plugin
```

```js
import schemaKit from "@bbtgnn/emdash-schema-kit-plugin";

emdash({ sandboxed: [schemaKit] });
```

Published on **npmjs.org** (no `.npmrc` / PAT). See the repo root README.

## Develop

```sh
pnpm install
pnpm run validate
pnpm run typecheck
pnpm run test
pnpm run build
```

To test against a running EmDash site, run `pnpm run dev` in this directory (rebuilds on save) and depend on the workspace package (or `file:`) from the site. Pass the default export into `emdash({ sandboxed: [schemaKit] })`.

`pnpm run test` builds the plugin and runs its tests through Worker Loader using EmDash's production sandbox wrapper and host bridge.

## Publish (maintainers)

npmjs publish is owned by the monorepo workflow `.github/workflows/publish-packages.yml` (tag `v*` or `workflow_dispatch`) via **npm trusted publishing (OIDC)** — no long-lived `NPM_TOKEN`. Setup: [`docs/npm-trusted-publishing.md`](../../docs/npm-trusted-publishing.md). Do not use the EmDash PDS scaffold `login`/`publish` flow for this kit.

## Version bumps

Bump `version` in `package.json` in lockstep with the other `@bbtgnn/emdash-schema-kit-*` packages before tagging `vX.Y.Z`. The scaffold's `emdash-plugin.jsonc` deliberately omits `version` — the build pipeline reads it from `package.json`.

You MUST bump version whenever you change `capabilities`, `allowedHosts`, or `storage` in the manifest. Installed users have consented to the old trust contract; a change without a version bump would let new behaviour slip past consent.
