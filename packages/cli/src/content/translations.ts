import type { SchemaKitClient } from "../client.js";
import { ContentHttpError, extractApiErrorMessage } from "./http-error.js";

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

	const envelope = result.data as unknown as {
		data?: {
			translationGroup?: string;
			translation_group?: string;
			translations?: Array<Record<string, unknown>>;
		};
		translationGroup?: string;
		translation_group?: string;
		translations?: Array<Record<string, unknown>>;
	};
	const payload = envelope.data ?? envelope;
	const translationGroup =
		(typeof payload.translationGroup === "string" ? payload.translationGroup : undefined) ??
		(typeof payload.translation_group === "string" ? payload.translation_group : undefined) ??
		"";
	const raw = Array.isArray(payload.translations) ? payload.translations : [];

	return {
		translationGroup,
		translations: raw.map((t) => ({
			id: typeof t.id === "string" ? t.id : "",
			locale: (t.locale as string | null | undefined) ?? null,
			slug: (t.slug as string | null | undefined) ?? null,
			status: typeof t.status === "string" ? t.status : "draft",
			...(typeof t.updatedAt === "string" ? { updatedAt: t.updatedAt } : {}),
		})),
	};
}

export type ListTranslationsClient = {
	listTranslations: (params: ListTranslationsParams) => Promise<ListTranslationsResult>;
};

export function createListTranslationsClient(client: SchemaKitClient): ListTranslationsClient {
	return {
		listTranslations: (params) => listTranslations(client, params),
	};
}
