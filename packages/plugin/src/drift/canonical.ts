/** Recursive key sort for deterministic JSON (mirrors core serializeCanonical). */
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

export function serializeCanonical(value: unknown): string {
	return JSON.stringify(sortKeysDeep(value));
}

/** SHA-256 as `sha256:` + lowercase hex (Web Crypto — sandbox-safe). */
export async function checksumOfCanonicalJson(json: string): Promise<string> {
	const bytes = new TextEncoder().encode(json);
	const digest = await crypto.subtle.digest("SHA-256", bytes);
	const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
	return `sha256:${hex}`;
}
