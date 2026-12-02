import type { NormalizedSchema } from "../dsl/types.js";
import { orderNormalizedSchema } from "./order-normalized.js";
import { serializeCanonical } from "./serialize.js";

/** Snapshot envelope body (no checksum) used for equality and hashing. */
export type ComparableSnapshotBody = {
	format: "emdash-schema-kit.snapshot";
	formatVersion: 1;
	collections: NormalizedSchema["collections"];
	blockTypes: NormalizedSchema["blockTypes"];
	relations: NormalizedSchema["relations"];
};

export function comparableSnapshotBody(schema: NormalizedSchema): ComparableSnapshotBody {
	const ordered = orderNormalizedSchema(schema);
	return {
		format: "emdash-schema-kit.snapshot",
		formatVersion: 1,
		collections: ordered.collections,
		blockTypes: ordered.blockTypes,
		relations: ordered.relations,
	};
}

/** Equality via canonical JSON of ordered snapshot bodies (no hashing). */
export function schemasEqualCanonical(a: NormalizedSchema, b: NormalizedSchema): boolean {
	return (
		serializeCanonical(comparableSnapshotBody(a)) === serializeCanonical(comparableSnapshotBody(b))
	);
}
