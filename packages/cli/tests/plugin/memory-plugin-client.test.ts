import { describe, expect, it } from "vitest";
import { createMemoryPluginClient } from "../../src/plugin/memory.js";
import type { PluginClient } from "../../src/plugin/plugin-client.js";

describe("MemoryPluginClient", () => {
	it("exposes the PluginClient shape", () => {
		const client: PluginClient = createMemoryPluginClient();
		expect(client).toHaveProperty("lockAcquire");
		expect(client).toHaveProperty("ledgerGet");
		expect(client).toHaveProperty("ledgerRecordMigration");
		expect(client).toHaveProperty("ledgerGetBackfillCheckpoint");
		expect(client).toHaveProperty("drift");
	});

	it("seeds ledger rows and filters by environment", async () => {
		const client = createMemoryPluginClient({
			migrations: [
				{
					id: "m1",
					checksum: "sha256:a",
					status: "applied",
					appliedAt: "2026-01-01T00:00:00.000Z",
					environment: "local",
					lastError: null,
				},
				{
					id: "m2",
					checksum: "sha256:b",
					status: "applied",
					appliedAt: "2026-01-01T00:00:00.000Z",
					environment: "staging",
					lastError: null,
				},
			],
			steps: [
				{
					migrationId: "m1",
					stepIndex: 0,
					status: "applied",
					attemptCount: 1,
					lastError: null,
					updatedAt: "2026-01-01T00:00:00.000Z",
				},
			],
		});

		const local = await client.ledgerGet({ environment: "local" });
		expect(local).toMatchObject({
			ok: true,
			migrations: [{ id: "m1", environment: "local" }],
			steps: [{ migrationId: "m1", stepIndex: 0 }],
		});
	});

	it("acquires a lock, fence-gates ledger writes, then releases", async () => {
		const client = createMemoryPluginClient();

		const denied = await client.ledgerRecordMigration({
			fenceToken: 1,
			id: "m1",
			checksum: "sha256:x",
			status: "applied",
			environment: "local",
		});
		expect(denied).toEqual({
			ok: false,
			error: { code: "LOCK_REQUIRED", message: "Active migrate lock required for ledger writes" },
		});

		const acquired = await client.lockAcquire({ holderId: "h1" });
		expect(acquired).toMatchObject({ ok: true, acquired: true, fenceToken: 1 });
		if (!acquired.ok || !acquired.acquired || acquired.fenceToken === undefined) return;

		const stale = await client.ledgerRecordStep({
			fenceToken: acquired.fenceToken + 1,
			migrationId: "m1",
			stepIndex: 0,
			status: "applied",
		});
		expect(stale).toMatchObject({ ok: false, error: { code: "STALE_FENCE" } });

		const recorded = await client.ledgerRecordMigration({
			fenceToken: acquired.fenceToken,
			id: "m1",
			checksum: "sha256:x",
			status: "applied",
			environment: "local",
		});
		expect(recorded).toMatchObject({
			ok: true,
			migration: { id: "m1", status: "applied" },
		});

		await client.lockRelease({ holderId: "h1", fenceToken: acquired.fenceToken });
		const status = await client.lockStatus();
		expect(status).toMatchObject({ ok: true, held: false, lock: null });
	});

	it("refuses acquire when another holder already owns the lock", async () => {
		const client = createMemoryPluginClient({
			lock: {
				holderId: "other",
				fenceToken: 9,
				acquiredAt: "2026-01-01T00:00:00.000Z",
				expiresAt: "2099-01-01T00:00:00.000Z",
			},
		});
		const result = await client.lockAcquire({ holderId: "me" });
		expect(result).toMatchObject({
			ok: true,
			acquired: false,
			lock: { holderId: "other", fenceToken: 9 },
		});
	});

	it("stores and clears backfill checkpoints behind the fence", async () => {
		const client = createMemoryPluginClient();
		const acquired = await client.lockAcquire({ holderId: "h1" });
		expect(acquired.ok && acquired.acquired).toBe(true);
		if (!acquired.ok || acquired.fenceToken === undefined) return;

		const checkpoint = {
			migrationId: "m1",
			stepIndex: 1000,
			stepId: "bf-1",
			locale: "en",
			completedLocales: [] as string[],
			writtenGroups: [] as string[],
			counters: {
				visited: 1,
				updated: 0,
				published: 0,
				skippedNoop: 0,
				conflictsRetried: 0,
			},
			preservedDrafts: [] as { collection: string; id: string; locale?: string }[],
			updatedAt: "2026-01-01T00:00:00.000Z",
		};

		const put = await client.ledgerPutBackfillCheckpoint({
			fenceToken: acquired.fenceToken,
			checkpoint,
		});
		expect(put).toMatchObject({ ok: true, checkpoint: { migrationId: "m1", stepIndex: 1000 } });

		const got = await client.ledgerGetBackfillCheckpoint({
			migrationId: "m1",
			stepIndex: 1000,
		});
		expect(got).toMatchObject({ ok: true, checkpoint: { stepId: "bf-1" } });

		const cleared = await client.ledgerClearBackfillCheckpoint({
			fenceToken: acquired.fenceToken,
			migrationId: "m1",
			stepIndex: 1000,
		});
		expect(cleared).toEqual({ ok: true, cleared: true });

		const empty = await client.ledgerGetBackfillCheckpoint({
			migrationId: "m1",
			stepIndex: 1000,
		});
		expect(empty).toEqual({ ok: true, checkpoint: null });
	});
});
