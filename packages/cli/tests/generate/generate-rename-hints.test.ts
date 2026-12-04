import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
	applyOpsToSnapshot,
	buildMigration,
	buildSnapshot,
	defineCollection,
	defineField,
	defineSchema,
	emptySnapshot,
	normalizeSchema,
} from "@bbtgnn/emdash-schema-kit-core";
import { describe, expect, it } from "vitest";
import { runCheckLocal } from "../../src/check/run-check-local.js";
import { resolvePaths } from "../../src/fs/paths.js";
import { readMigration, readSnapshot, writeMigration } from "../../src/fs/read-write.js";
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

/** Write `<root>/schema/index.ts` declaring `posts` with the given string fields, in order. */
async function writePostsDefinitions(root: string, fieldSlugs: string[]): Promise<void> {
	const fields = fieldSlugs.map((slug) => ({
		slug,
		label: slug === "old_name" ? "Old" : "New",
		type: "string",
	}));
	const source = `export default ${JSON.stringify(
		{
			collections: [{ slug: "posts", label: "Posts", fields }],
			blockTypes: [],
			relations: [],
			menus: [],
		},
		null,
		"\t",
	)};\n`;
	await mkdir(join(root, "schema"), { recursive: true });
	await writeFile(join(root, "schema", "index.ts"), source, "utf8");
}

describe("runGenerate rename hints", () => {
	it("fails without hints when rename candidate is detected", async () => {
		const { root, cleanup } = await createTempWorkspace();
		await seedWorkspace(root, oldFieldSnapshot());
		try {
			const result = await runGenerate({ root, targetSnapshot: renamedFieldSnapshot() });
			expect(result.ok).toBe(false);
			if (!result.ok) {
				expect(result.pending).toEqual({
					renames: [
						{
							kind: "field",
							collectionSlug: "posts",
							deletedSlug: "old_name",
							createdSlug: "new_name",
						},
					],
				});
			}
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
			expect(result.ok ? [] : result.messages).toEqual([]);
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
	describe("expand/contract tip snapshot consistency", () => {
		const hints = { fields: { "posts.old_name": "new_name" } };

		async function generateExpand(root: string) {
			const first = await runGenerate({
				root,
				targetSnapshot: oldFieldSnapshot(),
				now: () => new Date("2026-06-01T12:00:00.000Z"),
			});
			expect(first.ok).toBe(true);
			const expand = await runGenerate({
				root,
				targetSnapshot: renamedFieldSnapshot(),
				hints,
				now: () => new Date("2026-06-01T12:02:00.000Z"),
			});
			if (!expand.ok || !expand.migrationId) {
				throw new Error("expected expand migration");
			}
			return expand.migrationId;
		}

		function fieldSlugs(snapshot: { collections: { slug: string; fields: { slug: string }[] }[] }) {
			return (snapshot.collections.find((c) => c.slug === "posts")?.fields ?? [])
				.map((f) => f.slug)
				.sort();
		}

		it("commits a snapshot that still contains the old field after expand", async () => {
			const { root, paths, cleanup } = await createTempWorkspace();
			try {
				const expandId = await generateExpand(root);
				const committed = await readSnapshot(paths);
				if (!committed) throw new Error("expected committed snapshot");
				expect(fieldSlugs(committed)).toEqual(["new_name", "old_name"]);

				const migration = await readMigration(paths, expandId);
				expect(migration.toSnapshot).toBe(committed.checksum);
				expect(migration.ops.some((o) => o.op === "deleteField")).toBe(false);
			} finally {
				await cleanup();
			}
		});

		it("replaying migration ops from fromSnapshot equals toSnapshot", async () => {
			const { root, paths, cleanup } = await createTempWorkspace();
			try {
				const expandId = await generateExpand(root);
				const migration = await readMigration(paths, expandId);
				const base = applyOpsToSnapshot(
					emptySnapshot(),
					(await readMigration(paths, "20260601120000_schema_change")).ops,
				);
				expect(migration.fromSnapshot).toBe(base.checksum);
				expect(applyOpsToSnapshot(base, migration.ops).checksum).toBe(migration.toSnapshot);
			} finally {
				await cleanup();
			}
		});

		it("check --local passes between expand and contract with definitions lacking old_name", async () => {
			const { root, cleanup } = await createTempWorkspace();
			try {
				const expandId = await generateExpand(root);
				await writePostsDefinitions(root, ["new_name"]);
				expect(await runCheckLocal({ root })).toEqual({
					ok: true,
					notices: [`pending contract: posts.old_name (from ${expandId})`],
				});
			} finally {
				await cleanup();
			}
		});

		it("check --local still fails on unrelated drift during the window", async () => {
			const { root, cleanup } = await createTempWorkspace();
			try {
				await generateExpand(root);
				await writePostsDefinitions(root, ["new_name", "extra"]);
				const result = await runCheckLocal({ root });
				expect(result.ok).toBe(false);
				if (result.ok) throw new Error("expected definitions drift");
				expect(result.errors[0]).toMatch(/not captured in a migration/);
				expect(result.errors.join("\n")).toMatch(/extra/);
				expect(result.errors.join("\n")).not.toMatch(/old_name/);
			} finally {
				await cleanup();
			}
		});

		it("unrelated generate during the window mentions the pending contract", async () => {
			const { root, cleanup } = await createTempWorkspace();
			try {
				const expandId = await generateExpand(root);
				const blocked = await runGenerate({
					root,
					targetSnapshot: renamedFieldSnapshot(),
					now: () => new Date("2026-06-02T12:00:00.000Z"),
				});
				expect(blocked.ok).toBe(false);
				if (blocked.ok) throw new Error("expected blocked");
				expect(blocked.messages.join("\n")).toContain(
					`Pending contract: definitions no longer declare posts.old_name (from ${expandId})`,
				);
			} finally {
				await cleanup();
			}
		});

		it("second generate (no hints) yields a destructive deleteField with expandsFrom", async () => {
			const { root, paths, cleanup } = await createTempWorkspace();
			try {
				const expandId = await generateExpand(root);

				// Without approval the contract is blocked by the normal destructive flow, not by
				// an ambiguous/unresolved rename candidate.
				const blocked = await runGenerate({
					root,
					targetSnapshot: renamedFieldSnapshot(),
					now: () => new Date("2026-06-02T12:00:00.000Z"),
				});
				expect(blocked.ok).toBe(false);
				if (blocked.ok) throw new Error("expected blocked");
				expect(blocked.messages.join("\n")).not.toMatch(/rename candidate/i);

				const result = await runGenerate({
					root,
					targetSnapshot: renamedFieldSnapshot(),
					yesDestructive: true,
					approvedImpact: [{ collection: "posts", field: "old_name", maxNonEmptyValues: 0 }],
					now: () => new Date("2026-06-02T12:02:00.000Z"),
				});
				expect(result.ok).toBe(true);
				if (!result.ok || !result.migrationId) throw new Error("expected contract migration");

				const contract = await readMigration(paths, result.migrationId);
				expect(contract.expandsFrom).toEqual([expandId]);
				expect(contract.ops.filter((o) => o.op === "deleteField")).toHaveLength(1);
				expect(contract.destructive).toBe(true);

				const committed = await readSnapshot(paths);
				if (!committed) throw new Error("expected committed snapshot");
				expect(fieldSlugs(committed)).toEqual(["new_name"]);
				await writePostsDefinitions(root, ["new_name"]);
				expect(await runCheckLocal({ root })).toEqual({ ok: true });

				// Fully contracted: next generate is a noop.
				const again = await runGenerate({ root, targetSnapshot: renamedFieldSnapshot() });
				expect(again.ok && again.status).toBe("noop");
			} finally {
				await cleanup();
			}
		});
	});
});
