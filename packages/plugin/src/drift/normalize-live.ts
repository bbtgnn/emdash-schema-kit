/**
 * Plugin drift adapter over the isomorphic live→normalized module.
 * Relative import into core/iso so emdash-plugin **bundles** the Node-free
 * slice (package-name imports of `@bbtgnn/emdash-schema-kit-core` stay external
 * and break workerd). Checksum uses the local Web Crypto adapter (A-09).
 */

import {
	comparableSnapshotBody,
	liveSchemaToNormalized,
	type LiveCollection,
	type NormalizedCollection,
	type NormalizedField,
	type NormalizedSchema,
	schemasEqualCanonical,
	serializeCanonical,
} from "../../../core/src/iso/index.js";
import { checksumOfCanonicalJson } from "./canonical.js";

/** Drift-route aliases — same shape as core Normalized*. */
export type ComparableField = NormalizedField;
export type ComparableCollection = NormalizedCollection;
export type ComparableSchema = NormalizedSchema;

/**
 * Collections-scoped live → normalized (block types empty — ctx.schema limit).
 */
export function liveCollectionsToComparable(
	collections: Array<Record<string, unknown>>,
): ComparableSchema {
	return liveSchemaToNormalized({
		collections: collections as LiveCollection[],
	});
}

export function schemasEqual(a: ComparableSchema, b: ComparableSchema): boolean {
	return schemasEqualCanonical(a, b);
}

export async function checksumOfSchema(schema: ComparableSchema): Promise<string> {
	return checksumOfCanonicalJson(serializeCanonical(comparableSnapshotBody(schema)));
}

export function asComparableSchema(input: unknown): ComparableSchema | null {
	if (!input || typeof input !== "object") return null;
	const record = input as Record<string, unknown>;
	if (!Array.isArray(record.collections)) return null;
	return {
		collections: record.collections as NormalizedCollection[],
		blockTypes: Array.isArray(record.blockTypes)
			? (record.blockTypes as NormalizedSchema["blockTypes"])
			: [],
		relations: Array.isArray(record.relations)
			? (record.relations as NormalizedSchema["relations"])
			: [],
	};
}
