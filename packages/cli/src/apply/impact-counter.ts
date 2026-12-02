import type { MigrationOp } from "@bbtgnn/emdash-schema-kit-core";
import type { SchemaKitClient } from "../client.js";
import { createOpenApiContentPort } from "../content/openapi.js";
import type { ListContentClient, ListContentItem } from "../content/port.js";

export type DestructiveDeleteOp = Extract<MigrationOp, { op: "deleteField" | "deleteCollection" }>;

export type DestructiveImpact = {
	perLocale: Record<string, number>;
	total: number;
};

/** Defensive cap across all pages for one locale (plan §3.2). */
export const IMPACT_PAGE_ITEM_CAP = 10_000;

export type CountDestructiveImpactDeps = {
	content: ListContentClient;
};

export function isNonEmptyFieldValue(value: unknown): boolean {
	if (value === null || value === undefined || value === "") return false;
	if (typeof value === "number" || typeof value === "boolean") return true;
	if (Array.isArray(value)) return value.length > 0;
	if (typeof value === "object") return Object.keys(value as object).length > 0;
	return true;
}

function countNonEmptyField(items: ListContentItem[], fieldSlug: string): number {
	let count = 0;
	for (const item of items) {
		if (isNonEmptyFieldValue(item.data[fieldSlug])) {
			count += 1;
		}
	}
	return count;
}

async function countDeleteFieldLocale(
	content: ListContentClient,
	collection: string,
	fieldSlug: string,
	locale: string,
): Promise<number> {
	let cursor: string | undefined;
	let counted = 0;
	let seen = 0;

	for (;;) {
		const page = await content.listContent({
			collection,
			locale,
			status: "all",
			limit: 100,
			...(cursor !== undefined ? { cursor } : {}),
		});
		seen += page.items.length;
		if (seen > IMPACT_PAGE_ITEM_CAP) {
			throw new Error(
				`listContent exceeded ${IMPACT_PAGE_ITEM_CAP} items for ${collection} locale=${locale}`,
			);
		}
		counted += countNonEmptyField(page.items, fieldSlug);
		if (!page.nextCursor) break;
		cursor = page.nextCursor;
	}

	return counted;
}

async function countDeleteCollectionLocale(
	content: ListContentClient,
	collection: string,
	locale: string,
): Promise<number> {
	let cursor: string | undefined;
	let counted = 0;
	let seen = 0;

	for (;;) {
		const page = await content.listContent({
			collection,
			locale,
			status: "all",
			limit: 100,
			...(cursor !== undefined ? { cursor } : {}),
		});

		// Always page to completion. Response `total` is ignored as a short-circuit
		// (plan risk mitigation: treat total as consistency hint only).
		seen += page.items.length;
		if (seen > IMPACT_PAGE_ITEM_CAP) {
			throw new Error(
				`listContent exceeded ${IMPACT_PAGE_ITEM_CAP} items for ${collection} locale=${locale}`,
			);
		}
		counted += page.items.length;
		if (!page.nextCursor) break;
		cursor = page.nextCursor;
	}

	return counted;
}

/**
 * Count live non-empty values for a destructive delete across locales (P-03 check #2).
 */
export async function countDestructiveImpact(
	op: DestructiveDeleteOp,
	locales: string[],
	clientOrDeps: SchemaKitClient | CountDestructiveImpactDeps,
): Promise<DestructiveImpact> {
	const content: ListContentClient =
		"content" in clientOrDeps
			? clientOrDeps.content
			: createOpenApiContentPort(clientOrDeps as SchemaKitClient);

	const perLocale: Record<string, number> = {};
	let total = 0;

	for (const locale of locales) {
		const count =
			op.op === "deleteField"
				? await countDeleteFieldLocale(content, op.collectionSlug, op.fieldSlug, locale)
				: await countDeleteCollectionLocale(content, op.collectionSlug, locale);
		perLocale[locale] = count;
		total += count;
	}

	return { perLocale, total };
}
