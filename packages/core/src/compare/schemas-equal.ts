import type { NormalizedSchema } from "../dsl/types.js";
import { schemasEqualCanonical } from "../iso/snapshot-body.js";

/**
 * Deterministic equality on normalized schema bodies (ignores live-only
 * ids/timestamps once stripped by the live adapter).
 */
export function schemasEqual(a: NormalizedSchema, b: NormalizedSchema): boolean {
	return schemasEqualCanonical(a, b);
}
