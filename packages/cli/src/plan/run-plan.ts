import { fetchLiveNormalized } from "../apply/fetch-live.js";
import { createSchemaKitClient } from "../client.js";
import { createOpenApiContentPort } from "../content/openapi.js";
import { resolveAuth } from "../env/resolve-auth.js";
import { resolveLocales } from "../env/resolve-locales.js";
import { resolvePaths } from "../fs/paths.js";
import { readSnapshot } from "../fs/read-write.js";
import { loadLocalMigrations } from "../inventory/migration-inventory.js";
import { createPluginClient } from "../plugin/plugin-client.js";
import type { PlanResult, RunPlanOptions } from "./plan-report.js";
import { createPlanSession } from "./plan-session.js";

const DEFAULT_KIT_VERSION = "0.0.0";

/**
 * Facade: resolve auth + local migrations → PlanSession.
 */
export async function runPlan(options: RunPlanOptions): Promise<PlanResult> {
	const root = options.root ?? process.cwd();
	const kitVersion = options.kitVersion ?? DEFAULT_KIT_VERSION;

	let auth: ReturnType<typeof resolveAuth>;
	try {
		auth = resolveAuth({
			environment: options.environment,
			...(options.env !== undefined ? { env: options.env } : {}),
		});
	} catch (err) {
		return {
			ok: false,
			errors: [err instanceof Error ? err.message : String(err)],
			exitCode: 1,
		};
	}

	const paths = resolvePaths(root);
	let snapshot: Awaited<ReturnType<typeof readSnapshot>>;
	try {
		snapshot = await readSnapshot(paths);
	} catch (err) {
		return {
			ok: false,
			errors: [err instanceof Error ? err.message : String(err)],
			exitCode: 1,
		};
	}
	if (!snapshot) {
		return { ok: false, errors: ["Missing committed schema/snapshot.json"], exitCode: 1 };
	}

	let migrations: Awaited<ReturnType<typeof loadLocalMigrations>>;
	try {
		migrations = await loadLocalMigrations(root);
	} catch (err) {
		return {
			ok: false,
			errors: [err instanceof Error ? err.message : String(err)],
			exitCode: 1,
		};
	}

	const client = createSchemaKitClient({ baseUrl: auth.baseUrl, token: auth.token });
	const plugin = createPluginClient({ baseUrl: auth.baseUrl, token: auth.token });
	const content = createOpenApiContentPort(client);
	const { locales } = await resolveLocales(root);

	const session = createPlanSession({
		options: {
			environment: auth.environment,
			siteUrl: auth.baseUrl,
			kitVersion,
			locales,
		},
		ports: {
			plugin,
			fetchLiveNormalized: () => fetchLiveNormalized(client),
			content,
		},
	});
	return session.plan(migrations, snapshot);
}
