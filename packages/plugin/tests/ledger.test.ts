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
});
