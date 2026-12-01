#!/usr/bin/env node
/**
 * Dev/CI runner for schema-kit when the package bin cannot resolve .ts via
 * Node --experimental-strip-types (workspace packages export TypeScript sources).
 *
 * Usage (from repo root):
 *   node scripts/schema-kit.mjs check --local --root packages/cli/tests/fixtures/ci-kit
 *   pnpm schema-kit -- plan --env staging --root packages/cli/tests/fixtures/ci-kit
 */
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const cliRoot = resolve(repoRoot, "packages/cli");
const entry = resolve(cliRoot, "src/bin.ts");

const userArgs = process.argv.slice(2);
process.argv = [process.argv[0], entry, ...userArgs];

async function main() {
	const server = await createServer({
		configFile: false,
		root: cliRoot,
		logLevel: "error",
		server: { middlewareMode: true },
		appType: "custom",
		optimizeDeps: { noDiscovery: true },
		ssr: {
			noExternal: [/^@emdash-schema-kit\//],
		},
	});

	try {
		await server.ssrLoadModule(entry);
	} finally {
		await server.close();
	}
}

await main();
