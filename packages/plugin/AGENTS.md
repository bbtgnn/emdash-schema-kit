# Agent instructions

Before editing this plugin, read [`skills/creating-plugins/SKILL.md`](skills/creating-plugins/SKILL.md) completely.

- **Manifest:** `emdash-plugin.jsonc` declares every capability, host, route, and storage collection that `src/plugin.ts` uses.
- **Trusted mode:** `trusted.mjs` / `trusted.d.mts` stay a thin copy of the generated `dist/index.mjs` descriptor. Routes, storage, and logic live in `src/plugin.ts` and the manifest, so sandboxed and trusted modes stay identical (decision A-10; `tests/trusted.test.ts` guards this).
- **Done:** `pnpm test` (validate, build, vitest) and `pnpm typecheck` pass in this package.
