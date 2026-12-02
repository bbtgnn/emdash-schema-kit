import { fetchLiveNormalized } from "../apply/fetch-live.js";
import { createSchemaKitClient } from "../client.js";
import { resolveAuth } from "../env/resolve-auth.js";
import { resolvePaths } from "../fs/paths.js";
import { readSnapshot } from "../fs/read-write.js";
import {
	createMigrationInventory,
	driftDiffLines,
	loadLocalMigrations,
} from "../inventory/migration-inventory.js";
import { createPluginClient } from "../plugin/plugin-client.js";

export type CheckEnvResult = { ok: true } | { ok: false; errors: string[] };

export type RunCheckEnvOptions = {
	environment: string;
	root?: string;
	env?: NodeJS.ProcessEnv;
};

const DRIFT_HEADER = "Live schema does not equal committed schema/snapshot.json:";

/** Re-export for check unit tests; implementation lives in MigrationInventory. */
export { driftDiffLines };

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

	const inventory = createMigrationInventory(migrations, ledger.migrations);
	if (!inventory.checksum.ok) {
		errors.push(...inventory.checksum.errors);
	}

	try {
		const client = createSchemaKitClient({ baseUrl: auth.baseUrl, token: auth.token });
		const live = await fetchLiveNormalized(client);
		const drift = inventory.assessDrift(live, snapshot);
		if (!drift.ok) {
			errors.push(DRIFT_HEADER, ...drift.lines);
			// Plugin drift is collections-scoped secondary signal only — skip when CLI
			// already listed named collection/field diffs to avoid duplicate spam.
		} else {
			const pluginDrift = await plugin.drift({
				snapshot: {
					collections: snapshot.collections,
					blockTypes: [],
					relations: [],
				},
			});
			if (pluginDrift.ok && pluginDrift.equal === false) {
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
