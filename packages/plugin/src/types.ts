export type MigrationStatus = "applied" | "failed" | "baselined";
export type StepStatus = "applied" | "failed" | "skipped";

export type LockRecord = {
	holderId: string;
	fenceToken: number;
	expiresAt: string;
	acquiredAt: string;
};

export type MigrationRecord = {
	id: string;
	checksum: string;
	status: MigrationStatus;
	appliedAt: string;
	environment: string;
	lastError: string | null;
	approvedBy?: string | null;
	backupRef?: string | null;
};

export type StepRecord = {
	migrationId: string;
	stepIndex: number;
	status: StepStatus;
	attemptCount: number;
	lastError: string | null;
	updatedAt: string;
};

/** Mid-step backfill progress (B2); aligns with CLI BackfillCheckpoint. */
export type BackfillCheckpointCounters = {
	visited: number;
	updated: number;
	published: number;
	skippedNoop: number;
	conflictsRetried: number;
};

export type BackfillCheckpointPreservedDraft = {
	collection: string;
	id: string;
	locale?: string;
};

export type BackfillCheckpointRecord = {
	migrationId: string;
	stepIndex: number;
	stepId: string;
	/** Locale currently in progress (or next to start). */
	locale: string;
	/** Cursor for the next listContent page; omit/undefined = start of locale. */
	cursor?: string;
	/** Locales fully completed (in resolveLocales order). */
	completedLocales: string[];
	/** Translation groups already written for reference steps. */
	writtenGroups: string[];
	counters: BackfillCheckpointCounters;
	preservedDrafts: BackfillCheckpointPreservedDraft[];
	updatedAt: string;
};

export type ErrorCode =
	| "VALIDATION_ERROR"
	| "LOCK_HELD"
	| "LOCK_REQUIRED"
	| "STALE_FENCE"
	| "NOT_HOLDER"
	| "SCHEMA_UNAVAILABLE"
	| "DRIFT_INPUT_REQUIRED";

export type OkResult<T extends Record<string, unknown> = Record<string, unknown>> = {
	ok: true;
} & T;

export type ErrResult = {
	ok: false;
	error: { code: ErrorCode; message: string };
};

export type RouteResult<T extends Record<string, unknown> = Record<string, unknown>> =
	| OkResult<T>
	| ErrResult;

export const LOCK_KV_KEY = "state:migrate-lock" as const;
export const DEFAULT_LOCK_TTL_MS = 300_000;
export const MIN_LOCK_TTL_MS = 1_000;
export const MAX_LOCK_TTL_MS = 1_800_000;
export const STATUS_WIDGET_ID = "schema-kit-status" as const;
