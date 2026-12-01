#!/usr/bin/env bash
# Fetch live EmDash OpenAPI into openapi/openapi.json (M0 Step 5).
#
# EmDash 1.6.0 serves /_emdash/api/openapi.json only to authenticated callers:
# - session cookie (from setup-noninteractive.sh), or
# - Bearer token that includes the `admin` scope
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$ROOT/openapi/openapi.json"
URL="${EMDASH_URL:?EMDASH_URL is required (e.g. http://127.0.0.1:4321)}"
COOKIE_JAR="${EMDASH_COOKIE_JAR:-/tmp/emdash-cookies.txt}"

AUTH_ARGS=()
if [[ -n "${EMDASH_TOKEN:-}" ]]; then
	AUTH_ARGS=(-H "Authorization: Bearer ${EMDASH_TOKEN}")
elif [[ -f "$COOKIE_JAR" ]]; then
	AUTH_ARGS=(-b "$COOKIE_JAR")
else
	echo "Auth required for OpenAPI on EmDash 1.6.0." >&2
	echo "Set EMDASH_TOKEN (admin scope) or run setup-noninteractive.sh (cookie jar: ${COOKIE_JAR})." >&2
	exit 1
fi

curl -sf "${AUTH_ARGS[@]}" "${URL%/}/_emdash/api/openapi.json" -o "$OUT"
echo "Wrote $OUT"
