import {
	buildMigration,
	buildSnapshot,
	defineCollection,
	defineField,
	defineSchema,
	normalizeSchema,
} from "@bbtgnn/emdash-schema-kit-core";
import { describe, expect, it } from "vitest";
import { resolvePaths } from "../../src/fs/paths.js";
import { readMigration, writeMigration } from "../../src/fs/read-write.js";
import { runGenerate } from "../../src/generate/run-generate.js";
import { createTempWorkspace, seedWorkspace } from "../helpers/workspace.js";

function oldFieldSnapshot() {
	return buildSnapshot(
		normalizeSchema(
			defineSchema({
				collections: [
					defineCollection({
						slug: "posts",
						label: "Posts",
						fields: [defineField({ slug: "old_name", label: "Old", type: "string" })],
					}),
				],
			}),
		),
	);
}

function renamedFieldSnapshot() {
	return buildSnapshot(
		normalizeSchema(
			defineSchema({
				collections: [
					defineCollection({
						slug: "posts",
						label: "Posts",
						fields: [defineField({ slug: "new_name", label: "New", type: "string" })],
					}),
				],
			}),
		),
	);
}

describe("runGenerate rename hints", () => {
	it("fails without hints when rename candidate is detected", async () => {
		const { root, cleanup } = await createTempWorkspace();
		await seedWorkspace(root, oldFieldSnapshot());
		try {
			const result = await runGenerate({ root, targetSnapshot: renamedFieldSnapshot() });
			expect(result.ok).toBe(false);
		} finally {
			await cleanup();
		}
	});

	it("expands rename with --hints and records deferredContract", async () => {
		const { root, cleanup } = await createTempWorkspace();
		await seedWorkspace(root, oldFieldSnapshot());
		try {
			const result = await runGenerate({
				root,
				targetSnapshot: renamedFieldSnapshot(),
				hints: { fields: { "posts.old_name": "new_name" } },
				now: () => new Date("2026-06-01T12:02:00.000Z"),
			});
			expect(result.ok).toBe(true);
			const migration = await readMigration(resolvePaths(root), "20260601120200_schema_change");
			expect(migration.ops.some((o) => o.op === "deleteField")).toBe(false);
			expect(migration.deferredContract?.length).toBe(1);
		} finally {
			await cleanup();
		}
	});

	it("sets expandsFrom when a later contract delete matches prior deferredContract", async () => {
		const both = buildSnapshot(
			normalizeSchema(
				defineSchema({
					collections: [
						defineCollection({
							slug: "posts",
							label: "Posts",
							fields: [
								defineField({ slug: "old_name", label: "Old", type: "string" }),
								defineField({ slug: "new_name", label: "New", type: "string" }),
							],
						}),
					],
				}),
			),
		);
		const { root, cleanup } = await createTempWorkspace();
		await seedWorkspace(root, both);
		const paths = resolvePaths(root);
		try {
			const expandId = "20260601120200_expand";
			const posts = both.collections.find((c) => c.slug === "posts");
			const newField = posts?.fields.find((f) => f.slug === "new_name");
			if (!newField) {
				throw new Error("expected new_name field in fixture");
			}
			const expandDoc = buildMigration({
				id: expandId,
				from: oldFieldSnapshot(),
				to: both,
				ops: [
					{
						op: "createField",
						class: "safe",
						collectionSlug: "posts",
						field: newField,
					},
				],
				deferredContract: [
					{
						kind: "field",
						target: { collection: "posts", slug: "old_name" },
						message: "After backfill from old_name to new_name, delete field old_name.",
					},
				],
			});
			await writeMigration(paths, expandId, expandDoc);

			const result = await runGenerate({
				root,
				targetSnapshot: renamedFieldSnapshot(),
				yesDestructive: true,
				approvedImpact: [{ collection: "posts", field: "old_name", maxNonEmptyValues: 0 }],
				now: () => new Date("2026-06-02T12:02:00.000Z"),
			});
			expect(result.ok).toBe(true);
			if (!result.ok || !result.migrationId) {
				throw new Error("expected contract migration");
			}
			const migration = await readMigration(paths, result.migrationId);
			expect(migration.expandsFrom).toEqual([expandId]);
			expect(migration.ops.some((o) => o.op === "deleteField")).toBe(true);
		} finally {
			await cleanup();
		}
	});
});
