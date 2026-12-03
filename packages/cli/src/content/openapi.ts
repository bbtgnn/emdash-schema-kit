import type { SchemaKitClient } from "../client.js";
import { ContentHttpError, extractApiErrorMessage } from "./http-error.js";
import type {
	CompareContentParams,
	CompareContentResult,
	ContentEntry,
	ContentPort,
	CreateContentParams,
	GetContentParams,
	ListContentPage,
	ListContentParams,
	ListTranslationsParams,
	ListTranslationsResult,
	PublishContentParams,
	UpdateContentParams,
} from "./port.js";

type Envelope = {
	data?: Record<string, unknown>;
	[key: string]: unknown;
};

function unwrapPayload(data: unknown): Record<string, unknown> {
	const envelope = data as Envelope;
	const inner = envelope.data;
	if (inner && typeof inner === "object" && !Array.isArray(inner)) {
		return inner as Record<string, unknown>;
	}
	return envelope as Record<string, unknown>;
}

function parseReferences(referencesRaw: unknown): ContentEntry["references"] | undefined {
	if (!referencesRaw || typeof referencesRaw !== "object" || Array.isArray(referencesRaw)) {
		return undefined;
	}
	const references: NonNullable<ContentEntry["references"]> = {};
	for (const [key, value] of Object.entries(referencesRaw as Record<string, unknown>)) {
		if (!value || typeof value !== "object" || !("children" in value)) continue;
		const childrenRaw = (value as { children?: unknown }).children;
		const children = Array.isArray(childrenRaw)
			? childrenRaw
					.filter(
						(c): c is { id: string } =>
							!!c && typeof c === "object" && typeof (c as { id: unknown }).id === "string",
					)
					.map((c) => ({ id: c.id }))
			: [];
		const nextCursorValue = (value as { nextCursor?: unknown }).nextCursor;
		const nextCursor = typeof nextCursorValue === "string" ? nextCursorValue : undefined;
		references[key] = nextCursor !== undefined ? { children, nextCursor } : { children };
	}
	return references;
}

function parseContentEntry(
	data: unknown,
	fallback: { id: string; _rev?: string; status?: string },
): ContentEntry {
	const payload = unwrapPayload(data);
	const item = (payload.item && typeof payload.item === "object" ? payload.item : {}) as Record<
		string,
		unknown
	>;
	const rev =
		typeof payload._rev === "string"
			? payload._rev
			: typeof item._rev === "string"
				? item._rev
				: (fallback._rev ?? "");

	const references = parseReferences(item.references);
	const slug =
		typeof item.slug === "string" || item.slug === null ? (item.slug as string | null) : undefined;
	const draftRevisionId =
		typeof item.draftRevisionId === "string" || item.draftRevisionId === null
			? (item.draftRevisionId as string | null)
			: undefined;
	const liveRevisionId =
		typeof item.liveRevisionId === "string" || item.liveRevisionId === null
			? (item.liveRevisionId as string | null)
			: undefined;

	return {
		id: typeof item.id === "string" ? item.id : fallback.id,
		status: typeof item.status === "string" ? item.status : (fallback.status ?? "draft"),
		data: item.data && typeof item.data === "object" ? (item.data as Record<string, unknown>) : {},
		_rev: rev,
		locale: (item.locale as string | null | undefined) ?? null,
		translationGroup:
			(typeof item.translationGroup === "string" ? item.translationGroup : undefined) ??
			(typeof item.translation_group === "string" ? item.translation_group : undefined) ??
			null,
		...(slug !== undefined ? { slug } : {}),
		...(references ? { references } : {}),
		...(draftRevisionId !== undefined ? { draftRevisionId } : {}),
		...(liveRevisionId !== undefined ? { liveRevisionId } : {}),
	};
}

/**
 * Thin OpenAPI `createContent` helper (POST `/_emdash/api/content/{collection}`).
 * Draft-oriented create matching EmDash ContentCreateBody.
 */
export async function createContent(
	client: SchemaKitClient,
	params: CreateContentParams,
): Promise<ContentEntry> {
	const result = await client.POST("/_emdash/api/content/{collection}", {
		params: {
			path: { collection: params.collection },
		},
		body: {
			status: params.status ?? "draft",
			data: params.data,
			...(params.locale !== undefined ? { locale: params.locale } : {}),
			...(params.translationOf !== undefined ? { translationOf: params.translationOf } : {}),
			...(params.slug !== undefined ? { slug: params.slug } : {}),
		},
	});

	const status = result.response?.status ?? 0;
	if (result.error || !result.data) {
		const { message, code } = extractApiErrorMessage(
			result.error,
			`createContent failed (HTTP ${status || "unknown"})`,
		);
		throw new ContentHttpError(message, status || 500, code);
	}

	return parseContentEntry(result.data, { id: "", status: "draft" });
}

/**
 * Thin OpenAPI `listContent` helper (GET `/_emdash/api/content/{collection}`).
 */
export async function listContent(
	client: SchemaKitClient,
	params: ListContentParams,
): Promise<ListContentPage> {
	const result = await client.GET("/_emdash/api/content/{collection}", {
		params: {
			path: { collection: params.collection },
			query: {
				status: params.status ?? "all",
				limit: params.limit ?? 100,
				...(params.locale !== undefined ? { locale: params.locale } : {}),
				...(params.cursor !== undefined ? { cursor: params.cursor } : {}),
			},
		},
	});

	if (result.error || !result.data) {
		const status = result.response?.status;
		const message =
			result.error && typeof result.error === "object" && "message" in result.error
				? String((result.error as { message: unknown }).message)
				: `listContent failed (HTTP ${status ?? "unknown"})`;
		throw new Error(message);
	}

	const payload = unwrapPayload(result.data);
	const rawItems = Array.isArray(payload.items) ? payload.items : [];

	return {
		items: rawItems.map((item) => {
			const row = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
			return {
				id: typeof row.id === "string" ? row.id : "",
				data: row.data && typeof row.data === "object" ? (row.data as Record<string, unknown>) : {},
				locale: (row.locale as string | null | undefined) ?? null,
			};
		}),
		...(typeof payload.nextCursor === "string" ? { nextCursor: payload.nextCursor } : {}),
		...(typeof payload.total === "number" ? { total: payload.total } : {}),
	};
}

/**
 * Thin OpenAPI `getContent` helper (GET `/_emdash/api/content/{collection}/{id}`).
 */
export async function getContent(
	client: SchemaKitClient,
	params: GetContentParams,
): Promise<ContentEntry> {
	const result = await client.GET("/_emdash/api/content/{collection}/{id}", {
		params: {
			path: { collection: params.collection, id: params.id },
			query: {
				...(params.locale !== undefined ? { locale: params.locale } : {}),
			},
		},
	});

	const status = result.response?.status ?? 0;
	if (result.error || !result.data) {
		const { message, code } = extractApiErrorMessage(
			result.error,
			`getContent failed (HTTP ${status || "unknown"})`,
		);
		throw new ContentHttpError(message, status || 500, code);
	}

	return parseContentEntry(result.data, { id: params.id });
}

/**
 * Thin OpenAPI `updateContent` helper (PUT `/_emdash/api/content/{collection}/{id}`).
 * Always requires `_rev` (P-05).
 */
export async function updateContent(
	client: SchemaKitClient,
	params: UpdateContentParams,
): Promise<ContentEntry> {
	if (!params._rev) {
		throw new ContentHttpError("updateContent requires _rev", 400);
	}

	const result = await client.PUT("/_emdash/api/content/{collection}/{id}", {
		params: {
			path: { collection: params.collection, id: params.id },
			query: {
				...(params.locale !== undefined ? { locale: params.locale } : {}),
			},
		},
		body: {
			_rev: params._rev,
			...(params.data !== undefined ? { data: params.data } : {}),
			...(params.references !== undefined ? { references: params.references } : {}),
			...(params.overrideLock !== undefined ? { overrideLock: params.overrideLock } : {}),
			...(params.migrateBlocks !== undefined ? { migrateBlocks: params.migrateBlocks } : {}),
		},
		...(params.idempotencyKey !== undefined
			? { headers: { "Idempotency-Key": params.idempotencyKey } }
			: {}),
	});

	const status = result.response?.status ?? 0;
	if (result.error || !result.data) {
		const { message, code } = extractApiErrorMessage(
			result.error,
			`updateContent failed (HTTP ${status || "unknown"})`,
		);
		throw new ContentHttpError(message, status || 500, code);
	}

	return parseContentEntry(result.data, { id: params.id, _rev: params._rev });
}

/**
 * Thin OpenAPI `publishContent` helper (POST `/_emdash/api/content/{collection}/{id}/publish`).
 * Always requires `_rev` (P-05).
 */
export async function publishContent(
	client: SchemaKitClient,
	params: PublishContentParams,
): Promise<ContentEntry> {
	if (!params._rev) {
		throw new ContentHttpError("publishContent requires _rev", 400);
	}

	const result = await client.POST("/_emdash/api/content/{collection}/{id}/publish", {
		params: {
			path: { collection: params.collection, id: params.id },
		},
		body: {
			_rev: params._rev,
			...(params.overrideLock !== undefined ? { overrideLock: params.overrideLock } : {}),
			...(params.publishedAt !== undefined ? { publishedAt: params.publishedAt } : {}),
		},
		...(params.idempotencyKey !== undefined
			? { headers: { "Idempotency-Key": params.idempotencyKey } }
			: {}),
	});

	const status = result.response?.status ?? 0;
	if (result.error || !result.data) {
		const { message, code } = extractApiErrorMessage(
			result.error,
			`publishContent failed (HTTP ${status || "unknown"})`,
		);
		throw new ContentHttpError(message, status || 500, code);
	}

	return parseContentEntry(result.data, {
		id: params.id,
		_rev: params._rev,
		status: "published",
	});
}

/**
 * Thin OpenAPI `compareContent` helper (GET `/_emdash/api/content/{collection}/{id}/compare`).
 * Detects pending drafts for P-04 publish policy.
 */
export async function compareContent(
	client: SchemaKitClient,
	params: CompareContentParams,
): Promise<CompareContentResult> {
	const result = await client.GET("/_emdash/api/content/{collection}/{id}/compare", {
		params: {
			path: { collection: params.collection, id: params.id },
		},
	});

	const status = result.response?.status ?? 0;
	if (result.error || !result.data) {
		const { message, code } = extractApiErrorMessage(
			result.error,
			`compareContent failed (HTTP ${status || "unknown"})`,
		);
		throw new ContentHttpError(message, status || 500, code);
	}

	const payload = unwrapPayload(result.data);
	const live = (payload.live as Record<string, unknown> | null | undefined) ?? null;
	const draft = (payload.draft as Record<string, unknown> | null | undefined) ?? null;
	const hasChanges = Boolean(payload.hasChanges);
	// Prefer explicit hasChanges when the API provides it; else live+draft sides.
	const draftPending =
		typeof payload.hasChanges === "boolean"
			? payload.hasChanges === true
			: live !== null && draft !== null;

	return { hasChanges, live, draft, draftPending };
}

/**
 * Thin OpenAPI translations helper (GET `/_emdash/api/content/{collection}/{id}/translations`).
 */
export async function listTranslations(
	client: SchemaKitClient,
	params: ListTranslationsParams,
): Promise<ListTranslationsResult> {
	const result = await client.GET("/_emdash/api/content/{collection}/{id}/translations", {
		params: {
			path: { collection: params.collection, id: params.id },
		},
	});

	const status = result.response?.status ?? 0;
	if (result.error || !result.data) {
		const { message, code } = extractApiErrorMessage(
			result.error,
			`listTranslations failed (HTTP ${status || "unknown"})`,
		);
		throw new ContentHttpError(message, status || 500, code);
	}

	const payload = unwrapPayload(result.data);
	const translationGroup =
		(typeof payload.translationGroup === "string" ? payload.translationGroup : undefined) ??
		(typeof payload.translation_group === "string" ? payload.translation_group : undefined) ??
		"";
	const raw = Array.isArray(payload.translations) ? payload.translations : [];

	return {
		translationGroup,
		translations: raw.map((t) => {
			const row = (t && typeof t === "object" ? t : {}) as Record<string, unknown>;
			return {
				id: typeof row.id === "string" ? row.id : "",
				locale: (row.locale as string | null | undefined) ?? null,
				slug: (row.slug as string | null | undefined) ?? null,
				status: typeof row.status === "string" ? row.status : "draft",
				...(typeof row.updatedAt === "string" ? { updatedAt: row.updatedAt } : {}),
			};
		}),
	};
}

/**
 * Production ContentPort adapter over the typed OpenAPI client.
 * Owns envelope unwrap + ContentEntry shaping for every verb.
 */
export function createOpenApiContentPort(client: SchemaKitClient): ContentPort {
	return {
		createContent: (params) => createContent(client, params),
		listContent: (params) => listContent(client, params),
		getContent: (params) => getContent(client, params),
		updateContent: (params) => updateContent(client, params),
		publishContent: (params) => publishContent(client, params),
		compareContent: (params) => compareContent(client, params),
		listTranslations: (params) => listTranslations(client, params),
	};
}
