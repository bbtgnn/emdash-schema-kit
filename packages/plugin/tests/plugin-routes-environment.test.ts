import type { PluginContext } from "emdash/plugin";
import { describe, expect, it } from "vitest";
import plugin from "../src/plugin.js";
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

type Handler = (routeCtx: { input: unknown }, ctx: PluginContext) => Promise<unknown>;

function route(name: string): Handler {
	const entry = plugin.routes?.[name];
	if (!entry) throw new Error(`missing route ${name}`);
	return entry.handler as unknown as Handler;
}

const checkpoint = (cursor: string) => ({
	migrationId: "m1",
	stepIndex: 1_000_000,
	stepId: "bf",
	locale: "en",
	cursor,
	completedLocales: [],
	writtenGroups: [],
	counters: { visited: 1, updated: 1, published: 0, skippedNoop: 0, conflictsRetried: 0 },
	preservedDrafts: [],
	updatedAt: "2026-06-01T12:00:00.000Z",
});

describe("plugin routes forward `environment` to the ledger", () => {
	it("ledger/record-step scopes the step per environment", async () => {
		const { ctx, storage, fenceToken } = createCtx();
		const input = { fenceToken, migrationId: "m1", stepIndex: 0, status: "applied" };
		await route("ledger/record-step")({ input: { ...input, environment: "staging" } }, ctx);
		await route("ledger/record-step")({ input: { ...input, environment: "prod" } }, ctx);

		expect([...storage.steps.rows.keys()].sort()).toEqual(["env:prod:m1:0", "env:staging:m1:0"]);
		expect(storage.steps.rows.get("env:staging:m1:0")).toMatchObject({ environment: "staging" });
	});

	it("ledger/record-step without environment keeps the legacy key", async () => {
		const { ctx, storage, fenceToken } = createCtx();
		await route("ledger/record-step")(
			{ input: { fenceToken, migrationId: "m1", stepIndex: 0, status: "applied" } },
			ctx,
		);
		expect([...storage.steps.rows.keys()]).toEqual(["m1:0"]);
	});

	it("rejects an invalid environment", async () => {
		const { ctx, fenceToken } = createCtx();
		const result = await route("ledger/record-step")(
			{
				input: { fenceToken, migrationId: "m1", stepIndex: 0, status: "applied", environment: "" },
			},
			ctx,
		);
		expect(result).toMatchObject({ ok: false, error: { code: "VALIDATION_ERROR" } });
	});

	it("put/get/clear backfill checkpoint routes honour environment", async () => {
		const { ctx, storage, fenceToken } = createCtx();
		await route("ledger/put-backfill-checkpoint")(
			{ input: { fenceToken, environment: "staging", checkpoint: checkpoint("s") } },
			ctx,
		);
		await route("ledger/put-backfill-checkpoint")(
			{ input: { fenceToken, environment: "prod", checkpoint: checkpoint("p") } },
			ctx,
		);
		expect([...storage.backfill_checkpoints.rows.keys()].sort()).toEqual([
			"env:prod:m1:1000000",
			"env:staging:m1:1000000",
		]);

		const get = async (environment: string) =>
			(await route("ledger/get-backfill-checkpoint")(
				{ input: { environment, migrationId: "m1", stepIndex: 1_000_000 } },
				ctx,
			)) as { checkpoint: { cursor?: string } | null };
		expect((await get("staging")).checkpoint?.cursor).toBe("s");
		expect((await get("prod")).checkpoint?.cursor).toBe("p");

		await route("ledger/clear-backfill-checkpoint")(
			{ input: { fenceToken, environment: "staging", migrationId: "m1", stepIndex: 1_000_000 } },
			ctx,
		);
		expect((await get("staging")).checkpoint).toBeNull();
		expect((await get("prod")).checkpoint?.cursor).toBe("p");
	});
});
