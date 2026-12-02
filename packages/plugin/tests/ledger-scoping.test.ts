import type { PluginContext } from "emdash/plugin";
import { describe, expect, it } from "vitest";
import {
	clearBackfillCheckpoint,
	getBackfillCheckpoint,
	getLedger,
	putBackfillCheckpoint,
	recordMigration,
	recordStep,
} from "../src/ledger.js";
import { LOCK_KV_KEY } from "../src/types.js";

/** Minimal in-memory StorageBag with equality `where` and cursor paging (page size honoured). */
function createBag() {
	const rows = new Map<string, unknown>();
	return {
		rows,
		get: async (id: string) => rows.get(id) ?? null,
		put: async (id: string, data: unknown) => {
			rows.set(id, data);
		},
		delete: async (id: string) => rows.delete(id),
		query: async (options?: {
			limit?: number;
			cursor?: string;
			where?: Record<string, string | number | boolean>;
		}) => {
			const all = [...rows.entries()]
				.filter(([, data]) =>
					Object.entries(options?.where ?? {}).every(
						([k, v]) => (data as Record<string, unknown>)[k] === v,
					),
				)
				.map(([id, data]) => ({ id, data }));
			const start = options?.cursor ? Number(options.cursor) : 0;
			const limit = options?.limit ?? 100;
			const items = all.slice(start, start + limit);
			const next = start + limit;
			return { items, nextCursor: next < all.length ? String(next) : null };
		},
	};
}

function createCtx() {
	const storage = {
		migrations: createBag(),
		steps: createBag(),
		backfill_checkpoints: createBag(),
	};
	const lock = {
		holderId: "t",
		fenceToken: 1,
		acquiredAt: new Date().toISOString(),
		expiresAt: new Date(Date.now() + 60_000).toISOString(),
	};
	const ctx = {
		storage,
		kv: { get: async (key: string) => (key === LOCK_KV_KEY ? lock : null) },
	} as unknown as PluginContext;
	return { ctx, storage, fenceToken: 1 };
}

const checkpoint = (migrationId: string, stepIndex: number, cursor: string) => ({
	migrationId,
	stepIndex,
	stepId: "bf",
	locale: "en",
	cursor,
	completedLocales: [],
	writtenGroups: [],
	counters: { visited: 1, updated: 1, published: 0, skippedNoop: 0, conflictsRetried: 0 },
	preservedDrafts: [],
	updatedAt: "2026-06-01T12:00:00.000Z",
});

function legacyMigration(id: string, environment: string) {
	return {
		id,
		checksum: "legacy",
		status: "applied" as const,
		environment,
		appliedAt: "2026-01-01T00:00:00.000Z",
		lastError: null,
	};
}

function legacyStep(migrationId: string, stepIndex: number, attemptCount = 1) {
	return {
		migrationId,
		stepIndex,
		status: "applied" as const,
		attemptCount,
		lastError: null,
		updatedAt: "2026-01-01T00:00:00.000Z",
	};
}

describe("ledger environment scoping", () => {
	it("keeps migration rows for the same id in two environments", async () => {
		const { ctx, fenceToken } = createCtx();
		await recordMigration(ctx, {
			fenceToken,
			id: "m1",
			checksum: "a",
			status: "applied",
			environment: "staging",
		});
		await recordMigration(ctx, {
			fenceToken,
			id: "m1",
			checksum: "b",
			status: "failed",
			environment: "prod",
		});

		const staging = await getLedger(ctx, "staging");
		const prod = await getLedger(ctx, "prod");
		expect(staging).toMatchObject({
			ok: true,
			migrations: [expect.objectContaining({ id: "m1", checksum: "a", status: "applied" })],
		});
		expect(prod).toMatchObject({
			ok: true,
			migrations: [expect.objectContaining({ id: "m1", checksum: "b", status: "failed" })],
		});

		const all = await getLedger(ctx);
		expect(all.ok && all.migrations).toHaveLength(2);
	});

	it("scopes step rows (and attempt counts) per environment", async () => {
		const { ctx, fenceToken } = createCtx();
		const base = { fenceToken, migrationId: "m1", stepIndex: 0 };
		await recordStep(ctx, { ...base, status: "applied", environment: "staging" });
		await recordStep(ctx, { ...base, status: "applied", environment: "staging" });
		const prod = await recordStep(ctx, {
			...base,
			status: "failed",
			lastError: "boom",
			environment: "prod",
		});
		expect(prod).toMatchObject({ ok: true, step: { attemptCount: 1, status: "failed" } });

		const staging = await getLedger(ctx, "staging");
		expect(staging.ok && staging.steps).toEqual([
			expect.objectContaining({ migrationId: "m1", status: "applied", attemptCount: 2 }),
		]);
		const prodLedger = await getLedger(ctx, "prod");
		expect(prodLedger.ok && prodLedger.steps).toEqual([
			expect.objectContaining({ migrationId: "m1", status: "failed", attemptCount: 1 }),
		]);
		const other = await getLedger(ctx, "other");
		expect(other.ok && other.steps).toEqual([]);
	});

	it("reads legacy rows for the environment they belong to, without double counting", async () => {
		const { ctx, storage, fenceToken } = createCtx();
		storage.migrations.rows.set("m1", legacyMigration("m1", "staging"));
		storage.steps.rows.set("m1:0", legacyStep("m1", 0, 3));
		storage.steps.rows.set("m1:1", legacyStep("m1", 1));

		const staging = await getLedger(ctx, "staging");
		expect(staging.ok && staging.migrations.map((m) => m.id)).toEqual(["m1"]);
		expect(staging.ok && staging.steps.map((s) => s.stepIndex)).toEqual([0, 1]);

		const prod = await getLedger(ctx, "prod");
		expect(prod.ok && prod.migrations).toEqual([]);
		expect(prod.ok && prod.steps).toEqual([]);

		// Re-recording in the owning env migrates the legacy rows: one row each, no double count.
		await recordMigration(ctx, {
			fenceToken,
			id: "m1",
			checksum: "legacy",
			status: "applied",
			environment: "staging",
		});
		const step = await recordStep(ctx, {
			fenceToken,
			migrationId: "m1",
			stepIndex: 0,
			status: "applied",
			environment: "staging",
		});
		expect(step).toMatchObject({ ok: true, step: { attemptCount: 4 } });

		const after = await getLedger(ctx, "staging");
		expect(after.ok && after.migrations).toHaveLength(1);
		expect(after.ok && after.steps.map((s) => s.stepIndex)).toEqual([0, 1]);
		expect(storage.steps.rows.has("m1:0")).toBe(false);
		// Legacy migration row stays as the attribution anchor for still-legacy steps (m1:1).
		expect(storage.migrations.rows.has("m1")).toBe(true);

		// Unfiltered read also lists each logical row once.
		const all = await getLedger(ctx);
		expect(all.ok && all.migrations).toHaveLength(1);
		expect(all.ok && all.steps).toHaveLength(2);
	});

	it("does not let a legacy row of another environment block a new scoped record", async () => {
		const { ctx, storage, fenceToken } = createCtx();
		storage.migrations.rows.set("m1", legacyMigration("m1", "staging"));
		storage.steps.rows.set("m1:0", legacyStep("m1", 0, 5));

		await recordMigration(ctx, {
			fenceToken,
			id: "m1",
			checksum: "prod-sum",
			status: "applied",
			environment: "prod",
		});
		const step = await recordStep(ctx, {
			fenceToken,
			migrationId: "m1",
			stepIndex: 0,
			status: "applied",
			environment: "prod",
		});
		expect(step).toMatchObject({ ok: true, step: { attemptCount: 1 } });

		// Staging's legacy rows are untouched.
		expect(storage.migrations.rows.has("m1")).toBe(true);
		expect(storage.steps.rows.has("m1:0")).toBe(true);
		const staging = await getLedger(ctx, "staging");
		expect(staging.ok && staging.migrations).toEqual([
			expect.objectContaining({ checksum: "legacy" }),
		]);
		expect(staging.ok && staging.steps).toEqual([expect.objectContaining({ attemptCount: 5 })]);
		const prod = await getLedger(ctx, "prod");
		expect(prod.ok && prod.migrations).toEqual([expect.objectContaining({ checksum: "prod-sum" })]);
		expect(prod.ok && prod.steps).toEqual([expect.objectContaining({ attemptCount: 1 })]);
	});

	it("keeps writing legacy-keyed step rows when no environment is supplied (older callers)", async () => {
		const { ctx, storage, fenceToken } = createCtx();
		await recordStep(ctx, { fenceToken, migrationId: "m1", stepIndex: 0, status: "applied" });
		expect(storage.steps.rows.has("m1:0")).toBe(true);
	});

	it("scopes backfill checkpoints per environment and falls back to a matching legacy row", async () => {
		const { ctx, storage, fenceToken } = createCtx();
		await putBackfillCheckpoint(ctx, {
			fenceToken,
			environment: "staging",
			checkpoint: checkpoint("m1", 1_000_000, "staging-cursor"),
		});
		await putBackfillCheckpoint(ctx, {
			fenceToken,
			environment: "prod",
			checkpoint: checkpoint("m1", 1_000_000, "prod-cursor"),
		});

		const staging = await getBackfillCheckpoint(ctx, "m1", 1_000_000, "staging");
		const prod = await getBackfillCheckpoint(ctx, "m1", 1_000_000, "prod");
		expect(staging.ok && staging.checkpoint?.cursor).toBe("staging-cursor");
		expect(prod.ok && prod.checkpoint?.cursor).toBe("prod-cursor");

		const cleared = await clearBackfillCheckpoint(ctx, {
			fenceToken,
			environment: "staging",
			migrationId: "m1",
			stepIndex: 1_000_000,
		});
		expect(cleared).toMatchObject({ ok: true, cleared: true });
		const stagingAfter = await getBackfillCheckpoint(ctx, "m1", 1_000_000, "staging");
		const prodAfter = await getBackfillCheckpoint(ctx, "m1", 1_000_000, "prod");
		expect(stagingAfter.ok && stagingAfter.checkpoint).toBeNull();
		expect(prodAfter.ok && prodAfter.checkpoint?.cursor).toBe("prod-cursor");

		// Legacy row (old key, no environment on the record): visible only to its owning env.
		storage.backfill_checkpoints.rows.set("m2:7", checkpoint("m2", 7, "legacy-cursor"));
		storage.migrations.rows.set("m2", legacyMigration("m2", "staging"));
		const owner = await getBackfillCheckpoint(ctx, "m2", 7, "staging");
		const stranger = await getBackfillCheckpoint(ctx, "m2", 7, "prod");
		expect(owner.ok && owner.checkpoint?.cursor).toBe("legacy-cursor");
		expect(stranger.ok && stranger.checkpoint).toBeNull();

		// Callers that do not pass an environment keep the legacy key.
		const unscoped = await getBackfillCheckpoint(ctx, "m2", 7);
		expect(unscoped.ok && unscoped.checkpoint?.cursor).toBe("legacy-cursor");

		// Clearing in the owning env removes the legacy row too.
		const clearedLegacy = await clearBackfillCheckpoint(ctx, {
			fenceToken,
			environment: "staging",
			migrationId: "m2",
			stepIndex: 7,
		});
		expect(clearedLegacy).toMatchObject({ ok: true, cleared: true });
		expect(storage.backfill_checkpoints.rows.has("m2:7")).toBe(false);
	});
});
