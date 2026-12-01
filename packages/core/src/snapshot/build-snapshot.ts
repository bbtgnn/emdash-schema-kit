import type { NormalizedSchema, SnapshotDocument } from "../dsl/types.js";
import { checksumOfCanonicalJson } from "./checksum.js";
import { serializeCanonical } from "./serialize.js";

function sortFields<T extends { sortOrder: number; slug: string }>(fields: T[]): T[] {
	return [...fields].sort((a, b) => {
		if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
		return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
	});
}

function orderNormalized(normalized: NormalizedSchema): NormalizedSchema {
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
	};
}

export function buildSnapshot(normalized: NormalizedSchema): SnapshotDocument {
	const ordered = orderNormalized(normalized);
	const body = {
		format: "emdash-schema-kit.snapshot" as const,
		formatVersion: 1 as const,
		...ordered,
	};
	const checksum = checksumOfCanonicalJson(serializeCanonical(body));
	return { ...body, checksum };
}

export function serializeSnapshot(snapshot: SnapshotDocument): string {
	return serializeCanonical(snapshot);
}
