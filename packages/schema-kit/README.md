# `@bbtgnn/emdash-schema-kit`

Umbrella package for EmDash schema-kit: **core** DSL, **CLI** (`schema-kit` bin), and sandboxed **plugin**.

```bash
pnpm add @bbtgnn/emdash-schema-kit
```

```ts
import { buildFromDefinitions } from "@bbtgnn/emdash-schema-kit";
import schemaKit from "@bbtgnn/emdash-schema-kit/plugin";

emdash({ sandboxed: [schemaKit] });
```

```bash
pnpm exec schema-kit check --local --root <kit-root>
```

Individual packages (`@bbtgnn/emdash-schema-kit-core`, `-cli`, `-plugin`, `-openapi`) remain available for advanced installs. See the [repo README](https://github.com/bbtgnn/emdash-schema-kit).
