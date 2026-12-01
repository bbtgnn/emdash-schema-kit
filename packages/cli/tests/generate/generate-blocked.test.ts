import {
	buildSnapshot,
	defineBlockType,
	defineCollection,
	defineField,
	defineSchema,
	GUIDANCE,
	normalizeSchema,
} from "@bbtgnn/emdash-schema-kit-core";
import { describe, expect, it } from "vitest";
import { resolvePaths } from "../../src/fs/paths.js";
import { listMigrationIds, readMigration } from "../../src/fs/read-write.js";
import { runGenerate } from "../../src/generate/run-generate.js";
import { createTempWorkspace } from "../helpers/workspace.js";

function blockSnapshot(currentVersion: number) {
	return buildSnapshot(
		normalizeSchema(
			defineSchema({
				blockTypes: [
					defineBlockType({
						slug: "hero",
						label: "Hero",
						currentVersion,
						versions: [
							{
								version: 1,
								fields: [defineField({ slug: "heading", label: "Heading", type: "string" })],
							},
							{
								version: 2,
								fields: [
									defineField({ slug: "heading", label: "Heading", type: "string" }),
									defineField({ slug: "sub", label: "Sub", type: "string" }),
								],
							},
						],
					}),
				],
				collections: [defineCollection({ slug: "pages", label: "Pages", fields: [] })],
			}),
		),
	);
}

/** Inplace breaking: remove a field from the active version without adding a new version number. */
function inplaceBreakingSnapshot() {
	return buildSnapshot(
		normalizeSchema(
			defineSchema({
				blockTypes: [
					defineBlockType({
						slug: "hero",
						label: "Hero",
						currentVersion: 1,
						versions: [
							{
								version: 1,
								fields: [
									defineField({
										slug: "heading",
										label: "Heading",
										type: "string",
										required: true,
									}),
								],
							},
						],
					}),
				],
				collections: [defineCollection({ slug: "pages", label: "Pages", fields: [] })],
			}),
		),
	);
}

function inplaceOptionalSnapshot() {
	return buildSnapshot(
		normalizeSchema(
			defineSchema({
				blockTypes: [
					defineBlockType({
						slug: "hero",
						label: "Hero",
						currentVersion: 1,
						versions: [
							{
								version: 1,
								fields: [defineField({ slug: "heading", label: "Heading", type: "string" })],
							},
						],
					}),
				],
				collections: [defineCollection({ slug: "pages", label: "Pages", fields: [] })],
			}),
		),
	);
}

describe("runGenerate blocked paths", () => {
	it("unblocks currentVersion activation (B1) and records deferred migrate note", async () => {
		const { root, cleanup } = await createTempWorkspace();
		const from = blockSnapshot(1);
		const to = blockSnapshot(2);
		try {
			const result = await runGenerate({ root, targetSnapshot: from });
			expect(result).toMatchObject({ ok: true, status: "written" });

			const activated = await runGenerate({ root, targetSnapshot: to });
			expect(activated).toMatchObject({ ok: true, status: "written" });
			if (!activated.ok || !activated.migrationId) throw new Error("expected written");

			expect(activated.deferredMigrateBlocks?.[0]?.blockTypeSlug).toBe("hero");
			const migration = await readMigration(resolvePaths(root), activated.migrationId);
			expect(migration.ops.map((o) => o.op)).toEqual(["activateBlockTypeVersion"]);
			expect(migration.backfills ?? []).toEqual([]);
			expect(await listMigrationIds(resolvePaths(root))).toHaveLength(2);
		} finally {
			await cleanup();
		}
	});

	it("still blocks inplace breaking block amend", async () => {
		const { root, cleanup } = await createTempWorkspace();
		try {
			await runGenerate({ root, targetSnapshot: inplaceOptionalSnapshot() });
			const blocked = await runGenerate({ root, targetSnapshot: inplaceBreakingSnapshot() });
			expect(blocked).toMatchObject({ ok: false, status: "blocked" });
			if (!blocked.ok) {
				expect(blocked.messages).toContain(GUIDANCE.unsupportedBlockBreaking);
			}
		} finally {
			await cleanup();
		}
	});
});
