import {
	buildSnapshot,
	defineCollection,
	defineField,
	defineSchema,
	normalizeSchema,
	REST_LIVE_DRIFT_SCOPE,
} from "@bbtgnn/emdash-schema-kit-core";
import { describe, expect, it, vi } from "vitest";
import { openRemoteEnv } from "../../src/env/remote-env-context.js";
import { createTempWorkspace, seedWorkspace } from "../helpers/workspace.js";

vi.mock("../../src/plugin/plugin-client.js", () => ({
	createPluginClient: () => ({
		ledgerGet: async () => ({
			ok: true,
			migrations: [],
			steps: [],
		}),
		drift: async () => ({ ok: true, equal: true }),
	}),
}));

vi.mock("../../src/client.js", () => ({
	createSchemaKitClient: () => ({ mocked: true }),
}));

vi.mock("../../src/apply/fetch-live.js", () => ({
	fetchLiveNormalized: vi.fn(async (_client: unknown, _options?: { defaultLocale?: string }) => ({
		scope: {
			collections: true,
			blockTypes: true,
			relations: false,
			menus: true,
		},
		normalized: {
			collections: [],
			blockTypes: [],
			relations: [],
			menus: [],
		},
	})),
}));

vi.mock("../../src/content/openapi.js", () => ({
	createOpenApiContentPort: () => ({
		listContent: async () => ({ items: [] }),
	}),
}));

describe("openRemoteEnv", () => {
	it("fails when auth env is missing", async () => {
		const result = await openRemoteEnv({
			environment: "staging",
			env: {},
		});
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.message).toMatch(/EMDASH_URL/i);
	});

	it("fails when committed snapshot is missing", async () => {
		const { root, cleanup } = await createTempWorkspace();
		try {
			const result = await openRemoteEnv({
				environment: "staging",
				root,
				env: { EMDASH_URL: "http://example.test", EMDASH_TOKEN: "t" },
			});
			expect(result.ok).toBe(false);
			if (result.ok) return;
			expect(result.message).toMatch(/Missing committed schema\/snapshot\.json/);
		} finally {
			await cleanup();
		}
	});

	it("returns wired auth, snapshot, clients, live, and inventory", async () => {
		const snapshot = buildSnapshot(
			normalizeSchema(
				defineSchema({
					collections: [
						defineCollection({
							slug: "posts",
							label: "Posts",
							fields: [defineField({ slug: "title", label: "Title", type: "string" })],
						}),
					],
				}),
			),
		);
		const { root, cleanup } = await createTempWorkspace();
		try {
			await seedWorkspace(root, snapshot);
			const result = await openRemoteEnv({
				environment: "staging",
				root,
				env: { EMDASH_URL: "http://example.test/", EMDASH_TOKEN: "tok" },
			});
			expect(result.ok).toBe(true);
			if (!result.ok) return;

			const { ctx } = result;
			expect(ctx.auth).toEqual({
				baseUrl: "http://example.test",
				token: "tok",
				environment: "staging",
			});
			expect(ctx.root).toBe(root);
			expect(ctx.snapshot.collections.map((c) => c.slug)).toEqual(["posts"]);
			expect(ctx.migrations).toEqual([]);
			expect(ctx.locales.length).toBeGreaterThan(0);
			expect(ctx.plugin).toBeTruthy();
			expect(ctx.client).toEqual({ mocked: true });
			expect(ctx.content).toBeTruthy();

			const { fetchLiveNormalized } = await import("../../src/apply/fetch-live.js");
			const live = await ctx.fetchLiveNormalized();
			expect(live).toEqual({
				scope: REST_LIVE_DRIFT_SCOPE,
				normalized: { collections: [], blockTypes: [], relations: [], menus: [] },
			});
			expect(live.scope.menus).toBe(true);
			expect(fetchLiveNormalized).toHaveBeenCalledWith(
				{ mocked: true },
				expect.objectContaining({ defaultLocale: expect.any(String) }),
			);

			const loaded = await ctx.loadInventory();
			expect(loaded.ok).toBe(true);
			if (!loaded.ok) return;
			expect(loaded.inventory.checksum.ok).toBe(true);
			expect(loaded.inventory.pending).toEqual([]);
		} finally {
			await cleanup();
		}
	});
});
