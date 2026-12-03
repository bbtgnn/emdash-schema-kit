import {
	buildSnapshot,
	defineCollection,
	defineField,
	defineSchema,
	normalizeSchema,
	type SnapshotDocument,
} from "@bbtgnn/emdash-schema-kit-core";

/**
 * Rebuild a tip from a live/base snapshot, preserving facets the caller does not replace.
 * Omitting `menus` (post menus-as-migrations) would plan `deleteMenu` against live seed menus.
 */
export function tipSnapshot(
	base: SnapshotDocument,
	patch: {
		collections?: SnapshotDocument["collections"];
		blockTypes?: SnapshotDocument["blockTypes"];
		relations?: SnapshotDocument["relations"];
		menus?: NonNullable<SnapshotDocument["menus"]>;
	},
): SnapshotDocument {
	return buildSnapshot({
		collections: patch.collections ?? base.collections,
		blockTypes: patch.blockTypes ?? base.blockTypes,
		relations: patch.relations ?? base.relations,
		menus: patch.menus ?? base.menus ?? [],
	});
}

export function addDisposableCollection(from: SnapshotDocument, slug: string): SnapshotDocument {
	const added = normalizeSchema(
		defineSchema({
			collections: [
				defineCollection({
					slug,
					label: `M4 ${slug}`,
					labelSingular: "Item",
					// EmDash applies drafts+revisions when supports are omitted/empty on create.
					supports: ["drafts", "revisions"],
					fields: [
						defineField({
							slug: "title",
							label: "Title",
							type: "string",
							required: true,
							searchable: true,
						}),
					],
				}),
			],
		}),
	).collections[0];
	if (!added) {
		throw new Error("Failed to normalize disposable collection");
	}
	return tipSnapshot(from, {
		collections: [...from.collections, added].sort((a, b) => a.slug.localeCompare(b.slug)),
	});
}
