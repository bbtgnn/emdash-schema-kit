import type {
	MigrationDocument,
	NormalizedSchema,
	SnapshotDocument,
} from "@bbtgnn/emdash-schema-kit-core";
import { fetchLiveNormalized } from "../apply/fetch-live.js";
import { createSchemaKitClient, type SchemaKitClient } from "../client.js";
import { createOpenApiContentPort } from "../content/openapi.js";
import type { ContentPort } from "../content/port.js";
import { resolvePaths } from "../fs/paths.js";
import { readSnapshot } from "../fs/read-write.js";
import {
	createMigrationInventory,
	loadLocalMigrations,
	type MigrationInventory,
} from "../inventory/migration-inventory.js";
import { createPluginClient, type PluginClient } from "../plugin/plugin-client.js";
import { type ResolvedAuth, resolveAuth } from "./resolve-auth.js";
import { resolveLocales } from "./resolve-locales.js";

export type OpenRemoteEnvOptions = {
	/** Ledger environment label (`--env`), not the site URL. */
	environment: string;
	root?: string;
	env?: NodeJS.ProcessEnv;
};

export type LoadInventoryResult =
	| { ok: true; inventory: MigrationInventory }
	| { ok: false; error: string };

/**
 * Shared remote bootstrap for plan / check / migrate facades.
 * Callers learn auth, snapshot, migrations, clients, locales, content, live fetch,
 * and ledger-backed inventory — not resolveAuth → paths → snapshot → clients wiring.
 * Feeds PlanSession / ApplySession; does not replace them.
 * `content` is created once here and passed into ApplySessionPorts (gate + phases share it).
 */
export type RemoteEnvContext = {
	auth: ResolvedAuth;
	root: string;
	snapshot: SnapshotDocument;
	migrations: MigrationDocument[];
	plugin: PluginClient;
	client: SchemaKitClient;
	locales: string[];
	content: ContentPort;
	fetchLiveNormalized: () => Promise<NormalizedSchema>;
	/** Ledger get + MigrationInventory (check). Sessions still build their own inventory. */
	loadInventory: () => Promise<LoadInventoryResult>;
};

export type OpenRemoteEnvResult =
	| { ok: true; ctx: RemoteEnvContext }
	| { ok: false; message: string };

/**
 * Open a remote environment handle: auth + local kit state + wired clients.
 * Staging ledger bootstrap (`loadStagingLedger`), backfill flags, and session
 * construction stay in migrate / command facades — not here.
 */
export async function openRemoteEnv(options: OpenRemoteEnvOptions): Promise<OpenRemoteEnvResult> {
	const root = options.root ?? process.cwd();

	let auth: ResolvedAuth;
	try {
		auth = resolveAuth({
			environment: options.environment,
			...(options.env !== undefined ? { env: options.env } : {}),
		});
	} catch (err) {
		return { ok: false, message: err instanceof Error ? err.message : String(err) };
	}

	const paths = resolvePaths(root);
	let snapshot: SnapshotDocument | null;
	try {
		snapshot = await readSnapshot(paths);
	} catch (err) {
		return { ok: false, message: err instanceof Error ? err.message : String(err) };
	}
	if (!snapshot) {
		return { ok: false, message: "Missing committed schema/snapshot.json" };
	}

	let migrations: MigrationDocument[];
	try {
		migrations = await loadLocalMigrations(root);
	} catch (err) {
		return { ok: false, message: err instanceof Error ? err.message : String(err) };
	}

	const client = createSchemaKitClient({ baseUrl: auth.baseUrl, token: auth.token });
	const plugin = createPluginClient({ baseUrl: auth.baseUrl, token: auth.token });
	const content = createOpenApiContentPort(client);
	const { locales, defaultLocale } = await resolveLocales(root);

	const ctx: RemoteEnvContext = {
		auth,
		root,
		snapshot,
		migrations,
		plugin,
		client,
		locales,
		content,
		fetchLiveNormalized: () => fetchLiveNormalized(client, { defaultLocale }),
		async loadInventory() {
			const ledger = await plugin.ledgerGet({ environment: auth.environment });
			if (!ledger.ok) {
				return { ok: false, error: ledger.error.message };
			}
			return {
				ok: true,
				inventory: createMigrationInventory(migrations, ledger.migrations),
			};
		},
	};

	return { ok: true, ctx };
}
