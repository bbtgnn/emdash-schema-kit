#!/usr/bin/env bash
# Create a Personal Access Token via the admin bootstrap route (outside public OpenAPI).
# Path (EmDash 1.6.0): POST /_emdash/api/admin/api-tokens
# Requires a session from setup-noninteractive.sh (cookie jar).
set -euo pipefail

SITE_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
HOST="${EMDASH_HOST:-127.0.0.1}"
PORT="${EMDASH_PORT:-4321}"
BASE_URL="${EMDASH_URL:-http://${HOST}:${PORT}}"
COOKIE_JAR="${EMDASH_COOKIE_JAR:-/tmp/emdash-cookies.txt}"
TOKEN_FILE="${EMDASH_TOKEN_FILE:-${SITE_ROOT}/.emdash-token}"
TOKEN_NAME="${EMDASH_TOKEN_NAME:-schema-kit-ci}"

# schema/content for OpenAPI migrate/check; `admin` required for private
# plugin routes (lock/ledger/drift) per EmDash plugin API auth rules.
SCOPES_JSON='["admin","schema:read","schema:write","content:read","content:write"]'

if [[ ! -f "$COOKIE_JAR" ]]; then
	echo "Missing cookie jar at ${COOKIE_JAR}." >&2
	echo "Run examples/site/scripts/setup-noninteractive.sh first." >&2
	exit 1
fi

echo "Creating PAT '${TOKEN_NAME}' via POST /_emdash/api/admin/api-tokens…"
RESP="$(
	curl -sf -b "$COOKIE_JAR" \
		-H 'Content-Type: application/json' \
		-H 'X-EmDash-Request: 1' \
		-X POST "${BASE_URL}/_emdash/api/admin/api-tokens" \
		-d "{\"name\":\"${TOKEN_NAME}\",\"scopes\":${SCOPES_JSON}}"
)"

TOKEN="$(
	printf '%s' "$RESP" | node --input-type=module -e '
import { readFileSync } from "node:fs";
const body = JSON.parse(readFileSync(0, "utf8"));
const token = body?.data?.token ?? body?.token;
if (!token || typeof token !== "string") {
  console.error("Unexpected create-token response:", JSON.stringify(body, null, 2));
  process.exit(1);
}
process.stdout.write(token);
'
)"

umask 077
printf '%s\n' "$TOKEN" >"$TOKEN_FILE"
echo "Wrote token → ${TOKEN_FILE}"
echo "Scopes: admin schema:read schema:write content:read content:write"

# Smoke: schema read must succeed with Bearer auth (not 401/403)
HTTP_CODE="$(
	curl -s -o /tmp/emdash-schema-collections.json -w '%{http_code}' \
		-H "Authorization: Bearer ${TOKEN}" \
		"${BASE_URL}/_emdash/api/schema/collections"
)"
if [[ "$HTTP_CODE" != "200" ]]; then
	echo "Schema GET failed with HTTP ${HTTP_CODE}" >&2
	cat /tmp/emdash-schema-collections.json >&2 || true
	exit 1
fi
echo "Verified GET /_emdash/api/schema/collections → 200"

# Write-scope probe: benign PUT against a non-existent field. Auth must not
# be 401/403; schema/validation errors (or unlikely success) are acceptable.
WRITE_CODE="$(
	curl -s -o /tmp/emdash-schema-write-probe.json -w '%{http_code}' \
		-H "Authorization: Bearer ${TOKEN}" \
		-H 'Content-Type: application/json' \
		-X PUT "${BASE_URL}/_emdash/api/schema/collections/__schema_kit_probe__/fields/__probe__" \
		-d '{"required":true}'
)"
if [[ "$WRITE_CODE" == "401" || "$WRITE_CODE" == "403" ]]; then
	echo "Schema write probe failed with HTTP ${WRITE_CODE} (missing schema:write?)" >&2
	cat /tmp/emdash-schema-write-probe.json >&2 || true
	exit 1
fi
echo "Verified schema write probe → HTTP ${WRITE_CODE} (not 401/403)"
echo "export EMDASH_URL=${BASE_URL}"
echo "export EMDASH_TOKEN=\$(cat ${TOKEN_FILE})"
