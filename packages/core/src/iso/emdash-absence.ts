/**
 * EmDashAbsence — pure isomorphic null→wire-absence rule (Node-free).
 *
 * Kit snapshots/normalized shapes write optional absences as JSON `null`
 * for checksum stability. EmDash seed and schema REST expect those keys
 * **absent**, not `null`.
 *
 * Invariants (the interface callers must know):
 * - Object keys whose value is `null` are dropped; nested objects recurse.
 * - Arrays recurse element-wise but **keep** null slots (index identity).
 * - `undefined`, primitives, and non-null objects are preserved.
 */

/** Deep-omit object keys whose value is `null` (EmDash wire absences). */
export function omitNullAbsences(value: unknown): unknown {
	if (Array.isArray(value)) {
		return value.map(omitNullAbsences);
	}
	if (value !== null && typeof value === "object") {
		const out: Record<string, unknown> = {};
		for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
			if (child === null) continue;
			out[key] = omitNullAbsences(child);
		}
		return out;
	}
	return value;
}
