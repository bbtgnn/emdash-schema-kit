# `@bbtgnn/emdash-schema-kit-plugin`

Sandboxed EmDash plugin for the schema-kit **ledger**, **lease lock**, and **drift** reporting. It never writes the CMS schema.

## Install (GitHub Packages)

```ini
# project .npmrc
@bbtgnn:registry=https://npm.pkg.github.com
//npm.pkg.github.com/:_authToken=${NODE_AUTH_TOKEN}
```

```bash
pnpm add @bbtgnn/emdash-schema-kit-plugin
```

```js
import schemaKit from "@bbtgnn/emdash-schema-kit-plugin";

emdash({ sandboxed: [schemaKit] });
```

Auth: GitHub PAT with `read:packages` (Actions in this repo use `GITHUB_TOKEN` with `packages: write`). See the repo root README.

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

npm tarball publish to GitHub Packages is owned by the monorepo workflow `.github/workflows/publish-packages.yml` (tag `v*` or `workflow_dispatch`). Do not use the EmDash PDS scaffold `login`/`publish` flow for this kit.

## Version bumps

Bump `version` in `package.json` in lockstep with the other `@bbtgnn/emdash-schema-kit-*` packages before tagging `vX.Y.Z`. The scaffold's `emdash-plugin.jsonc` deliberately omits `version` — the build pipeline reads it from `package.json`.

You MUST bump version whenever you change `capabilities`, `allowedHosts`, or `storage` in the manifest. Installed users have consented to the old trust contract; a change without a version bump would let new behaviour slip past consent.
