import {
	buildSnapshot,
	defineBlockType,
	defineCollection,
	defineField,
	defineSchema,
	GUIDANCE,
	normalizeSchema,
} from "@emdash-schema-kit/core";
import { describe, expect, it } from "vitest";
import { resolvePaths } from "../../src/fs/paths.js";
import { listMigrationIds } from "../../src/fs/read-write.js";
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

describe("runGenerate blocked paths", () => {
	it("blocks when block version activates with no ops", async () => {
		const { root, cleanup } = await createTempWorkspace();
		const from = blockSnapshot(1);
		const to = blockSnapshot(2);
		try {
			const result = await runGenerate({ root, targetSnapshot: from });
			expect(result).toMatchObject({ ok: true, status: "written" });

			const blocked = await runGenerate({ root, targetSnapshot: to });
			expect(blocked).toMatchObject({ ok: false, status: "blocked" });
			if (!blocked.ok) {
				expect(blocked.messages).toContain(GUIDANCE.unsupportedBlockBreaking);
			}
			expect(await listMigrationIds(resolvePaths(root))).toHaveLength(1);
		} finally {
			await cleanup();
		}
	});
});
