import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { MigrationDocument, SeedExtras } from "@bbtgnn/emdash-schema-kit-core";
import { loadSnapshotFromDefinitions } from "../fs/load-definitions.js";
import { resolvePaths } from "../fs/paths.js";
import {
	listMigrationIds,
	pathExists,
	readMigration,
	readSeedExtras,
	readSnapshot,
} from "../fs/read-write.js";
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

	let definitions: LocalKitState["definitions"];
	const definitionsPath = join(paths.schemaDir, "index.ts");
	if (!(await pathExists(definitionsPath))) {
		definitions = {
			ok: false,
			error: `Missing schema/index.ts (expected ${definitionsPath})`,
		};
	} else {
		try {
			const snapshot = await loadSnapshotFromDefinitions(root);
			definitions = { ok: true, snapshot };
		} catch (err) {
			definitions = {
				ok: false,
				error: `Failed to load schema/index.ts: ${err instanceof Error ? err.message : String(err)}`,
			};
		}
	}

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

	return { committed, definitions, migrations, seedExtras, seed };
}

/**
 * Thin check --local facade: load kit state from FS, then assess integrity.
 * Callers that already hold kit materials should use {@link assessLocalKitIntegrity}.
 */
export async function runCheckLocal(
	options: { root?: string; forbidWip?: boolean } = {},
): Promise<CheckLocalResult> {
	const root = options.root ?? process.cwd();
	const kitState = await loadLocalKitState(root);
	return assessLocalKitIntegrity(kitState, {
		...(options.forbidWip === true ? { forbidWip: true } : {}),
	});
}
