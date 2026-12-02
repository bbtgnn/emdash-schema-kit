import type {
	BackfillCheckpointRecord,
	LockRecord,
	MigrationRecord,
	PluginClient,
	PluginErr,
	StepRecord,
} from "./plugin-client.js";

const DEFAULT_NOW = "2026-01-01T00:00:00.000Z";
const DEFAULT_EXPIRES = "2099-01-01T00:00:00.000Z";

export type MemoryPluginDrift = {
	equal: boolean;
	liveChecksum?: string;
	submittedChecksum?: string;
	details?: unknown;
};

/**
 * Seed for {@link createMemoryPluginClient}: ledger rows, optional held lock, drift reply.
 */
export type MemoryPluginSeed = {
	migrations?: MigrationRecord[];
	steps?: StepRecord[];
	checkpoints?: BackfillCheckpointRecord[];
	lock?: LockRecord | null;
	drift?: MemoryPluginDrift;
	/** ISO timestamp used for appliedAt / updatedAt / lock acquiredAt when not supplied. */
	now?: string;
};

function legacyCheckpointKey(migrationId: string, stepIndex: number): string {
	return `${migrationId}:${stepIndex}`;
}

/** Mirrors the plugin: scoped rows are keyed `env:<encoded env>:<legacy key>`. */
function checkpointKey(migrationId: string, stepIndex: number, environment?: string): string {
	const legacy = legacyCheckpointKey(migrationId, stepIndex);
	return environment === undefined ? legacy : `env:${encodeURIComponent(environment)}:${legacy}`;
}

function cloneMigration(m: MigrationRecord): MigrationRecord {
	return { ...m };
}

function cloneStep(s: StepRecord): StepRecord {
	return { ...s };
}

function cloneCheckpoint(c: BackfillCheckpointRecord): BackfillCheckpointRecord {
	return {
		...c,
		completedLocales: [...c.completedLocales],
		writtenGroups: [...c.writtenGroups],
		counters: { ...c.counters },
		preservedDrafts: c.preservedDrafts.map((d) => ({ ...d })),
	};
}

function cloneLock(lock: LockRecord): LockRecord {
	return { ...lock };
}

/**
 * In-memory PluginClient for tests. Seeds optional ledger/lock/drift; mutations update the store.
 * Fence-gated ledger writes mirror the HTTP plugin contract (LOCK_REQUIRED / STALE_FENCE).
 */
export function createMemoryPluginClient(seed: MemoryPluginSeed = {}): PluginClient {
	const now = seed.now ?? DEFAULT_NOW;
	const migrations = (seed.migrations ?? []).map(cloneMigration);
	// Seeded migrations stand in for legacy rows: they attribute unscoped (legacy) step and
	// checkpoint rows to an environment, as in the plugin's ledger.
	const legacyEnvById = new Map<string, string>();
	for (const m of migrations) legacyEnvById.set(m.id, m.environment);
	const ownsLegacyRow = (migrationId: string, environment: string): boolean =>
		legacyEnvById.get(migrationId) === environment;
	const steps = (seed.steps ?? []).map(cloneStep);
	const checkpoints = new Map<string, BackfillCheckpointRecord>();
	for (const c of seed.checkpoints ?? []) {
		checkpoints.set(legacyCheckpointKey(c.migrationId, c.stepIndex), cloneCheckpoint(c));
	}
	let lock: LockRecord | null =
		seed.lock === undefined ? null : seed.lock === null ? null : cloneLock(seed.lock);
	const driftReply: MemoryPluginDrift = seed.drift ?? { equal: true };

	function requireFence(fenceToken: number): PluginErr | null {
		if (!lock) {
			return {
				ok: false,
				error: { code: "LOCK_REQUIRED", message: "Active migrate lock required for ledger writes" },
			};
		}
		if (lock.fenceToken !== fenceToken) {
			return {
				ok: false,
				error: { code: "STALE_FENCE", message: "Stale fence token rejected" },
			};
		}
		return null;
	}

	return {
		async lockAcquire({ holderId, ttlMs: _ttlMs }) {
			if (lock && lock.holderId !== holderId) {
				return { ok: true, acquired: false, lock: cloneLock(lock) };
			}
			const fenceToken = (lock?.fenceToken ?? 0) + 1;
			lock = {
				holderId,
				fenceToken,
				acquiredAt: now,
				expiresAt: DEFAULT_EXPIRES,
			};
			return {
				ok: true,
				acquired: true,
				fenceToken,
				lock: cloneLock(lock),
			};
		},

		async lockRenew({ holderId, fenceToken, ttlMs: _ttlMs }) {
			if (!lock) {
				return {
					ok: false,
					error: { code: "LOCK_REQUIRED", message: "No active lock to renew" },
				};
			}
			if (lock.holderId !== holderId || lock.fenceToken !== fenceToken) {
				return {
					ok: false,
					error: {
						code: "STALE_FENCE",
						message: "Fence token or holder does not match current lock",
					},
				};
			}
			lock = { ...lock, expiresAt: DEFAULT_EXPIRES };
			return { ok: true, renewed: true, lock: cloneLock(lock) };
		},

		async lockRelease({ holderId, fenceToken }) {
			if (!lock) {
				return { ok: true, released: false, lock: null };
			}
			if (lock.holderId !== holderId || lock.fenceToken !== fenceToken) {
				return { ok: true, released: false, lock: cloneLock(lock) };
			}
			lock = null;
			return { ok: true, released: true, lock: null };
		},

		async lockStatus({ holderId } = {}) {
			if (!lock) {
				return { ok: true, held: false, lock: null, heldByCaller: false };
			}
			return {
				ok: true,
				held: true,
				lock: cloneLock(lock),
				heldByCaller: holderId !== undefined && lock.holderId === holderId,
			};
		},

		async ledgerGet({ environment } = {}) {
			const rows = environment
				? migrations.filter((m) => m.environment === environment)
				: migrations;
			const visibleSteps = steps.filter((s) => {
				if (environment === undefined) return true;
				return (s.environment ?? legacyEnvById.get(s.migrationId)) === environment;
			});
			return {
				ok: true,
				migrations: rows
					.map(cloneMigration)
					.sort((a, b) =>
						a.id === b.id ? a.environment.localeCompare(b.environment) : a.id.localeCompare(b.id),
					),
				steps: visibleSteps
					.map(cloneStep)
					.sort((a, b) =>
						a.migrationId === b.migrationId
							? a.stepIndex === b.stepIndex
								? (a.environment ?? "").localeCompare(b.environment ?? "")
								: a.stepIndex - b.stepIndex
							: a.migrationId.localeCompare(b.migrationId),
					),
			};
		},

		async ledgerRecordMigration(input) {
			const fence = requireFence(input.fenceToken);
			if (fence) return fence;

			const migration: MigrationRecord = {
				id: input.id,
				checksum: input.checksum,
				status: input.status,
				appliedAt: input.appliedAt ?? now,
				environment: input.environment,
				lastError: input.lastError ?? null,
				...(input.approvedBy !== undefined ? { approvedBy: input.approvedBy } : {}),
				...(input.backupRef !== undefined ? { backupRef: input.backupRef } : {}),
			};
			const idx = migrations.findIndex(
				(m) => m.id === input.id && m.environment === input.environment,
			);
			if (idx >= 0) migrations[idx] = migration;
			else migrations.push(migration);
			return { ok: true, migration: cloneMigration(migration) };
		},

		async ledgerRecordStep(input) {
			const fence = requireFence(input.fenceToken);
			if (fence) return fence;

			const { environment } = input;
			const matches = (s: StepRecord, env: string | undefined): boolean =>
				s.migrationId === input.migrationId &&
				s.stepIndex === input.stepIndex &&
				s.environment === env;
			let idx = steps.findIndex((s) => matches(s, environment));
			if (idx < 0 && environment !== undefined && ownsLegacyRow(input.migrationId, environment)) {
				// Adopt the matching legacy (unscoped) row into this environment.
				idx = steps.findIndex((s) => matches(s, undefined));
			}
			const prev = idx >= 0 ? steps[idx] : undefined;
			const step: StepRecord = {
				migrationId: input.migrationId,
				stepIndex: input.stepIndex,
				status: input.status,
				attemptCount: (prev?.attemptCount ?? 0) + 1,
				lastError: input.lastError ?? null,
				updatedAt: now,
				...(environment !== undefined ? { environment } : {}),
			};
			if (idx >= 0) steps[idx] = step;
			else steps.push(step);
			return { ok: true, step: cloneStep(step) };
		},

		async ledgerGetBackfillCheckpoint({ migrationId, stepIndex, environment }) {
			let hit = checkpoints.get(checkpointKey(migrationId, stepIndex, environment));
			if (!hit && environment !== undefined && ownsLegacyRow(migrationId, environment)) {
				hit = checkpoints.get(checkpointKey(migrationId, stepIndex));
			}
			return {
				ok: true,
				checkpoint: hit ? cloneCheckpoint(hit) : null,
			};
		},

		async ledgerPutBackfillCheckpoint({ fenceToken, checkpoint, environment }) {
			const fence = requireFence(fenceToken);
			if (fence) return fence;
			const stored = cloneCheckpoint(checkpoint);
			checkpoints.set(
				checkpointKey(checkpoint.migrationId, checkpoint.stepIndex, environment),
				stored,
			);
			if (environment !== undefined && ownsLegacyRow(checkpoint.migrationId, environment)) {
				checkpoints.delete(checkpointKey(checkpoint.migrationId, checkpoint.stepIndex));
			}
			return { ok: true, checkpoint: cloneCheckpoint(stored) };
		},

		async ledgerClearBackfillCheckpoint({ fenceToken, migrationId, stepIndex, environment }) {
			const fence = requireFence(fenceToken);
			if (fence) return fence;
			let cleared = checkpoints.delete(checkpointKey(migrationId, stepIndex, environment));
			if (environment !== undefined && ownsLegacyRow(migrationId, environment)) {
				cleared = checkpoints.delete(checkpointKey(migrationId, stepIndex)) || cleared;
			}
			return { ok: true, cleared };
		},

		async drift(_input) {
			return {
				ok: true,
				equal: driftReply.equal,
				...(driftReply.liveChecksum !== undefined ? { liveChecksum: driftReply.liveChecksum } : {}),
				...(driftReply.submittedChecksum !== undefined
					? { submittedChecksum: driftReply.submittedChecksum }
					: {}),
				...(driftReply.details !== undefined ? { details: driftReply.details } : {}),
			};
		},
	};
}
