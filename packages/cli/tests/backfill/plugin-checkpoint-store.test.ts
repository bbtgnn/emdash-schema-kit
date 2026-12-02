import { describe, expect, it } from "vitest";
import { createPluginBackfillCheckpointStore } from "../../src/backfill/plugin-checkpoint-store.js";
import { createMemoryPluginClient } from "../../src/plugin/memory.js";

const checkpoint = (cursor: string) => ({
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

describe("createPluginBackfillCheckpointStore environment scoping", () => {
	it("two environments on one plugin client do not see each other's checkpoints", async () => {
		const plugin = createMemoryPluginClient();
		const lock = await plugin.lockAcquire({ holderId: "h" });
		if (!lock.ok || lock.fenceToken === undefined) throw new Error("lock");
		const staging = createPluginBackfillCheckpointStore(plugin, lock.fenceToken, "staging");
		const prod = createPluginBackfillCheckpointStore(plugin, lock.fenceToken, "prod");

		await staging.save(checkpoint("s"));
		expect((await staging.load("m1", 1_000_000))?.cursor).toBe("s");
		expect(await prod.load("m1", 1_000_000)).toBeNull();

		await prod.save(checkpoint("p"));
		await staging.clear("m1", 1_000_000);
		expect(await staging.load("m1", 1_000_000)).toBeNull();
		expect((await prod.load("m1", 1_000_000))?.cursor).toBe("p");
	});
});
