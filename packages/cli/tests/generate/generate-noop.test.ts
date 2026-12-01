import {
	buildSnapshot,
	defineCollection,
	defineField,
	defineSchema,
	normalizeSchema,
} from "@bbtgnn/emdash-schema-kit-core";
import { describe, expect, it } from "vitest";
import { resolvePaths } from "../../src/fs/paths.js";
import { listMigrationIds } from "../../src/fs/read-write.js";
import { runGenerate } from "../../src/generate/run-generate.js";
import { createTempWorkspace, seedWorkspace } from "../helpers/workspace.js";

function postsSnapshot() {
	return buildSnapshot(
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
}

describe("runGenerate noop and write", () => {
	it("writes nothing when committed snapshot equals target", async () => {
		const { root, cleanup } = await createTempWorkspace();
		const snap = postsSnapshot();
		await seedWorkspace(root, snap);
		try {
			const result = await runGenerate({ root, targetSnapshot: snap });
			expect(result).toMatchObject({ ok: true, status: "noop" });
			const ids = await listMigrationIds(resolvePaths(root));
			expect(ids).toHaveLength(0);
		} finally {
			await cleanup();
		}
	});

	it("writes migration, snapshot, and seed when target adds a field", async () => {
		const { root, cleanup } = await createTempWorkspace();
		const to = postsSnapshot();
		try {
			const first = await runGenerate({
				root,
				targetSnapshot: to,
				name: "add_posts",
				now: () => new Date("2026-06-01T12:00:00.000Z"),
			});
			expect(first).toMatchObject({ ok: true, status: "written" });
			const ids = await listMigrationIds(resolvePaths(root));
			expect(ids).toEqual(["20260601120000_add_posts"]);

			const second = await runGenerate({ root, targetSnapshot: to });
			expect(second).toMatchObject({ ok: true, status: "noop" });
			expect(await listMigrationIds(resolvePaths(root))).toHaveLength(1);
		} finally {
			await cleanup();
		}
	});
});
