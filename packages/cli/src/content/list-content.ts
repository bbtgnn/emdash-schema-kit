import type { SchemaKitClient } from "../client.js";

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

	const envelope = result.data as unknown as {
		data?: {
			items?: Array<{ id?: string; data?: Record<string, unknown>; locale?: string | null }>;
			nextCursor?: string;
			total?: number;
		};
		items?: Array<{ id?: string; data?: Record<string, unknown>; locale?: string | null }>;
		nextCursor?: string;
		total?: number;
	};
	const payload = envelope.data ?? envelope;
	const rawItems = Array.isArray(payload.items) ? payload.items : [];

	return {
		items: rawItems.map((item) => ({
			id: typeof item.id === "string" ? item.id : "",
			data: item.data && typeof item.data === "object" ? item.data : {},
			locale: item.locale ?? null,
		})),
		...(typeof payload.nextCursor === "string" ? { nextCursor: payload.nextCursor } : {}),
		...(typeof payload.total === "number" ? { total: payload.total } : {}),
	};
}

export type ListContentClient = {
	listContent: (params: ListContentParams) => Promise<ListContentPage>;
};

export function createListContentClient(client: SchemaKitClient): ListContentClient {
	return {
		listContent: (params) => listContent(client, params),
	};
}
