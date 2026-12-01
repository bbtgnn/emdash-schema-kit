import {
	diffNormalizedSchemas,
	filterRelationDiffChanges,
	formatDriftDiff,
	type MigrationDocument,
	type NormalizedSchema,
	type SnapshotDocument,
} from "@bbtgnn/emdash-schema-kit-core";
import { schemasEqualIgnoringRelations } from "../apply/baseline.js";
import { checksumGate } from "../apply/checksum-gate.js";
import { fetchLiveNormalized } from "../apply/fetch-live.js";
import { createSchemaKitClient } from "../client.js";
import { resolveAuth } from "../env/resolve-auth.js";
import { resolvePaths } from "../fs/paths.js";
import { listMigrationIds, readMigration, readSnapshot } from "../fs/read-write.js";
import { createPluginClient } from "../plugin/plugin-client.js";

export type CheckEnvResult = { ok: true } | { ok: false; errors: string[] };

export type RunCheckEnvOptions = {
	environment: string;
	root?: string;
	env?: NodeJS.ProcessEnv;
};

const DRIFT_HEADER = "Live schema does not equal committed schema/snapshot.json:";

function withoutRelations(schema: {
	collections: NormalizedSchema["collections"];
	blockTypes: NormalizedSchema["blockTypes"];
}): NormalizedSchema {
	return {
		collections: schema.collections,
		blockTypes: schema.blockTypes,
		relations: [],
	};
}

/**
 * Diff committed snapshot → live (relations stripped). Named lines for P-01.
 */
export function driftDiffLines(live: NormalizedSchema, snapshot: SnapshotDocument): string[] {
	const changes = filterRelationDiffChanges(
		diffNormalizedSchemas(withoutRelations(snapshot), withoutRelations(live)),
	);
	return formatDriftDiff(changes);
}

async function loadLocalMigrations(root: string): Promise<MigrationDocument[]> {
	const paths = resolvePaths(root);
	const ids = await listMigrationIds(paths);
	const docs: MigrationDocument[] = [];
	for (const id of ids) {
		docs.push(await readMigration(paths, id));
	}
	return docs;
}

/**
 * Read-only remote check: ledger checksums (P-07) + live schema ≡ snapshot.
 */
export async function runCheckEnv(options: RunCheckEnvOptions): Promise<CheckEnvResult> {
	const root = options.root ?? process.cwd();
	const errors: string[] = [];

	let auth: ReturnType<typeof resolveAuth>;
	try {
		auth = resolveAuth({
			environment: options.environment,
			...(options.env !== undefined ? { env: options.env } : {}),
		});
	} catch (err) {
		return { ok: false, errors: [err instanceof Error ? err.message : String(err)] };
	}

	const paths = resolvePaths(root);
	const snapshot = await readSnapshot(paths);
	if (!snapshot) {
		return { ok: false, errors: ["Missing committed schema/snapshot.json"] };
	}

	const migrations = await loadLocalMigrations(root);
	const plugin = createPluginClient({ baseUrl: auth.baseUrl, token: auth.token });
	const ledger = await plugin.ledgerGet({ environment: auth.environment });
	if (!ledger.ok) {
		return { ok: false, errors: [ledger.error.message] };
	}

	const gate = checksumGate(migrations, ledger.migrations);
	if (!gate.ok) {
		errors.push(...gate.errors);
	}

	try {
		const client = createSchemaKitClient({ baseUrl: auth.baseUrl, token: auth.token });
		const live = await fetchLiveNormalized(client);
		if (!schemasEqualIgnoringRelations(live, snapshot)) {
			const named = driftDiffLines(live, snapshot);
			errors.push(DRIFT_HEADER, ...named);
			// Plugin drift is collections-scoped secondary signal only — skip when CLI
			// already listed named collection/field diffs to avoid duplicate spam.
		} else {
			const drift = await plugin.drift({
				snapshot: {
					collections: snapshot.collections,
					blockTypes: [],
					relations: [],
				},
			});
			if (drift.ok && drift.equal === false) {
				errors.push("Plugin drift report: live collections differ from committed snapshot");
			}
		}
	} catch (err) {
		errors.push(err instanceof Error ? err.message : String(err));
	}

	if (errors.length > 0) {
		return { ok: false, errors };
	}
	return { ok: true };
}
