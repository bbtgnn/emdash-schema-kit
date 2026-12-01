export type IdempotencyOptions = {
	/** Explicit override. When omitted, read env. */
	idempotencyKeys?: boolean;
	/** Injectable env for tests; defaults to process.env. */
	env?: NodeJS.ProcessEnv;
};

/**
 * true only when options.idempotencyKeys === true OR env
 * EMDASH_SCHEMA_KIT_IDEMPOTENCY is "1"/"true". Default false.
 */
export function resolveIdempotencyEnabled(options?: IdempotencyOptions): boolean {
	if (options?.idempotencyKeys === true) return true;
	const env = options?.env ?? process.env;
	const raw = env.EMDASH_SCHEMA_KIT_IDEMPOTENCY?.trim().toLowerCase();
	return raw === "1" || raw === "true";
}
