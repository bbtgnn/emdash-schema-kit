import type { BackfillStep } from "@bbtgnn/emdash-schema-kit-core";
import { createBackfillExecutor } from "./executors/create.js";
import type { BackfillCtx, BackfillReport } from "./types.js";

/**
 * Run one backfill step: locales × cursor pages × DB ids × `_rev` × conflict retry × P-04 × refs.
 * Delegates to `ctx.executor` when injected; otherwise the default HTTP executor.
 */
export async function runBackfillStep(
	step: BackfillStep,
	ctx: BackfillCtx,
): Promise<BackfillReport> {
	const executor =
		ctx.executor ??
		createBackfillExecutor({
			mode: "http",
			...(ctx.pageSize !== undefined ? { pageSize: ctx.pageSize } : {}),
			...(ctx.concurrency !== undefined ? { concurrency: ctx.concurrency } : {}),
			...(ctx.checkpointStore !== undefined ? { checkpoints: ctx.checkpointStore } : {}),
		});
	return executor.run(step, ctx);
}

export {
	type BackfillCheckpoint,
	type BackfillCheckpointStore,
	MemoryBackfillCheckpointStore,
} from "./checkpoint.js";
export { BatchedBackfillExecutor } from "./executors/batched.js";
export { createBackfillExecutor } from "./executors/create.js";
export { HttpBackfillExecutor } from "./executors/http.js";
export { emptyReport, processEntry } from "./process-entry.js";
