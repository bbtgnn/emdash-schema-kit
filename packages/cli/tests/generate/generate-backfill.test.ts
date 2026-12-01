import {
	buildSnapshot,
	defineCollection,
	defineField,
	defineSchema,
	GUIDANCE,
	normalizeSchema,
} from "@bbtgnn/emdash-schema-kit-core";
import { describe, expect, it } from "vitest";
import { resolvePaths } from "../../src/fs/paths.js";
import { readMigration } from "../../src/fs/read-write.js";
import { runGenerate } from "../../src/generate/run-generate.js";
import { createTempWorkspace, seedWorkspace } from "../helpers/workspace.js";

function optionalTitleSnapshot() {
	return buildSnapshot(
		normalizeSchema(
			defineSchema({
				collections: [
					defineCollection({
						slug: "posts",
						label: "Posts",
						fields: [
							defineField({
								slug: "title",
								label: "Title",
								type: "string",
								required: false,
							}),
						],
					}),
				],
			}),
		),
	);
}

function requiredTitleSnapshot() {
	return buildSnapshot(
		normalizeSchema(
			defineSchema({
				collections: [
					defineCollection({
						slug: "posts",
						label: "Posts",
						fields: [
							defineField({
								slug: "title",
								label: "Title",
								type: "string",
								required: true,
							}),
						],
					}),
				],
			}),
		),
	);
}

function bothTitlesSnapshot() {
	return buildSnapshot(
		normalizeSchema(
			defineSchema({
				collections: [
					defineCollection({
						slug: "posts",
						label: "Posts",
						fields: [
							defineField({ slug: "old_title", label: "Old", type: "string" }),
							defineField({ slug: "new_title", label: "New", type: "string" }),
						],
					}),
				],
			}),
		),
	);
}

describe("runGenerate backfills (M7)", () => {
	it("blocks bare needs-data required flip", async () => {
		const { root, cleanup } = await createTempWorkspace();
		await seedWorkspace(root, optionalTitleSnapshot());
		try {
			const result = await runGenerate({
				root,
				targetSnapshot: requiredTitleSnapshot(),
			});
			expect(result.ok).toBe(false);
			if (!result.ok) {
				expect(result.messages).toContain(GUIDANCE.needsDataRequired);
			}
		} finally {
			await cleanup();
		}
	});

	it("rewrites needs-data to expand createField + remapped backfill (no needs-data ops)", async () => {
		const { root, cleanup } = await createTempWorkspace();
		await seedWorkspace(root, optionalTitleSnapshot());
		try {
			const result = await runGenerate({
				root,
				targetSnapshot: requiredTitleSnapshot(),
				backfillSet: ['posts:title="filled"'],
				now: () => new Date("2026-07-01T10:00:00.000Z"),
			});
			expect(result.ok).toBe(true);
			if (!result.ok || !result.migrationId) {
				throw new Error("expected written migration");
			}
			const migration = await readMigration(resolvePaths(root), result.migrationId);
			expect(migration.ops.some((o) => o.class === "needs-data-migration")).toBe(false);
			expect(
				migration.ops.some(
					(o) => o.op === "createField" && o.field.slug === "title_v2" && o.field.required === true,
				),
			).toBe(true);
			expect(migration.deferredContract?.some((n) => n.target.slug === "title")).toBe(true);
			expect(migration.backfills?.[0]).toMatchObject({
				kind: "set",
				collection: "posts",
				toField: "title_v2",
				value: "filled",
			});
			expect(migration.dataPreconditions?.[0]).toMatchObject({
				assert: "fieldNonEmpty",
				field: "title_v2",
				collection: "posts",
			});
		} finally {
			await cleanup();
		}
	});

	it("honors --replace-field for needs-data rewrite slug", async () => {
		const { root, cleanup } = await createTempWorkspace();
		await seedWorkspace(root, optionalTitleSnapshot());
		try {
			const result = await runGenerate({
				root,
				targetSnapshot: requiredTitleSnapshot(),
				backfillSet: ['posts:title="filled"'],
				replaceField: ["posts:title:title_required"],
				now: () => new Date("2026-07-01T11:00:00.000Z"),
			});
			expect(result.ok).toBe(true);
			if (!result.ok || !result.migrationId) {
				throw new Error("expected written migration");
			}
			const migration = await readMigration(resolvePaths(root), result.migrationId);
			expect(
				migration.ops.some((o) => o.op === "createField" && o.field.slug === "title_required"),
			).toBe(true);
			expect(migration.backfills?.[0]?.toField).toBe("title_required");
		} finally {
			await cleanup();
		}
	});

	it("emits backfill-only migration when snapshot unchanged + --backfill-copy", async () => {
		const { root, cleanup } = await createTempWorkspace();
		await seedWorkspace(root, bothTitlesSnapshot());
		try {
			const result = await runGenerate({
				root,
				targetSnapshot: bothTitlesSnapshot(),
				backfillCopy: ["posts:old_title:new_title"],
				name: "copy_titles",
				now: () => new Date("2026-07-02T10:00:00.000Z"),
			});
			expect(result.ok).toBe(true);
			if (!result.ok || !result.migrationId) {
				throw new Error("expected backfill-only migration");
			}
			const migration = await readMigration(resolvePaths(root), result.migrationId);
			expect(migration.fromSnapshot).toBe(migration.toSnapshot);
			expect(migration.ops).toEqual([]);
			expect(migration.backfills).toEqual([
				expect.objectContaining({
					kind: "copy",
					collection: "posts",
					fromField: "old_title",
					toField: "new_title",
				}),
			]);
		} finally {
			await cleanup();
		}
	});

	it("accepts backfills + dataPreconditions from hints JSON and rewrites", async () => {
		const { root, cleanup } = await createTempWorkspace();
		await seedWorkspace(root, optionalTitleSnapshot());
		try {
			const result = await runGenerate({
				root,
				targetSnapshot: requiredTitleSnapshot(),
				hints: {
					backfills: [
						{
							id: "hint_set",
							collection: "posts",
							kind: "set",
							toField: "title",
							value: "from-hints",
						},
					],
					dataPreconditions: [
						{
							id: "hint_pre",
							collection: "posts",
							assert: "fieldNonEmpty",
							field: "title",
						},
					],
					replacements: { "posts.title": "title_v2" },
				},
				now: () => new Date("2026-07-03T10:00:00.000Z"),
			});
			expect(result.ok).toBe(true);
			if (!result.ok || !result.migrationId) {
				throw new Error("expected written migration");
			}
			const migration = await readMigration(resolvePaths(root), result.migrationId);
			expect(migration.ops.some((o) => o.class === "needs-data-migration")).toBe(false);
			expect(migration.backfills?.[0]?.toField).toBe("title_v2");
			expect(migration.dataPreconditions?.[0]?.field).toBe("title_v2");
		} finally {
			await cleanup();
		}
	});
});
