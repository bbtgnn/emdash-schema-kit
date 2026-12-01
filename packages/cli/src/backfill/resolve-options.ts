import type { BackfillExecutorMode } from "./types.js";

export type ResolvedBackfillRunOptions = {
	mode: BackfillExecutorMode;
	concurrency?: number;
	pageSize?: number;
};

function parsePositiveInt(raw: string | undefined, label: string): number | undefined {
	if (raw === undefined || raw.trim() === "") return undefined;
	const n = Number.parseInt(raw, 10);
	if (!Number.isFinite(n) || n < 1) {
		throw new Error(`Invalid ${label}: expected positive integer, got "${raw}"`);
	}
	return n;
}

/**
 * Resolve backfill executor options from CLI flags and/or env.
 * Flag values win over env when both are set.
 */
export function resolveBackfillRunOptions(input: {
	mode?: string;
	concurrency?: string;
	pageSize?: string;
	env?: NodeJS.ProcessEnv;
}): ResolvedBackfillRunOptions {
	const env = input.env ?? process.env;
	const modeRaw = (input.mode ?? env.SCHEMA_KIT_BACKFILL_MODE ?? "http").trim().toLowerCase();
	if (modeRaw !== "http" && modeRaw !== "batched") {
		throw new Error(`Invalid backfill mode "${modeRaw}": expected http|batched`);
	}

	const concurrency = parsePositiveInt(
		input.concurrency ?? env.SCHEMA_KIT_BACKFILL_CONCURRENCY,
		"backfill concurrency",
	);
	const pageSize = parsePositiveInt(
		input.pageSize ?? env.SCHEMA_KIT_BACKFILL_PAGE_SIZE,
		"backfill page size",
	);

	return {
		mode: modeRaw,
		...(concurrency !== undefined ? { concurrency } : {}),
		...(pageSize !== undefined ? { pageSize } : {}),
	};
}
