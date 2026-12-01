import type { SchemaKitClient } from "../client.js";
import type { ContentEntry } from "./get-content.js";
import { ContentHttpError, extractApiErrorMessage } from "./http-error.js";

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
		status: typeof item.status === "string" ? item.status : "published",
		data: item.data && typeof item.data === "object" ? (item.data as Record<string, unknown>) : {},
		_rev: rev,
		locale: (item.locale as string | null | undefined) ?? null,
		translationGroup:
			(typeof item.translationGroup === "string" ? item.translationGroup : undefined) ??
			(typeof item.translation_group === "string" ? item.translation_group : undefined) ??
			null,
	};
}

export type PublishContentClient = {
	publishContent: (params: PublishContentParams) => Promise<ContentEntry>;
};

export function createPublishContentClient(client: SchemaKitClient): PublishContentClient {
	return {
		publishContent: (params) => publishContent(client, params),
	};
}
