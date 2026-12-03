import type { NormalizedSchema, SnapshotDocument } from "../dsl/types.js";
import { orderNormalizedSchema } from "./order-normalized.js";
import { serializeCanonical } from "./serialize.js";

/** Snapshot envelope body (no checksum) used for equality and hashing. */
export type ComparableSnapshotBody = {
	format: "emdash-schema-kit.snapshot";
	formatVersion: 1;
	collections: NormalizedSchema["collections"];
	blockTypes: NormalizedSchema["blockTypes"];
	relations: NormalizedSchema["relations"];
	menus: NormalizedSchema["menus"];
};

export function comparableSnapshotBody(schema: NormalizedSchema): ComparableSnapshotBody {
	const ordered = orderNormalizedSchema(schema);
	return {
		format: "emdash-schema-kit.snapshot",
		formatVersion: 1,
		collections: ordered.collections,
		blockTypes: ordered.blockTypes,
		relations: ordered.relations,
		menus: ordered.menus,
	};
}

/** Strip envelope fields; returns the NormalizedSchema body for compare/diff/replay. */
export function snapshotBody(snapshot: SnapshotDocument): NormalizedSchema {
	const { format: _f, formatVersion: _v, checksum: _c, ...body } = snapshot;
	return { ...body, menus: body.menus ?? [] };
}

/** Equality via canonical JSON of ordered snapshot bodies (no hashing). */
export function schemasEqualCanonical(a: NormalizedSchema, b: NormalizedSchema): boolean {
	return (
		serializeCanonical(comparableSnapshotBody(a)) === serializeCanonical(comparableSnapshotBody(b))
	);
}

/** Same snapshot body? Checksum fast-path, else canonical body equality. */
export function snapshotsEquivalent(from: SnapshotDocument, to: SnapshotDocument): boolean {
	if (from.checksum === to.checksum) return true;
	return schemasEqualCanonical(snapshotBody(from), snapshotBody(to));
}
