import type { ApprovedImpactInput } from "../generate/confirm-destructive.js";
import type { GeneratePending } from "../generate/migration-planner.js";
import type { GenerateHints } from "../generate/hints.js";

/** HMR event: server → browser status chip. */
export const SCHEMA_KIT_STATUS_EVENT = "schema-kit:status" as const;

/** HMR event: browser → server decision answers. */
export const SCHEMA_KIT_ANSWER_EVENT = "schema-kit:answer" as const;

export type SchemaKitStatusPhase = "generate" | "migrate";

export type SchemaKitStatus =
	| "noop"
	| "written"
	| "blocked"
	| "error"
	| "applied"
	| "failed"
	| "skipped"
	| "baselined";

export type SchemaKitStatusReason = "destructive" | "blocked" | "enableMigrate" | "threw";

export type SchemaKitStatusEvent = {
	type: typeof SCHEMA_KIT_STATUS_EVENT;
	phase: SchemaKitStatusPhase;
	status: SchemaKitStatus;
	message?: string;
	migrationId?: string;
	appliedMigrationIds?: string[];
	reason?: SchemaKitStatusReason;
	pending?: GeneratePending;
};

/** Subset of CLI `--hints` JSON the overlay collects (rename maps). */
export type SchemaKitAnswerHints = Pick<GenerateHints, "fields" | "collections">;

/**
 * Client → server payload on {@link SCHEMA_KIT_ANSWER_EVENT}.
 * Mirrors durable CLI inputs: `--hints` object and/or `--approved-impact` rows.
 */
export type SchemaKitAnswerPayload = {
	hints?: SchemaKitAnswerHints;
	approvedImpact?: ApprovedImpactInput[];
};
