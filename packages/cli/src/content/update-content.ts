import type { SchemaKitClient } from "../client.js";
import type { ContentEntry } from "./get-content.js";
import { ContentHttpError, extractApiErrorMessage } from "./http-error.js";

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

	// Re-parse via getContent shape from response envelope
	const envelope = result.data as unknown as {
		data?: { item?: Record<string, unknown>; _rev?: string };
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
				: params._rev;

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
	};
}

export type UpdateContentClient = {
	updateContent: (params: UpdateContentParams) => Promise<ContentEntry>;
};

export function createUpdateContentClient(client: SchemaKitClient): UpdateContentClient {
	return {
		updateContent: (params) => updateContent(client, params),
	};
}
