/**
 * Integration round-trip against examples/site.
 *
 * Run:
 *   EMDASH_ROUND_TRIP=1 pnpm --filter @bbtgnn/emdash-schema-kit-core test -- tests/round-trip/examples-site.round-trip.test.ts
 *
 * Requires Node 22+, pnpm, and the ability to boot examples/site (RESET_DB).
 * Default `pnpm test` skips this file (no EmDash / network).
 */
import { execSync, spawn } from "node:child_process";
import { copyFileSync, existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { buildFromDefinitions } from "../../src/build-from-definitions.js";
import type { LiveSchemaPayload, SeedExtras, SeedJson } from "../../src/dsl/types.js";
import { liveSchemaToNormalized } from "../../src/iso/live-to-normalized.js";
import { schemasEqualCanonical } from "../../src/iso/snapshot-body.js";
import { siteSchemaDefs } from "./fixtures/site-schema.js";

const enabled = process.env.EMDASH_ROUND_TRIP === "1";
const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "../../../..");
const siteRoot = join(repoRoot, "examples/site");
const seedPath = join(siteRoot, "seed/seed.json");
const extrasPath = join(siteRoot, "seed/extras.json");
const seedBackupPath = join(siteRoot, "seed/seed.json.round-trip-backup");

const baseUrl = process.env.EMDASH_URL ?? "http://127.0.0.1:4321";
const port = Number(new URL(baseUrl).port || "4321");

/**
 * Vitest sets NODE_ENV=test / VITEST=* which makes Astro/Vite hang during
 * dependency optimize when spawned for examples/site. Strip those for setup.
 */
function siteSetupEnv(): NodeJS.ProcessEnv {
	const env: NodeJS.ProcessEnv = { ...process.env };
	for (const key of Object.keys(env)) {
		if (key === "VITEST" || key.startsWith("VITEST_")) {
			delete env[key];
		}
	}
	env.NODE_ENV = "development";
	env.RESET_DB = "1";
	env.KEEP_RUNNING = "1";
	env.EMDASH_SETUP_CONTENT = "0";
	env.EMDASH_URL = baseUrl;
	env.EMDASH_PORT = String(port);
	return env;
}

/** Kill LISTENERS on the EmDash port so KEEP_RUNNING orphans cannot flake setup. */
function killPort(targetPort: number): void {
	try {
		// Prefer LISTEN-only so we don't signal unrelated client connections.
		const pids = execSync(`lsof -tiTCP:${targetPort} -sTCP:LISTEN || true`, {
			encoding: "utf8",
		}).trim();
		if (!pids) return;
		for (const pid of pids.split(/\s+/)) {
			const n = Number(pid);
			if (!Number.isFinite(n) || n === process.pid) continue;
			try {
				process.kill(n, "SIGTERM");
			} catch {
				/* already gone */
			}
		}
		// Brief settle so the next bind succeeds.
		execSync("sleep 0.5");
		const still = execSync(`lsof -tiTCP:${targetPort} -sTCP:LISTEN || true`, {
			encoding: "utf8",
		}).trim();
		if (still) {
			for (const pid of still.split(/\s+/)) {
				const n = Number(pid);
				if (!Number.isFinite(n) || n === process.pid) continue;
				try {
					process.kill(n, "SIGKILL");
				} catch {
					/* already gone */
				}
			}
			execSync("sleep 0.3");
		}
	} catch {
		/* nothing on port */
	}
}

type ListEnvelope<T> = {
	success?: boolean;
	data?: { items?: T[] };
	items?: T[];
};

/** EmDash 1.6.0 wraps list endpoints as `{ success, data: { items } }`. */
function unwrapItems<T>(body: unknown): T[] {
	const envelope = body as ListEnvelope<T>;
	const nested = envelope.data?.items;
	if (Array.isArray(nested)) return nested;
	if (Array.isArray(envelope.items)) return envelope.items;
	throw new Error(
		`Expected list envelope with data.items, got: ${JSON.stringify(body).slice(0, 400)}`,
	);
}

async function fetchJson(path: string, token: string): Promise<unknown> {
	const res = await fetch(`${baseUrl}${path}`, {
		headers: { Authorization: `Bearer ${token}` },
	});
	if (!res.ok) {
		const body = await res.text();
		throw new Error(`GET ${path} → ${res.status}: ${body}`);
	}
	return res.json();
}

async function fetchLiveSchema(token: string): Promise<LiveSchemaPayload> {
	const collectionsBody = await fetchJson("/_emdash/api/schema/collections", token);
	const collectionItems = unwrapItems<Record<string, unknown> & { slug: string }>(collectionsBody);

	const collections = [];
	for (const collection of collectionItems) {
		const fieldsBody = await fetchJson(
			`/_emdash/api/schema/collections/${collection.slug}/fields`,
			token,
		);
		collections.push({
			...collection,
			fields: unwrapItems<Record<string, unknown>>(fieldsBody),
		});
	}

	const blockTypesBody = await fetchJson("/_emdash/api/schema/block-types", token);

	return {
		collections,
		blockTypes: unwrapItems<Record<string, unknown>>(blockTypesBody),
	};
}

function writeGeneratedSeed(seed: SeedJson): void {
	if (!existsSync(seedBackupPath)) {
		copyFileSync(seedPath, seedBackupPath);
	}
	writeFileSync(seedPath, `${JSON.stringify(seed, null, "\t")}\n`, "utf8");
}

function restoreSeed(): void {
	if (existsSync(seedBackupPath)) {
		copyFileSync(seedBackupPath, seedPath);
		unlinkSync(seedBackupPath);
	}
}

/** Run a site script in its own process group (macOS-safe; no setsid). */
function runSiteScript(scriptArgs: string[], env: NodeJS.ProcessEnv): Promise<void> {
	return new Promise((resolve, reject) => {
		const child = spawn("bash", scriptArgs, {
			cwd: siteRoot,
			env,
			stdio: "inherit",
			detached: true,
		});
		child.on("error", reject);
		child.on("exit", (code, signal) => {
			if (code === 0) {
				resolve();
				return;
			}
			reject(
				new Error(
					`bash ${scriptArgs.join(" ")} exited with code ${code ?? "null"} signal ${signal ?? "null"}`,
				),
			);
		});
	});
}

describe.skipIf(!enabled)("examples/site round-trip", () => {
	it("generated seed on fresh site → liveSchemaToNormalized equals snapshot body", async () => {
		const extras = JSON.parse(readFileSync(extrasPath, "utf8")) as SeedExtras;
		const { seed, normalized, snapshot } = buildFromDefinitions(siteSchemaDefs, extras);

		expect(snapshot.checksum).toMatch(/^sha256:[0-9a-f]+$/);

		killPort(port);
		writeGeneratedSeed(seed);

		try {
			// detached: keep KEEP_RUNNING server out of the vitest worker
			// process group so port cleanup cannot take down the pool.
			await runSiteScript(["scripts/setup-noninteractive.sh"], siteSetupEnv());
			await runSiteScript(["scripts/create-api-token.sh"], {
				...siteSetupEnv(),
				RESET_DB: "0",
			});

			const token = readFileSync(join(siteRoot, ".emdash-token"), "utf8").trim();
			const live = await fetchLiveSchema(token);

			// Round-trip equality is collections + fields + blockTypes (plan §7.5).
			// Drop unexpected system collections (e.g. media) from the live side.
			const expectedSlugs = new Set(normalized.collections.map((c) => c.slug));
			const filteredLive: LiveSchemaPayload = {
				collections: live.collections.filter((c) => expectedSlugs.has(c.slug)),
				blockTypes: live.blockTypes ?? [],
			};

			const liveNormalized = liveSchemaToNormalized(filteredLive);
			// This fixture asserts collections/fields only; menus are covered by unit seed/diff tests.
			const expected = { ...normalized, relations: [], menus: [] };
			const equal = schemasEqualCanonical(liveNormalized, expected);
			if (!equal) {
				// Surface a readable diff for adapter debugging.
				console.error(
					"liveNormalized:\n",
					JSON.stringify(liveNormalized, null, 2),
					"\nexpected:\n",
					JSON.stringify(expected, null, 2),
					"\nraw filtered live:\n",
					JSON.stringify(filteredLive, null, 2),
				);
			}
			expect(equal).toBe(true);
		} finally {
			restoreSeed();
			killPort(port);
		}
	}, 300_000);
});
