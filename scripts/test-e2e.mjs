#!/usr/bin/env node
/**
 * Boot examples/site (CI-parity), mint a PAT, run packages/cli live e2e, then stop the site.
 *
 *   pnpm test:e2e
 *   pnpm test:e2e -- tests/e2e/needs-data-required.e2e.test.ts
 *
 * Env overrides: EMDASH_HOST, EMDASH_PORT, RESET_DB (default 1), READY_TIMEOUT_SECS.
 * Auth comes from create-api-token.sh — root `.env` is not used.
 */
import { spawnSync } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const siteRoot = path.join(root, "examples/site");
const cliRoot = path.join(root, "packages/cli");

const host = process.env.EMDASH_HOST?.trim() || "127.0.0.1";
const port = process.env.EMDASH_PORT?.trim() || "4321";
const baseUrl = `http://${host}:${port}`;
const cookieJar = path.join(tmpdir(), `emdash-e2e-cookies-${process.pid}.txt`);
const tokenFile = path.join(tmpdir(), `emdash-e2e-token-${process.pid}`);

function run(cmd, args, opts) {
	const result = spawnSync(cmd, args, { stdio: "inherit", ...opts });
	if (result.error) throw result.error;
	if (result.status !== 0) {
		process.exit(result.status ?? 1);
	}
}

function stopListenersOnPort() {
	const list = spawnSync("lsof", [`-tiTCP:${port}`, "-sTCP:LISTEN"], { encoding: "utf8" });
	const pids = (list.stdout ?? "")
		.split(/\s+/)
		.map((s) => s.trim())
		.filter(Boolean);
	for (const pid of pids) {
		try {
			process.kill(Number(pid), "SIGTERM");
		} catch {
			/* already gone */
		}
	}
	spawnSync("bash", ["-c", "sleep 0.4"]);
	const still = spawnSync("lsof", [`-tiTCP:${port}`, "-sTCP:LISTEN"], { encoding: "utf8" });
	for (const pid of (still.stdout ?? "")
		.split(/\s+/)
		.map((s) => s.trim())
		.filter(Boolean)) {
		try {
			process.kill(Number(pid), "SIGKILL");
		} catch {
			/* already gone */
		}
	}
}

function cleanupTemps() {
	rmSync(cookieJar, { force: true });
	rmSync(tokenFile, { force: true });
}

let exiting = false;
function shutdown(code) {
	if (exiting) return;
	exiting = true;
	console.log(`Stopping site on ${baseUrl}…`);
	stopListenersOnPort();
	cleanupTemps();
	process.exit(code);
}

process.on("SIGINT", () => shutdown(130));
process.on("SIGTERM", () => shutdown(143));

run("bash", ["scripts/setup-noninteractive.sh"], {
	cwd: siteRoot,
	env: {
		...process.env,
		RESET_DB: process.env.RESET_DB ?? "1",
		KEEP_RUNNING: "1",
		EMDASH_HOST: host,
		EMDASH_PORT: port,
		EMDASH_URL: baseUrl,
		EMDASH_COOKIE_JAR: cookieJar,
	},
});

run("bash", ["scripts/create-api-token.sh"], {
	cwd: siteRoot,
	env: {
		...process.env,
		EMDASH_URL: baseUrl,
		EMDASH_COOKIE_JAR: cookieJar,
		EMDASH_TOKEN_FILE: tokenFile,
	},
});

const token = readFileSync(tokenFile, "utf8").trim();
if (!token) {
	console.error(`Empty token file: ${tokenFile}`);
	shutdown(1);
}

const extra = process.argv.slice(2).filter((a) => a !== "--");
const vitest = spawnSync(
	"pnpm",
	["exec", "vitest", "run", "tests/e2e", "--no-file-parallelism", ...extra],
	{
		cwd: cliRoot,
		env: {
			...process.env,
			EMDASH_URL: baseUrl,
			EMDASH_TOKEN: token,
		},
		stdio: "inherit",
	},
);

shutdown(vitest.status ?? 1);
