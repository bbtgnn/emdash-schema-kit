/**
 * BackfillRunner barrel — deep module + http/batched adapters.
 * Callers learn `createBackfillRunner(…).run(step, ctx)`; PhaseRunner injects one runner.
 */
export {
	type BackfillCheckpoint,
	type BackfillCheckpointStore,
	MemoryBackfillCheckpointStore,
} from "./checkpoint.js";
export { BatchedBackfillRunner } from "./executors/batched.js";
export { createBackfillRunner } from "./executors/create.js";
export { HttpBackfillRunner } from "./executors/http.js";
export type {
	BackfillRunner,
	BackfillRunnerMode,
	BackfillRunnerOptions,
	BackfillReport,
	BackfillCtx,
	EntryOutcome,
} from "./types.js";
export {
	createClaimGroup,
	emptyReport,
	foldEntryOutcome,
	processEntry,
	type TryClaimGroup,
} from "./process-entry.js";
