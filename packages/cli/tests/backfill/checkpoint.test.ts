import { describe, expect, it } from "vitest";
import {
	type BackfillCheckpoint,
	MemoryBackfillCheckpointStore,
} from "../../src/backfill/checkpoint.js";

function checkpoint(partial: Partial<BackfillCheckpoint> = {}): BackfillCheckpoint {
	return {
		migrationId: "mig-1",
		stepIndex: 1_000_000,
		stepId: "copy-title",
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
		updatedAt: "2026-01-01T00:00:00.000Z",
		...partial,
	};
}

describe("MemoryBackfillCheckpointStore", () => {
	it("returns null when nothing is saved", async () => {
		const store = new MemoryBackfillCheckpointStore();
		expect(await store.load("mig-1", 1_000_000)).toBeNull();
	});

	it("saves and loads a checkpoint by migrationId + stepIndex", async () => {
		const store = new MemoryBackfillCheckpointStore();
		const saved = checkpoint({
			cursor: "page-2",
			counters: {
				visited: 10,
				updated: 8,
				published: 7,
				skippedNoop: 2,
				conflictsRetried: 1,
			},
			writtenGroups: ["group-a"],
		});
		await store.save(saved);
		expect(await store.load("mig-1", 1_000_000)).toEqual(saved);
	});

	it("overwrites an existing checkpoint for the same key", async () => {
		const store = new MemoryBackfillCheckpointStore();
		await store.save(checkpoint({ locale: "en", cursor: "c1" }));
		const next = checkpoint({
			locale: "fr",
			cursor: undefined,
			completedLocales: ["en"],
			counters: {
				visited: 50,
				updated: 50,
				published: 50,
				skippedNoop: 0,
				conflictsRetried: 0,
			},
			updatedAt: "2026-01-02T00:00:00.000Z",
		});
		await store.save(next);
		expect(await store.load("mig-1", 1_000_000)).toEqual(next);
	});

	it("clears a checkpoint so subsequent load returns null", async () => {
		const store = new MemoryBackfillCheckpointStore();
		await store.save(checkpoint());
		await store.clear("mig-1", 1_000_000);
		expect(await store.load("mig-1", 1_000_000)).toBeNull();
	});

	it("isolates checkpoints by migrationId and stepIndex", async () => {
		const store = new MemoryBackfillCheckpointStore();
		await store.save(checkpoint({ migrationId: "mig-a", stepIndex: 1 }));
		await store.save(
			checkpoint({
				migrationId: "mig-a",
				stepIndex: 2,
				locale: "fr",
			}),
		);
		await store.save(
			checkpoint({
				migrationId: "mig-b",
				stepIndex: 1,
				locale: "de",
			}),
		);

		expect((await store.load("mig-a", 1))?.locale).toBe("en");
		expect((await store.load("mig-a", 2))?.locale).toBe("fr");
		expect((await store.load("mig-b", 1))?.locale).toBe("de");

		await store.clear("mig-a", 1);
		expect(await store.load("mig-a", 1)).toBeNull();
		expect(await store.load("mig-a", 2)).not.toBeNull();
		expect(await store.load("mig-b", 1)).not.toBeNull();
	});
});
