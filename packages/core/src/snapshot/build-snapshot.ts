import type { NormalizedSchema, SnapshotDocument } from "../dsl/types.js";
import { orderNormalizedSchema } from "../iso/order-normalized.js";
import { serializeCanonical } from "../iso/serialize.js";
import { checksumOfCanonicalJson } from "./checksum.js";

export function buildSnapshot(normalized: NormalizedSchema): SnapshotDocument {
	const ordered = orderNormalizedSchema(normalized);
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
