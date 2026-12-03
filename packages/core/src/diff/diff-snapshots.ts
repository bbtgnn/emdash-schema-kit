import type { NormalizedSchema, SnapshotDocument } from "../dsl/types.js";
import { serializeCanonical } from "../iso/serialize.js";
import { schemasEqualCanonical, snapshotBody } from "../iso/snapshot-body.js";
import type { DiffChange, DiffResult } from "./types.js";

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
		if (serializeCanonical(b) !== serializeCanonical(a)) {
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

		// Server semantics: createField keeps the sortOrder it is sent, deleteField
		// never renumbers, so after the create/delete/update ops a surviving field
		// still has its old sortOrder. Emit one reorder whenever that differs from
		// the target (pure moves, but also delete/insert in the middle).
		const beforeBySlug = new Map(before.fields.map((f) => [f.slug, f]));
		const needsReorder = after.fields.some(
			(f) => (beforeBySlug.get(f.slug)?.sortOrder ?? f.sortOrder) !== f.sortOrder,
		);
		if (needsReorder) {
			changes.push({
				kind: "fieldsReordered",
				collectionSlug: slug,
				before: before.fields,
				after: after.fields,
			});
		}

		for (const fieldAfter of after.fields) {
			const fieldBefore = before.fields.find((f) => f.slug === fieldAfter.slug);
			if (!fieldBefore) continue;
			const changedKeys = shallowChangedKeys(
				fieldBefore as Record<string, unknown>,
				fieldAfter as Record<string, unknown>,
				fieldContentKeys(),
			).filter((k) => k !== "sortOrder");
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
		// sortOrder is an exact value on the server (PUT /collections/{slug}
		// accepts it; reorderCollections would renumber to 0..n-1 and null the
		// rest), so it travels in updateCollection like any other scalar.
		if (collChanged.length > 0) {
			changes.push({
				kind: "collectionUpdated",
				collectionSlug: slug,
				before,
				after,
				changedKeys: collChanged,
			});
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

function diffMenus(from: NormalizedSchema, to: NormalizedSchema, changes: DiffChange[]): void {
	const fromMap = new Map((from.menus ?? []).map((m) => [m.name, m]));
	const toMap = new Map((to.menus ?? []).map((m) => [m.name, m]));

	for (const [name, menu] of fromMap) {
		if (!toMap.has(name)) {
			changes.push({ kind: "menuDeleted", menuName: name, menu });
		}
	}
	for (const [name, menu] of toMap) {
		if (!fromMap.has(name)) {
			changes.push({ kind: "menuCreated", menu });
		}
	}
	for (const [name, after] of toMap) {
		const before = fromMap.get(name);
		if (!before) continue;
		const labelChanged = before.label !== after.label;
		if (labelChanged) {
			changes.push({
				kind: "menuUpdated",
				menuName: name,
				before,
				after,
				changedKeys: ["label"],
			});
		}
		if (serializeCanonical(before.items) !== serializeCanonical(after.items)) {
			changes.push({
				kind: "menuItemsChanged",
				menuName: name,
				before: before.items,
				after: after.items,
			});
		}
	}
}

/**
 * Diff two normalized schema bodies (same code path as {@link diffSnapshots}).
 */
export function diffNormalizedSchemas(from: NormalizedSchema, to: NormalizedSchema): DiffChange[] {
	if (schemasEqualCanonical(from, to)) {
		return [];
	}
	const changes: DiffChange[] = [];
	diffCollections(from, to, changes);
	diffBlockTypes(from, to, changes);
	diffRelations(from, to, changes);
	diffMenus(from, to, changes);
	return changes;
}

export function diffSnapshots(from: SnapshotDocument, to: SnapshotDocument): DiffResult {
	return { changes: diffNormalizedSchemas(snapshotBody(from), snapshotBody(to)) };
}
