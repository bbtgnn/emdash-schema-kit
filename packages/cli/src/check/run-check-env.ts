import { openRemoteEnv } from "../env/remote-env-context.js";

export type CheckEnvResult = { ok: true } | { ok: false; errors: string[] };

export type RunCheckEnvOptions = {
	environment: string;
	root?: string;
	env?: NodeJS.ProcessEnv;
};

const DRIFT_HEADER = "Live schema does not equal committed schema/snapshot.json:";

/**
 * Read-only remote check: ledger checksums (P-07) + live schema ≡ snapshot.
 * Facade: openRemoteEnv → loadInventory → drift.
 */
export async function runCheckEnv(options: RunCheckEnvOptions): Promise<CheckEnvResult> {
	const errors: string[] = [];

	const opened = await openRemoteEnv({
		environment: options.environment,
		...(options.root !== undefined ? { root: options.root } : {}),
		...(options.env !== undefined ? { env: options.env } : {}),
	});
	if (!opened.ok) {
		return { ok: false, errors: [opened.message] };
	}

	const { ctx } = opened;
	const loaded = await ctx.loadInventory();
	if (!loaded.ok) {
		return { ok: false, errors: [loaded.error] };
	}

	const { inventory } = loaded;
	if (!inventory.checksum.ok) {
		errors.push(...inventory.checksum.errors);
	}

	try {
		const live = (await ctx.fetchLiveNormalized()).normalized;
		const drift = inventory.assessDrift(live, ctx.snapshot);
		if (!drift.ok) {
			errors.push(DRIFT_HEADER, ...drift.lines);
			// Plugin drift is collections-scoped secondary signal only — skip when CLI
			// already listed named collection/field diffs to avoid duplicate spam.
		} else {
			const pluginDrift = await ctx.plugin.drift({
				snapshot: {
					collections: ctx.snapshot.collections,
					blockTypes: [],
					relations: [],
					menus: [],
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
