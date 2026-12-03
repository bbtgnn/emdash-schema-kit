import type { MigrationOp } from "@bbtgnn/emdash-schema-kit-core";
import { isNonEmptyFieldValue } from "../content/field-value.js";
import type { ListContentClient, ListContentItem } from "../content/port.js";

export type DestructiveDeleteOp = Extract<
	MigrationOp,
	{ op: "deleteField" | "deleteCollection" | "deleteMenu" }
>;

export function isDestructiveDeleteOp(op: MigrationOp): op is DestructiveDeleteOp {
	return op.op === "deleteField" || op.op === "deleteCollection" || op.op === "deleteMenu";
}

/** Display / bind key for a destructive delete (collection.field, slug, or menu name). */
export function destructiveOpTargetKey(op: DestructiveDeleteOp): string {
	if (op.op === "deleteField") return `${op.collectionSlug}.${op.fieldSlug}`;
	if (op.op === "deleteMenu") return op.menuName;
	return op.collectionSlug;
}

export type DestructiveImpact = {
	perLocale: Record<string, number>;
	total: number;
};

/** Defensive cap across all pages for one locale (plan §3.2). */
export const IMPACT_PAGE_ITEM_CAP = 10_000;

export type CountDestructiveImpactDeps = {
	content: ListContentClient;
};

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
 * Callers supply content at the edge — impact-counter does not build ContentPort adapters.
 */
export async function countDestructiveImpact(
	op: DestructiveDeleteOp,
	locales: string[],
	deps: CountDestructiveImpactDeps,
): Promise<DestructiveImpact> {
	// Menu delete is structure-only (widgets reference menu name, not item ids).
	if (op.op === "deleteMenu") {
		const perLocale: Record<string, number> = {};
		for (const locale of locales) perLocale[locale] = 0;
		return { perLocale, total: 0 };
	}

	const { content } = deps;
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
