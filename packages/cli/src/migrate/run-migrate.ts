import { createApplySession } from "../apply/apply-engine.js";
import { applyOp } from "../apply/idempotent-schema-writer.js";
import { isProductionEnvironment } from "../apply/staging-rehearsal.js";
import type { ApplyResult } from "../apply/types.js";
import { resolveBackfillRunOptions } from "../backfill/resolve-options.js";
import type { BackfillRunnerMode } from "../backfill/types.js";
import { openRemoteEnv } from "../env/remote-env-context.js";
import { resolveStagingAuth } from "../env/resolve-auth.js";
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
	/** Override backfill executor mode (flag); env SCHEMA_KIT_BACKFILL_MODE also applies. */
	backfillMode?: string;
	backfillConcurrency?: string;
	backfillPageSize?: string;
};

export type MigrateResult = ApplyResult;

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
 * Facade: openRemoteEnv → ApplySession (staging + backfill stay here).
 */
export async function runMigrate(options: RunMigrateOptions): Promise<MigrateResult> {
	const env = options.env ?? process.env;

	const opened = await openRemoteEnv({
		environment: options.environment,
		...(options.root !== undefined ? { root: options.root } : {}),
		env,
	});
	if (!opened.ok) {
		return {
			ok: false,
			code: "usage",
			message: opened.message,
			messages: [opened.message],
			exitCode: 1,
		};
	}

	const { ctx } = opened;
	const backupRef = options.backupRef?.trim() || env.BACKUP_REF?.trim() || undefined;

	const stagingEnv = options.stagingEnv?.trim() || "staging";
	let stagingLedger: MigrationRecord[] | null | undefined;
	if (isProductionEnvironment(ctx.auth.environment)) {
		stagingLedger = await fetchStagingLedger(env, stagingEnv);
	}

	let backfillOpts: {
		mode: BackfillRunnerMode;
		concurrency?: number;
		pageSize?: number;
	};
	try {
		backfillOpts = resolveBackfillRunOptions({
			...(options.backfillMode !== undefined ? { mode: options.backfillMode } : {}),
			...(options.backfillConcurrency !== undefined
				? { concurrency: options.backfillConcurrency }
				: {}),
			...(options.backfillPageSize !== undefined ? { pageSize: options.backfillPageSize } : {}),
			env,
		});
	} catch (err) {
		const message = err instanceof Error ? err.message : String(err);
		return {
			ok: false,
			code: "usage",
			message,
			messages: [message],
			exitCode: 1,
		};
	}

	const session = createApplySession({
		options: {
			environment: ctx.auth.environment,
			locales: ctx.locales,
			kitRoot: ctx.root,
			backfillMode: backfillOpts.mode,
			...(backfillOpts.concurrency !== undefined
				? { backfillConcurrency: backfillOpts.concurrency }
				: {}),
			...(backfillOpts.pageSize !== undefined ? { backfillPageSize: backfillOpts.pageSize } : {}),
			...(options.wait !== undefined ? { wait: options.wait } : {}),
			...(options.holderId !== undefined ? { holderId: options.holderId } : {}),
			...(options.approvedBy !== undefined ? { approvedBy: options.approvedBy } : {}),
			...(backupRef !== undefined ? { backupRef } : {}),
		},
		ports: {
			plugin: ctx.plugin,
			client: ctx.client,
			content: ctx.content,
			applyOp,
			fetchLiveNormalized: ctx.fetchLiveNormalized,
			...(stagingLedger !== undefined ? { stagingLedger } : {}),
		},
	});
	return session.apply(ctx.migrations, ctx.snapshot);
}
