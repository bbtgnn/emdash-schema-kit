/**
 * Recursively sort object keys; arrays of values keep order.
 * Prefer JSON.stringify on the already-sorted structure (no pretty-print).
 * Pure / isomorphic — no Node or Web Crypto.
 */
export function sortKeysDeep(value: unknown): unknown {
	if (Array.isArray(value)) {
		return value.map(sortKeysDeep);
	}
	if (value !== null && typeof value === "object") {
		const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
			a < b ? -1 : a > b ? 1 : 0,
		);
		const out: Record<string, unknown> = {};
		for (const [key, nested] of entries) {
			out[key] = sortKeysDeep(nested);
		}
		return out;
	}
	return value;
}

/** Canonical JSON string (byte identity for checksum). */
export function serializeCanonical(value: unknown): string {
	return JSON.stringify(sortKeysDeep(value));
}
