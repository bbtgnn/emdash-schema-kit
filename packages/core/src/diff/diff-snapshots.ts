import { schemasEqual } from "../compare/schemas-equal.js";
import type { NormalizedSchema, SnapshotDocument } from "../dsl/types.js";
import type { DiffChange, DiffResult } from "./types.js";

function snapshotBody(snapshot: SnapshotDocument): NormalizedSchema {
	const { format: _f, formatVersion: _v, checksum: _c, ...body } = snapshot;
	return body;
}

function collectionScalarKeys(): Set<string> {
	return new Set([
		"label",
		"labelSingular",
		"description",
		"icon",
		"supports",
		"routable",
		"urlPattern",
		"hidden",
		"group",
		"titleField",
		"dateField",
		"commentsEnabled",
		"editLocking",
		"admin",
	]);
}

function shallowChangedKeys<T extends Record<string, unknown>>(
	before: T,
	after: T,
	keys: Iterable<string>,
): string[] {
	const changed: string[] = [];
	for (const key of keys) {
		const b = before[key];
		const a = after[key];
		if (JSON.stringify(b) !== JSON.stringify(a)) {
			changed.push(key);
		}
	}
	return changed;
}

function fieldContentKeys(): string[] {
	return [
		"label",
		"type",
		"required",
		"unique",
		"searchable",
		"indexed",
		"translatable",
		"defaultValue",
		"validation",
		"options",
		"widget",
		"sortOrder",
	];
}

function fieldsOrderEqual(
	a: { slug: string; sortOrder: number }[],
	b: { slug: string; sortOrder: number }[],
): boolean {
	if (a.length !== b.length) return false;
	for (let i = 0; i < a.length; i++) {
		if (a[i]?.slug !== b[i]?.slug || a[i]?.sortOrder !== b[i]?.sortOrder) {
			return false;
		}
	}
	return true;
}

function collectionsSortOrderEqual(
	a: { slug: string; sortOrder: number | null }[],
	b: { slug: string; sortOrder: number | null }[],
): boolean {
	if (a.length !== b.length) return false;
	const bySlug = (list: typeof a) => new Map(list.map((c) => [c.slug, c.sortOrder]));
	const mapA = bySlug(a);
	const mapB = bySlug(b);
	for (const [slug, orderA] of mapA) {
		if (mapB.get(slug) !== orderA) return false;
	}
	return true;
}

function relationKeys(): string[] {
	return [
		"parentCollection",
		"childCollection",
		"parentLabel",
		"parentLabelSingular",
		"childLabel",
		"childLabelSingular",
		"maxChildrenPerParent",
		"maxParentsPerChild",
	];
}

function blockTypeKeys(): string[] {
	return ["label", "description", "icon", "category", "currentVersion", "versions"];
}

function diffCollections(
	from: NormalizedSchema,
	to: NormalizedSchema,
	changes: DiffChange[],
): void {
	const fromMap = new Map(from.collections.map((c) => [c.slug, c]));
	const toMap = new Map(to.collections.map((c) => [c.slug, c]));

	for (const [slug, collection] of fromMap) {
		if (!toMap.has(slug)) {
			changes.push({ kind: "collectionDeleted", collectionSlug: slug, collection });
		}
	}

	for (const [slug, collection] of toMap) {
		if (!fromMap.has(slug)) {
			changes.push({ kind: "collectionCreated", collection });
		}
	}

	for (const [slug, after] of toMap) {
		const before = fromMap.get(slug);
		if (!before) continue;

		const fieldSlugsBefore = new Set(before.fields.map((f) => f.slug));
		const fieldSlugsAfter = new Set(after.fields.map((f) => f.slug));

		for (const field of before.fields) {
			if (!fieldSlugsAfter.has(field.slug)) {
				changes.push({
					kind: "fieldDeleted",
					collectionSlug: slug,
					fieldSlug: field.slug,
					field,
				});
			}
		}
		for (const field of after.fields) {
			if (!fieldSlugsBefore.has(field.slug)) {
				changes.push({ kind: "fieldCreated", collectionSlug: slug, field });
			}
		}

		const onlyReorder =
			fieldSlugsBefore.size === fieldSlugsAfter.size &&
			[...fieldSlugsBefore].every((s) => fieldSlugsAfter.has(s));
		if (onlyReorder && !fieldsOrderEqual(before.fields, after.fields)) {
			const contentSame = before.fields.every((bf) => {
				const af = after.fields.find((f) => f.slug === bf.slug);
				if (!af) return false;
				const { sortOrder: _so1, ...restB } = bf;
				const { sortOrder: _so2, ...restA } = af;
				return JSON.stringify(restB) === JSON.stringify(restA);
			});
			if (contentSame) {
				changes.push({
					kind: "fieldsReordered",
					collectionSlug: slug,
					before: before.fields,
					after: after.fields,
				});
				continue;
			}
		}

		for (const fieldAfter of after.fields) {
			const fieldBefore = before.fields.find((f) => f.slug === fieldAfter.slug);
			if (!fieldBefore) continue;
			const changedKeys = shallowChangedKeys(
				fieldBefore as Record<string, unknown>,
				fieldAfter as Record<string, unknown>,
				fieldContentKeys(),
			).filter((k) => k !== "sortOrder" || !onlyReorder);
			if (changedKeys.length > 0) {
				changes.push({
					kind: "fieldUpdated",
					collectionSlug: slug,
					fieldSlug: fieldAfter.slug,
					before: fieldBefore,
					after: fieldAfter,
					changedKeys,
				});
			}
		}

		const collKeys = [...collectionScalarKeys(), "sortOrder"];
		const collChanged = shallowChangedKeys(
			before as Record<string, unknown>,
			after as Record<string, unknown>,
			collKeys,
		).filter((k) => k !== "fields");
		const nonSortColl = collChanged.filter((k) => k !== "sortOrder");
		if (nonSortColl.length > 0) {
			changes.push({
				kind: "collectionUpdated",
				collectionSlug: slug,
				before,
				after,
				changedKeys: nonSortColl,
			});
		}
	}

	if (
		from.collections.length === to.collections.length &&
		!collectionsSortOrderEqual(from.collections, to.collections)
	) {
		const sameSlugs =
			from.collections.length === to.collections.length &&
			new Set(from.collections.map((c) => c.slug)).size === from.collections.length &&
			from.collections.every((c) => to.collections.some((t) => t.slug === c.slug));
		if (sameSlugs) {
			const nonSortChanges = changes.some(
				(c) =>
					c.kind === "collectionCreated" ||
					c.kind === "collectionDeleted" ||
					(c.kind === "collectionUpdated" && c.changedKeys.some((k) => k !== "sortOrder")),
			);
			if (!nonSortChanges) {
				changes.push({
					kind: "collectionsReordered",
					before: from.collections,
					after: to.collections,
				});
			}
		}
	}
}

function diffBlockTypes(from: NormalizedSchema, to: NormalizedSchema, changes: DiffChange[]): void {
	const fromMap = new Map(from.blockTypes.map((b) => [b.slug, b]));
	const toMap = new Map(to.blockTypes.map((b) => [b.slug, b]));

	for (const [slug, blockType] of fromMap) {
		if (!toMap.has(slug)) {
			changes.push({ kind: "blockTypeDeleted", blockTypeSlug: slug, blockType });
		}
	}
	for (const [slug, blockType] of toMap) {
		if (!fromMap.has(slug)) {
			changes.push({ kind: "blockTypeCreated", blockType });
		}
	}
	for (const [slug, after] of toMap) {
		const before = fromMap.get(slug);
		if (!before) continue;
		const changedKeys = shallowChangedKeys(
			before as Record<string, unknown>,
			after as Record<string, unknown>,
			blockTypeKeys(),
		);
		if (changedKeys.length > 0) {
			changes.push({
				kind: "blockTypeUpdated",
				blockTypeSlug: slug,
				before,
				after,
				changedKeys,
			});
		}
	}
}

function diffRelations(from: NormalizedSchema, to: NormalizedSchema, changes: DiffChange[]): void {
	const fromMap = new Map(from.relations.map((r) => [r.slug, r]));
	const toMap = new Map(to.relations.map((r) => [r.slug, r]));

	for (const [slug, relation] of fromMap) {
		if (!toMap.has(slug)) {
			changes.push({ kind: "relationDeleted", relationSlug: slug, relation });
		}
	}
	for (const [slug, relation] of toMap) {
		if (!fromMap.has(slug)) {
			changes.push({ kind: "relationCreated", relation });
		}
	}
	for (const [slug, after] of toMap) {
		const before = fromMap.get(slug);
		if (!before) continue;
		const changedKeys = shallowChangedKeys(
			before as Record<string, unknown>,
			after as Record<string, unknown>,
			relationKeys(),
		);
		if (changedKeys.length > 0) {
			changes.push({
				kind: "relationUpdated",
				relationSlug: slug,
				before,
				after,
				changedKeys,
			});
		}
	}
}

/**
 * Diff two normalized schema bodies (same code path as {@link diffSnapshots}).
 */
export function diffNormalizedSchemas(from: NormalizedSchema, to: NormalizedSchema): DiffChange[] {
	if (schemasEqual(from, to)) {
		return [];
	}
	const changes: DiffChange[] = [];
	diffCollections(from, to, changes);
	diffBlockTypes(from, to, changes);
	diffRelations(from, to, changes);
	return changes;
}

export function diffSnapshots(from: SnapshotDocument, to: SnapshotDocument): DiffResult {
	return { changes: diffNormalizedSchemas(snapshotBody(from), snapshotBody(to)) };
}
