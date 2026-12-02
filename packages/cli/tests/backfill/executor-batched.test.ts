import type { BackfillStep } from "@bbtgnn/emdash-schema-kit-core";
import { describe, expect, it, vi } from "vitest";
import { MemoryBackfillCheckpointStore } from "../../src/backfill/checkpoint.js";
import { BatchedBackfillRunner } from "../../src/backfill/executors/batched.js";
import { createBackfillRunner } from "../../src/backfill/executors/create.js";
import type { BackfillCtx } from "../../src/backfill/types.js";
import type { ContentEntry, ListContentPage } from "../../src/content/port.js";
import { createContentPortSpy } from "../helpers/content-port-spy.js";

function entry(
	partial: Partial<ContentEntry> & Pick<ContentEntry, "id" | "data" | "_rev">,
): ContentEntry {
	return {
		status: "published",
		locale: "en",
		translationGroup: partial.id,
		...partial,
	};
}

const copyStep: BackfillStep = {
	id: "copy-title",
	collection: "posts",
	kind: "copy",
	fromField: "old_title",
	toField: "new_title",
};

function paginateIds(ids: string[], pageSize: number, cursor?: string): ListContentPage {
	const start = cursor ? Number.parseInt(cursor, 10) : 0;
	const slice = ids.slice(start, start + pageSize);
	const next = start + pageSize;
	return {
		items: slice.map((id) => ({ id, data: { old_title: id } })),
		...(next < ids.length ? { nextCursor: String(next) } : {}),
	};
}

describe("createBackfillRunner", () => {
	it("defaults to http mode", () => {
		expect(createBackfillRunner().mode).toBe("http");
	});

	it("creates batched mode when requested", () => {
		expect(createBackfillRunner({ mode: "batched" }).mode).toBe("batched");
	});
});

describe("BatchedBackfillRunner", () => {
	it("honors pageSize and concurrency while visiting all entries", async () => {
		const ids = Array.from({ length: 25 }, (_, i) => `id-${i}`);
		const listContent = vi.fn(async (params: { cursor?: string; limit?: number }) =>
			paginateIds(ids, params.limit ?? 10, params.cursor),
		);
		let inFlight = 0;
		let peak = 0;
		const getContent = vi.fn(async ({ id }: { id: string }) => {
			inFlight += 1;
			peak = Math.max(peak, inFlight);
			await new Promise((r) => setTimeout(r, 5));
			inFlight -= 1;
			return entry({ id, data: { old_title: id }, _rev: `r-${id}` });
		});
		const content = createContentPortSpy({ listContent, getContent });
		const executor = new BatchedBackfillRunner({ pageSize: 10, concurrency: 4 });
		const report = await executor.run(copyStep, {
			locales: ["en"],
			content,
			pageSize: 10,
			concurrency: 4,
		});
		expect(report.visited).toBe(25);
		expect(report.updated).toBe(25);
		expect(report.published).toBe(25);
		expect(listContent.mock.calls.every((c) => c[0].limit === 10)).toBe(true);
		expect(peak).toBeLessThanOrEqual(4);
		expect(peak).toBeGreaterThan(1);
	});

	it("resumes from checkpoint after interrupt without double-counting completed pages", async () => {
		const ids = Array.from({ length: 30 }, (_, i) => `e-${i}`);
		const store = new MemoryBackfillCheckpointStore();
		const listContent = vi.fn(async (params: { cursor?: string; limit?: number }) =>
			paginateIds(ids, params.limit ?? 10, params.cursor),
		);
		const getContent = vi.fn(async ({ id }: { id: string }) =>
			entry({ id, data: { old_title: id }, _rev: `r-${id}` }),
		);
		const content = createContentPortSpy({ listContent, getContent });
		const executor = new BatchedBackfillRunner({ pageSize: 10, concurrency: 3 });
		const ctxBase: BackfillCtx = {
			locales: ["en"],
			content,
			checkpointStore: store,
			checkpointKey: { migrationId: "mig-1", stepIndex: 1_000_000 },
			pageSize: 10,
			concurrency: 3,
		};

		let pagesDone = 0;
		listContent.mockImplementation(async (params: { cursor?: string; limit?: number }) => {
			pagesDone += 1;
			if (pagesDone === 2) {
				throw new Error("simulated interrupt");
			}
			return paginateIds(ids, params.limit ?? 10, params.cursor);
		});

		await expect(executor.run(copyStep, ctxBase)).rejects.toThrow("simulated interrupt");
		const checkpoint = await store.load("mig-1", 1_000_000);
		// Page 0 completed and checkpointed; page 1 list threw before processing.
		expect(checkpoint).not.toBeNull();
		expect(checkpoint?.cursor).toBe("10");
		expect(checkpoint?.counters.visited).toBe(10);

		listContent.mockImplementation(async (params) => paginateIds(ids, 10, params.cursor));
		const report = await executor.run(copyStep, ctxBase);
		expect(report.visited).toBe(30);
		expect(report.updated).toBe(30);
		expect(await store.load("mig-1", 1_000_000)).toBeNull();
	});

	it("writes references once per translation group under concurrency", async () => {
		const listContent = vi.fn(async () => ({
			items: [
				{ id: "en-1", data: {} },
				{ id: "fr-1", data: {} },
				{ id: "en-2", data: {} },
			],
		}));
		const getContent = vi.fn(async ({ id }: { id: string }) => {
			const group = id.endsWith("-1") ? "group-a" : "group-b";
			return entry({
				id,
				data: {},
				_rev: `r-${id}`,
				translationGroup: group,
				locale: id.startsWith("fr") ? "fr" : "en",
			});
		});
		const updateContent = vi.fn(async ({ id, _rev }: { id: string; _rev: string }) =>
			entry({ id, data: {}, _rev: `${_rev}-u` }),
		);
		const content = createContentPortSpy({ listContent, getContent, updateContent });
		const step: BackfillStep = {
			id: "ref-authors",
			collection: "posts",
			kind: "set",
			toField: "author",
			value: ["author-1"],
			reference: true,
		};
		const report = await new BatchedBackfillRunner({ concurrency: 8 }).run(step, {
			locales: ["en"],
			content,
			concurrency: 8,
		});
		expect(report.updated).toBe(2);
		expect(report.skippedNoop).toBe(1);
		expect(updateContent).toHaveBeenCalledTimes(2);
	});

	it("preserves P-04 draft entries and always sends _rev", async () => {
		const listContent = vi.fn(async () => ({
			items: [
				{ id: "drafty", data: { old_title: "x" } },
				{ id: "live", data: { old_title: "y" } },
			],
		}));
		const getContent = vi.fn(async ({ id }: { id: string }) =>
			entry({
				id,
				data: { old_title: id === "drafty" ? "x" : "y" },
				_rev: `rev-${id}`,
				locale: "en",
			}),
		);
		const compareContent = vi.fn(async ({ id }: { id: string }) => ({
			hasChanges: id === "drafty",
			live: { status: "published" },
			draft: id === "drafty" ? { status: "draft" } : null,
			draftPending: id === "drafty",
		}));
		const updateContent = vi.fn(async ({ id, _rev }: { id: string; _rev: string }) =>
			entry({ id, data: { old_title: "t", new_title: "t" }, _rev: `${_rev}-u` }),
		);
		const publishContent = vi.fn(async ({ id, _rev }: { id: string; _rev: string }) =>
			entry({ id, data: {}, _rev: `${_rev}-p`, status: "published" }),
		);
		const content = createContentPortSpy({
			listContent,
			getContent,
			compareContent,
			updateContent,
			publishContent,
		});
		const report = await new BatchedBackfillRunner({ concurrency: 2 }).run(copyStep, {
			locales: ["en"],
			content,
		});
		expect(report.preservedDrafts).toEqual([{ collection: "posts", id: "drafty", locale: "en" }]);
		expect(report.published).toBe(1);
		expect(updateContent).toHaveBeenCalledWith(
			expect.objectContaining({ id: "drafty", _rev: "rev-drafty" }),
		);
		expect(publishContent).toHaveBeenCalledWith(
			expect.objectContaining({ id: "live", _rev: "rev-live-u" }),
		);
		expect(publishContent).not.toHaveBeenCalledWith(expect.objectContaining({ id: "drafty" }));
	});

	it("supports migrateBlocks kind", async () => {
		const listContent = vi.fn(async () => ({
			items: [{ id: "p1", data: { blocks: [{ _type: "hero", _key: "k1", _version: 1 }] } }],
		}));
		const getContent = vi.fn(async () =>
			entry({
				id: "p1",
				data: { blocks: [{ _type: "hero", _key: "k1", _version: 1 }] },
				_rev: "r1",
			}),
		);
		const updateContent = vi.fn(async ({ id, _rev, migrateBlocks }) => {
			expect(migrateBlocks).toBe(true);
			return entry({ id, data: {}, _rev: `${_rev}-u` });
		});
		const content = createContentPortSpy({ listContent, getContent, updateContent });
		const step: BackfillStep = {
			id: "mig-blocks",
			collection: "pages",
			kind: "migrateBlocks",
			blockTypeSlug: "hero",
		};
		const report = await new BatchedBackfillRunner().run(step, {
			locales: ["en"],
			content,
			resolveBlockTypeCurrentVersion: async () => 2,
		});
		expect(report.updated).toBe(1);
		expect(updateContent).toHaveBeenCalledWith(
			expect.objectContaining({ migrateBlocks: true, _rev: "r1" }),
		);
	});

	it("simulates a large catalog across two locales", async () => {
		const perLocale = 500;
		const enIds = Array.from({ length: perLocale }, (_, i) => `en-${i}`);
		const frIds = Array.from({ length: perLocale }, (_, i) => `fr-${i}`);
		const listContent = vi.fn(
			async (params: { locale?: string; cursor?: string; limit?: number }) => {
				const ids = params.locale === "fr" ? frIds : enIds;
				return paginateIds(ids, params.limit ?? 50, params.cursor);
			},
		);
		let peak = 0;
		let inFlight = 0;
		const getContent = vi.fn(async ({ id }: { id: string }) => {
			inFlight += 1;
			peak = Math.max(peak, inFlight);
			inFlight -= 1;
			return entry({
				id,
				data: { old_title: id },
				_rev: `r-${id}`,
				locale: id.startsWith("fr") ? "fr" : "en",
			});
		});
		const content = createContentPortSpy({ listContent, getContent });
		const store = new MemoryBackfillCheckpointStore();
		const report = await new BatchedBackfillRunner({
			pageSize: 50,
			concurrency: 16,
		}).run(copyStep, {
			locales: ["en", "fr"],
			content,
			checkpointStore: store,
			checkpointKey: { migrationId: "large", stepIndex: 1_000_000 },
			pageSize: 50,
			concurrency: 16,
		});
		expect(report.visited).toBe(1000);
		expect(report.updated).toBe(1000);
		expect(report.published).toBe(1000);
		expect(peak).toBeLessThanOrEqual(16);
		expect(await store.load("large", 1_000_000)).toBeNull();
	});

	it("renews lock mid-step across pages and coalesces concurrent renewals", async () => {
		let now = 0;
		let lastRenewAt = 0;
		const renewEveryMs = 60_000;
		let inFlightRenews = 0;
		let peakConcurrentRenews = 0;
		const renewTimestamps: number[] = [];

		// Deliberately mirrors apply-engine's non-reentrant maybeRenew to prove
		// BatchedBackfillRunner coalesces concurrent worker heartbeats.
		const renewLock = vi.fn(async () => {
			if (now - lastRenewAt < renewEveryMs) return;
			inFlightRenews += 1;
			peakConcurrentRenews = Math.max(peakConcurrentRenews, inFlightRenews);
			await new Promise((r) => setTimeout(r, 5));
			renewTimestamps.push(now);
			lastRenewAt = now;
			inFlightRenews -= 1;
		});

		const ids = Array.from({ length: 24 }, (_, i) => `b-${i}`);
		const listContent = vi.fn(async (params: { cursor?: string; limit?: number }) =>
			paginateIds(ids, params.limit ?? 6, params.cursor),
		);
		const getContent = vi.fn(async ({ id }: { id: string }) => {
			now += 15_000;
			await new Promise((r) => setTimeout(r, 2));
			return entry({ id, data: { old_title: id }, _rev: `r-${id}` });
		});
		const content = createContentPortSpy({ listContent, getContent });

		const report = await new BatchedBackfillRunner({ pageSize: 6, concurrency: 4 }).run(copyStep, {
			locales: ["en"],
			content,
			pageSize: 6,
			concurrency: 4,
			renewLock,
		});

		expect(report.visited).toBe(24);
		expect(report.updated).toBe(24);
		// Total elapsed: 24 * 15s = 360s (> 300s TTL)
		expect(renewTimestamps.length).toBeGreaterThanOrEqual(4);
		expect(peakConcurrentRenews).toBe(1);
	});

	it("aborts promptly on renewLock failure without processing remaining pages or clearing checkpoint", async () => {
		const ids = Array.from({ length: 20 }, (_, i) => `c-${i}`);
		const store = new MemoryBackfillCheckpointStore();
		const listContent = vi.fn(async (params: { cursor?: string; limit?: number }) =>
			paginateIds(ids, params.limit ?? 5, params.cursor),
		);
		const getContent = vi.fn(async ({ id }: { id: string }) =>
			entry({ id, data: { old_title: id }, _rev: `r-${id}` }),
		);
		let updatedCount = 0;
		const updateContent = vi.fn(async ({ id, _rev }: { id: string; _rev: string }) => {
			updatedCount += 1;
			return entry({ id, data: { old_title: id, new_title: id }, _rev: `${_rev}-u` });
		});
		const content = createContentPortSpy({ listContent, getContent, updateContent });

		const renewLock = vi.fn(async () => {
			// Succeed for page 1 (5 entries + checkpoint save); fail before page 2 starts.
			if (listContent.mock.calls.length >= 1 && updatedCount >= 5) {
				// Let page 1's checkpoint save run once, then fail on the next check (before page 2 list)
				const cp = await store.load("mig-1", 1_000_000);
				if (cp !== null) {
					throw new Error("Lock renew failed: STALE_FENCE");
				}
			}
		});

		await expect(
			new BatchedBackfillRunner({ pageSize: 5, concurrency: 3 }).run(copyStep, {
				locales: ["en"],
				content,
				checkpointStore: store,
				checkpointKey: { migrationId: "mig-1", stepIndex: 1_000_000 },
				pageSize: 5,
				concurrency: 3,
				renewLock,
			}),
		).rejects.toThrow("Lock renew failed: STALE_FENCE");

		expect(updateContent).toHaveBeenCalledTimes(5);
		expect(listContent).toHaveBeenCalledTimes(1);
		const saved = await store.load("mig-1", 1_000_000);
		expect(saved).not.toBeNull();
		expect(saved?.cursor).toBe("5");
		expect(saved?.counters.visited).toBe(5);
	});
});
