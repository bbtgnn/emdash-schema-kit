import type { BackfillStep } from "@emdash-schema-kit/core";
import type { CompareContentParams, CompareContentResult } from "../content/compare-content.js";
import type { ContentEntry, GetContentParams } from "../content/get-content.js";
import type { ListContentPage, ListContentParams } from "../content/list-content.js";
import type { PublishContentParams } from "../content/publish-content.js";
import type { ListTranslationsParams, ListTranslationsResult } from "../content/translations.js";
import type { UpdateContentParams } from "../content/update-content.js";

export type ContentPatch = {
	data?: Record<string, unknown>;
	references?: Record<string, string[]>;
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
	/** Resolve custom module for kind:"custom" (relative to kit root in production). */
	loadCustomModule?: (modulePath: string) => Promise<CustomMapEntryModule | CustomRunModule>;
	/** Optional sleep for ENTRY_LOCKED backoff (injectable in tests). */
	sleep?: (ms: number) => Promise<void>;
	/** Max conflict retries (default 5). */
	maxRetries?: number;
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
