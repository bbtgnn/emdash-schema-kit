import type {
	DataPrecondition,
	MigrationDocument,
	MigrationOp,
	SnapshotDocument,
} from "@bbtgnn/emdash-schema-kit-core";
import type { PreconditionCtx, PreconditionResult } from "../backfill/precondition.js";
import type { BackfillCtx, BackfillRunner, BackfillRunnerMode } from "../backfill/types.js";
import type { SchemaKitClient } from "../client.js";
import type { ContentPort } from "../content/port.js";
import type { MigrationPhase } from "../migrate/migrate-phase.js";
import type { MigrationRecord, PluginClient } from "../plugin/plugin-client.js";
import type {
	DestructiveGateDecision,
	P03CheckFailure,
	RunDestructiveGateContext,
} from "./destructive-gate.js";
import type { ApplyOpIdempotencyContext, ApplyOpResult } from "./idempotent-schema-writer.js";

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
	/** BackfillRunner mode (default http). */
	backfillMode?: BackfillRunnerMode;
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
	/** When set, apply only pending migrations for this deploy sandwich phase. */
	phase?: MigrationPhase;
};

/**
 * External ports for {@link ApplySession}. Production callers (`runMigrate`) supply only these.
 * Lock/ledger live behind `plugin`; schema writes behind `applyOp` + `client`.
 */
export type ApplySessionPorts = {
	plugin: PluginClient;
	client: SchemaKitClient;
	/** Session-scoped content adapter; created once at the edge and shared by gate + phases. */
	content: ContentPort;
	applyOp: (
		op: MigrationOp,
		client: SchemaKitClient,
		idempotency?: ApplyOpIdempotencyContext,
	) => Promise<ApplyOpResult>;
	fetchLiveNormalized: () => Promise<import("@bbtgnn/emdash-schema-kit-core").DriftObservation>;
	/** Staging ledger rows for production rehearsal; null = unavailable. */
	stagingLedger?: MigrationRecord[] | null;
};

/**
 * Internal test/clock hooks for {@link ApplySession}. Not part of the production interface —
 * hide P-03 / backfill / precondition wiring unless a test substitutes them.
 */
export type ApplySessionHooks = {
	/** Inject DestructiveGate; production uses runDestructiveGate (evaluate + decide). */
	runDestructiveGate?: (ctx: RunDestructiveGateContext) => Promise<DestructiveGateDecision>;
	/** Inject one BackfillRunner; production builds via createBackfillRunner(options). */
	backfillRunner?: BackfillRunner;
	assertDataPrecondition?: (
		pre: DataPrecondition,
		ctx: PreconditionCtx,
	) => Promise<PreconditionResult>;
	loadCustomModule?: BackfillCtx["loadCustomModule"];
	now?: () => number;
	randomUUID?: () => string;
	sleep?: (ms: number) => Promise<void>;
};

/** Deep apply module: one `apply` entry point over lock → gates → phases → drift. */
export type ApplySession = {
	apply(migrations: MigrationDocument[], snapshot: SnapshotDocument): Promise<ApplyResult>;
};

export type CreateApplySessionInput = {
	options: ApplyEngineOptions;
	ports: ApplySessionPorts;
	/** @internal Prefer real gates/runners in tests when fixtures allow. */
	hooks?: ApplySessionHooks;
};

/** Ledger stepIndex base for backfill steps (ops keep 0..n-1). */
export const BACKFILL_LEDGER_STEP_BASE = 1_000_000;
