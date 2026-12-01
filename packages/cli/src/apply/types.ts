import type {
	BackfillStep,
	DataPrecondition,
	MigrationDocument,
	MigrationOp,
	SnapshotDocument,
} from "@bbtgnn/emdash-schema-kit-core";
import type { PreconditionCtx, PreconditionResult } from "../backfill/precondition.js";
import type {
	BackfillContentClient,
	BackfillCtx,
	BackfillExecutorMode,
	BackfillReport,
} from "../backfill/types.js";
import type { SchemaKitClient } from "../client.js";
import type { MigrationRecord, PluginClient } from "../plugin/plugin-client.js";
import type { EvaluateP03Context, EvaluateP03Result, P03CheckFailure } from "./destructive-gate.js";
import type { ApplyOpIdempotencyContext, ApplyOpResult } from "./op-apply.js";

export type ApplyExitCode = 0 | 1 | 2 | 3;

export type ApplySuccessStatus = "applied" | "baselined" | "noop";

export type ApplyFailureCode =
	| "locked"
	| "checksum"
	| "needs-data"
	| "approval-required"
	| "apply"
	| "drift"
	| "usage"
	| "staging"
	| "plugin";

export type ApplyResult =
	| {
			ok: true;
			status: ApplySuccessStatus;
			appliedMigrationIds: string[];
			baselinedMigrationIds: string[];
			messages: string[];
			exitCode: 0;
	  }
	| {
			ok: false;
			code: ApplyFailureCode;
			message: string;
			messages: string[];
			exitCode: ApplyExitCode;
			failedChecks?: P03CheckFailure[];
	  };

export type ApplyEngineOptions = {
	environment: string;
	holderId?: string;
	wait?: boolean;
	/** Max time to wait for lock when `wait` is true (default 60_000). */
	waitMs?: number;
	/** Renew lock at least this often while applying (default 60_000). */
	renewEveryMs?: number;
	lockTtlMs?: number;
	/** Human override after Environment gate; recorded in ledger. */
	approvedBy?: string;
	/** Required for destructive apply (`--backup-ref` or `BACKUP_REF`). */
	backupRef?: string;
	/** Locales for P-03 impact counts and backfills (from resolveLocales). */
	locales?: string[];
	/** Kit root for resolving custom backfill modules. */
	kitRoot?: string;
	/** Backfill executor mode (default http). */
	backfillMode?: BackfillExecutorMode;
	/** Batched worker pool size. */
	backfillConcurrency?: number;
	/** listContent page size for backfills. */
	backfillPageSize?: number;
	/**
	 * Experimental: attach Idempotency-Key on content/schema mutates (B3 stub).
	 * Default false — unsupported on EmDash 1.6.0 content/schema routes until OpenAPI documents it.
	 * Also enabled via env EMDASH_SCHEMA_KIT_IDEMPOTENCY=1|true.
	 */
	idempotencyKeys?: boolean;
};

export type ApplyDeps = {
	plugin: PluginClient;
	client: SchemaKitClient;
	applyOp: (
		op: MigrationOp,
		client: SchemaKitClient,
		idempotency?: ApplyOpIdempotencyContext,
	) => Promise<ApplyOpResult>;
	fetchLiveNormalized: () => Promise<import("@bbtgnn/emdash-schema-kit-core").NormalizedSchema>;
	/** Staging ledger rows for production rehearsal; null = unavailable. */
	stagingLedger?: MigrationRecord[] | null;
	/** Override P-03 evaluation (tests); default evaluateP03. */
	evaluateP03?: (ctx: EvaluateP03Context) => Promise<EvaluateP03Result>;
	/** Override backfill runner (tests); default runBackfillStep. */
	runBackfillStep?: (step: BackfillStep, ctx: BackfillCtx) => Promise<BackfillReport>;
	/** Override data precondition scanner (tests); default assertDataPrecondition. */
	assertDataPrecondition?: (
		pre: DataPrecondition,
		ctx: PreconditionCtx,
	) => Promise<PreconditionResult>;
	/** Override content client used by backfills/preconditions (tests). */
	createBackfillContentClient?: (client: SchemaKitClient) => BackfillContentClient;
	/** Override custom module loader for kind:"custom" backfills. */
	loadCustomModule?: BackfillCtx["loadCustomModule"];
	now?: () => number;
	randomUUID?: () => string;
	sleep?: (ms: number) => Promise<void>;
};

export type RunApplyInput = {
	migrations: MigrationDocument[];
	snapshot: SnapshotDocument;
	options: ApplyEngineOptions;
	deps: ApplyDeps;
};

/** Ledger stepIndex base for backfill steps (ops keep 0..n-1). */
export const BACKFILL_LEDGER_STEP_BASE = 1_000_000;
