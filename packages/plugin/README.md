# `@bbtgnn/emdash-schema-kit-plugin`

EmDash plugin (id `schema-kit`) for the schema-kit **ledger**, **lease lock**, and **drift** reporting. It never writes the CMS schema. It runs **sandboxed** (default) or **trusted in-process**; both modes share the same handlers, storage collections, KV keys and routes.

## Install

```bash
pnpm add @bbtgnn/emdash-schema-kit-plugin
```

### Sandboxed (default)

```js
import schemaKit from "@bbtgnn/emdash-schema-kit-plugin";

emdash({ sandboxRunner: "...", sandboxed: [schemaKit] });
```

Needs a sandbox runner. On Cloudflare that means a `worker_loaders` binding (`LOADER`), i.e. the Workers **Paid** plan, and sandboxed routes are capped at 50 ms CPU / 30 bridge subrequests per invocation.

### Trusted, in-process

```js
import { schemaKitPlugin } from "@bbtgnn/emdash-schema-kit-plugin/trusted";

emdash({ plugins: [schemaKitPlugin()] });
```

No sandbox runner or `LOADER` binding; works on Node dev and Cloudflare Workers **Free**. The descriptor is the same `format: "standard"` descriptor `emdash-plugin build` generates; EmDash wraps `dist/plugin.mjs` with its in-process adapter when it is listed in `plugins`. Trade-off: **no isolation**. The plugin runs with the site's full worker privileges (EmDash still gates `ctx.*` by the declared `schema:read` capability). Pin the version and review upgrades.

Register in exactly one of `sandboxed` / `plugins`. Switching later keeps the ledger and lock, since plugin id, storage and KV keys are identical. When using the umbrella package, import `schemaKitPlugin` from `@bbtgnn/emdash-schema-kit/plugin` instead (it points the runtime entrypoint at the umbrella so strict pnpm layouts resolve it).

Published on **npmjs.org** (no `.npmrc` / PAT). See the repo root README.

## Develop

```sh
pnpm install
pnpm run validate
pnpm run typecheck
pnpm run test
pnpm run build
```

To test against a running EmDash site, run `pnpm run dev` in this directory (rebuilds on save) and depend on the workspace package (or `file:`) from the site. Pass the default export into `emdash({ sandboxed: [schemaKit] })`, or `schemaKitPlugin()` from `./trusted` into `emdash({ plugins: [...] })`.

`pnpm run test` validates, builds, and runs the tests through Worker Loader using EmDash's production sandbox wrapper and host bridge. `tests/trusted.test.ts` checks the trusted descriptor against the sandboxed one and serves routes through EmDash's in-process adapter (`trusted.mjs` is hand-written and lives outside `dist/`, so rebuilds never overwrite it).

## Publish (maintainers)

npmjs publish is owned by the monorepo workflow `.github/workflows/publish-packages.yml` (tag `v*` or `workflow_dispatch`) via **npm trusted publishing (OIDC)** — no long-lived `NPM_TOKEN`. Setup: [`docs/npm-trusted-publishing.md`](../../docs/npm-trusted-publishing.md). Do not use the EmDash PDS scaffold `login`/`publish` flow for this kit.

## Version bumps

Bump `version` in `package.json` in lockstep with the other `@bbtgnn/emdash-schema-kit-*` packages before tagging `vX.Y.Z`. The scaffold's `emdash-plugin.jsonc` deliberately omits `version` — the build pipeline reads it from `package.json`.

You MUST bump version whenever you change `capabilities`, `allowedHosts`, or `storage` in the manifest. Installed users have consented to the old trust contract; a change without a version bump would let new behaviour slip past consent.
