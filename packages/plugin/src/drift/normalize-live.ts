/**
 * Plugin drift adapter over the isomorphic live→normalized module.
 * Relative import into core/iso so emdash-plugin **bundles** the Node-free
 * slice (package-name imports of `@bbtgnn/emdash-schema-kit-core` stay external
 * and break workerd). Checksum uses the local Web Crypto adapter (A-09).
 */

import {
	comparableSnapshotBody,
	type NormalizedCollection,
	type NormalizedSchema,
	serializeCanonical,
} from "../../../core/src/iso/index.js";
import { checksumOfCanonicalJson } from "./canonical.js";

export async function checksumOfSchema(schema: NormalizedSchema): Promise<string> {
	return checksumOfCanonicalJson(serializeCanonical(comparableSnapshotBody(schema)));
}

export function asNormalizedSchema(input: unknown): NormalizedSchema | null {
	if (!input || typeof input !== "object") return null;
	const record = input as Record<string, unknown>;
	if (!Array.isArray(record.collections)) return null;
	const menus = Array.isArray(record.menus)
		? (record.menus as NonNullable<NormalizedSchema["menus"]>)
		: [];
	return {
		collections: record.collections as NormalizedCollection[],
		blockTypes: Array.isArray(record.blockTypes)
			? (record.blockTypes as NormalizedSchema["blockTypes"])
			: [],
		relations: Array.isArray(record.relations)
			? (record.relations as NormalizedSchema["relations"])
			: [],
		menus,
	};
}
