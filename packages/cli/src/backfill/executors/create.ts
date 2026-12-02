import type { BackfillRunner, BackfillRunnerMode, BackfillRunnerOptions } from "../types.js";
import { BatchedBackfillRunner } from "./batched.js";
import { HttpBackfillRunner } from "./http.js";

export function createBackfillRunner(options?: BackfillRunnerOptions): BackfillRunner {
	const mode: BackfillRunnerMode = options?.mode ?? "http";
	if (mode === "batched") {
		return new BatchedBackfillRunner({
			...(options?.pageSize !== undefined ? { pageSize: options.pageSize } : {}),
			...(options?.concurrency !== undefined ? { concurrency: options.concurrency } : {}),
		});
	}
	return new HttpBackfillRunner({
		...(options?.pageSize !== undefined ? { pageSize: options.pageSize } : {}),
	});
}
