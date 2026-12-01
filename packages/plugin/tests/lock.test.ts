import { createPluginTestHost, type PluginTestHost } from "@emdash-cms/plugin-test";
import { afterEach, describe, expect, it } from "vitest";

let host: PluginTestHost | undefined;

afterEach(async () => {
	await host?.dispose();
	host = undefined;
});

describe("migrate lock", () => {
	it("allows exactly one winner under concurrent acquire", async () => {
		host = await createPluginTestHost();
		const testHost = host;
		if (!testHost) {
			throw new Error("expected plugin test host");
		}
		const results = await Promise.all(
			Array.from({ length: 8 }, (_, i) =>
				testHost.invokeRoute("lock/acquire", { holderId: `worker-${i}`, ttlMs: 60_000 }),
			),
		);

		const winners = results.filter(
			(r) => r && typeof r === "object" && "acquired" in r && r.acquired === true,
		);
		expect(winners).toHaveLength(1);
		expect(winners[0]).toMatchObject({ ok: true, fenceToken: 1 });

		const losers = results.filter(
			(r) => r && typeof r === "object" && "acquired" in r && r.acquired === false,
		);
		expect(losers).toHaveLength(7);
	});

	it("allows takeover after the lease expires", async () => {
		host = await createPluginTestHost();
		const first = await host.invokeRoute("lock/acquire", {
			holderId: "a",
			ttlMs: 1_000,
		});
		expect(first).toMatchObject({ ok: true, acquired: true, fenceToken: 1 });

		await new Promise((resolve) => setTimeout(resolve, 1_100));

		const second = await host.invokeRoute("lock/acquire", {
			holderId: "b",
			ttlMs: 60_000,
		});
		expect(second).toMatchObject({
			ok: true,
			acquired: true,
			fenceToken: 2,
		});
		expect(second).toMatchObject({ lock: { holderId: "b" } });
	});

	it("renews a held lease and rejects a stale fence", async () => {
		host = await createPluginTestHost();
		const acquired = await host.invokeRoute("lock/acquire", {
			holderId: "runner",
			ttlMs: 5_000,
		});
		expect(acquired).toMatchObject({ ok: true, acquired: true, fenceToken: 1 });

		const renewed = await host.invokeRoute("lock/renew", {
			holderId: "runner",
			fenceToken: 1,
			ttlMs: 60_000,
		});
		expect(renewed).toMatchObject({ ok: true, renewed: true });
		expect(renewed).toMatchObject({
			lock: expect.objectContaining({ holderId: "runner", fenceToken: 1 }),
		});

		const stale = await host.invokeRoute("lock/renew", {
			holderId: "runner",
			fenceToken: 99,
			ttlMs: 60_000,
		});
		expect(stale).toMatchObject({
			ok: false,
			error: { code: "STALE_FENCE" },
		});

		const released = await host.invokeRoute("lock/release", {
			holderId: "runner",
			fenceToken: 1,
		});
		expect(released).toMatchObject({ ok: true, released: true });
	});
});
