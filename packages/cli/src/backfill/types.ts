import type { BackfillStep } from "@bbtgnn/emdash-schema-kit-core";
import type {
	CompareContentParams,
	CompareContentResult,
	ContentEntry,
	ContentPort,
	GetContentParams,
	ListContentPage,
	ListContentParams,
	ListTranslationsParams,
	ListTranslationsResult,
	PublishContentParams,
	UpdateContentParams,
} from "../content/port.js";
import type { BackfillCheckpointStore } from "./checkpoint.js";

export type {
	BackfillCheckpoint,
	BackfillCheckpointStore,
} from "./checkpoint.js";

export type BackfillRunnerMode = "http" | "batched";

export type BackfillRunnerOptions = {
	mode?: BackfillRunnerMode; // default "http"
	/** Max concurrent entry processors (batched only). Default 8. Min 1. */
	concurrency?: number;
	/** listContent page size. Default 100 (M7). Batched may use smaller for memory. */
	pageSize?: number;
	/**
	 * Persist progress after each completed page (batched).
	 * Required for interrupt-safe resume when mode === "batched".
	 */
	checkpoints?: BackfillCheckpointStore;
};

/**
 * Deep backfill module: locales × pages × entries × `_rev` × conflict retry × P-04 × refs.
 * Http and batched adapters share EntryProcessor; callers learn `runner.run(step, ctx)`.
 */
export type BackfillRunner = {
	readonly mode: BackfillRunnerMode;
	run(step: BackfillStep, ctx: BackfillCtx): Promise<BackfillReport>;
};

/**
 * Immutable per-entry result from EntryProcessor. Runners fold into BackfillReport / checkpoints.
 */
export type EntryOutcome = {
	visited: number;
	updated: number;
	published: number;
	skippedNoop: number;
	conflictsRetried: number;
	preservedDrafts: { collection: string; id: string; locale?: string }[];
	errors: { id: string; message: string }[];
};

export type ContentPatch = {
	data?: Record<string, unknown>;
	references?: Record<string, string[]>;
	/** OpenAPI ContentUpdateBody.migrateBlocks — set by kind:"migrateBlocks". */
	migrateBlocks?: boolean;
};

export type CustomMapEntryModule = {
	mapEntry: (
		entry: ContentEntry,
		step: BackfillStep,
	) => ContentPatch | null | Promise<ContentPatch | null>;
};

export type CustomRunModule = {
	run: (ctx: CustomBackfillContext) => Promise<void>;
};

export type CustomBackfillContext = {
	content: ContentPort;
	locales: string[];
	collection: string;
	step: BackfillStep;
	report: BackfillReport;
	/** Optional throttled lock-renewal heartbeat for long-running custom backfills. */
	renewLock?: () => Promise<void>;
};

export type BackfillCtx = {
	/** Injected locales (tests); production uses resolveLocales. */
	locales: string[];
	content: ContentPort;
	/** Resolve custom module for kind:"custom" / migrateBlocks mapEntry (relative to kit root). */
	loadCustomModule?: (modulePath: string) => Promise<CustomMapEntryModule | CustomRunModule>;
	/**
	 * Optional: active block-type version for migrateBlocks noop detection.
	 * Apply engine wires this from schema GET; unit tests may inject.
	 */
	resolveBlockTypeCurrentVersion?: (slug: string) => Promise<number | null>;
	/** Optional sleep for ENTRY_LOCKED backoff (injectable in tests). */
	sleep?: (ms: number) => Promise<void>;
	/**
	 * Optional throttled lock-renewal heartbeat (apply phase-runner wires `renewLock`).
	 * Runners invoke between pages/entries and abort promptly if renewal fails.
	 */
	renewLock?: () => Promise<void>;
	/** Max conflict retries (default 5). */
	maxRetries?: number;
	/** Mid-step checkpoint store (batched resume). */
	checkpointStore?: BackfillCheckpointStore;
	/** When set, checkpoint keys use this pair (apply-engine supplies). */
	checkpointKey?: { migrationId: string; stepIndex: number };
	/**
	 * When true and checkpointKey is set, EntryProcessor attaches stable Idempotency-Key
	 * values on update/publish (B3 stub; default off until OpenAPI documents support).
	 */
	idempotencyEnabled?: boolean;
	/** Override listContent page size (default 100). */
	pageSize?: number;
	/** Batched worker pool size (default 8). */
	concurrency?: number;
};

export type BackfillReport = {
	stepId: string;
	visited: number;
	updated: number;
	published: number;
	skippedNoop: number;
	preservedDrafts: { collection: string; id: string; locale?: string }[];
	conflictsRetried: number;
	errors: { id: string; message: string }[];
};

export type {
	BackfillStep,
	CompareContentParams,
	CompareContentResult,
	ContentEntry,
	ContentPort,
	GetContentParams,
	ListContentPage,
	ListContentParams,
	ListTranslationsParams,
	ListTranslationsResult,
	PublishContentParams,
	UpdateContentParams,
};
