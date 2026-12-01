#!/usr/bin/env bash
# Regenerate openapi/schema.ts from the committed OpenAPI document.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
INPUT="$ROOT/openapi/openapi.json"
OUTPUT="$ROOT/openapi/schema.ts"

if [[ ! -f "$INPUT" ]]; then
	echo "Missing $INPUT — fetch from a running EmDash 1.6.0 site first:" >&2
	echo "  EMDASH_URL=http://127.0.0.1:4321 bash scripts/openapi-fetch.sh" >&2
	exit 1
fi

pnpm exec openapi-typescript "$INPUT" -o "$OUTPUT"
echo "Wrote $OUTPUT"
