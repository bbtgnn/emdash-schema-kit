/**
 * Content REST seam: one port for create/list/get/update/publish/compare/translations.
 * Callers learn {@link ContentPort}; OpenAPI and in-memory adapters sit behind it.
 */

export type ContentEntry = {
	id: string;
	slug?: string | null;
	status: string;
	data: Record<string, unknown>;
	_rev: string;
	locale?: string | null;
	translationGroup?: string | null;
	references?: Record<string, { children: Array<{ id: string }>; nextCursor?: string }>;
	draftRevisionId?: string | null;
	liveRevisionId?: string | null;
};

export type ListContentItem = {
	id: string;
	data: Record<string, unknown>;
	locale?: string | null;
};

export type ListContentPage = {
	items: ListContentItem[];
	nextCursor?: string;
	total?: number;
};

export type ListContentParams = {
	collection: string;
	locale?: string;
	status?:
		| "draft"
		| "published"
		| "scheduled"
		| "archived"
		| "pending"
		| "private"
		| "future"
		| "all";
	limit?: number;
	cursor?: string;
};

export type CreateContentParams = {
	collection: string;
	data: Record<string, unknown>;
	/** EmDash create accepts draft only on this route. */
	status?: "draft";
	locale?: string;
	translationOf?: string;
	slug?: string;
};

export type GetContentParams = {
	collection: string;
	id: string;
	locale?: string;
};

export type UpdateContentParams = {
	collection: string;
	id: string;
	_rev: string;
	data?: Record<string, unknown>;
	references?: Record<string, string[]>;
	locale?: string;
	overrideLock?: boolean;
	/** OpenAPI ContentUpdateBody — remaps stored blocks to the active schema version. */
	migrateBlocks?: boolean;
	/**
	 * When set, attach `Idempotency-Key` on the PUT (call sites gate via resolveIdempotencyEnabled).
	 * Unsupported on content routes in EmDash 1.6.0 — flag-gated stub only (B3).
	 */
	idempotencyKey?: string;
};

export type PublishContentParams = {
	collection: string;
	id: string;
	_rev: string;
	overrideLock?: boolean;
	publishedAt?: string;
	/**
	 * When set, attach `Idempotency-Key` on the POST (call sites gate via resolveIdempotencyEnabled).
	 * Unsupported on content routes in EmDash 1.6.0 — flag-gated stub only (B3).
	 */
	idempotencyKey?: string;
};

export type CompareContentResult = {
	hasChanges: boolean;
	live: Record<string, unknown> | null;
	draft: Record<string, unknown> | null;
	/** Pending editor draft over live content (P-04). */
	draftPending: boolean;
};

export type CompareContentParams = {
	collection: string;
	id: string;
};

export type TranslationSummary = {
	id: string;
	locale: string | null;
	slug: string | null;
	status: string;
	updatedAt?: string;
};

export type ListTranslationsResult = {
	translationGroup: string;
	translations: TranslationSummary[];
};

export type ListTranslationsParams = {
	collection: string;
	id: string;
};

/**
 * Deep content module interface: all EmDash content REST verbs behind one seam.
 * Invariants: update/publish require `_rev` (P-05); adapters throw {@link ContentHttpError}
 * (or Error for list) on transport/API failure.
 */
export type ContentPort = {
	createContent: (params: CreateContentParams) => Promise<ContentEntry>;
	listContent: (params: ListContentParams) => Promise<ListContentPage>;
	getContent: (params: GetContentParams) => Promise<ContentEntry>;
	updateContent: (params: UpdateContentParams) => Promise<ContentEntry>;
	publishContent: (params: PublishContentParams) => Promise<ContentEntry>;
	compareContent: (params: CompareContentParams) => Promise<CompareContentResult>;
	listTranslations: (params: ListTranslationsParams) => Promise<ListTranslationsResult>;
};

/** Structural subset for call sites that only page content (plan / impact / preconditions). */
export type ListContentClient = Pick<ContentPort, "listContent">;
