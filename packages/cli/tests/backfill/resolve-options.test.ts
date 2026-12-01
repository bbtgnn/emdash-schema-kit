import { describe, expect, it } from "vitest";
import { resolveBackfillRunOptions } from "../../src/backfill/resolve-options.js";

describe("resolveBackfillRunOptions", () => {
	it("defaults to http", () => {
		expect(resolveBackfillRunOptions({ env: {} }).mode).toBe("http");
	});

	it("reads env and prefers flags", () => {
		const fromEnv = resolveBackfillRunOptions({
			env: {
				SCHEMA_KIT_BACKFILL_MODE: "batched",
				SCHEMA_KIT_BACKFILL_CONCURRENCY: "4",
				SCHEMA_KIT_BACKFILL_PAGE_SIZE: "25",
			},
		});
		expect(fromEnv).toEqual({ mode: "batched", concurrency: 4, pageSize: 25 });

		const fromFlags = resolveBackfillRunOptions({
			mode: "http",
			concurrency: "2",
			env: {
				SCHEMA_KIT_BACKFILL_MODE: "batched",
				SCHEMA_KIT_BACKFILL_CONCURRENCY: "4",
			},
		});
		expect(fromFlags).toEqual({ mode: "http", concurrency: 2 });
	});

	it("rejects invalid mode and non-positive ints", () => {
		expect(() => resolveBackfillRunOptions({ mode: "rpc", env: {} })).toThrow(/http\|batched/);
		expect(() => resolveBackfillRunOptions({ concurrency: "0", env: {} })).toThrow(/concurrency/);
	});
});
