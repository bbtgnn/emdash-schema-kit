export type ResolvedAuth = {
	baseUrl: string;
	token: string;
	environment: string;
};

export type ResolveAuthOptions = {
	environment: string;
	env?: NodeJS.ProcessEnv;
};

/**
 * Resolve EmDash site URL + bearer token from process env (A-02 migrate/check).
 * `--env` is the ledger environment label, not the URL.
 */
export function resolveAuth(options: ResolveAuthOptions): ResolvedAuth {
	const env = options.env ?? process.env;
	const rawUrl = env.EMDASH_URL?.trim();
	const token = env.EMDASH_TOKEN?.trim();

	if (!rawUrl) {
		throw new Error("EMDASH_URL is required for remote migrate/check --env");
	}
	if (!token) {
		throw new Error("EMDASH_TOKEN is required for remote migrate/check --env");
	}

	const baseUrl = rawUrl.replace(/\/+$/, "");
	return {
		baseUrl,
		token,
		environment: options.environment,
	};
}

export type ResolveStagingAuthOptions = {
	/** Ledger environment label on the staging site (default `staging`). */
	stagingEnv?: string;
	env?: NodeJS.ProcessEnv;
};

/**
 * Resolve staging site auth for production P-03 rehearsal.
 * Returns null when `STAGING_EMDASH_URL` or `STAGING_EMDASH_TOKEN` is missing.
 */
export function resolveStagingAuth(options: ResolveStagingAuthOptions = {}): ResolvedAuth | null {
	const env = options.env ?? process.env;
	const rawUrl = env.STAGING_EMDASH_URL?.trim();
	const token = env.STAGING_EMDASH_TOKEN?.trim();
	if (!rawUrl || !token) {
		return null;
	}
	return {
		baseUrl: rawUrl.replace(/\/+$/, ""),
		token,
		environment: options.stagingEnv?.trim() || "staging",
	};
}
