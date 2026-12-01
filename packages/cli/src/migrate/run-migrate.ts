import type { MigrationDocument } from "@emdash-schema-kit/core";
import { runApply } from "../apply/apply-engine.js";
import { fetchLiveNormalized } from "../apply/fetch-live.js";
import { applyOp } from "../apply/op-apply.js";
import { isProductionEnvironment } from "../apply/staging-rehearsal.js";
import type { ApplyResult } from "../apply/types.js";
import { createSchemaKitClient } from "../client.js";
import { resolveAuth, resolveStagingAuth } from "../env/resolve-auth.js";
import { resolveLocales } from "../env/resolve-locales.js";
import { resolvePaths } from "../fs/paths.js";
import { listMigrationIds, readMigration, readSnapshot } from "../fs/read-write.js";
import { createPluginClient, type MigrationRecord } from "../plugin/plugin-client.js";

export type RunMigrateOptions = {
	environment: string;
	root?: string;
	wait?: boolean;
	holderId?: string;
	approvedBy?: string;
	backupRef?: string;
	/** Ledger label on staging site (default `staging`). */
	stagingEnv?: string;
	env?: NodeJS.ProcessEnv;
};

export type MigrateResult = ApplyResult;

async function loadLocalMigrations(root: string): Promise<MigrationDocument[]> {
	const paths = resolvePaths(root);
	const ids = await listMigrationIds(paths);
	const docs: MigrationDocument[] = [];
	for (const id of ids) {
		docs.push(await readMigration(paths, id));
	}
	return docs;
}

async function fetchStagingLedger(
	env: NodeJS.ProcessEnv,
	stagingEnv: string,
): Promise<MigrationRecord[] | null> {
	const stagingAuth = resolveStagingAuth({ stagingEnv, env });
	if (!stagingAuth) {
		return null;
	}
	const stagingPlugin = createPluginClient({
		baseUrl: stagingAuth.baseUrl,
		token: stagingAuth.token,
	});
	const ledger = await stagingPlugin.ledgerGet({ environment: stagingAuth.environment });
	if (!ledger.ok) {
		return null;
	}
	return ledger.migrations;
}

/**
 * Facade: resolve auth + local migrations → apply-engine.
 */
export async function runMigrate(options: RunMigrateOptions): Promise<MigrateResult> {
	const root = options.root ?? process.cwd();
	const env = options.env ?? process.env;
	const auth = resolveAuth({
		environment: options.environment,
		env,
	});
	const paths = resolvePaths(root);
	const snapshot = await readSnapshot(paths);
	if (!snapshot) {
		return {
			ok: false,
			code: "usage",
			message: "Missing committed schema/snapshot.json",
			messages: ["Missing committed schema/snapshot.json"],
			exitCode: 1,
		};
	}

	const migrations = await loadLocalMigrations(root);
	const client = createSchemaKitClient({ baseUrl: auth.baseUrl, token: auth.token });
	const plugin = createPluginClient({ baseUrl: auth.baseUrl, token: auth.token });
	const { locales } = await resolveLocales(root);

	const backupRef = options.backupRef?.trim() || env.BACKUP_REF?.trim() || undefined;

	const stagingEnv = options.stagingEnv?.trim() || "staging";
	let stagingLedger: MigrationRecord[] | null | undefined;
	if (isProductionEnvironment(auth.environment)) {
		stagingLedger = await fetchStagingLedger(env, stagingEnv);
	}

	return runApply({
		migrations,
		snapshot,
		options: {
			environment: auth.environment,
			locales,
			kitRoot: root,
			...(options.wait !== undefined ? { wait: options.wait } : {}),
			...(options.holderId !== undefined ? { holderId: options.holderId } : {}),
			...(options.approvedBy !== undefined ? { approvedBy: options.approvedBy } : {}),
			...(backupRef !== undefined ? { backupRef } : {}),
		},
		deps: {
			plugin,
			client,
			applyOp,
			fetchLiveNormalized: () => fetchLiveNormalized(client),
			...(stagingLedger !== undefined ? { stagingLedger } : {}),
		},
	});
}
