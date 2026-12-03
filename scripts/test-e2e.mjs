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
import path from "node:path";
import { fileURLToPath } from "node:url";
import { bootLiveEmDash } from "./emdash-live-harness.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cliRoot = path.join(root, "packages/cli");

const { baseUrl, token, stop } = bootLiveEmDash();

process.on("SIGINT", () => stop(130));
process.on("SIGTERM", () => stop(143));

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

stop(vitest.status ?? 1);
