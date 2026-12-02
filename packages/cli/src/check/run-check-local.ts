import { readFile } from "node:fs/promises";
import type { MigrationDocument, SeedExtras } from "@bbtgnn/emdash-schema-kit-core";
import { resolvePaths } from "../fs/paths.js";
import { listMigrationIds, readMigration, readSeedExtras, readSnapshot } from "../fs/read-write.js";
import {
	assessLocalKitIntegrity,
	type CheckLocalResult,
	type LocalKitState,
} from "./local-kit-integrity.js";

export type { CheckLocalResult, LocalKitState } from "./local-kit-integrity.js";
export { assessLocalKitIntegrity } from "./local-kit-integrity.js";

/**
 * Edge adapter: load on-disk kit materials into {@link LocalKitState}.
 * Integrity rules stay in {@link assessLocalKitIntegrity}.
 */
export async function loadLocalKitState(root: string): Promise<LocalKitState> {
	const paths = resolvePaths(root);
	const committed = await readSnapshot(paths);
	const ids = await listMigrationIds(paths);
	const migrations: MigrationDocument[] = [];
	for (const id of ids) {
		migrations.push(await readMigration(paths, id));
	}

	let seedExtras: SeedExtras = {};
	let seed: LocalKitState["seed"];
	try {
		seedExtras = await readSeedExtras(paths);
		const raw = await readFile(paths.seedPath, "utf8");
		seed = { ok: true, value: JSON.parse(raw) as unknown };
	} catch (err) {
		seed = { ok: false, error: err instanceof Error ? err.message : String(err) };
	}

	return { committed, migrations, seedExtras, seed };
}

/**
 * Thin check --local facade: load kit state from FS, then assess integrity.
 * Callers that already hold kit materials should use {@link assessLocalKitIntegrity}.
 */
export async function runCheckLocal(options: { root?: string } = {}): Promise<CheckLocalResult> {
	const root = options.root ?? process.cwd();
	const kitState = await loadLocalKitState(root);
	return assessLocalKitIntegrity(kitState);
}
