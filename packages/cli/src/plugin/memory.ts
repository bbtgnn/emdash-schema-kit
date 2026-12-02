import type {
	BackfillCheckpointRecord,
	LockRecord,
	MigrationRecord,
	PluginClient,
	PluginResult,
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

function checkpointKey(migrationId: string, stepIndex: number): string {
	return `${migrationId}:${stepIndex}`;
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
	const steps = (seed.steps ?? []).map(cloneStep);
	const checkpoints = new Map<string, BackfillCheckpointRecord>();
	for (const c of seed.checkpoints ?? []) {
		checkpoints.set(checkpointKey(c.migrationId, c.stepIndex), cloneCheckpoint(c));
	}
	let lock: LockRecord | null =
		seed.lock === undefined ? null : seed.lock === null ? null : cloneLock(seed.lock);
	const driftReply: MemoryPluginDrift = seed.drift ?? { equal: true };

	function requireFence(fenceToken: number): PluginResult<Record<string, never>> | null {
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
					error: { code: "STALE_FENCE", message: "Fence token or holder does not match current lock" },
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
			return {
				ok: true,
				migrations: rows.map(cloneMigration).sort((a, b) => a.id.localeCompare(b.id)),
				steps: steps
					.map(cloneStep)
					.sort((a, b) =>
						a.migrationId === b.migrationId
							? a.stepIndex - b.stepIndex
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
			const idx = migrations.findIndex((m) => m.id === input.id);
			if (idx >= 0) migrations[idx] = migration;
			else migrations.push(migration);
			return { ok: true, migration: cloneMigration(migration) };
		},

		async ledgerRecordStep(input) {
			const fence = requireFence(input.fenceToken);
			if (fence) return fence;

			const idx = steps.findIndex(
				(s) => s.migrationId === input.migrationId && s.stepIndex === input.stepIndex,
			);
			const prev = idx >= 0 ? steps[idx] : undefined;
			const step: StepRecord = {
				migrationId: input.migrationId,
				stepIndex: input.stepIndex,
				status: input.status,
				attemptCount: (prev?.attemptCount ?? 0) + 1,
				lastError: input.lastError ?? null,
				updatedAt: now,
			};
			if (idx >= 0) steps[idx] = step;
			else steps.push(step);
			return { ok: true, step: cloneStep(step) };
		},

		async ledgerGetBackfillCheckpoint({ migrationId, stepIndex }) {
			const hit = checkpoints.get(checkpointKey(migrationId, stepIndex));
			return {
				ok: true,
				checkpoint: hit ? cloneCheckpoint(hit) : null,
			};
		},

		async ledgerPutBackfillCheckpoint({ fenceToken, checkpoint }) {
			const fence = requireFence(fenceToken);
			if (fence) return fence;
			const stored = cloneCheckpoint(checkpoint);
			checkpoints.set(checkpointKey(checkpoint.migrationId, checkpoint.stepIndex), stored);
			return { ok: true, checkpoint: cloneCheckpoint(stored) };
		},

		async ledgerClearBackfillCheckpoint({ fenceToken, migrationId, stepIndex }) {
			const fence = requireFence(fenceToken);
			if (fence) return fence;
			const key = checkpointKey(migrationId, stepIndex);
			const cleared = checkpoints.delete(key);
			return { ok: true, cleared };
		},

		async drift(_input) {
			return {
				ok: true,
				equal: driftReply.equal,
				...(driftReply.liveChecksum !== undefined
					? { liveChecksum: driftReply.liveChecksum }
					: {}),
				...(driftReply.submittedChecksum !== undefined
					? { submittedChecksum: driftReply.submittedChecksum }
					: {}),
				...(driftReply.details !== undefined ? { details: driftReply.details } : {}),
			};
		},
	};
}
