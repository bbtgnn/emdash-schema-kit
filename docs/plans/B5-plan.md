# B5 Plan — Publish to npmjs.org; remove GitHub Packages

**Status:** Done (review APPROVE; live npm publish pending `NPM_TOKEN` + tag `v0.1.1`)  
**Follow-on:** Umbrella meta-package tracked as **B6** (`docs/plans/B6-plan.md`).  
**Issue:** [`docs/issues/B5-npmjs-publish.md`](../issues/B5-npmjs-publish.md)  
**Repo:** `https://github.com/bbtgnn/emdash-schema-kit` (owner `bbtgnn`)  
**Depends on:** B4 (GHP publish shipped at `0.1.0`)  
**Out of scope:** Renaming to `@emdash-schema-kit/*` (org not verified); Changesets; force-push; deleting already-published GHP packages (docs note only).

Do **not** reopen locked product decisions. Keep **Node 22** / **pnpm 10.15**. Keep package names `@bbtgnn/emdash-schema-kit-*`. Keep `workspace:*` in git.

---

## Spike — npmjs availability (2026-12-01)

**Verdict:** All four names are **free on registry.npmjs.org** (`npm view` → 404). Prefer bumping to **`0.1.1`** as the first npmjs line so GHP `0.1.0` and npmjs `0.1.1` stay distinct in docs/history.

| Package | npmjs |
|---------|-------|
| `@bbtgnn/emdash-schema-kit-core` | empty |
| `@bbtgnn/emdash-schema-kit-cli` | empty |
| `@bbtgnn/emdash-schema-kit-plugin` | empty |
| `@bbtgnn/emdash-schema-kit-openapi` | empty |

**Secrets:** `gh secret list` returned **Forbidden** with current token (no `admin:org` / repo admin secrets read). Treat `NPM_TOKEN` as **unknown/absent** unless live publish succeeds; document exact setup + tag commands.

---

## 0. Module seams

| Seam | Interface | Depth |
|------|-----------|-------|
| **publishConfig** | Drop GHP registry; keep `access: public` (default npmjs or explicit `https://registry.npmjs.org`) | Thin |
| **Versions** | Bump all four packages `0.1.0` → `0.1.1` | Thin |
| **Publish CI** | `publish-packages.yml` → `registry.npmjs.org` + `NPM_TOKEN` / `NODE_AUTH_TOKEN` | Integration |
| **Docs** | README, getting-started, plugin README: zero-auth install; deprecate GHP | Docs |
| **Workspace** | Leave `workspace:*`; pnpm publish rewrite unchanged | Policy |

---

## 1. package.json (all four publishable packages)

1. `"version": "0.1.1"`
2. `publishConfig`:
   ```json
   "publishConfig": {
     "access": "public",
     "registry": "https://registry.npmjs.org"
   }
   ```
   (Explicit registry preferred so a stray local `.npmrc` cannot send to GHP.)
3. Do **not** change names, `files`, `exports`, or `workspace:*` deps.

---

## 2. Workflow rewrite

**Path:** `.github/workflows/publish-packages.yml`

**Changes**

| Before (GHP) | After (npmjs) |
|--------------|---------------|
| `permissions.packages: write` | Drop `packages`; keep `contents: read` |
| `registry-url: https://npm.pkg.github.com` + `scope: "@bbtgnn"` | `registry-url: https://registry.npmjs.org` (scope optional) |
| Append `@bbtgnn:registry=…github…` + GHP authToken | Remove GHP `.npmrc` step; rely on setup-node + `NODE_AUTH_TOKEN` |
| `NODE_AUTH_TOKEN: ${{ secrets.GITHUB_TOKEN }}` | `NODE_AUTH_TOKEN: ${{ secrets.NPM_TOKEN }}` |

Keep: triggers (`v*` + `workflow_dispatch` / dry_run), pnpm 10.15, Node 22, build/typecheck/test/plugin validate, tag↔version assert, publish order openapi → core → cli → plugin, `--no-git-checks`.

Header comment: Publish to **npmjs.org**.

---

## 3. Docs

### README

- Status: published on **npmjs.org**; plain `pnpm add` (no `.npmrc`, no PAT for install).
- Remove GHP `.npmrc` / PAT install auth.
- Note: older **GitHub Packages** `0.1.0` line is **no longer published**; use npmjs.
- Versioning: first npmjs line **`0.1.1`** / tag **`v0.1.1`**.
- Maintainers: repo secret `NPM_TOKEN` (npm Automation token) required for CI publish; consumer CI needs **no** package registry token.

### `docs/getting-started.md`

- §0: Install from npm (no auth). Deprecate GHP in one line.
- Keep monorepo contributor path.

### `packages/plugin/README.md`

- Install via npmjs one-liner; drop GHP `.npmrc`.
- Publish note → monorepo workflow → npmjs.

---

## 4. Verification

1. `pnpm install && pnpm build && pnpm lint && pnpm typecheck && pnpm test`
2. `pnpm --filter @bbtgnn/emdash-schema-kit-plugin validate`
3. Dry-run publish all four (`--no-git-checks`) — tarball OK, `workspace:*` rewritten
4. If `NPM_TOKEN` usable: push `main`, tag `v0.1.1`, verify `npm view @bbtgnn/emdash-schema-kit-core version` → `0.1.1`
5. Else: leave versions bumped; document secret + tag steps for human

---

## 5. Implementer track (single pass)

1. Bump versions + `publishConfig` on four packages  
2. Rewrite workflow  
3. Rewrite docs  
4. Update issue status/log  
5. Verify gates + dry-run  
6. Commit / push `main`  
7. Tag only if secret confirmed or user can accept failed publish retry  

---

## 6. Acceptance mapping

| Acceptance | Plan |
|------------|------|
| npmjs `publishConfig` / no GHP registry in workflow | §1–2 |
| Docs: zero-auth install; GHP gone/deprecated | §3 |
| CI uses `NPM_TOKEN` / `NODE_AUTH_TOKEN` | §2 |
| `workspace:*` kept | §0 |
| Dry-run; live if secret | §4 |
| Example site / monorepo still works | §4.1 |

---

## 7. Manual steps if `NPM_TOKEN` missing

```bash
# 1. Create npm Automation token (https://www.npmjs.com/settings/~/tokens) with publish rights for @bbtgnn
# 2. Set repo secret:
gh secret set NPM_TOKEN -R bbtgnn/emdash-schema-kit
# paste token

# 3. After main has 0.1.1 + workflow:
git fetch origin && git checkout main && git pull
git tag v0.1.1
git push origin v0.1.1

# 4. Confirm:
npm view @bbtgnn/emdash-schema-kit-core version
```

---

## 8. Done criteria for coordinator

- Plan executed; dry-run clean; review findings fixed  
- Issue → **done** with checklist + log  
- Prefer clear commits on `origin/main` (no force-push)  
- Return: status, install one-liner, secret requirements, live publish yes/no, SHAs, manual leftover  
