import type {
	NormalizedSchema,
	SchemaDefinitions,
	SeedExtras,
	SeedJson,
	SnapshotDocument,
} from "./dsl/types.js";
import { normalizeSchema } from "./normalize/normalize-schema.js";
import { emitSeed } from "./seed/emit-seed.js";
import { buildSnapshot } from "./snapshot/build-snapshot.js";
import { assertValidSchema } from "./validate/validate-schema.js";

export type BuildFromDefinitionsResult = {
	normalized: NormalizedSchema;
	snapshot: SnapshotDocument;
	seed: SeedJson;
};

/**
 * Facade: normalize → validate → snapshot → emitSeed(extras?).
 */
export function buildFromDefinitions(
	defs: SchemaDefinitions,
	extras?: SeedExtras,
): BuildFromDefinitionsResult {
	const normalized = normalizeSchema(defs);
	assertValidSchema(normalized);
	const snapshot = buildSnapshot(normalized);
	const seed = emitSeed(snapshot, extras);
	return { normalized, snapshot, seed };
}
