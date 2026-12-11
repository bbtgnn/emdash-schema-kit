# EmDash 1.6.0 example site

Pinned Node + SQLite starter for schema-kit spikes and CI (`D-03`).

## Boot (non-interactive)

```bash
# from repo root
pnpm install
cd examples/site
pnpm setup          # starts (or reuses) pnpm dev, runs setup/dev-bypass?content=0
pnpm create-token   # writes .emdash-token (gitignored)
```

Or start the server yourself, then setup:

```bash
pnpm dev --host 127.0.0.1 --port 4321
# other terminal:
KEEP_RUNNING=1 RESET_DB=0 bash scripts/setup-noninteractive.sh
bash scripts/create-api-token.sh
```

- Cookie jar: `/tmp/emdash-cookies.txt` (session for admin OpenAPI fetch)
- Token file: `examples/site/.emdash-token` — scopes `admin` `schema:read` `schema:write` `content:read` `content:write`
- i18n: `en` + `fr` in `astro.config.mjs` (P-06 spike)

## OpenAPI

With the site up after setup:

```bash
EMDASH_URL=http://127.0.0.1:4321 bash ../../scripts/openapi-fetch.sh
pnpm --dir ../.. openapi:gen
EMDASH_URL=http://127.0.0.1:4321 pnpm --dir ../.. openapi:check
```

Note: EmDash 1.6.0 requires auth for `/_emdash/api/openapi.json` (session cookie, or Bearer with `admin` scope).

## Schema hot reload (WIP)

`astro.config.mjs` registers `schemaKitAstro` from `@bbtgnn/emdash-schema-kit/vite` under `integrations` (Vite WIP loop + status-chip inject). While `pnpm dev` runs, edits under `schema/` trigger `generate --wip` and, when the change is all-safe, `migrate --env local`.

Set credentials in the dev shell (same as schema-kit CLI):

```bash
export EMDASH_URL=http://127.0.0.1:4321
export EMDASH_TOKEN="$(cat .emdash-token)"
```

Destructive or blocked plans are not auto-applied — use the [WIP CLI](../../docs/getting-started.md#wip-cli). Kit root defaults to this directory (`examples/site`); add a `schema/` tree when you exercise migrations here.
