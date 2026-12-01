#!/usr/bin/env bash
# Boot EmDash 1.6.0 (examples/site) and complete setup via /_emdash/api/setup/dev-bypass.
# Leaves the dev server running when KEEP_RUNNING=1 (default); set KEEP_RUNNING=0 to stop.
set -euo pipefail

SITE_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
HOST="${EMDASH_HOST:-127.0.0.1}"
PORT="${EMDASH_PORT:-4321}"
BASE_URL="${EMDASH_URL:-http://${HOST}:${PORT}}"
COOKIE_JAR="${EMDASH_COOKIE_JAR:-/tmp/emdash-cookies.txt}"
CONTENT="${EMDASH_SETUP_CONTENT:-0}"
KEEP_RUNNING="${KEEP_RUNNING:-1}"
READY_TIMEOUT_SECS="${READY_TIMEOUT_SECS:-120}"

cd "$SITE_ROOT"

if [[ ! -f .env ]]; then
	echo "Generating EMDASH_ENCRYPTION_KEY → .env"
	pnpm exec emdash secrets generate --write .env
fi

# Stop LISTEN processes on PORT so RESET_DB wipe cannot race a live server.
stop_listeners_on_port() {
	local pids still pid
	pids="$(lsof -tiTCP:"${PORT}" -sTCP:LISTEN 2>/dev/null || true)"
	if [[ -z "$pids" ]]; then
		return 0
	fi
	echo "Stopping listeners on port ${PORT}: ${pids}"
	for pid in $pids; do
		kill "$pid" 2>/dev/null || true
	done
	sleep 0.5
	still="$(lsof -tiTCP:"${PORT}" -sTCP:LISTEN 2>/dev/null || true)"
	if [[ -n "$still" ]]; then
		for pid in $still; do
			kill -9 "$pid" 2>/dev/null || true
		done
		sleep 0.2
	fi
	if lsof -tiTCP:"${PORT}" -sTCP:LISTEN >/dev/null 2>&1; then
		echo "Failed to free port ${PORT} before RESET_DB wipe" >&2
		exit 1
	fi
}

SITE_ALREADY_UP=0
if curl -sf -o /dev/null "${BASE_URL}/"; then
	SITE_ALREADY_UP=1
fi

# Fresh DB each CI / clean local run (override with RESET_DB=0 to keep).
# If a server is already up, stop it first so wipe+restart stay consistent.
if [[ "${RESET_DB:-1}" == "1" ]]; then
	if [[ "$SITE_ALREADY_UP" == "1" ]]; then
		echo "RESET_DB=1 with live site at ${BASE_URL} — stopping before DB wipe…"
		stop_listeners_on_port
		SITE_ALREADY_UP=0
	fi
	rm -f data.db data.db-*
fi

DEV_PID=""
cleanup() {
	if [[ -n "${DEV_PID}" ]] && kill -0 "$DEV_PID" 2>/dev/null; then
		kill "$DEV_PID" 2>/dev/null || true
		wait "$DEV_PID" 2>/dev/null || true
	fi
}

if [[ "$KEEP_RUNNING" != "1" ]]; then
	trap cleanup EXIT
fi

# Reuse an already-running site when possible (never after a RESET_DB wipe)
if [[ "$SITE_ALREADY_UP" != "1" ]]; then
	echo "Starting pnpm dev on ${HOST}:${PORT}…"
	# nohup + disown so KEEP_RUNNING=1 survives this script's shell exit
	nohup pnpm dev --host "$HOST" --port "$PORT" >"/tmp/emdash-site-${PORT}.log" 2>&1 &
	DEV_PID=$!
	disown "$DEV_PID" 2>/dev/null || true

	deadline=$((SECONDS + READY_TIMEOUT_SECS))
	until curl -sf -o /dev/null "${BASE_URL}/"; do
		if ! kill -0 "$DEV_PID" 2>/dev/null; then
			echo "Dev server exited before becoming ready — see /tmp/emdash-site-${PORT}.log" >&2
			exit 1
		fi
		if ((SECONDS >= deadline)); then
			echo "Timed out waiting for ${BASE_URL}/" >&2
			exit 1
		fi
		sleep 1
	done
else
	echo "Site already responding at ${BASE_URL}"
fi

echo "Running setup/dev-bypass (content=${CONTENT})…"
rm -f "$COOKIE_JAR"
curl -sf -c "$COOKIE_JAR" \
	"${BASE_URL}/_emdash/api/setup/dev-bypass?content=${CONTENT}" \
	| tee /tmp/emdash-setup-bypass.json >/dev/null

# whoami is best-effort: the CLI may prefer a stale global login over the
# fresh session cookie. Setup itself is already confirmed by the bypass response.
if ! pnpm exec emdash whoami --url "$BASE_URL" >/dev/null 2>&1; then
	echo "Note: emdash whoami failed (often a stale CLI login); continuing — setup/dev-bypass succeeded."
fi

echo "Setup complete."
echo "  EMDASH_URL=${BASE_URL}"
echo "  Cookie jar: ${COOKIE_JAR}"
if [[ "$KEEP_RUNNING" == "1" && -n "${DEV_PID}" ]]; then
	echo "  Dev server PID: ${DEV_PID} (still running)"
	# Detach from trap so EXIT does not kill the server
	trap - EXIT
fi
