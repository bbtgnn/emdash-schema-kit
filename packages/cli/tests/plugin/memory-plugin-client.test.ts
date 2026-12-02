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
	describe("environment scoping", () => {
		const cp = (cursor: string) => ({
			migrationId: "m1",
			stepIndex: 1_000_000,
			stepId: "bf",
			locale: "en",
			cursor,
			completedLocales: [],
			writtenGroups: [],
			counters: { visited: 0, updated: 0, published: 0, skippedNoop: 0, conflictsRetried: 0 },
			preservedDrafts: [],
			updatedAt: "2026-01-01T00:00:00.000Z",
		});

		async function locked() {
			const client = createMemoryPluginClient();
			const acquired = await client.lockAcquire({ holderId: "h" });
			if (!acquired.ok || acquired.fenceToken === undefined) throw new Error("lock");
			return { client, fenceToken: acquired.fenceToken };
		}

		it("keeps steps and migrations of two environments separate", async () => {
			const { client, fenceToken } = await locked();
			for (const environment of ["staging", "prod"]) {
				await client.ledgerRecordMigration({
					fenceToken,
					id: "m1",
					checksum: "sha256:a",
					status: "applied",
					environment,
				});
			}
			await client.ledgerRecordStep({
				fenceToken,
				environment: "staging",
				migrationId: "m1",
				stepIndex: 0,
				status: "applied",
			});

			const staging = await client.ledgerGet({ environment: "staging" });
			const prod = await client.ledgerGet({ environment: "prod" });
			expect(staging.ok && staging.steps).toHaveLength(1);
			expect(prod.ok && prod.steps).toHaveLength(0);
			expect(staging.ok && staging.migrations.map((m) => m.environment)).toEqual(["staging"]);
			expect(prod.ok && prod.migrations.map((m) => m.environment)).toEqual(["prod"]);

			await client.ledgerRecordStep({
				fenceToken,
				environment: "prod",
				migrationId: "m1",
				stepIndex: 0,
				status: "failed",
				lastError: "boom",
			});
			const stagingAfter = await client.ledgerGet({ environment: "staging" });
			const prodAfter = await client.ledgerGet({ environment: "prod" });
			expect(stagingAfter.ok && stagingAfter.steps.map((s) => s.status)).toEqual(["applied"]);
			expect(prodAfter.ok && prodAfter.steps.map((s) => s.status)).toEqual(["failed"]);
			expect(stagingAfter.ok && stagingAfter.steps[0]?.attemptCount).toBe(1);
		});

		it("keeps backfill checkpoints of two environments separate", async () => {
			const { client, fenceToken } = await locked();
			await client.ledgerPutBackfillCheckpoint({
				fenceToken,
				environment: "staging",
				checkpoint: cp("s"),
			});
			await client.ledgerPutBackfillCheckpoint({
				fenceToken,
				environment: "prod",
				checkpoint: cp("p"),
			});
			const get = async (environment: string) => {
				const res = await client.ledgerGetBackfillCheckpoint({
					environment,
					migrationId: "m1",
					stepIndex: 1_000_000,
				});
				return res.ok ? res.checkpoint?.cursor : "ERR";
			};
			expect(await get("staging")).toBe("s");
			expect(await get("prod")).toBe("p");

			await client.ledgerClearBackfillCheckpoint({
				fenceToken,
				environment: "staging",
				migrationId: "m1",
				stepIndex: 1_000_000,
			});
			expect(await get("staging")).toBeUndefined();
			expect(await get("prod")).toBe("p");
		});

		it("attributes seeded legacy steps/checkpoints to the owning environment only", async () => {
			const client = createMemoryPluginClient({
				migrations: [
					{
						id: "m1",
						checksum: "sha256:a",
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
				checkpoints: [cp("legacy")],
			});
			const staging = await client.ledgerGet({ environment: "staging" });
			const prod = await client.ledgerGet({ environment: "prod" });
			expect(staging.ok && staging.steps).toHaveLength(1);
			expect(prod.ok && prod.steps).toHaveLength(0);

			const read = async (environment: string) => {
				const res = await client.ledgerGetBackfillCheckpoint({
					environment,
					migrationId: "m1",
					stepIndex: 1_000_000,
				});
				return res.ok ? res.checkpoint?.cursor : "ERR";
			};
			expect(await read("staging")).toBe("legacy");
			expect(await read("prod")).toBeUndefined();
		});
	});
});
