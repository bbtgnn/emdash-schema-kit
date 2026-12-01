import { createHash } from "node:crypto";

/** SHA-256 as `sha256:` + lowercase hex. */
export function checksumOfCanonicalJson(json: string): string {
	const hex = createHash("sha256").update(json, "utf8").digest("hex");
	return `sha256:${hex}`;
}
