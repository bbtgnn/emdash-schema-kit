import { openRemoteEnv } from "../env/remote-env-context.js";
import type { PlanResult, RunPlanOptions } from "./plan-report.js";
import { createPlanSession } from "./plan-session.js";

const DEFAULT_KIT_VERSION = "0.0.0";

/**
 * Facade: openRemoteEnv → PlanSession.
 */
export async function runPlan(options: RunPlanOptions): Promise<PlanResult> {
	const kitVersion = options.kitVersion ?? DEFAULT_KIT_VERSION;

	const opened = await openRemoteEnv({
		environment: options.environment,
		...(options.root !== undefined ? { root: options.root } : {}),
		...(options.env !== undefined ? { env: options.env } : {}),
	});
	if (!opened.ok) {
		return { ok: false, errors: [opened.message], exitCode: 1 };
	}

	const { ctx } = opened;
	const session = createPlanSession({
		options: {
			environment: ctx.auth.environment,
			siteUrl: ctx.auth.baseUrl,
			kitVersion,
			locales: ctx.locales,
		},
		ports: {
			plugin: ctx.plugin,
			fetchLiveNormalized: ctx.fetchLiveNormalized,
			content: ctx.content,
		},
	});
	return session.plan(ctx.migrations, ctx.snapshot);
}
