import type { SchemaKitClient } from "../client.js";
import { ContentHttpError, extractApiErrorMessage } from "./http-error.js";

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

	const envelope = result.data as unknown as {
		data?: {
			hasChanges?: boolean;
			live?: Record<string, unknown> | null;
			draft?: Record<string, unknown> | null;
		};
		hasChanges?: boolean;
		live?: Record<string, unknown> | null;
		draft?: Record<string, unknown> | null;
	};
	const payload = envelope.data ?? envelope;
	const live = payload.live ?? null;
	const draft = payload.draft ?? null;
	const hasChanges = Boolean(payload.hasChanges);
	// Prefer explicit hasChanges when the API provides it; else live+draft sides.
	const draftPending =
		typeof payload.hasChanges === "boolean"
			? payload.hasChanges === true
			: live !== null && draft !== null;

	return { hasChanges, live, draft, draftPending };
}

export type CompareContentClient = {
	compareContent: (params: CompareContentParams) => Promise<CompareContentResult>;
};

export function createCompareContentClient(client: SchemaKitClient): CompareContentClient {
	return {
		compareContent: (params) => compareContent(client, params),
	};
}
