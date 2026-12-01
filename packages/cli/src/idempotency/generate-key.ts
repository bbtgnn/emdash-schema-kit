/** Discriminator so update vs publish (and schema ops) never share a key. */
export type IdempotencyOp =
	| "content.update"
	| "content.publish"
	| `schema.${string}`; // e.g. schema.createCollection, schema.activateBlockTypeVersion

export type IdempotencyKeyParts = {
	migrationId: string;
	stepIndex: number;
	op: IdempotencyOp;
	/** Required for content writes; omit for schema steps. */
	entryId?: string;
	/** Required for content writes; prefer real locale string from list/get. */
	locale?: string;
};

/**
 * Stable, deterministic key. Same parts ⇒ same string across process restarts.
 * Format (v1): `skv1:{migrationId}:{stepIndex}:{op}:{entryId ?? "-"}:{locale ?? "-"}`
 * (ASCII, no spaces; truncate/hash only if a future EmDash max-length requires it.)
 */
export function generateIdempotencyKey(parts: IdempotencyKeyParts): string {
	return [
		"skv1",
		parts.migrationId,
		String(parts.stepIndex),
		parts.op,
		parts.entryId ?? "-",
		parts.locale ?? "-",
	].join(":");
}
