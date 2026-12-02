import type { PluginContext } from "emdash/plugin";
import { assertActiveFence } from "./lock.js";
import type {
	BackfillCheckpointRecord,
	MigrationRecord,
	MigrationStatus,
	RouteResult,
	StepRecord,
	StepStatus,
} from "./types.js";

type StorageBag = {
	get: (id: string) => Promise<unknown>;
	put: (id: string, data: unknown) => Promise<void>;
	delete: (id: string) => Promise<boolean>;
	query: (options?: {
		limit?: number;
		cursor?: string;
		where?: Record<string, string | number | boolean>;
	}) => Promise<{
		items: Array<{ id: string; data: unknown }>;
		nextCursor?: string | null;
	}>;
};

type StorageCtx = PluginContext & {
	storage: {
		migrations: StorageBag;
		steps: StorageBag;
		backfill_checkpoints: StorageBag;
	};
};

/**
 * Environment scoping (bug B).
 *
 * Two `--env` labels can point at the same site, so rows must not be keyed by migration id
 * alone. Scoped rows are keyed `env:<encoded environment>:<legacy key>`; every record also
 * stores its `environment`. Legacy rows (old keys, no `environment` on step/checkpoint
 * records) stay readable: a legacy migration row carries its own `environment`, and legacy
 * step/checkpoint rows are attributed to the environment of the legacy migration row with the
 * same id. Step/checkpoint writes in a given environment migrate the matching legacy row
 * (delete after the scoped put); legacy migration rows are kept as the attribution anchor and
 * deduped against scoped rows on read, so nothing is counted twice. Callers that do not pass an environment keep using
 * the legacy keys (older CLIs).
 */
export type ScopedStepRecord = StepRecord & { environment?: string };

function scopePrefix(environment: string): string {
	return `env:${encodeURIComponent(environment)}:`;
}

function migrationKey(environment: string, migrationId: string): string {
	return `${scopePrefix(environment)}${migrationId}`;
}

function legacyStepKey(migrationId: string, stepIndex: number): string {
	return `${migrationId}:${stepIndex}`;
}

function stepKey(environment: string, migrationId: string, stepIndex: number): string {
	return `${scopePrefix(environment)}${legacyStepKey(migrationId, stepIndex)}`;
}

function checkpointId(migrationId: string, stepIndex: number, environment?: string): string {
	const legacy = legacyStepKey(migrationId, stepIndex);
	return environment === undefined ? legacy : `${scopePrefix(environment)}${legacy}`;
}

function asStorage(ctx: PluginContext): StorageCtx {
	return ctx as StorageCtx;
}

async function listItems<T>(
	collection: StorageBag,
	where?: Record<string, string>,
): Promise<Array<{ id: string; data: T }>> {
	const out: Array<{ id: string; data: T }> = [];
	let cursor: string | undefined;
	for (;;) {
		const page = await collection.query({
			...(where ? { where } : {}),
			limit: 100,
			...(cursor ? { cursor } : {}),
		});
		for (const item of page.items) out.push({ id: item.id, data: item.data as T });
		if (!page.nextCursor) break;
		cursor = page.nextCursor;
	}
	return out;
}

/** True when the legacy-keyed migration row `migrationId` belongs to `environment`. */
async function ownsLegacyRow(
	storage: StorageCtx,
	migrationId: string,
	environment: string,
): Promise<boolean> {
	const legacy = (await storage.storage.migrations.get(migrationId)) as MigrationRecord | null;
	return legacy?.environment === environment;
}

export async function getLedger(
	ctx: PluginContext,
	environment?: string,
): Promise<RouteResult<{ migrations: MigrationRecord[]; steps: ScopedStepRecord[] }>> {
	const storage = asStorage(ctx);
	const migrationItems = await listItems<MigrationRecord>(
		storage.storage.migrations,
		environment ? { environment } : undefined,
	);

	// Dedupe per (environment, id), preferring the scoped row over its legacy twin.
	const migrationByKey = new Map<string, { scoped: boolean; data: MigrationRecord }>();
	const legacyEnvById = new Map<string, string>();
	for (const item of migrationItems) {
		const data = item.data;
		const scoped = item.id === migrationKey(data.environment, data.id);
		if (!scoped && item.id === data.id) legacyEnvById.set(data.id, data.environment);
		const key = `${data.environment}\u0000${data.id}`;
		const prev = migrationByKey.get(key);
		if (!prev || (scoped && !prev.scoped)) migrationByKey.set(key, { scoped, data });
	}
	const migrations = [...migrationByKey.values()].map((entry) => entry.data);

	const stepItems = await listItems<ScopedStepRecord>(storage.storage.steps);
	const stepByKey = new Map<string, { scoped: boolean; data: ScopedStepRecord }>();
	for (const item of stepItems) {
		const raw = item.data;
		const scoped = raw.environment !== undefined;
		const effectiveEnv = raw.environment ?? legacyEnvById.get(raw.migrationId);
		if (environment !== undefined && effectiveEnv !== environment) continue;
		const data: ScopedStepRecord =
			!scoped && effectiveEnv !== undefined ? { ...raw, environment: effectiveEnv } : raw;
		const key = `${effectiveEnv ?? ""}\u0000${raw.migrationId}\u0000${raw.stepIndex}`;
		const prev = stepByKey.get(key);
		if (!prev || (scoped && !prev.scoped)) stepByKey.set(key, { scoped, data });
	}
	const steps = [...stepByKey.values()].map((entry) => entry.data);

	migrations.sort((a, b) =>
		a.id === b.id ? a.environment.localeCompare(b.environment) : a.id.localeCompare(b.id),
	);
	steps.sort((a, b) =>
		a.migrationId === b.migrationId
			? a.stepIndex === b.stepIndex
				? (a.environment ?? "").localeCompare(b.environment ?? "")
				: a.stepIndex - b.stepIndex
			: a.migrationId.localeCompare(b.migrationId),
	);
	return { ok: true, migrations, steps };
}

export type RecordMigrationInput = {
	fenceToken: number;
	id: string;
	checksum: string;
	status: MigrationStatus;
	environment: string;
	lastError?: string | null;
	approvedBy?: string | null;
	backupRef?: string | null;
	appliedAt?: string;
};

export async function recordMigration(
	ctx: PluginContext,
	input: RecordMigrationInput,
): Promise<RouteResult<{ migration: MigrationRecord }>> {
	const fence = await assertActiveFence(ctx, input.fenceToken);
	if (!fence.ok) return fence;

	const storage = asStorage(ctx);
	const migration: MigrationRecord = {
		id: input.id,
		checksum: input.checksum,
		status: input.status,
		environment: input.environment,
		appliedAt: input.appliedAt ?? new Date().toISOString(),
		lastError: input.lastError ?? null,
		approvedBy: input.approvedBy ?? null,
		backupRef: input.backupRef ?? null,
	};
	await storage.storage.migrations.put(migrationKey(input.environment, migration.id), migration);
	// The legacy-keyed row (if any) is deliberately kept: it is the only thing attributing
	// legacy step/checkpoint rows to an environment. Reads dedupe it against this scoped row.
	return { ok: true, migration };
}

export type RecordStepInput = {
	fenceToken: number;
	migrationId: string;
	stepIndex: number;
	status: StepStatus;
	lastError?: string | null;
	/** Scopes the row per environment. Omitted → legacy (unscoped) key, for older callers. */
	environment?: string;
};

export async function recordStep(
	ctx: PluginContext,
	input: RecordStepInput,
): Promise<RouteResult<{ step: ScopedStepRecord }>> {
	const fence = await assertActiveFence(ctx, input.fenceToken);
	if (!fence.ok) return fence;

	const storage = asStorage(ctx);
	const { environment } = input;
	const legacyId = legacyStepKey(input.migrationId, input.stepIndex);
	const id =
		environment === undefined ? legacyId : stepKey(environment, input.migrationId, input.stepIndex);

	let prev = ((await storage.storage.steps.get(id)) as ScopedStepRecord | null) ?? null;
	let legacyToDelete = false;
	if (environment !== undefined && !prev) {
		const legacy = ((await storage.storage.steps.get(legacyId)) as ScopedStepRecord | null) ?? null;
		if (legacy && (await ownsLegacyRow(storage, input.migrationId, environment))) {
			prev = legacy;
			legacyToDelete = true;
		}
	}

	const step: ScopedStepRecord = {
		migrationId: input.migrationId,
		stepIndex: input.stepIndex,
		status: input.status,
		attemptCount: (prev?.attemptCount ?? 0) + 1,
		lastError: input.lastError ?? null,
		updatedAt: new Date().toISOString(),
		...(environment !== undefined ? { environment } : {}),
	};
	await storage.storage.steps.put(id, step);
	if (legacyToDelete) await storage.storage.steps.delete(legacyId);
	return { ok: true, step };
}

export async function getBackfillCheckpoint(
	ctx: PluginContext,
	migrationId: string,
	stepIndex: number,
	environment?: string,
): Promise<RouteResult<{ checkpoint: BackfillCheckpointRecord | null }>> {
	const storage = asStorage(ctx);
	const bag = storage.storage.backfill_checkpoints;
	let existing = await bag.get(checkpointId(migrationId, stepIndex, environment));
	if (!existing && environment !== undefined) {
		// Legacy checkpoints carry no environment: attribute via the legacy migration row.
		if (await ownsLegacyRow(storage, migrationId, environment)) {
			existing = await bag.get(checkpointId(migrationId, stepIndex));
		}
	}
	return {
		ok: true,
		checkpoint: (existing as BackfillCheckpointRecord | null) ?? null,
	};
}

export type PutBackfillCheckpointInput = {
	fenceToken: number;
	checkpoint: BackfillCheckpointRecord;
	/** Scopes the row per environment. Omitted → legacy (unscoped) key. */
	environment?: string;
};

export async function putBackfillCheckpoint(
	ctx: PluginContext,
	input: PutBackfillCheckpointInput,
): Promise<RouteResult<{ checkpoint: BackfillCheckpointRecord }>> {
	const fence = await assertActiveFence(ctx, input.fenceToken);
	if (!fence.ok) return fence;

	const storage = asStorage(ctx);
	const { checkpoint, environment } = input;
	const bag = storage.storage.backfill_checkpoints;
	await bag.put(
		checkpointId(checkpoint.migrationId, checkpoint.stepIndex, environment),
		checkpoint,
	);
	if (
		environment !== undefined &&
		(await ownsLegacyRow(storage, checkpoint.migrationId, environment))
	) {
		await bag.delete(checkpointId(checkpoint.migrationId, checkpoint.stepIndex));
	}
	return { ok: true, checkpoint };
}

export type ClearBackfillCheckpointInput = {
	fenceToken: number;
	migrationId: string;
	stepIndex: number;
	/** Scopes the row per environment. Omitted → legacy (unscoped) key. */
	environment?: string;
};

export async function clearBackfillCheckpoint(
	ctx: PluginContext,
	input: ClearBackfillCheckpointInput,
): Promise<RouteResult<{ cleared: boolean }>> {
	const fence = await assertActiveFence(ctx, input.fenceToken);
	if (!fence.ok) return fence;

	const storage = asStorage(ctx);
	const { environment } = input;
	const bag = storage.storage.backfill_checkpoints;
	let cleared = await bag.delete(checkpointId(input.migrationId, input.stepIndex, environment));
	if (environment !== undefined && (await ownsLegacyRow(storage, input.migrationId, environment))) {
		const legacyCleared = await bag.delete(checkpointId(input.migrationId, input.stepIndex));
		cleared = cleared || legacyCleared;
	}
	return { ok: true, cleared };
}
