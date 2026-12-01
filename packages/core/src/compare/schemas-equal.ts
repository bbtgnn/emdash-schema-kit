import type { NormalizedSchema } from "../dsl/types.js";
import { buildSnapshot } from "../snapshot/build-snapshot.js";
import { serializeCanonical } from "../snapshot/serialize.js";

/**
 * Deterministic equality on normalized schema bodies (ignores live-only
 * ids/timestamps once stripped by the live adapter).
 */
export function schemasEqual(a: NormalizedSchema, b: NormalizedSchema): boolean {
	const left = buildSnapshot(a);
	const right = buildSnapshot(b);
	const { checksum: _c1, ...bodyA } = left;
	const { checksum: _c2, ...bodyB } = right;
	return serializeCanonical(bodyA) === serializeCanonical(bodyB);
}
