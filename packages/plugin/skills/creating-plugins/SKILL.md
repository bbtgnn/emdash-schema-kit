---
name: creating-plugins
description: Build, test, and publish this sandboxed EmDash plugin. Use for changes to emdash-plugin.jsonc, src/plugin.ts, hooks, routes, capabilities, storage, Block Kit admin UI, bundling, or releases.
---

# Creating EmDash plugins

Read `emdash-plugin.jsonc` and `src/plugin.ts` before editing. The manifest is the identity and trust contract; the source contains runtime hooks and routes.

## Runtime rules

- Assign the runtime definition to a `SandboxedPlugin`-typed constant and export it as default from `src/plugin.ts`.
- Use Web APIs. Do not import Node.js built-ins into plugin runtime code.
- Declare every runtime API in `capabilities` and every network destination in `allowedHosts`.
- Use `schema:read` for `ctx.schema.listCollections()` and `getCollection()`.
- Use `ctx.storage` for queryable records, `ctx.settings` for user configuration, and `ctx.kv` for internal key-value state.
- Use Block Kit for sandboxed admin UI. Do not ship browser React components.
- Treat public routes as internet-facing and validate their inputs.

## Validation

Use the package scripts in this repository. The default test script builds the plugin and runs it through Worker Loader, EmDash's production sandbox wrapper, and the host bridge.

Use `createPluginTestHost()` for direct transport tests of hooks, routes, capability enforcement, KV, and declared storage.

Before handing off a change, run validation, typecheck, tests, and build. A release also requires a version bump in `package.json` when runtime behavior or the trust contract changes.

## Publishing

Publish via the monorepo npmjs OIDC trusted-publishing flow. See [`packages/plugin/README.md`](../../README.md) (Publish section) and the repo root docs for setup. Do not use the EmDash PDS scaffold `login`/`publish` flow for this kit.

For complete EmDash patterns and API details, use https://docs.emdashcms.com/plugins/creating-plugins/.
