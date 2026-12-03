import type { DiffChange } from "./types.js";

const KIND_ORDER: Record<DiffChange["kind"], number> = {
	collectionCreated: 10,
	collectionDeleted: 11,
	collectionUpdated: 12,
	collectionsReordered: 13,
	fieldCreated: 20,
	fieldDeleted: 21,
	fieldUpdated: 22,
	fieldsReordered: 23,
	blockTypeCreated: 30,
	blockTypeDeleted: 31,
	blockTypeUpdated: 32,
	relationCreated: 40,
	relationDeleted: 41,
	relationUpdated: 42,
	menuCreated: 50,
	menuDeleted: 51,
	menuUpdated: 52,
	menuItemsChanged: 53,
};

function formatValue(value: unknown): string {
	if (typeof value === "string") return JSON.stringify(value);
	if (typeof value === "boolean" || typeof value === "number") return String(value);
	if (value === null) return "null";
	if (value === undefined) return "undefined";
	return JSON.stringify(value);
}

function changeSortKey(change: DiffChange): string {
	const kindRank = String(KIND_ORDER[change.kind]).padStart(2, "0");
	switch (change.kind) {
		case "collectionCreated":
			return `${kindRank}\0${change.collection.slug}`;
		case "collectionDeleted":
		case "collectionUpdated":
			return `${kindRank}\0${change.collectionSlug}`;
		case "collectionsReordered":
			return `${kindRank}\0`;
		case "fieldCreated":
			return `${kindRank}\0${change.collectionSlug}\0${change.field.slug}`;
		case "fieldDeleted":
		case "fieldUpdated":
			return `${kindRank}\0${change.collectionSlug}\0${change.fieldSlug}`;
		case "fieldsReordered":
			return `${kindRank}\0${change.collectionSlug}`;
		case "blockTypeCreated":
			return `${kindRank}\0${change.blockType.slug}`;
		case "blockTypeDeleted":
		case "blockTypeUpdated":
			return `${kindRank}\0${change.blockTypeSlug}`;
		case "relationCreated":
			return `${kindRank}\0${change.relation.slug}`;
		case "relationDeleted":
		case "relationUpdated":
			return `${kindRank}\0${change.relationSlug}`;
		case "menuCreated":
			return `${kindRank}\0${change.menu.name}`;
		case "menuDeleted":
		case "menuUpdated":
		case "menuItemsChanged":
			return `${kindRank}\0${change.menuName}`;
	}
}

function formatChangedKeys(
	prefix: string,
	before: Record<string, unknown>,
	after: Record<string, unknown>,
	changedKeys: string[],
): string[] {
	const keys = [...changedKeys].sort((a, b) => a.localeCompare(b));
	return keys.map(
		(key) => `${prefix}: ${key} ${formatValue(before[key])} → ${formatValue(after[key])}`,
	);
}

function formatOne(change: DiffChange): string[] {
	switch (change.kind) {
		case "collectionCreated":
			return [`collection added: ${change.collection.slug}`];
		case "collectionDeleted":
			return [`collection removed: ${change.collectionSlug}`];
		case "collectionUpdated":
			return formatChangedKeys(
				`collection ${change.collectionSlug}`,
				change.before as unknown as Record<string, unknown>,
				change.after as unknown as Record<string, unknown>,
				change.changedKeys,
			);
		case "collectionsReordered":
			return ["collections reordered"];
		case "fieldCreated":
			return [`field added: ${change.collectionSlug}.${change.field.slug}`];
		case "fieldDeleted":
			return [`field removed: ${change.collectionSlug}.${change.fieldSlug}`];
		case "fieldUpdated":
			return formatChangedKeys(
				`field ${change.collectionSlug}.${change.fieldSlug}`,
				change.before as unknown as Record<string, unknown>,
				change.after as unknown as Record<string, unknown>,
				change.changedKeys,
			);
		case "fieldsReordered":
			return [`fields reordered: ${change.collectionSlug}`];
		case "blockTypeCreated":
			return [`block type added: ${change.blockType.slug}`];
		case "blockTypeDeleted":
			return [`block type removed: ${change.blockTypeSlug}`];
		case "blockTypeUpdated":
			return formatChangedKeys(
				`block type ${change.blockTypeSlug}`,
				change.before as unknown as Record<string, unknown>,
				change.after as unknown as Record<string, unknown>,
				change.changedKeys,
			);
		case "relationCreated":
			return [`relation added: ${change.relation.slug}`];
		case "relationDeleted":
			return [`relation removed: ${change.relationSlug}`];
		case "relationUpdated":
			return formatChangedKeys(
				`relation ${change.relationSlug}`,
				change.before as unknown as Record<string, unknown>,
				change.after as unknown as Record<string, unknown>,
				change.changedKeys,
			);
		case "menuCreated":
			return [`menu added: ${change.menu.name}`];
		case "menuDeleted":
			return [`menu removed: ${change.menuName}`];
		case "menuUpdated":
			return formatChangedKeys(
				`menu ${change.menuName}`,
				change.before as unknown as Record<string, unknown>,
				change.after as unknown as Record<string, unknown>,
				change.changedKeys,
			);
		case "menuItemsChanged":
			return [`menu items changed: ${change.menuName}`];
	}
}

/**
 * Human-readable drift lines for P-01. Stable-sorted by kind then path.
 */
export function formatDriftDiff(changes: DiffChange[]): string[] {
	const sorted = [...changes].sort((a, b) => changeSortKey(a).localeCompare(changeSortKey(b)));
	return sorted.flatMap(formatOne);
}

/**
 * Cap drift lines for PR / plan markdown (append “…N more” when truncated).
 */
export function truncateDriftLines(lines: string[], maxLines = 50): string[] {
	if (lines.length <= maxLines) return lines;
	const kept = lines.slice(0, maxLines);
	const remaining = lines.length - maxLines;
	return [...kept, `…${remaining} more`];
}

/** Relation kinds are not compared on live vs snapshot (D-04). */
export function isRelationDiffChange(change: DiffChange): boolean {
	return (
		change.kind === "relationCreated" ||
		change.kind === "relationDeleted" ||
		change.kind === "relationUpdated"
	);
}

export function filterRelationDiffChanges(changes: DiffChange[]): DiffChange[] {
	return changes.filter((c) => !isRelationDiffChange(c));
}
