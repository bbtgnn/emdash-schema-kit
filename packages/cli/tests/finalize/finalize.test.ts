import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
	buildMigration,
	buildSnapshot,
	defineCollection,
	defineField,
	defineSchema,
	emptySnapshot,
	normalizeSchema,
} from "@bbtgnn/emdash-schema-kit-core";
import { describe, expect, it } from "vitest";
import { runFinalize } from "../../src/finalize/run-finalize.js";
import { resolvePaths } from "../../src/fs/paths.js";
import { listMigrationIds, pathExists, readMigration } from "../../src/fs/read-write.js";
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

function postsWithBodySnapshot() {
	return buildSnapshot(
		normalizeSchema(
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
		),
	);
}

describe("finalize", () => {
	it("converts the sole WIP into a normal migration and allows a fresh --wip", async () => {
		const { root, cleanup } = await createTempWorkspace();
		await seedWorkspace(root, emptySnapshot());
		try {
			await runGenerate({
				root,
				wip: true,
				targetSnapshot: postsSnapshot(),
				now: () => new Date("2026-06-01T12:00:00.000Z"),
			});

			const finalized = await runFinalize({ root, name: "add_posts" });
			expect(finalized).toMatchObject({
				ok: true,
				status: "finalized",
				previousId: "20260601120000_wip",
				migrationId: "20260601120000_add_posts",
			});

			const paths = resolvePaths(root);
			expect(await listMigrationIds(paths)).toEqual(["20260601120000_add_posts"]);
			expect(await pathExists(join(paths.migrationsDir, "20260601120000_wip"))).toBe(false);

			const doc = await readMigration(paths, "20260601120000_add_posts");
			expect(doc.wip).toBeUndefined();
			expect(doc.id).toBe("20260601120000_add_posts");

			const again = await runGenerate({
				root,
				wip: true,
				targetSnapshot: postsWithBodySnapshot(),
				now: () => new Date("2026-06-03T09:00:00.000Z"),
			});
			expect(again).toMatchObject({
				ok: true,
				status: "written",
				migrationId: "20260603090000_wip",
			});
			expect(await listMigrationIds(paths)).toEqual([
				"20260601120000_add_posts",
				"20260603090000_wip",
			]);
			const freshWip = await readMigration(paths, "20260603090000_wip");
			expect(freshWip.wip).toBe(true);
		} finally {
			await cleanup();
		}
	});

	it("defaults finalize name to schema_change", async () => {
		const { root, cleanup } = await createTempWorkspace();
		await seedWorkspace(root, emptySnapshot());
		try {
			await runGenerate({
				root,
				wip: true,
				targetSnapshot: postsSnapshot(),
				now: () => new Date("2026-07-01T08:00:00.000Z"),
			});
			const result = await runFinalize({ root });
			expect(result).toMatchObject({
				ok: true,
				migrationId: "20260701080000_schema_change",
			});
			const doc = await readMigration(resolvePaths(root), "20260701080000_schema_change");
			expect(doc.wip).toBeUndefined();
		} finally {
			await cleanup();
		}
	});

	it("blocks finalize when no WIP exists", async () => {
		const { root, cleanup } = await createTempWorkspace();
		await seedWorkspace(root, emptySnapshot());
		try {
			const result = await runFinalize({ root });
			expect(result.ok).toBe(false);
			if (!result.ok) {
				expect(result.messages.join("\n")).toMatch(/No WIP/i);
			}
		} finally {
			await cleanup();
		}
	});

	it("blocks finalize when multiple WIP migrations exist", async () => {
		const { root, cleanup } = await createTempWorkspace();
		await seedWorkspace(root, emptySnapshot());
		try {
			const paths = resolvePaths(root);
			for (const id of ["20260601120000_wip", "20260601130000_wip"]) {
				const doc = buildMigration({
					id,
					from: emptySnapshot(),
					to: postsSnapshot(),
					ops: [],
					wip: true,
				});
				const dir = join(paths.migrationsDir, id);
				await mkdir(dir, { recursive: true });
				await writeFile(join(dir, "migration.json"), `${JSON.stringify(doc, null, 2)}\n`);
			}
			const result = await runFinalize({ root });
			expect(result.ok).toBe(false);
			if (!result.ok) {
				expect(result.messages.join("\n")).toMatch(/Multiple WIP/i);
			}
		} finally {
			await cleanup();
		}
	});
});
