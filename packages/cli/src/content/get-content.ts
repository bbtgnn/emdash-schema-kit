import type { SchemaKitClient } from "../client.js";
import { ContentHttpError, extractApiErrorMessage } from "./http-error.js";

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

export type GetContentParams = {
	collection: string;
	id: string;
	locale?: string;
};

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

	const envelope = result.data as unknown as {
		data?: {
			item?: Record<string, unknown>;
			_rev?: string;
		};
		item?: Record<string, unknown>;
		_rev?: string;
	};
	const payload = envelope.data ?? envelope;
	const item = (payload.item ?? {}) as Record<string, unknown>;
	const rev =
		typeof payload._rev === "string"
			? payload._rev
			: typeof item._rev === "string"
				? item._rev
				: "";

	const referencesRaw = item.references;
	let references: ContentEntry["references"];
	if (referencesRaw && typeof referencesRaw === "object" && !Array.isArray(referencesRaw)) {
		references = {};
		for (const [key, value] of Object.entries(referencesRaw as Record<string, unknown>)) {
			if (value && typeof value === "object" && "children" in value) {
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
		}
	}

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
		id: typeof item.id === "string" ? item.id : params.id,
		status: typeof item.status === "string" ? item.status : "draft",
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

export type GetContentClient = {
	getContent: (params: GetContentParams) => Promise<ContentEntry>;
};

export function createGetContentClient(client: SchemaKitClient): GetContentClient {
	return {
		getContent: (params) => getContent(client, params),
	};
}
