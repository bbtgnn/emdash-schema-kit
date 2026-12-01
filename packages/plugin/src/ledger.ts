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

function checkpointId(migrationId: string, stepIndex: number): string {
	return `${migrationId}:${stepIndex}`;
}

function asStorage(ctx: PluginContext): StorageCtx {
	return ctx as StorageCtx;
}

async function listAll<T>(collection: StorageBag, where?: Record<string, string>): Promise<T[]> {
	const out: T[] = [];
	let cursor: string | undefined;
	for (;;) {
		const page = await collection.query({
			...(where ? { where } : {}),
			limit: 100,
			...(cursor ? { cursor } : {}),
		});
		for (const item of page.items) out.push(item.data as T);
		if (!page.nextCursor) break;
		cursor = page.nextCursor;
	}
	return out;
}

export async function getLedger(
	ctx: PluginContext,
	environment?: string,
): Promise<RouteResult<{ migrations: MigrationRecord[]; steps: StepRecord[] }>> {
	const storage = asStorage(ctx);
	const migrations = await listAll<MigrationRecord>(
		storage.storage.migrations,
		environment ? { environment } : undefined,
	);
	const steps = await listAll<StepRecord>(storage.storage.steps);
	migrations.sort((a, b) => a.id.localeCompare(b.id));
	steps.sort((a, b) =>
		a.migrationId === b.migrationId
			? a.stepIndex - b.stepIndex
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
	await storage.storage.migrations.put(migration.id, migration);
	return { ok: true, migration };
}

export type RecordStepInput = {
	fenceToken: number;
	migrationId: string;
	stepIndex: number;
	status: StepStatus;
	lastError?: string | null;
};

export async function recordStep(
	ctx: PluginContext,
	input: RecordStepInput,
): Promise<RouteResult<{ step: StepRecord }>> {
	const fence = await assertActiveFence(ctx, input.fenceToken);
	if (!fence.ok) return fence;

	const storage = asStorage(ctx);
	const id = `${input.migrationId}:${input.stepIndex}`;
	const existing = await storage.storage.steps.get(id);
	const prev = (existing as StepRecord | null) ?? null;
	const step: StepRecord = {
		migrationId: input.migrationId,
		stepIndex: input.stepIndex,
		status: input.status,
		attemptCount: (prev?.attemptCount ?? 0) + 1,
		lastError: input.lastError ?? null,
		updatedAt: new Date().toISOString(),
	};
	await storage.storage.steps.put(id, step);
	return { ok: true, step };
}

export async function getBackfillCheckpoint(
	ctx: PluginContext,
	migrationId: string,
	stepIndex: number,
): Promise<RouteResult<{ checkpoint: BackfillCheckpointRecord | null }>> {
	const storage = asStorage(ctx);
	const existing = await storage.storage.backfill_checkpoints.get(
		checkpointId(migrationId, stepIndex),
	);
	return {
		ok: true,
		checkpoint: (existing as BackfillCheckpointRecord | null) ?? null,
	};
}

export type PutBackfillCheckpointInput = {
	fenceToken: number;
	checkpoint: BackfillCheckpointRecord;
};

export async function putBackfillCheckpoint(
	ctx: PluginContext,
	input: PutBackfillCheckpointInput,
): Promise<RouteResult<{ checkpoint: BackfillCheckpointRecord }>> {
	const fence = await assertActiveFence(ctx, input.fenceToken);
	if (!fence.ok) return fence;

	const storage = asStorage(ctx);
	const checkpoint = input.checkpoint;
	await storage.storage.backfill_checkpoints.put(
		checkpointId(checkpoint.migrationId, checkpoint.stepIndex),
		checkpoint,
	);
	return { ok: true, checkpoint };
}

export type ClearBackfillCheckpointInput = {
	fenceToken: number;
	migrationId: string;
	stepIndex: number;
};

export async function clearBackfillCheckpoint(
	ctx: PluginContext,
	input: ClearBackfillCheckpointInput,
): Promise<RouteResult<{ cleared: boolean }>> {
	const fence = await assertActiveFence(ctx, input.fenceToken);
	if (!fence.ok) return fence;

	const storage = asStorage(ctx);
	const cleared = await storage.storage.backfill_checkpoints.delete(
		checkpointId(input.migrationId, input.stepIndex),
	);
	return { ok: true, cleared };
}
