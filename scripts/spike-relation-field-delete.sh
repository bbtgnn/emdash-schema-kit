#!/usr/bin/env bash
# Disposable harness for docs/plans/spike-relation-field-delete-cascade.md
# Reproduces REST field-delete vs relation cascade against examples/site.
set -euo pipefail
export PATH="/usr/bin:/bin:/usr/sbin:/sbin:/usr/local/bin:/opt/homebrew/bin:${HOME}/.local/share/mise/shims:${HOME}/.local/share/mise/installs/node/24.14.1/bin:${PATH:-}"

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SITE="$ROOT/examples/site"
BASE="${EMDASH_URL:-http://127.0.0.1:4321}"
TOKEN_FILE="${EMDASH_TOKEN_FILE:-$SITE/.emdash-token}"
OUT="$ROOT/.spike-tmp2"
mkdir -p "$OUT"
EVIDENCE="$OUT/evidence.md"
: >"$EVIDENCE"

TOKEN="$(cat "$TOKEN_FILE")"
auth=(-H "Authorization: Bearer ${TOKEN}" -H "Content-Type: application/json")

req() {
	local method="$1" path="$2" body="${3:-}"
	local code file
	file="$OUT/last.json"
	if [[ -n "$body" ]]; then
		code="$(curl -sS -o "$file" -w '%{http_code}' -X "$method" "${auth[@]}" -d "$body" "${BASE}${path}")"
	else
		code="$(curl -sS -o "$file" -w '%{http_code}' -X "$method" "${auth[@]}" "${BASE}${path}")"
	fi
	echo "$code"
}

log() { printf '%s\n' "$*" | tee -a "$EVIDENCE"; }

json_pretty() {
	node -e 'const fs=require("fs"); console.log(JSON.stringify(JSON.parse(fs.readFileSync(process.argv[1],"utf8")),null,2));' "$1"
}

field_relation() {
	node -e 'const f=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); console.log(f?.data?.item?.validation?.relation||"");' "$1"
}

entry_id() {
	node -e 'const f=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); console.log(f?.data?.item?.id||f?.data?.id||"");' "$1"
}

export_seed() {
	local label="$1"
	local dest="$OUT/seed-$label.json"
	(cd "$SITE" && pnpm exec emdash export-seed --database data.db >"$dest")
	echo "$dest"
}

log "# Spike evidence — relation field DELETE cascade"
log "Base: $BASE"
log "Time: $(date -u +%Y-%m-%dT%H:%M:%SZ)"
log ""

log "## 0. Probe public relation paths"
for path in "/_emdash/api/schema/relations" "/_emdash/api/relations"; do
	code="$(req GET "$path")"
	log "- GET $path → HTTP $code"
	log '```'
	head -c 400 "$OUT/last.json" >>"$EVIDENCE" || true
	log ''
	log '```'
done
log ""

# --- Scenario A ---
log "## Scenario A — single-end reference"
A_POSTS=spike_a_posts
A_AUTHORS=spike_a_authors

req POST /_emdash/api/schema/collections "{\"slug\":\"$A_POSTS\",\"label\":\"Spike A Posts\",\"labelSingular\":\"Spike A Post\"}" >/dev/null
req POST /_emdash/api/schema/collections "{\"slug\":\"$A_AUTHORS\",\"label\":\"Spike A Authors\",\"labelSingular\":\"Spike A Author\"}" >/dev/null
req POST "/_emdash/api/schema/collections/${A_POSTS}/fields" '{"slug":"title","label":"Title","type":"string","required":true}' >/dev/null
req POST "/_emdash/api/schema/collections/${A_AUTHORS}/fields" '{"slug":"title","label":"Title","type":"string","required":true}' >/dev/null

code="$(req POST "/_emdash/api/schema/collections/${A_POSTS}/fields" '{"slug":"author","label":"Author","type":"reference","validation":{"targetCollection":"spike_a_authors","multiple":false}}')"
cp "$OUT/last.json" "$OUT/a-field-before.json"
REL_A="$(field_relation "$OUT/a-field-before.json")"
log "- create reference field → HTTP $code relation=$REL_A"

code="$(req GET /_emdash/api/relations)"
log "- GET /_emdash/api/relations before → HTTP $code"
cp "$OUT/last.json" "$OUT/rel-a-before.json"

code="$(req POST "/_emdash/api/content/${A_AUTHORS}" '{"status":"draft","data":{"title":"Ada"}}')"
AUTHOR_ID="$(entry_id "$OUT/last.json")"
log "- create author → HTTP $code id=$AUTHOR_ID"
code="$(req POST "/_emdash/api/content/${A_POSTS}" "{\"status\":\"draft\",\"data\":{\"title\":\"Hello\"},\"references\":{\"author\":[\"$AUTHOR_ID\"]}}")"
POST_ID="$(entry_id "$OUT/last.json")"
log "- create post+ref → HTTP $code id=$POST_ID"
cp "$OUT/last.json" "$OUT/a-post.json"

SEED_A_BEFORE="$(export_seed a-before)"
log "- export-seed before: $(node -e 'console.log((require(process.argv[1]).relations||[]).map(r=>r.slug).join(","))' "$SEED_A_BEFORE")"

code="$(req DELETE "/_emdash/api/schema/collections/${A_POSTS}/fields/author")"
log "- DELETE field → HTTP $code"
code="$(req GET "/_emdash/api/schema/collections/${A_POSTS}/fields/author")"
log "- GET field after → HTTP $code"
code="$(req GET /_emdash/api/relations)"
cp "$OUT/last.json" "$OUT/rel-a-after.json"
log "- GET /_emdash/api/relations after → HTTP $code"
json_pretty "$OUT/rel-a-after.json" >>"$EVIDENCE"
SEED_A_AFTER="$(export_seed a-after)"
log "- export-seed after: $(node -e 'console.log((require(process.argv[1]).relations||[]).map(r=>r.slug).join(","))' "$SEED_A_AFTER")"
sqlite3 "$SITE/data.db" "select count(*) as content_refs from _emdash_content_references;" | tee -a "$EVIDENCE"
log ""

# --- Scenario B ---
log "## Scenario B — both ends; delete parent then child"
B_POSTS=spike_b_posts
B_AUTHORS=spike_b_authors

req POST /_emdash/api/schema/collections "{\"slug\":\"$B_POSTS\",\"label\":\"Spike B Posts\",\"labelSingular\":\"Spike B Post\"}" >/dev/null
req POST /_emdash/api/schema/collections "{\"slug\":\"$B_AUTHORS\",\"label\":\"Spike B Authors\",\"labelSingular\":\"Spike B Author\"}" >/dev/null
req POST "/_emdash/api/schema/collections/${B_POSTS}/fields" '{"slug":"title","label":"Title","type":"string","required":true}' >/dev/null
req POST "/_emdash/api/schema/collections/${B_AUTHORS}/fields" '{"slug":"title","label":"Title","type":"string","required":true}' >/dev/null

code="$(req POST "/_emdash/api/schema/collections/${B_POSTS}/fields" '{"slug":"author","label":"Author","type":"reference","validation":{"targetCollection":"spike_b_authors","multiple":false}}')"
cp "$OUT/last.json" "$OUT/b-parent.json"
REL_B="$(field_relation "$OUT/b-parent.json")"
log "- parent field → HTTP $code relation=$REL_B"

code="$(req POST "/_emdash/api/schema/collections/${B_AUTHORS}/fields" "{\"slug\":\"posts\",\"label\":\"Posts\",\"type\":\"reference\",\"validation\":{\"relation\":\"$REL_B\"}}")"
cp "$OUT/last.json" "$OUT/b-child.json"
log "- child field → HTTP $code"

code="$(req POST "/_emdash/api/content/${B_AUTHORS}" '{"status":"draft","data":{"title":"Bea"}}')"
BA="$(entry_id "$OUT/last.json")"
code="$(req POST "/_emdash/api/content/${B_POSTS}" '{"status":"draft","data":{"title":"Story"}}')"
BP="$(entry_id "$OUT/last.json")"
code="$(req PUT "/_emdash/api/content/${B_POSTS}/${BP}" "{\"references\":{\"author\":[\"$BA\"]}}")"
log "- B link author=$BA post=$BP PUT refs → HTTP $code"

code="$(req DELETE "/_emdash/api/schema/collections/${B_POSTS}/fields/author")"
log "- DELETE parent field → HTTP $code"
code="$(req GET "/_emdash/api/schema/collections/${B_POSTS}/fields/author")"
log "- GET parent after → HTTP $code"
code="$(req GET "/_emdash/api/schema/collections/${B_AUTHORS}/fields/posts")"
log "- GET child after → HTTP $code"
cp "$OUT/last.json" "$OUT/b-child-after-parent-del.json"
req GET /_emdash/api/relations >/dev/null
cp "$OUT/last.json" "$OUT/rel-b-after-parent.json"

code="$(req DELETE "/_emdash/api/schema/collections/${B_AUTHORS}/fields/posts")"
log "- DELETE child field → HTTP $code"
req GET /_emdash/api/relations >/dev/null
cp "$OUT/last.json" "$OUT/rel-b-after-both.json"
export_seed b-after-both >/dev/null
log "- relations after both field deletes: $(node -e 'console.log((require(process.argv[1]).relations||[]).map(r=>r.slug).join(","))' "$OUT/seed-b-after-both.json")"

log ""
log "## Done → $EVIDENCE"
echo "Wrote $EVIDENCE"
