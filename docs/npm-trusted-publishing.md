# npm trusted publishing (OIDC)

Publish from GitHub Actions **without** a long-lived `NPM_TOKEN`. npm exchanges a short-lived GitHub OIDC token for publish rights.

**Requirements:** Node ≥ 22.14 (CI uses 22.22.2+), npm ≥ 11.5.1 (CI pins `npm@11`, not `npm@latest` — npm 12 needs newer Node), public repo, GitHub-hosted runners.  
**Workflow:** `.github/workflows/publish-packages.yml` (`permissions.id-token: write`, no `NODE_AUTH_TOKEN` on publish).

## Interactive setup

```bash
bash scripts/setup-npm-trusted-publishing.sh
```

## Manual checklist

### 1. Packages must exist on npmjs

Trusted Publisher is configured **per package**. If `@bbtgnn/emdash-schema-kit*` are not on npmjs yet, bootstrap once (laptop):

```bash
npm login
pnpm install && pnpm build
pnpm publish --filter @bbtgnn/emdash-schema-kit-openapi --access public --no-git-checks
pnpm publish --filter @bbtgnn/emdash-schema-kit-core --access public --no-git-checks
pnpm publish --filter @bbtgnn/emdash-schema-kit-cli --access public --no-git-checks
pnpm publish --filter @bbtgnn/emdash-schema-kit-plugin --access public --no-git-checks
pnpm publish --filter @bbtgnn/emdash-schema-kit --access public --no-git-checks
```

### 2. Add a Trusted Publisher on each package

On npmjs.com → package → **Trusted publishing** → GitHub Actions:

| Field | Value |
|-------|--------|
| Organization or user | `bbtgnn` |
| Repository | `emdash-schema-kit` |
| Workflow filename | `publish-packages.yml` (filename only) |
| Environment | _(empty)_ |

Allow direct **`npm publish`**. Repeat for:

- `@bbtgnn/emdash-schema-kit-openapi`
- `@bbtgnn/emdash-schema-kit-core`
- `@bbtgnn/emdash-schema-kit-cli`
- `@bbtgnn/emdash-schema-kit-plugin`
- `@bbtgnn/emdash-schema-kit`

Unused configs **expire in 2 days** without a successful publish.

### 3. Publish from CI

```bash
# versions in package.json must match the tag (e.g. 0.1.2 ↔ v0.1.2)
git tag v0.1.2 && git push origin v0.1.2
```

Provenance attestations are generated automatically for public packages from this public repo.

### 4. Harden (optional)

Per package: **Publishing access** → require 2FA and **disallow tokens**. Revoke any bootstrap Automation token. Delete GitHub secret `NPM_TOKEN` if present.

## Troubleshooting

| Symptom | Check |
|---------|--------|
| `ENEEDAUTH` | Workflow name mismatch; missing `id-token: write`; `NODE_AUTH_TOKEN` still set; trusted publisher expired |
| Wrong repo | `repository.url` in each `package.json` must be `git+https://github.com/bbtgnn/emdash-schema-kit.git` |
| Self-hosted runner | Not supported for trusted publishing |

Docs: [Trusted publishers](https://docs.npmjs.com/trusted-publishers/).
