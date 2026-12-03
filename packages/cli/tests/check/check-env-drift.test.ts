import {
	buildSnapshot,
	defineCollection,
	defineField,
	defineSchema,
	normalizeSchema,
	REST_LIVE_DRIFT_SCOPE,
} from "@bbtgnn/emdash-schema-kit-core";
import { describe, expect, it, vi } from "vitest";
import { runCheckEnv } from "../../src/check/run-check-env.js";
import { driftDiffLines } from "../../src/inventory/migration-inventory.js";
import { createTempWorkspace, seedWorkspace } from "../helpers/workspace.js";

vi.mock("../../src/env/resolve-auth.js", () => ({
	resolveAuth: () => ({
		baseUrl: "http://example.test",
		token: "test-token",
		environment: "staging",
	}),
}));

vi.mock("../../src/plugin/plugin-client.js", async () => {
	const { createMemoryPluginClient } = await import("../../src/plugin/memory.js");
	return {
		createPluginClient: () => createMemoryPluginClient(),
	};
});

vi.mock("../../src/apply/fetch-live.js", () => ({
	fetchLiveNormalized: vi.fn(),
}));

vi.mock("../../src/client.js", () => ({
	createSchemaKitClient: () => ({}),
}));

describe("driftDiffLines / runCheckEnv named drift", () => {
	it("emits named field/collection lines for unequal fixtures", () => {
		const snapshot = buildSnapshot(
			normalizeSchema(
				defineSchema({
					collections: [
						defineCollection({
							slug: "posts",
							label: "Posts",
							fields: [
								defineField({ slug: "title", label: "Title", type: "string", required: false }),
							],
						}),
					],
				}),
			),
		);
		const live = normalizeSchema(
			defineSchema({
				collections: [
					defineCollection({
						slug: "posts",
						label: "Posts",
						fields: [
							defineField({ slug: "title", label: "Title", type: "string", required: true }),
							defineField({ slug: "body", label: "Body", type: "string" }),
						],
					}),
					defineCollection({
						slug: "pages",
						label: "Pages",
						fields: [],
					}),
				],
			}),
		);

		const lines = driftDiffLines(live, snapshot);
		expect(lines).toEqual(
			expect.arrayContaining([
				"collection added: pages",
				"field added: posts.body",
				"field posts.title: required false → true",
			]),
		);
		expect(lines.some((l) => /does not equal/i.test(l))).toBe(false);
	});

	it("runCheckEnv returns header + named lines when live ≠ snapshot", async () => {
		const { fetchLiveNormalized } = await import("../../src/apply/fetch-live.js");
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
		const live = normalizeSchema(
			defineSchema({
				collections: [
					defineCollection({
						slug: "posts",
						label: "Posts",
						fields: [
							defineField({ slug: "title", label: "Title", type: "string" }),
							defineField({ slug: "body", label: "Body", type: "string" }),
						],
					}),
				],
			}),
		);
		vi.mocked(fetchLiveNormalized).mockResolvedValue({
			scope: REST_LIVE_DRIFT_SCOPE,
			normalized: live,
		});

		const { root, cleanup } = await createTempWorkspace();
		try {
			await seedWorkspace(root, snapshot);
			const result = await runCheckEnv({
				environment: "staging",
				root,
				env: { EMDASH_URL: "http://example.test", EMDASH_TOKEN: "t" },
			});
			expect(result.ok).toBe(false);
			if (result.ok) return;
			expect(result.errors[0]).toMatch(/Live schema does not equal/);
			expect(result.errors.some((e) => e === "field added: posts.body")).toBe(true);
			expect(
				result.errors.some(
					(e) => e === "Live schema does not equal committed schema/snapshot.json",
				),
			).toBe(false);
			expect(result.errors.some((e) => /Plugin drift/i.test(e))).toBe(false);
		} finally {
			await cleanup();
		}
	});
});
