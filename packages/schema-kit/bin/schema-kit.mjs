#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Resolve via package exports ("." → dist/client.js); bin lives alongside it.
const clientJs = fileURLToPath(import.meta.resolve("@bbtgnn/emdash-schema-kit-cli"));
const entry = join(dirname(clientJs), "bin.js");
const result = spawnSync(process.execPath, [entry, ...process.argv.slice(2)], {
	stdio: "inherit",
});
process.exit(result.status ?? 1);
