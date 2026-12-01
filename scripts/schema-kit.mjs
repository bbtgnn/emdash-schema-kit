#!/usr/bin/env node
import { spawnSync } from "node:child_process";
/**
 * Dev/CI runner for schema-kit.
 *
 * Prefers the compiled CLI bin after `pnpm build`. Falls back to Vite SSR
 * loading TypeScript sources (with workspace aliases) when dist is missing.
 *
 * Usage (from repo root):
 *   node scripts/schema-kit.mjs check --local --root packages/cli/tests/fixtures/ci-kit
 *   pnpm schema-kit -- plan --env staging --root packages/cli/tests/fixtures/ci-kit
 */
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const cliRoot = resolve(repoRoot, "packages/cli");
const distBin = resolve(cliRoot, "dist/bin.js");
const entry = resolve(cliRoot, "src/bin.ts");
const userArgs = process.argv.slice(2);

if (existsSync(distBin)) {
	const result = spawnSync(process.execPath, [distBin, ...userArgs], {
		stdio: "inherit",
	});
	process.exit(result.status ?? 1);
}

process.argv = [process.argv[0], entry, ...userArgs];

async function main() {
	const server = await createServer({
		configFile: false,
		root: cliRoot,
		logLevel: "error",
		server: { middlewareMode: true },
		appType: "custom",
		optimizeDeps: { noDiscovery: true },
		resolve: {
			alias: {
				"@bbtgnn/emdash-schema-kit-core": resolve(repoRoot, "packages/core/src/index.ts"),
				"@bbtgnn/emdash-schema-kit-openapi": resolve(repoRoot, "openapi/schema.ts"),
			},
		},
		ssr: {
			noExternal: [/^@bbtgnn\//],
		},
	});

	try {
		await server.ssrLoadModule(entry);
	} finally {
		await server.close();
	}
}

await main();
