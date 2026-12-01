/**
 * Returns `{ "Idempotency-Key": key }` when enabled && key; otherwise undefined
 * (caller spreads nothing).
 */
export function idempotencyHeaders(
	key: string | undefined,
	enabled: boolean,
): { "Idempotency-Key": string } | undefined {
	if (!enabled || !key) return undefined;
	return { "Idempotency-Key": key };
}

/**
 * Merge Idempotency-Key into an openapi-fetch init object when headers are present.
 * Returns a new object; does not mutate `init`.
 */
export function mergeIdempotencyHeaders<T extends Record<string, unknown>>(
	init: T | undefined,
	headers: { "Idempotency-Key": string } | undefined,
): T | (T & { headers: Record<string, string> }) {
	if (!headers) {
		return (init ?? {}) as T;
	}
	const base = (init ?? {}) as T;
	const existing =
		base.headers && typeof base.headers === "object"
			? (base.headers as Record<string, string>)
			: {};
	return {
		...base,
		headers: { ...existing, ...headers },
	};
}
