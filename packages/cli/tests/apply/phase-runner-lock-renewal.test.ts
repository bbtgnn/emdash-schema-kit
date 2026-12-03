import {
	type BackfillStep,
	buildSnapshot,
	checksumMigrationBody,
	defineCollection,
	defineField,
	defineSchema,
	type MigrationDocument,
	normalizeSchema,
	REST_LIVE_DRIFT_SCOPE,
	type SnapshotDocument,
} from "@bbtgnn/emdash-schema-kit-core";
import { describe, expect, it, vi } from "vitest";
import { createApplySession } from "../../src/apply/apply-engine.js";
import { type PhaseSessionCtx, runPhases } from "../../src/apply/phase-runner.js";
import { BACKFILL_LEDGER_STEP_BASE } from "../../src/apply/types.js";
import type { ContentEntry, ListContentPage } from "../../src/content/port.js";
import { createMemoryPluginClient } from "../../src/plugin/memory.js";
import { createContentPortSpy } from "../helpers/content-port-spy.js";

function restObservation(normalized: {
	collections: SnapshotDocument["collections"];
	blockTypes: SnapshotDocument["blockTypes"];
	relations?: SnapshotDocument["relations"];
	menus?: NonNullable<SnapshotDocument["menus"]>;
}) {
	return {
		scope: REST_LIVE_DRIFT_SCOPE,
		normalized: {
			collections: normalized.collections,
			blockTypes: normalized.blockTypes,
			relations: normalized.relations ?? [],
			menus: normalized.menus ?? [],
		},
	};
}

function postsSnapshot(): SnapshotDocument {
	return buildSnapshot(
		normalizeSchema(
			defineSchema({
				collections: [
					defineCollection({
						slug: "posts",
						label: "Posts",
						fields: [defineField({ slug: "new_title", label: "New Title", type: "string" })],
					}),
				],
			}),
		),
	);
}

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

function backfillMigration(
	id: string,
	backfills: BackfillStep[],
	toSnapshot: string,
): MigrationDocument {
	const body = {
		format: "emdash-schema-kit.migration" as const,
		formatVersion: 1 as const,
		id,
		fromSnapshot: "sha256:empty",
		toSnapshot,
		destructive: false,
		ops: [],
		backfills,
	};
	return { ...body, checksum: checksumMigrationBody(body) };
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

describe("phase-runner mid-backfill lock renewal", () => {
	it("renews lock mid-step during a long multi-page http backfill via ApplySession", async () => {
		const snapshot = postsSnapshot();
		const mig = backfillMigration(
			"20260201000000_long_http_backfill",
			[copyStep],
			snapshot.checksum,
		);
		const plugin = createMemoryPluginClient();
		const lockRenewSpy = vi.spyOn(plugin, "lockRenew");

		let now = 1_000_000;
		const ids = Array.from({ length: 16 }, (_, i) => `http-${i}`);
		const listContent = vi.fn(async (params: { cursor?: string; limit?: number }) => {
			now += 15_000;
			return paginateIds(ids, params.limit ?? 4, params.cursor);
		});
		const getContent = vi.fn(async ({ id }: { id: string }) => {
			now += 20_000;
			return entry({ id, data: { old_title: id }, _rev: `r-${id}` });
		});
		const content = createContentPortSpy({ listContent, getContent });

		const session = createApplySession({
			options: {
				environment: "local",
				locales: ["en"],
				renewEveryMs: 60_000,
				lockTtlMs: 300_000,
				backfillMode: "http",
				backfillPageSize: 4,
			},
			ports: {
				plugin,
				client: {} as never,
				content,
				applyOp: async () => ({ alreadyHeld: false, wrote: true }),
				fetchLiveNormalized: vi
					.fn()
					.mockResolvedValueOnce(
						restObservation({ collections: [], blockTypes: [], relations: [], menus: [] }),
					)
					.mockResolvedValueOnce(
						restObservation({
							collections: snapshot.collections,
							blockTypes: snapshot.blockTypes,
							relations: [],
							menus: [],
						}),
					),
			},
			hooks: {
				now: () => now,
				randomUUID: () => "holder-http",
			},
		});

		const result = await session.apply([mig], snapshot);
		expect(result.ok).toBe(true);
		// Elapsed during single backfill step: 4*15s + 16*20s = 380s (> 300s TTL).
		// With 60s renewEveryMs, lockRenew must have fired multiple times mid-step, not 0 and not every entry.
		expect(lockRenewSpy.mock.calls.length).toBeGreaterThanOrEqual(5);
		expect(lockRenewSpy.mock.calls.length).toBeLessThanOrEqual(7);
	});

	it("renews lock mid-step during a long batched backfill without concurrent lockRenew races", async () => {
		const snapshot = postsSnapshot();
		const mig = backfillMigration(
			"20260201000001_long_batched_backfill",
			[copyStep],
			snapshot.checksum,
		);
		const plugin = createMemoryPluginClient();
		let inFlight = 0;
		let maxInFlight = 0;
		const origRenew = plugin.lockRenew.bind(plugin);
		const lockRenewSpy = vi.spyOn(plugin, "lockRenew").mockImplementation(async (input) => {
			inFlight += 1;
			maxInFlight = Math.max(maxInFlight, inFlight);
			await new Promise((r) => setTimeout(r, 5));
			try {
				return await origRenew(input);
			} finally {
				inFlight -= 1;
			}
		});

		let now = 2_000_000;
		const ids = Array.from({ length: 20 }, (_, i) => `batch-${i}`);
		const listContent = vi.fn(async (params: { cursor?: string; limit?: number }) => {
			now += 10_000;
			return paginateIds(ids, params.limit ?? 5, params.cursor);
		});
		const getContent = vi.fn(async ({ id }: { id: string }) => {
			now += 20_000;
			await new Promise((r) => setTimeout(r, 2));
			return entry({ id, data: { old_title: id }, _rev: `r-${id}` });
		});
		const content = createContentPortSpy({ listContent, getContent });

		const session = createApplySession({
			options: {
				environment: "local",
				locales: ["en"],
				renewEveryMs: 60_000,
				lockTtlMs: 300_000,
				backfillMode: "batched",
				backfillPageSize: 5,
				backfillConcurrency: 4,
			},
			ports: {
				plugin,
				client: {} as never,
				content,
				applyOp: async () => ({ alreadyHeld: false, wrote: true }),
				fetchLiveNormalized: vi
					.fn()
					.mockResolvedValueOnce(
						restObservation({ collections: [], blockTypes: [], relations: [], menus: [] }),
					)
					.mockResolvedValueOnce(
						restObservation({
							collections: snapshot.collections,
							blockTypes: snapshot.blockTypes,
							relations: [],
							menus: [],
						}),
					),
			},
			hooks: {
				now: () => now,
				randomUUID: () => "holder-batched",
			},
		});

		const result = await session.apply([mig], snapshot);
		expect(result.ok).toBe(true);
		expect(lockRenewSpy.mock.calls.length).toBeGreaterThanOrEqual(4);
		expect(lockRenewSpy.mock.calls.length).toBeLessThanOrEqual(8);
		expect(maxInFlight).toBe(1);
	});

	it("aborts backfill step and records step + migration failed in ledger when renewLock fails", async () => {
		const snapshot = postsSnapshot();
		const mig = backfillMigration("20260201000002_renew_fail", [copyStep], snapshot.checksum);
		const plugin = createMemoryPluginClient();
		const acquired = await plugin.lockAcquire({ holderId: "holder-1", ttlMs: 300_000 });
		if (!acquired.ok || !acquired.acquired || acquired.fenceToken === undefined) {
			throw new Error("Expected lock acquire");
		}

		const ids = Array.from({ length: 10 }, (_, i) => `f-${i}`);
		const listContent = vi.fn(async (params: { cursor?: string; limit?: number }) =>
			paginateIds(ids, params.limit ?? 2, params.cursor),
		);
		const getContent = vi.fn(async ({ id }: { id: string }) =>
			entry({ id, data: { old_title: id }, _rev: `r-${id}` }),
		);
		let updated = 0;
		const updateContent = vi.fn(async ({ id, _rev }: { id: string; _rev: string }) => {
			updated += 1;
			return entry({ id, data: { old_title: id, new_title: id }, _rev: `${_rev}-u` });
		});
		const content = createContentPortSpy({ listContent, getContent, updateContent });

		const renewLock = vi.fn(async () => {
			if (updated >= 2) {
				throw new Error("No active lock to renew");
			}
		});

		const ctx: PhaseSessionCtx = {
			fenceToken: acquired.fenceToken,
			options: {
				environment: "local",
				locales: ["en"],
				backfillMode: "http",
				backfillPageSize: 2,
			},
			doneSteps: new Set(),
			messages: [],
			ports: {
				plugin,
				client: {} as never,
				content,
				applyOp: async () => ({ alreadyHeld: false, wrote: true }),
			},
			hooks: {},
			renewLock,
		};

		const failResult = await runPhases(mig, ctx);
		expect(failResult).toMatchObject({
			ok: false,
			code: "apply",
			exitCode: 1,
		});
		expect(failResult && !failResult.ok && failResult.message).toContain("No active lock to renew");
		// Stopped promptly after page 1 (2 entries) — never fetched remaining pages
		expect(updateContent).toHaveBeenCalledTimes(2);
		expect(listContent).toHaveBeenCalledTimes(1);

		const ledger = await plugin.ledgerGet({ environment: "local" });
		expect(ledger.ok).toBe(true);
		if (ledger.ok) {
			expect(ledger.steps).toEqual([
				expect.objectContaining({
					migrationId: mig.id,
					stepIndex: BACKFILL_LEDGER_STEP_BASE,
					status: "failed",
					lastError: "No active lock to renew",
				}),
			]);
			expect(ledger.migrations).toEqual([
				expect.objectContaining({
					id: mig.id,
					status: "failed",
					lastError: "No active lock to renew",
				}),
			]);
		}
	});

	it("aborts ApplySession promptly when plugin lockRenew fails mid-backfill with STALE_FENCE", async () => {
		const snapshot = postsSnapshot();
		const mig = backfillMigration("20260201000003_stale_fence", [copyStep], snapshot.checksum);
		const plugin = createMemoryPluginClient();
		const recordStepSpy = vi.spyOn(plugin, "ledgerRecordStep");

		let now = 5_000_000;
		const ids = Array.from({ length: 12 }, (_, i) => `s-${i}`);
		const listContent = vi.fn(async (params: { cursor?: string; limit?: number }) => {
			now += 20_000;
			return paginateIds(ids, params.limit ?? 3, params.cursor);
		});
		const getContent = vi.fn(async ({ id }: { id: string }) => {
			now += 25_000;
			return entry({ id, data: { old_title: id }, _rev: `r-${id}` });
		});
		const updateContent = vi.fn(async ({ id, _rev }: { id: string; _rev: string }) =>
			entry({ id, data: { old_title: id, new_title: id }, _rev: `${_rev}-u` }),
		);
		const content = createContentPortSpy({ listContent, getContent, updateContent });

		vi.spyOn(plugin, "lockRenew").mockResolvedValue({
			ok: false,
			error: {
				code: "STALE_FENCE",
				message: "Fence token or holder does not match current lock",
			},
		});

		const session = createApplySession({
			options: {
				environment: "local",
				locales: ["en"],
				renewEveryMs: 60_000,
				lockTtlMs: 300_000,
				backfillMode: "http",
				backfillPageSize: 3,
			},
			ports: {
				plugin,
				client: {} as never,
				content,
				applyOp: async () => ({ alreadyHeld: false, wrote: true }),
				fetchLiveNormalized: vi
					.fn()
					.mockResolvedValue(
						restObservation({ collections: [], blockTypes: [], relations: [], menus: [] }),
					),
			},
			hooks: {
				now: () => now,
				randomUUID: () => "holder-stale",
			},
		});

		const result = await session.apply([mig], snapshot);
		expect(result).toMatchObject({ ok: false, code: "apply", exitCode: 1 });
		expect(!result.ok && result.message).toContain(
			"Fence token or holder does not match current lock",
		);
		// Aborted well before writing all 12 entries across 4 pages
		expect(updateContent.mock.calls.length).toBeLessThan(6);
		expect(recordStepSpy).toHaveBeenCalledWith(
			expect.objectContaining({
				migrationId: mig.id,
				stepIndex: BACKFILL_LEDGER_STEP_BASE,
				status: "failed",
				lastError: "Fence token or holder does not match current lock",
			}),
		);
	});

	it("wires renewLock into custom handlesEnumeration run(ctx) and records failure if renew fails", async () => {
		const snapshot = postsSnapshot();
		const customStep: BackfillStep = {
			id: "custom-long",
			collection: "posts",
			kind: "custom",
			module: "./custom-long.js",
			handlesEnumeration: true,
		};
		const mig = backfillMigration(
			"20260201000004_custom_renew_fail",
			[customStep],
			snapshot.checksum,
		);
		const plugin = createMemoryPluginClient();
		const acquired = await plugin.lockAcquire({ holderId: "holder-custom", ttlMs: 300_000 });
		if (!acquired.ok || !acquired.acquired || acquired.fenceToken === undefined) {
			throw new Error("Expected lock acquire");
		}

		let renewCalls = 0;
		const renewLock = vi.fn(async () => {
			renewCalls += 1;
			if (renewCalls >= 2) {
				throw new Error("Lock renew failed");
			}
		});

		const ctx: PhaseSessionCtx = {
			fenceToken: acquired.fenceToken,
			options: { environment: "local", locales: ["en"] },
			doneSteps: new Set(),
			messages: [],
			ports: {
				plugin,
				client: {} as never,
				content: createContentPortSpy(),
				applyOp: async () => ({ alreadyHeld: false, wrote: true }),
			},
			hooks: {
				loadCustomModule: async () => ({
					run: async (customCtx) => {
						expect(customCtx.renewLock).toBeTypeOf("function");
						await customCtx.renewLock?.();
					},
				}),
			},
			renewLock,
		};

		const failResult = await runPhases(mig, ctx);
		expect(failResult).toMatchObject({ ok: false, code: "apply", exitCode: 1 });
		expect(failResult && !failResult.ok && failResult.message).toContain("Lock renew failed");

		const ledger = await plugin.ledgerGet({ environment: "local" });
		expect(ledger.ok).toBe(true);
		if (ledger.ok) {
			expect(ledger.steps).toEqual([
				expect.objectContaining({
					migrationId: mig.id,
					stepIndex: BACKFILL_LEDGER_STEP_BASE,
					status: "failed",
					lastError: "Lock renew failed",
				}),
			]);
		}
	});
});
