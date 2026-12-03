import type { NormalizedSchema } from "../dsl/types.js";

function sortFields<T extends { sortOrder: number; slug: string }>(fields: T[]): T[] {
	return [...fields].sort((a, b) => {
		if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
		return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
	});
}

/** Deterministic entity/field order for snapshot bodies and equality. */
export function orderNormalizedSchema(normalized: NormalizedSchema): NormalizedSchema {
	return {
		collections: [...normalized.collections]
			.sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0))
			.map((collection) => ({
				...collection,
				fields: sortFields(collection.fields),
			})),
		blockTypes: [...normalized.blockTypes]
			.sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0))
			.map((blockType) => ({
				...blockType,
				versions: [...blockType.versions]
					.sort((a, b) => a.version - b.version)
					.map((version) => ({
						...version,
						fields: sortFields(version.fields),
					})),
			})),
		relations: [...normalized.relations].sort((a, b) =>
			a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0,
		),
		menus: [...(normalized.menus ?? [])].sort((a, b) =>
			a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
		),
	};
}
