import {
	buildSnapshot,
	defineBlockType,
	defineCollection,
	defineField,
	defineSchema,
	normalizeSchema,
} from "@bbtgnn/emdash-schema-kit-core";
import { describe, expect, it } from "vitest";
import { resolvePaths } from "../../src/fs/paths.js";
import { readMigration } from "../../src/fs/read-write.js";
import { parseBackfillMigrateBlocksFlag } from "../../src/generate/backfill-flags.js";
import { runGenerate } from "../../src/generate/run-generate.js";
import { createTempWorkspace } from "../helpers/workspace.js";

function blockSnapshot(options: { currentVersion: number; includeV2?: boolean }) {
	const versions = [
		{
			version: 1,
			fields: [defineField({ slug: "heading", label: "Heading", type: "string" })],
		},
	];
	if (options.includeV2) {
		versions.push({
			version: 2,
			fields: [
				defineField({ slug: "heading", label: "Heading", type: "string" }),
				defineField({ slug: "sub", label: "Sub", type: "string" }),
			],
		});
	}
	return buildSnapshot(
		normalizeSchema(
			defineSchema({
				blockTypes: [
					defineBlockType({
						slug: "hero",
						label: "Hero",
						currentVersion: options.currentVersion,
						versions,
					}),
				],
				collections: [
					defineCollection({
						slug: "pages",
						label: "Pages",
						fields: [
							defineField({
								slug: "layout",
								label: "Layout",
								type: "blocks",
								validation: { allowedTypes: ["hero"] },
							}),
						],
					}),
				],
			}),
		),
	);
}

describe("parseBackfillMigrateBlocksFlag", () => {
	it("parses collection and optional blockTypeSlug", () => {
		expect(parseBackfillMigrateBlocksFlag("pages")).toEqual({
			id: "migrate_blocks_pages",
			collection: "pages",
			kind: "migrateBlocks",
		});
		expect(parseBackfillMigrateBlocksFlag("pages:hero")).toEqual({
			id: "migrate_blocks_pages_hero",
			collection: "pages",
			kind: "migrateBlocks",
			blockTypeSlug: "hero",
		});
	});
});

describe("runGenerate block versions (B1)", () => {
	it("unblocks currentVersion activation and records deferredMigrateBlocks (no auto backfill)", async () => {
		const { root, cleanup } = await createTempWorkspace();
		const from = blockSnapshot({ currentVersion: 1, includeV2: true });
		const to = blockSnapshot({ currentVersion: 2, includeV2: true });
		try {
			const seeded = await runGenerate({ root, targetSnapshot: from });
			expect(seeded).toMatchObject({ ok: true, status: "written" });

			const result = await runGenerate({ root, targetSnapshot: to });
			expect(result).toMatchObject({ ok: true, status: "written" });
			if (!result.ok || !result.migrationId) throw new Error("expected written migration");

			expect(result.deferredMigrateBlocks?.[0]?.blockTypeSlug).toBe("hero");

			const migration = await readMigration(resolvePaths(root), result.migrationId);
			expect(migration.ops.map((o) => o.op)).toEqual(["activateBlockTypeVersion"]);
			expect(migration.deferredMigrateBlocks).toEqual([
				expect.objectContaining({ blockTypeSlug: "hero" }),
			]);
			expect(migration.backfills ?? []).toEqual([]);
		} finally {
			await cleanup();
		}
	});

	it("attaches --backfill-migrate-blocks without auto-emitting on activate alone", async () => {
		const { root, cleanup } = await createTempWorkspace();
		const tip = blockSnapshot({ currentVersion: 2, includeV2: true });
		try {
			const seeded = await runGenerate({ root, targetSnapshot: tip });
			expect(seeded.ok).toBe(true);

			const result = await runGenerate({
				root,
				targetSnapshot: tip,
				name: "migrate_hero",
				backfillMigrateBlocks: ["pages:hero"],
			});
			expect(result).toMatchObject({ ok: true, status: "written" });
			if (!result.ok || !result.migrationId) throw new Error("expected written migration");

			const migration = await readMigration(resolvePaths(root), result.migrationId);
			expect(migration.ops).toEqual([]);
			expect(migration.backfills).toEqual([
				{
					id: "migrate_blocks_pages_hero",
					collection: "pages",
					kind: "migrateBlocks",
					blockTypeSlug: "hero",
				},
			]);
		} finally {
			await cleanup();
		}
	});

	it("emits createBlockTypeVersion for inactive new version", async () => {
		const { root, cleanup } = await createTempWorkspace();
		const from = blockSnapshot({ currentVersion: 1 });
		const to = blockSnapshot({ currentVersion: 1, includeV2: true });
		try {
			await runGenerate({ root, targetSnapshot: from });
			const result = await runGenerate({ root, targetSnapshot: to });
			expect(result).toMatchObject({ ok: true, status: "written" });
			if (!result.ok || !result.migrationId) throw new Error("expected written");

			const migration = await readMigration(resolvePaths(root), result.migrationId);
			expect(migration.ops.map((o) => o.op)).toEqual(["createBlockTypeVersion"]);
			expect(migration.deferredMigrateBlocks ?? []).toEqual([]);
			expect(migration.backfills ?? []).toEqual([]);
		} finally {
			await cleanup();
		}
	});
});
