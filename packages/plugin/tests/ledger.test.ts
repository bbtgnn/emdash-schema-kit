import { createPluginTestHost, type PluginTestHost } from "@emdash-cms/plugin-test";
import { afterEach, describe, expect, it } from "vitest";

let host: PluginTestHost | undefined;

afterEach(async () => {
	await host?.dispose();
	host = undefined;
});

async function acquireFence(h: PluginTestHost, holderId = "cli") {
	const acquired = await h.invokeRoute("lock/acquire", {
		holderId,
		ttlMs: 60_000,
	});
	expect(acquired).toMatchObject({ ok: true, acquired: true });
	return (acquired as { fenceToken: number }).fenceToken;
}

describe("ledger routes", () => {
	it("persists migrations and steps behind a live fence", async () => {
		host = await createPluginTestHost();
		const fenceToken = await acquireFence(host);

		const recorded = await host.invokeRoute("ledger/record-migration", {
			fenceToken,
			id: "20260101_0001",
			checksum: "abc123",
			status: "applied",
			environment: "local",
		});
		expect(recorded).toMatchObject({
			ok: true,
			migration: {
				id: "20260101_0001",
				checksum: "abc123",
				status: "applied",
				environment: "local",
			},
		});

		const step = await host.invokeRoute("ledger/record-step", {
			fenceToken,
			migrationId: "20260101_0001",
			stepIndex: 0,
			status: "applied",
		});
		expect(step).toMatchObject({
			ok: true,
			step: {
				migrationId: "20260101_0001",
				stepIndex: 0,
				status: "applied",
				attemptCount: 1,
			},
		});

		const again = await host.invokeRoute("ledger/record-step", {
			fenceToken,
			migrationId: "20260101_0001",
			stepIndex: 0,
			status: "applied",
		});
		expect(again).toMatchObject({
			ok: true,
			step: { attemptCount: 2 },
		});

		const ledger = await host.invokeRoute("ledger/get", {});
		expect(ledger).toMatchObject({
			ok: true,
			migrations: [expect.objectContaining({ id: "20260101_0001" })],
			steps: [expect.objectContaining({ migrationId: "20260101_0001", stepIndex: 0 })],
		});
	});

	it("keeps the same migration id separate across environments", async () => {
		host = await createPluginTestHost();
		const fenceToken = await acquireFence(host);

		for (const [environment, checksum] of [
			["staging", "aaa"],
			["prod", "bbb"],
		] as const) {
			const recorded = await host.invokeRoute("ledger/record-migration", {
				fenceToken,
				id: "20260101_0001",
				checksum,
				status: "applied",
				environment,
			});
			expect(recorded).toMatchObject({ ok: true, migration: { environment, checksum } });
		}

		const staging = await host.invokeRoute("ledger/get", { environment: "staging" });
		expect(staging).toMatchObject({
			ok: true,
			migrations: [expect.objectContaining({ environment: "staging", checksum: "aaa" })],
		});
		const prod = await host.invokeRoute("ledger/get", { environment: "prod" });
		expect(prod).toMatchObject({
			ok: true,
			migrations: [expect.objectContaining({ environment: "prod", checksum: "bbb" })],
		});
		const all = (await host.invokeRoute("ledger/get", {})) as { migrations: unknown[] };
		expect(all.migrations).toHaveLength(2);
	});

	it("rejects ledger writes with a stale or missing fence", async () => {
		host = await createPluginTestHost();

		const missing = await host.invokeRoute("ledger/record-migration", {
			fenceToken: 1,
			id: "m1",
			checksum: "x",
			status: "applied",
			environment: "ci",
		});
		expect(missing).toMatchObject({
			ok: false,
			error: { code: "LOCK_REQUIRED" },
		});

		const fenceToken = await acquireFence(host, "writer");
		await host.invokeRoute("lock/release", {
			holderId: "writer",
			fenceToken,
		});

		const afterRelease = await host.invokeRoute("ledger/record-step", {
			fenceToken,
			migrationId: "m1",
			stepIndex: 0,
			status: "failed",
			lastError: "boom",
		});
		expect(afterRelease).toMatchObject({
			ok: false,
			error: { code: "LOCK_REQUIRED" },
		});

		const next = await acquireFence(host, "other");
		const stale = await host.invokeRoute("ledger/record-migration", {
			fenceToken: next + 100,
			id: "m2",
			checksum: "y",
			status: "applied",
			environment: "ci",
		});
		expect(stale).toMatchObject({
			ok: false,
			error: { code: "STALE_FENCE" },
		});
	});

	it("persists, reads, and clears backfill checkpoints behind a live fence", async () => {
		host = await createPluginTestHost();
		const fenceToken = await acquireFence(host);

		const checkpoint = {
			migrationId: "20260101_0001",
			stepIndex: 1_000_000,
			stepId: "bf-copy-title",
			locale: "en",
			cursor: "page-2",
			completedLocales: ["de"],
			writtenGroups: ["tg-1"],
			counters: {
				visited: 10,
				updated: 4,
				published: 3,
				skippedNoop: 2,
				conflictsRetried: 1,
			},
			preservedDrafts: [{ collection: "posts", id: "drafty", locale: "en" }],
			updatedAt: "2026-06-01T12:00:00.000Z",
		};

		const put = await host.invokeRoute("ledger/put-backfill-checkpoint", {
			fenceToken,
			checkpoint,
		});
		expect(put).toMatchObject({
			ok: true,
			checkpoint,
		});

		const got = await host.invokeRoute("ledger/get-backfill-checkpoint", {
			migrationId: "20260101_0001",
			stepIndex: 1_000_000,
		});
		expect(got).toMatchObject({
			ok: true,
			checkpoint,
		});

		const missing = await host.invokeRoute("ledger/get-backfill-checkpoint", {
			migrationId: "20260101_0001",
			stepIndex: 1_000_001,
		});
		expect(missing).toMatchObject({
			ok: true,
			checkpoint: null,
		});

		const cleared = await host.invokeRoute("ledger/clear-backfill-checkpoint", {
			fenceToken,
			migrationId: "20260101_0001",
			stepIndex: 1_000_000,
		});
		expect(cleared).toMatchObject({
			ok: true,
			cleared: true,
		});

		const afterClear = await host.invokeRoute("ledger/get-backfill-checkpoint", {
			migrationId: "20260101_0001",
			stepIndex: 1_000_000,
		});
		expect(afterClear).toMatchObject({
			ok: true,
			checkpoint: null,
		});

		const clearedAgain = await host.invokeRoute("ledger/clear-backfill-checkpoint", {
			fenceToken,
			migrationId: "20260101_0001",
			stepIndex: 1_000_000,
		});
		expect(clearedAgain).toMatchObject({
			ok: true,
			cleared: false,
		});
	});

	it("rejects backfill checkpoint put/clear with a stale fence", async () => {
		host = await createPluginTestHost();
		const fenceToken = await acquireFence(host, "writer");
		await host.invokeRoute("lock/release", {
			holderId: "writer",
			fenceToken,
		});

		const checkpoint = {
			migrationId: "m1",
			stepIndex: 0,
			stepId: "bf-1",
			locale: "en",
			completedLocales: [],
			writtenGroups: [],
			counters: {
				visited: 0,
				updated: 0,
				published: 0,
				skippedNoop: 0,
				conflictsRetried: 0,
			},
			preservedDrafts: [],
			updatedAt: "2026-06-01T12:00:00.000Z",
		};

		const putAfterRelease = await host.invokeRoute("ledger/put-backfill-checkpoint", {
			fenceToken,
			checkpoint,
		});
		expect(putAfterRelease).toMatchObject({
			ok: false,
			error: { code: "LOCK_REQUIRED" },
		});

		const next = await acquireFence(host, "other");
		const stalePut = await host.invokeRoute("ledger/put-backfill-checkpoint", {
			fenceToken: next + 100,
			checkpoint,
		});
		expect(stalePut).toMatchObject({
			ok: false,
			error: { code: "STALE_FENCE" },
		});

		const staleClear = await host.invokeRoute("ledger/clear-backfill-checkpoint", {
			fenceToken: next + 100,
			migrationId: "m1",
			stepIndex: 0,
		});
		expect(staleClear).toMatchObject({
			ok: false,
			error: { code: "STALE_FENCE" },
		});
	});
});
