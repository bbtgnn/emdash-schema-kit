import {
	buildSnapshot,
	defineCollection,
	defineField,
	defineSchema,
	normalizeSchema,
} from "@bbtgnn/emdash-schema-kit-core";
import { describe, expect, it } from "vitest";
import { resolvePaths } from "../../src/fs/paths.js";
import { readMigration } from "../../src/fs/read-write.js";
import { runGenerate } from "../../src/generate/run-generate.js";
import { createTempWorkspace, seedWorkspace } from "../helpers/workspace.js";

function withTitleField() {
	return buildSnapshot(
		normalizeSchema(
			defineSchema({
				collections: [
					defineCollection({
						slug: "posts",
						label: "Posts",
						fields: [
							defineField({ slug: "title", label: "Title", type: "string" }),
							defineField({ slug: "body", label: "Body", type: "text" }),
						],
					}),
				],
			}),
		),
	);
}

function withoutBodyField() {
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

describe("runGenerate destructive gate", () => {
	it("fails without destructive confirmation flags", async () => {
		const { root, cleanup } = await createTempWorkspace();
		await seedWorkspace(root, withTitleField());
		try {
			const result = await runGenerate({
				root,
				targetSnapshot: withoutBodyField(),
			});
			expect(result.ok).toBe(false);
			if (!result.ok) {
				expect(result.messages.join(" ")).toMatch(/--yes-destructive/);
				expect(result.pending).toEqual({
					destructive: [{ op: "deleteField", collection: "posts", field: "body" }],
				});
			}
		} finally {
			await cleanup();
		}
	});

	it("writes approval when destructive flags and impact are supplied", async () => {
		const { root, cleanup } = await createTempWorkspace();
		await seedWorkspace(root, withTitleField());
		try {
			const result = await runGenerate({
				root,
				targetSnapshot: withoutBodyField(),
				yesDestructive: true,
				approvedImpact: [{ collection: "posts", field: "body", maxNonEmptyValues: 12 }],
				now: () => new Date("2026-06-01T12:01:00.000Z"),
			});
			expect(result.ok).toBe(true);
			const ids = await (await import("../../src/fs/read-write.js")).listMigrationIds(
				resolvePaths(root),
			);
			const migrationId = ids[0];
			if (migrationId === undefined) {
				throw new Error("expected migration id");
			}
			const migration = await readMigration(resolvePaths(root), migrationId);
			expect(migration.destructive).toBe(true);
			expect(migration.approval?.impact[0]).toMatchObject({
				op: "deleteField",
				target: { collection: "posts", field: "body" },
				maxNonEmptyValues: 12,
			});
		} finally {
			await cleanup();
		}
	});
});
