import type { BackfillStep } from "@bbtgnn/emdash-schema-kit-core";
import type { CompareContentParams, CompareContentResult } from "../content/compare-content.js";
import type { ContentEntry, GetContentParams } from "../content/get-content.js";
import type { ListContentPage, ListContentParams } from "../content/list-content.js";
import type { PublishContentParams } from "../content/publish-content.js";
import type { ListTranslationsParams, ListTranslationsResult } from "../content/translations.js";
import type { UpdateContentParams } from "../content/update-content.js";
import type { BackfillCheckpointStore } from "./checkpoint.js";

export type {
	BackfillCheckpoint,
	BackfillCheckpointStore,
} from "./checkpoint.js";

export type BackfillExecutorMode = "http" | "batched";

export type BackfillExecutorOptions = {
	mode?: BackfillExecutorMode; // default "http"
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

export type BackfillExecutor = {
	readonly mode: BackfillExecutorMode;
	run(step: BackfillStep, ctx: BackfillCtx): Promise<BackfillReport>;
};

export type ContentPatch = {
	data?: Record<string, unknown>;
	references?: Record<string, string[]>;
	/** OpenAPI ContentUpdateBody.migrateBlocks — set by kind:"migrateBlocks". */
	migrateBlocks?: boolean;
};

export type BackfillContentClient = {
	listContent: (params: ListContentParams) => Promise<ListContentPage>;
	getContent: (params: GetContentParams) => Promise<ContentEntry>;
	updateContent: (params: UpdateContentParams) => Promise<ContentEntry>;
	publishContent: (params: PublishContentParams) => Promise<ContentEntry>;
	compareContent: (params: CompareContentParams) => Promise<CompareContentResult>;
	listTranslations: (params: ListTranslationsParams) => Promise<ListTranslationsResult>;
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
	content: BackfillContentClient;
	locales: string[];
	collection: string;
	step: BackfillStep;
	report: BackfillReport;
};

export type BackfillCtx = {
	/** Injected locales (tests); production uses resolveLocales. */
	locales: string[];
	content: BackfillContentClient;
	/** Resolve custom module for kind:"custom" / migrateBlocks mapEntry (relative to kit root). */
	loadCustomModule?: (modulePath: string) => Promise<CustomMapEntryModule | CustomRunModule>;
	/**
	 * Optional: active block-type version for migrateBlocks noop detection.
	 * Apply engine wires this from schema GET; unit tests may inject.
	 */
	resolveBlockTypeCurrentVersion?: (slug: string) => Promise<number | null>;
	/** Optional sleep for ENTRY_LOCKED backoff (injectable in tests). */
	sleep?: (ms: number) => Promise<void>;
	/** Max conflict retries (default 5). */
	maxRetries?: number;
	/** Injected executor; when set, runBackfillStep delegates to it. */
	executor?: BackfillExecutor;
	/** Mid-step checkpoint store (batched resume). */
	checkpointStore?: BackfillCheckpointStore;
	/** When set, checkpoint keys use this pair (apply-engine supplies). */
	checkpointKey?: { migrationId: string; stepIndex: number };
	/**
	 * When true and checkpointKey is set, processEntry attaches stable Idempotency-Key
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

export type { BackfillStep, ContentEntry };
