import type { BackfillExecutor, BackfillExecutorMode, BackfillExecutorOptions } from "../types.js";
import { BatchedBackfillExecutor } from "./batched.js";
import { HttpBackfillExecutor } from "./http.js";

export function createBackfillExecutor(options?: BackfillExecutorOptions): BackfillExecutor {
	const mode: BackfillExecutorMode = options?.mode ?? "http";
	if (mode === "batched") {
		return new BatchedBackfillExecutor({
			...(options?.pageSize !== undefined ? { pageSize: options.pageSize } : {}),
			...(options?.concurrency !== undefined ? { concurrency: options.concurrency } : {}),
		});
	}
	return new HttpBackfillExecutor({
		...(options?.pageSize !== undefined ? { pageSize: options.pageSize } : {}),
	});
}
