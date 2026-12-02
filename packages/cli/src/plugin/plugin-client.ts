export type PluginErrorCode =
	| "VALIDATION_ERROR"
	| "LOCK_HELD"
	| "LOCK_REQUIRED"
	| "STALE_FENCE"
	| "NOT_HOLDER"
	| "SCHEMA_UNAVAILABLE"
	| "DRIFT_INPUT_REQUIRED"
	| "HTTP_ERROR"
	| "INVALID_RESPONSE";

export type PluginOk<T extends Record<string, unknown>> = { ok: true } & T;
export type PluginErr = { ok: false; error: { code: PluginErrorCode; message: string } };
export type PluginResult<T extends Record<string, unknown>> = PluginOk<T> | PluginErr;

export type LockRecord = {
	holderId: string;
	fenceToken: number;
	expiresAt: string;
	acquiredAt: string;
};

export type MigrationRecord = {
	id: string;
	checksum: string;
	status: "applied" | "failed" | "baselined";
	appliedAt: string;
	environment: string;
	lastError: string | null;
	approvedBy?: string | null;
	backupRef?: string | null;
};

export type StepRecord = {
	migrationId: string;
	stepIndex: number;
	status: "applied" | "failed" | "skipped";
	attemptCount: number;
	lastError: string | null;
	updatedAt: string;
	/** Present on environment-scoped rows; absent on legacy rows. */
	environment?: string;
};

export type BackfillCheckpointRecord = {
	migrationId: string;
	stepIndex: number;
	stepId: string;
	locale: string;
	cursor?: string;
	completedLocales: string[];
	writtenGroups: string[];
	counters: {
		visited: number;
		updated: number;
		published: number;
		skippedNoop: number;
		conflictsRetried: number;
	};
	preservedDrafts: { collection: string; id: string; locale?: string }[];
	updatedAt: string;
};

export type CreatePluginClientOptions = {
	baseUrl: string;
	token: string;
	fetch?: typeof fetch;
	pluginId?: string;
};

/**
 * Plugin lock / ledger / drift seam. Callers learn PluginClient;
 * HTTP (`createPluginClient`) and in-memory (`createMemoryPluginClient`) adapters sit behind it.
 */
export type PluginClient = {
	lockAcquire(input: {
		holderId: string;
		ttlMs?: number;
	}): Promise<PluginResult<{ acquired: boolean; fenceToken?: number; lock: LockRecord | null }>>;
	lockRenew(input: {
		holderId: string;
		fenceToken: number;
		ttlMs?: number;
	}): Promise<PluginResult<{ renewed: boolean; lock: LockRecord | null }>>;
	lockRelease(input: {
		holderId: string;
		fenceToken: number;
	}): Promise<PluginResult<{ released: boolean; lock: LockRecord | null }>>;
	lockStatus(input?: {
		holderId?: string;
	}): Promise<PluginResult<{ held: boolean; lock: LockRecord | null; heldByCaller: boolean }>>;
	ledgerGet(input?: {
		environment?: string;
	}): Promise<PluginResult<{ migrations: MigrationRecord[]; steps: StepRecord[] }>>;
	ledgerRecordMigration(input: {
		fenceToken: number;
		id: string;
		checksum: string;
		status: "applied" | "failed" | "baselined";
		environment: string;
		lastError?: string | null;
		approvedBy?: string | null;
		backupRef?: string | null;
		appliedAt?: string;
	}): Promise<PluginResult<{ migration: MigrationRecord }>>;
	ledgerRecordStep(input: {
		fenceToken: number;
		migrationId: string;
		stepIndex: number;
		status: "applied" | "failed" | "skipped";
		lastError?: string | null;
		/** Scopes the row to an environment (omit for legacy unscoped behaviour). */
		environment?: string;
	}): Promise<PluginResult<{ step: StepRecord }>>;
	ledgerGetBackfillCheckpoint(input: {
		migrationId: string;
		stepIndex: number;
		environment?: string;
	}): Promise<PluginResult<{ checkpoint: BackfillCheckpointRecord | null }>>;
	ledgerPutBackfillCheckpoint(input: {
		fenceToken: number;
		checkpoint: BackfillCheckpointRecord;
		environment?: string;
	}): Promise<PluginResult<{ checkpoint: BackfillCheckpointRecord }>>;
	ledgerClearBackfillCheckpoint(input: {
		fenceToken: number;
		migrationId: string;
		stepIndex: number;
		environment?: string;
	}): Promise<PluginResult<{ cleared: boolean }>>;
	drift(input: { snapshot?: unknown; checksum?: string }): Promise<
		PluginResult<{
			equal: boolean;
			liveChecksum?: string;
			submittedChecksum?: string;
			details?: unknown;
		}>
	>;
};

function joinBase(baseUrl: string, pluginId: string, route: string): string {
	const root = baseUrl.replace(/\/+$/, "");
	return `${root}/_emdash/api/plugins/${pluginId}/${route}`;
}

function asPluginResult<T extends Record<string, unknown>>(body: unknown): PluginResult<T> {
	if (!body || typeof body !== "object") {
		return {
			ok: false,
			error: { code: "INVALID_RESPONSE", message: "Non-object plugin response" },
		};
	}
	const record = body as Record<string, unknown>;
	if (record.ok === true) {
		return body as PluginOk<T>;
	}
	if (record.ok === false) {
		const error = record.error;
		if (error && typeof error === "object") {
			const err = error as Record<string, unknown>;
			const code =
				typeof err.code === "string" ? (err.code as PluginErrorCode) : "INVALID_RESPONSE";
			const message = typeof err.message === "string" ? err.message : "Plugin error";
			return { ok: false, error: { code, message } };
		}
		return { ok: false, error: { code: "INVALID_RESPONSE", message: "Malformed error envelope" } };
	}
	return { ok: false, error: { code: "INVALID_RESPONSE", message: "Missing ok discriminant" } };
}

/**
 * Production HTTP adapter for M3 schema-kit plugin routes (lock / ledger / drift).
 * Not OpenAPI — plain POST JSON + Bearer. Pair with `createMemoryPluginClient` in tests.
 */
export function createPluginClient(options: CreatePluginClientOptions): PluginClient {
	const fetchImpl = options.fetch ?? fetch;
	const pluginId = options.pluginId ?? "schema-kit";
	const baseUrl = options.baseUrl.replace(/\/+$/, "");

	async function post<T extends Record<string, unknown>>(
		route: string,
		body?: Record<string, unknown>,
	): Promise<PluginResult<T>> {
		const url = joinBase(baseUrl, pluginId, route);
		let response: Response;
		try {
			response = await fetchImpl(url, {
				method: "POST",
				headers: {
					Authorization: `Bearer ${options.token}`,
					"Content-Type": "application/json",
				},
				body: JSON.stringify(body ?? {}),
			});
		} catch (err) {
			return {
				ok: false,
				error: {
					code: "HTTP_ERROR",
					message: err instanceof Error ? err.message : String(err),
				},
			};
		}

		let parsed: unknown;
		try {
			parsed = await response.json();
		} catch {
			return {
				ok: false,
				error: {
					code: "INVALID_RESPONSE",
					message: `Plugin ${route} returned non-JSON (HTTP ${response.status})`,
				},
			};
		}

		// EmDash wraps private plugin route bodies in the public REST envelope
		// `{ success, data }` (or `{ success:false, error }`). Unwrap before
		// parsing the plugin `{ ok, … }` contract.
		if (parsed && typeof parsed === "object" && "success" in parsed) {
			const envelope = parsed as Record<string, unknown>;
			if (envelope.success === true && "data" in envelope) {
				parsed = envelope.data;
			} else if (envelope.success === false) {
				const err = envelope.error;
				if (err && typeof err === "object") {
					const record = err as Record<string, unknown>;
					return {
						ok: false,
						error: {
							code:
								typeof record.code === "string" ? (record.code as PluginErrorCode) : "HTTP_ERROR",
							message:
								typeof record.message === "string"
									? record.message
									: `Plugin ${route} failed (HTTP ${response.status})`,
						},
					};
				}
				return {
					ok: false,
					error: {
						code: "HTTP_ERROR",
						message: `Plugin ${route} failed (HTTP ${response.status})`,
					},
				};
			}
		}

		const result = asPluginResult<T>(parsed);
		if (!result.ok && !response.ok) {
			return {
				ok: false,
				error: {
					code: result.error.code === "INVALID_RESPONSE" ? "HTTP_ERROR" : result.error.code,
					message: result.error.message,
				},
			};
		}
		return result;
	}

	return {
		lockAcquire: (input) => post("lock/acquire", input),
		lockRenew: (input) => post("lock/renew", input),
		lockRelease: (input) => post("lock/release", input),
		lockStatus: (input) => post("lock/status", input ?? {}),
		ledgerGet: (input) => post("ledger/get", input ?? {}),
		ledgerRecordMigration: (input) => post("ledger/record-migration", input),
		ledgerRecordStep: (input) => post("ledger/record-step", input),
		ledgerGetBackfillCheckpoint: (input) => post("ledger/get-backfill-checkpoint", input),
		ledgerPutBackfillCheckpoint: (input) => post("ledger/put-backfill-checkpoint", input),
		ledgerClearBackfillCheckpoint: (input) => post("ledger/clear-backfill-checkpoint", input),
		drift: (input) => post("drift", input),
	};
}
