# B4 Plan — Public packages + GitHub Packages publish

**Status:** Done (review APPROVE; fixer applied tag↔version gate + deploy build + README fixes)  
**Issue:** [`docs/issues/B4-github-packages.md`](../issues/B4-github-packages.md)  
**Repo:** `https://github.com/bbtgnn/emdash-schema-kit` (owner `bbtgnn`)  
**Depends on:** M0–M7, B1–B3 (already shipped)  
**Out of scope:** EmDash product decisions; npmjs.org publish; Changesets automation (backlog); force-push; creating a GitHub org named `emdash-schema-kit`.

Do **not** reopen locked product decisions. Keep **Node 22** / **pnpm 10.15**.

---

## Spike — GitHub Packages scope (2024–2026)

**Verdict:** Classic GitHub npm registry requires the package **scope to match the GitHub owner** (`@bbtgnn/...`). Custom scopes such as `@emdash-schema-kit` fail with `403 … owner not found` / `permission_denied: create_package` unless an org literally named `emdash-schema-kit` owns the package.

**Evidence**

| Source | Finding |
|--------|---------|
| [GitHub docs — Working with the npm registry](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-npm-registry) | Scoped name must use the user/org namespace; example `@octocat/test` for user `octocat` |
| SO / recent GHP failures (2024–2026) | Custom scopes rejected even with `publishConfig.registry` pointing at `/OWNER` |
| Alternatives | (a) rename to `@bbtgnn/…`, (b) create org `emdash-schema-kit` — **(a) chosen** |

**Chosen publish names**

| Workspace role | Publish / package `name` |
|----------------|--------------------------|
| core | `@bbtgnn/emdash-schema-kit-core` |
| cli | `@bbtgnn/emdash-schema-kit-cli` (`bin`: `schema-kit`) |
| plugin | `@bbtgnn/emdash-schema-kit-plugin` |
| openapi | `@bbtgnn/emdash-schema-kit-openapi` (publish; CLI dependency) |
| example-site | keep **private**; rename dep to plugin only (site package name may stay or become `@bbtgnn/emdash-schema-kit-example-site` — not published) |
| root | stay `"private": true` |

Consumer registry line: `@bbtgnn:registry=https://npm.pkg.github.com`  
(Document clearly that brand scope `@emdash-schema-kit` is **not** used on GHP.)

---

## 0. Module seams

| Seam | Interface | Depth |
|------|-----------|-------|
| **Package identity** | Rename `@emdash-schema-kit/*` → `@bbtgnn/emdash-schema-kit-*` in package.json, imports, filters, lockfile | Mechanical |
| **Build emit** | core / cli / openapi emit **JS + `.d.ts`** to per-package `dist/`; exports/`files` point at `dist` | Integration |
| **Plugin pack** | Already `emdash-plugin build` → `dist`; un-private + rename + `publishConfig` | Thin |
| **Workspace publish** | `workspace:*` left in source; **pnpm publish** rewrites to real versions | Policy |
| **Publish CI** | `.github/workflows/publish-packages.yml` — tag `v*` + `workflow_dispatch` → `npm.pkg.github.com` | Integration |
| **Docs** | README + getting-started: install, `.npmrc`, auth, semver; names unambiguous | Docs |
| **Semver** | Shared `0.1.0` first cut; policy in README / short publishing note | Docs |

---

## 1. Semver policy (document + enforce in versions)

- **First published line:** all four packages at **`0.1.0`** (align plugin; bump core/cli/openapi from `0.0.0`).
- **Coupling:** release **as a set** on the same git tag (`v0.1.0`). Inter-package deps use the same major.minor for that tag (pnpm rewrites `workspace:*` → exact or range at publish).
- **Bump rules (document):**
  - **patch** — bugfixes, docs-in-package, no public API / CLI flag change
  - **minor** — additive API / new CLI commands / non-breaking OpenAPI pin bumps
  - **major** — breaking DSL, CLI, or plugin contract
- **Tag → version:** git tag `vX.Y.Z` must match `package.json` `version` on all four packages before publish.
- **Pre-releases:** optional later (`0.1.1-rc.0`); not required for B4.
- Root + example-site remain private and unversioned for publish.

---

## 2. Build / exports (publishable artifacts)

### 2.1 core / cli / openapi

1. Per-package `tsconfig`: set `outDir` to `./dist`, **remove** `emitDeclarationOnly` (emit JS + declarations). Keep `composite` + project references.
2. Add `"build": "tsc -b"` (or package-local `tsc -b`) on each; root `"build": "tsc -b && pnpm --filter @bbtgnn/emdash-schema-kit-plugin build"`.
3. `exports` → `./dist/...` (types + import). Example core:
   ```json
   "exports": {
     ".": {
       "types": "./dist/index.d.ts",
       "import": "./dist/index.js"
     }
   },
   "files": ["dist"]
   ```
4. openapi: emit `schema.js` / `schema.d.ts` into `dist/`; `files`: `["dist", "openapi.json"]` (or copy/json export as needed). Keep `openapi.json` shipped for consumers who want the raw spec.
5. cli `files`: `["dist", "bin"]`; bin entry must run **compiled** JS (no strip-types for published path):
   - `bin/schema-kit.mjs` imports `../dist/bin.js` (or point `"bin"` at `./dist/bin.js` with shebang).
6. Update `scripts/schema-kit.mjs` Vite `noExternal` regex to `@bbtgnn` **or** prefer invoking built bin once dist exists; keep a working root `pnpm schema-kit` for CI (build before use if switching off Vite).

### 2.2 plugin

- Already correct shape (`dist` + `emdash-plugin.jsonc`).
- Ensure publish workflow runs `emdash-plugin build` before pack.
- `files` unchanged; add `publishConfig` / `repository`.

### 2.3 Common package.json fields (all four)

```json
"private": false,   // or omit
"version": "0.1.0",
"repository": {
  "type": "git",
  "url": "git+https://github.com/bbtgnn/emdash-schema-kit.git"
},
"publishConfig": {
  "registry": "https://npm.pkg.github.com",
  "access": "public"
}
```

Note: first GHP publish may still create a package that needs visibility toggled in the GitHub UI if org/user defaults differ — document as manual step.

---

## 3. Rename sweep

Replace across **source, tests, package.json, CI, lockfile, user-facing docs**:

| From | To |
|------|-----|
| `@emdash-schema-kit/core` | `@bbtgnn/emdash-schema-kit-core` |
| `@emdash-schema-kit/cli` | `@bbtgnn/emdash-schema-kit-cli` |
| `@emdash-schema-kit/plugin` | `@bbtgnn/emdash-schema-kit-plugin` |
| `@emdash-schema-kit/openapi` | `@bbtgnn/emdash-schema-kit-openapi` |

Also update `PACKAGE_NAME` in core, CLI help version string if hard-coded, `pnpm --filter` in workflows/scripts, and Vite regex.

Historical milestone plan markdown: **update package name strings** where they would confuse install docs; no need to rewrite narrative history beyond names.

After rename: `pnpm install` to refresh lockfile.

---

## 4. Publish workflow

**Path:** `.github/workflows/publish-packages.yml`

**Triggers**

- `push` tags: `v*`
- `workflow_dispatch` (inputs optional: dry_run boolean)

**Permissions**

```yaml
permissions:
  contents: read
  packages: write
```

**Steps (sketch)**

1. checkout, pnpm 10.15, Node 22, `pnpm install --frozen-lockfile`
2. `pnpm build` (tsc -b + plugin build)
3. lint/typecheck/test gate (or rely on CI already green on the commit) — prefer at least `pnpm typecheck && pnpm test` + plugin validate
4. Configure `.npmrc` / `setup-node` registry for `@bbtgnn` → `https://npm.pkg.github.com` with `NODE_AUTH_TOKEN: ${{ secrets.GITHUB_TOKEN }}`
5. Publish in dependency order (or `pnpm publish -r --filter ...`):
   - openapi → core → cli → plugin  
   - flags: `--no-git-checks` (tag commit), no accidental npmjs
6. `dry_run` input → `pnpm publish --dry-run` instead of live

**Do not** publish example-site or root.

---

## 5. Docs (acceptance)

### README

- Status: packages published on **GitHub Packages** under `@bbtgnn/emdash-schema-kit-*`
- Install table with exact names
- `.npmrc` snippet + auth (PAT `read:packages` / `write:packages`; Actions `GITHUB_TOKEN` + `packages: write`)
- Semver / tag policy (short)
- Link getting-started

### `docs/getting-started.md`

- Replace “not on npm yet” with GHP install path for consumers **and** keep monorepo clone path for contributors
- Show `pnpm add @bbtgnn/emdash-schema-kit-core` etc.
- Auth section

Optional short `docs/publishing.md` if README grows too large — not required if README + getting-started cover it.

---

## 6. Verification

1. `pnpm install && pnpm build && pnpm typecheck && pnpm test`
2. Plugin validate/build
3. Per package: `pnpm --filter <name> publish --dry-run --no-git-checks` (or `pnpm publish -r --dry-run …`) — confirm tarball contains `dist`, no `private`, deps rewritten / versions set
4. Live publish: after merge, user (or CI) pushes `v0.1.0` — document as manual first-tag step if coordinator cannot create tags
5. Confirm workflow file present and `permissions.packages: write`

---

## 7. Implementer split (≤150k context)

| Track | Owner | Work |
|-------|-------|------|
| **A — Build + package.json** | Implementer A | tsconfig emit → dist; exports/files/bin; build scripts; publishConfig/repository; un-private; versions `0.1.0` |
| **B — Rename + lockfile** | Implementer B (after or with A) | Mechanical rename of package names/imports/filters; `pnpm install`; Vite/CI filters |
| **C — Workflow + docs** | Implementer C | `publish-packages.yml`; README; getting-started; issue log; semver text |

Tracks may be sequential in one agent if preferred: **A → B → C → verify**.

---

## 8. Acceptance mapping

| Acceptance | Plan section |
|------------|--------------|
| Not `private: true`; semver documented | §1, §2.3, §5 |
| `workspace:*` resolved on publish | §0 / pnpm publish rewrite; dry-run verify |
| Publishable exports / dist | §2 |
| GHA → GitHub Packages | §4 |
| README + getting-started auth/install | §5 |
| Dry-run / live gate | §6 |

---

## 9. Manual steps for human (after green)

1. Merge/push commits to `main`.
2. Ensure package.json versions are `0.1.0`.
3. Create and push tag: `git tag v0.1.0 && git push origin v0.1.0` (triggers publish).
4. In GitHub → Packages: confirm four packages; set **public** visibility if still private.
5. Consumer: PAT with `read:packages`, `.npmrc` with `@bbtgnn:registry=…`, `pnpm add @bbtgnn/emdash-schema-kit-cli`.

---

## 10. Done criteria for coordinator

- Plan executed; dry-run clean; review findings fixed
- Issue `docs/issues/B4-github-packages.md` → **done** with checklist + log
- Prefer **1–2 commits** on `origin/main` (no force-push)
