# `@bbtgnn/emdash-schema-kit`

Umbrella package for EmDash schema-kit: **core** DSL, **CLI** (`schema-kit` bin), and the **plugin** (sandboxed, or trusted in-process for hosts without sandbox support such as Cloudflare Workers Free).

```bash
pnpm add @bbtgnn/emdash-schema-kit
```

Install, wire a site, and run your first migration from the [repo README](https://github.com/bbtgnn/emdash-schema-kit) and [`docs/getting-started.md`](https://github.com/bbtgnn/emdash-schema-kit/blob/main/docs/getting-started.md). Individual packages (`@bbtgnn/emdash-schema-kit-core`, `-cli`, `-plugin`, `-openapi`) remain available for advanced installs.

```js
import schemaKit, { schemaKitPlugin } from "@bbtgnn/emdash-schema-kit/plugin";

emdash({ sandboxRunner: "...", sandboxed: [schemaKit] }); // default, isolated
// or, without a sandbox runner / `worker_loaders` (Cloudflare Free):
emdash({ plugins: [schemaKitPlugin()] });                 // trusted, in-process
```

Register in one array only. Trusted mode has no isolation. See [`docs/getting-started.md`](https://github.com/bbtgnn/emdash-schema-kit/blob/main/docs/getting-started.md#register-the-plugin-pick-one-mode).
