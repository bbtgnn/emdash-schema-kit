import { resolveStagingAuth } from "../env/resolve-auth.js";
import {
	createPluginClient,
	type CreatePluginClientOptions,
	type MigrationRecord,
	type PluginClient,
} from "../plugin/plugin-client.js";

export type LoadStagingLedgerOptions = {
	/** Ledger environment label on the staging site (default `staging`). */
	stagingEnv?: string;
	env?: NodeJS.ProcessEnv;
	/**
	 * Plugin construction for the staging site. Production uses HttpPluginClient;
	 * tests inject MemoryPluginClient (or a ledgerGet stub). Not required of migrate callers.
	 */
	createPlugin?: (auth: CreatePluginClientOptions) => PluginClient;
};

/**
 * Deep migrate-side bootstrap for production P-03 staging rehearsal.
 * Callers learn `loadStagingLedger(…) → MigrationRecord[] | null`.
 * Hides resolveStagingAuth → PluginClient → ledgerGet; null means unavailable
 * (missing STAGING_* auth or ledger get failed). Not part of RemoteEnvContext —
 * staging stays migrate-side.
 */
export async function loadStagingLedger(
	options: LoadStagingLedgerOptions = {},
): Promise<MigrationRecord[] | null> {
	const env = options.env ?? process.env;
	const stagingAuth = resolveStagingAuth({
		...(options.stagingEnv !== undefined ? { stagingEnv: options.stagingEnv } : {}),
		env,
	});
	if (!stagingAuth) {
		return null;
	}

	const createPlugin = options.createPlugin ?? createPluginClient;
	const stagingPlugin = createPlugin({
		baseUrl: stagingAuth.baseUrl,
		token: stagingAuth.token,
	});
	const ledger = await stagingPlugin.ledgerGet({ environment: stagingAuth.environment });
	if (!ledger.ok) {
		return null;
	}
	return ledger.migrations;
}
