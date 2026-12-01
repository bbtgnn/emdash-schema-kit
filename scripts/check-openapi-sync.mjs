#!/usr/bin/env node
/**
 * Compare live EmDash OpenAPI with the committed openapi/openapi.json.
 * Exits 0 when equal (after key-sorted JSON normalize), 1 on drift or fetch failure.
 *
 * Requires: EMDASH_URL and auth for OpenAPI (session cookie jar or Bearer token).
 * EmDash 1.6.0 returns 401 anonymously; use EMDASH_COOKIE_JAR from setup or
 * EMDASH_TOKEN with `admin` scope.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const committedPath = join(root, "openapi", "openapi.json");

if (!existsSync(committedPath)) {
	console.error(`Missing committed OpenAPI at ${committedPath}`);
	process.exit(1);
}

const baseUrl = process.env.EMDASH_URL;
if (!baseUrl) {
	console.error("EMDASH_URL is required (e.g. http://127.0.0.1:4321)");
	process.exit(1);
}

/** @param {unknown} value */
function sortKeys(value) {
	if (Array.isArray(value)) {
		return value.map(sortKeys);
	}
	if (value !== null && typeof value === "object") {
		/** @type {Record<string, unknown>} */
		const out = {};
		for (const key of Object.keys(value).sort()) {
			out[key] = sortKeys(/** @type {Record<string, unknown>} */ (value)[key]);
		}
		return out;
	}
	return value;
}

function normalize(doc) {
	return JSON.stringify(sortKeys(doc));
}

/** @returns {Record<string, string>} */
function authHeaders() {
	if (process.env.EMDASH_TOKEN) {
		return { Authorization: `Bearer ${process.env.EMDASH_TOKEN}` };
	}
	const jarPath = process.env.EMDASH_COOKIE_JAR || "/tmp/emdash-cookies.txt";
	if (!existsSync(jarPath)) {
		console.error(
			"OpenAPI requires auth. Set EMDASH_TOKEN (admin) or EMDASH_COOKIE_JAR from setup-noninteractive.sh.",
		);
		process.exit(1);
	}
	const jar = readFileSync(jarPath, "utf8");
	const cookies = [];
	for (const rawLine of jar.split("\n")) {
		let line = rawLine.trimEnd();
		if (!line) continue;
		// Netscape jar marks HttpOnly as "#HttpOnly_" + domain — keep those rows.
		if (line.startsWith("#HttpOnly_")) {
			line = line.slice("#HttpOnly_".length);
		} else if (line.startsWith("#")) {
			continue;
		}
		const parts = line.split("\t");
		if (parts.length < 7) continue;
		cookies.push(`${parts[5]}=${parts[6]}`);
	}
	if (cookies.length === 0) {
		console.error(`No cookies found in ${jarPath}`);
		process.exit(1);
	}
	return { Cookie: cookies.join("; ") };
}

const liveUrl = `${baseUrl.replace(/\/$/, "")}/_emdash/api/openapi.json`;
const response = await fetch(liveUrl, { headers: authHeaders() });
if (!response.ok) {
	console.error(`Failed to fetch live OpenAPI: HTTP ${response.status} from ${liveUrl}`);
	process.exit(1);
}

const live = await response.json();
const committed = JSON.parse(readFileSync(committedPath, "utf8"));

const liveNorm = normalize(live);
const committedNorm = normalize(committed);

if (liveNorm === committedNorm) {
	console.log("OpenAPI sync OK: live document matches openapi/openapi.json");
	process.exit(0);
}

console.error("OpenAPI drift: live /_emdash/api/openapi.json ≠ openapi/openapi.json");
console.error(`Live bytes (normalized): ${liveNorm.length}`);
console.error(`Committed bytes (normalized): ${committedNorm.length}`);
console.error("Refresh with: bash scripts/openapi-fetch.sh && pnpm openapi:gen");
process.exit(1);
