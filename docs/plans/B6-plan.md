# B6 Plan — Umbrella `@bbtgnn/emdash-schema-kit`

**Status:** Done (review APPROVE; live npm publish pending `NPM_TOKEN` + tag `v0.1.1`)  
**Issue:** [`docs/issues/B6-umbrella-package.md`](../issues/B6-umbrella-package.md)  
**Depends on:** B5 (npmjs publish path)  
**Out of scope:** Renaming individual packages; Changesets; deleting GHP artifacts.

---

## 0. Seam

| Seam | Interface | Depth |
|------|-----------|-------|
| **Meta package** | `packages/schema-kit` → `@bbtgnn/emdash-schema-kit@0.1.1` | Thin |
| **Deps** | `workspace:*` → core, cli, plugin (openapi via cli) | Thin |
| **Exports** | `.` re-exports core; `./plugin` re-exports plugin | Thin |
| **Bin** | Meta `bin/schema-kit.mjs` resolves cli `dist/bin.js` | Thin |
| **Publish** | Workflow + tag assert include meta **last** | Integration |
| **Docs** | Prefer one-liner install | Docs |

## 1. Layout (no tsc project required)

```
packages/schema-kit/
  package.json
  bin/schema-kit.mjs
  index.js + index.d.ts      # export * from core
  plugin.js + plugin.d.ts    # export { default } from plugin
  README.md                  # optional short pointer to root
```

`files`: `["bin", "index.js", "index.d.ts", "plugin.js", "plugin.d.ts"]`  
`publishConfig`: public + `https://registry.npmjs.org`  
`private`: omit / false

Bin resolves `@bbtgnn/emdash-schema-kit-cli/package.json` then runs `dist/bin.js` (same pattern as cli’s own bin).

## 2. Workflow

After plugin publish step, add:

```
pnpm publish --filter @bbtgnn/emdash-schema-kit --no-git-checks
```

(and dry-run equivalent). Tag↔version assert list includes `packages/schema-kit/package.json`.

## 3. Docs

- README Status/Install: primary `pnpm add @bbtgnn/emdash-schema-kit`; advanced = individual packages
- getting-started §0: same
- Packages table: add umbrella row

## 4. Verify

`pnpm install`, build/lint/typecheck/test, dry-run all five (openapi→core→cli→plugin→schema-kit). Confirm pack rewrites `workspace:*` → `0.1.1`.

## 5. Done

Issue → done; commit/push; tag `v0.1.1` only if `NPM_TOKEN` confirmed.
