/**
 * Web Crypto checksum adapter for the sandboxed plugin.
 * Canonical JSON comes from `@bbtgnn/emdash-schema-kit-core/iso` (Node-free).
 * Core uses Node `crypto` for the same `sha256:` + hex format.
 */

/** SHA-256 as `sha256:` + lowercase hex (Web Crypto — sandbox-safe). */
export async function checksumOfCanonicalJson(json: string): Promise<string> {
	const bytes = new TextEncoder().encode(json);
	const digest = await crypto.subtle.digest("SHA-256", bytes);
	const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
	return `sha256:${hex}`;
}
