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
import { resolvePaths } from "../../src/fs/paths.js";
import { listMigrationIds, readMigration, readSnapshot } from "../../src/fs/read-write.js";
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

describe("generate --wip", () => {
	it("creates a single WIP migration with wip: true and id base wip", async () => {
		const { root, cleanup } = await createTempWorkspace();
		await seedWorkspace(root, emptySnapshot());
		try {
			const result = await runGenerate({
				root,
				wip: true,
				targetSnapshot: postsSnapshot(),
				now: () => new Date("2026-06-01T12:00:00.000Z"),
			});
			expect(result).toMatchObject({
				ok: true,
				status: "written",
				migrationId: "20260601120000_wip",
			});
			const paths = resolvePaths(root);
			expect(await listMigrationIds(paths)).toEqual(["20260601120000_wip"]);
			const doc = await readMigration(paths, "20260601120000_wip");
			expect(doc.wip).toBe(true);
			expect(doc.ops.some((op) => op.op === "createCollection")).toBe(true);
			const tip = await readSnapshot(paths);
			expect(tip?.checksum).toBe(doc.toSnapshot);
		} finally {
			await cleanup();
		}
	});

	it("rewrites the same WIP id in place on repeated --wip", async () => {
		const { root, cleanup } = await createTempWorkspace();
		await seedWorkspace(root, emptySnapshot());
		try {
			const first = await runGenerate({
				root,
				wip: true,
				targetSnapshot: postsSnapshot(),
				now: () => new Date("2026-06-01T12:00:00.000Z"),
			});
			expect(first.ok && first.migrationId).toBe("20260601120000_wip");

			const second = await runGenerate({
				root,
				wip: true,
				targetSnapshot: postsWithBodySnapshot(),
				now: () => new Date("2026-06-02T15:00:00.000Z"),
			});
			expect(second).toMatchObject({
				ok: true,
				status: "written",
				migrationId: "20260601120000_wip",
			});
			const paths = resolvePaths(root);
			expect(await listMigrationIds(paths)).toEqual(["20260601120000_wip"]);
			const doc = await readMigration(paths, "20260601120000_wip");
			expect(doc.wip).toBe(true);
			expect(doc.fromSnapshot).toBe(emptySnapshot().checksum);
			expect(doc.toSnapshot).toBe(postsWithBodySnapshot().checksum);
			const create = doc.ops.find((op) => op.op === "createCollection");
			expect(create?.op).toBe("createCollection");
			if (create?.op === "createCollection") {
				expect(create.collection.fields.some((f) => f.slug === "body")).toBe(true);
			}
		} finally {
			await cleanup();
		}
	});

	it("blocks plain generate while a WIP exists", async () => {
		const { root, cleanup } = await createTempWorkspace();
		await seedWorkspace(root, emptySnapshot());
		try {
			await runGenerate({
				root,
				wip: true,
				targetSnapshot: postsSnapshot(),
				now: () => new Date("2026-06-01T12:00:00.000Z"),
			});
			const result = await runGenerate({
				root,
				targetSnapshot: postsWithBodySnapshot(),
			});
			expect(result.ok).toBe(false);
			if (!result.ok) {
				expect(result.messages.join("\n")).toMatch(/WIP migration already exists/i);
			}
		} finally {
			await cleanup();
		}
	});

	it("blocks generate when multiple WIP migrations exist", async () => {
		const { root, cleanup } = await createTempWorkspace();
		await seedWorkspace(root, emptySnapshot());
		try {
			const paths = resolvePaths(root);
			const a = buildMigration({
				id: "20260601120000_wip",
				from: emptySnapshot(),
				to: postsSnapshot(),
				ops: [],
				wip: true,
			});
			const b = buildMigration({
				id: "20260601130000_wip",
				from: postsSnapshot(),
				to: postsWithBodySnapshot(),
				ops: [],
				wip: true,
			});
			for (const doc of [a, b]) {
				const dir = join(paths.migrationsDir, doc.id);
				await mkdir(dir, { recursive: true });
				await writeFile(join(dir, "migration.json"), `${JSON.stringify(doc, null, 2)}\n`);
			}
			const result = await runGenerate({
				root,
				wip: true,
				targetSnapshot: postsWithBodySnapshot(),
			});
			expect(result.ok).toBe(false);
			if (!result.ok) {
				expect(result.messages.join("\n")).toMatch(/Multiple WIP/i);
			}
		} finally {
			await cleanup();
		}
	});

	it("noops --wip when tip already matches target", async () => {
		const { root, cleanup } = await createTempWorkspace();
		const snap = postsSnapshot();
		await seedWorkspace(root, snap);
		try {
			const result = await runGenerate({
				root,
				wip: true,
				targetSnapshot: snap,
			});
			expect(result).toMatchObject({ ok: true, status: "noop" });
			expect(await listMigrationIds(resolvePaths(root))).toHaveLength(0);
		} finally {
			await cleanup();
		}
	});

	it("clears obsolete WIP and restores tip when defs revert to non-WIP tip", async () => {
		const { root, cleanup } = await createTempWorkspace();
		await seedWorkspace(root, emptySnapshot());
		try {
			const created = await runGenerate({
				root,
				wip: true,
				targetSnapshot: postsSnapshot(),
				now: () => new Date("2026-06-01T12:00:00.000Z"),
			});
			expect(created).toMatchObject({
				ok: true,
				status: "written",
				migrationId: "20260601120000_wip",
			});

			const paths = resolvePaths(root);
			expect(await listMigrationIds(paths)).toEqual(["20260601120000_wip"]);
			expect((await readSnapshot(paths))?.checksum).toBe(postsSnapshot().checksum);

			const cleared = await runGenerate({
				root,
				wip: true,
				targetSnapshot: emptySnapshot(),
				now: () => new Date("2026-06-02T15:00:00.000Z"),
			});
			expect(cleared).toMatchObject({ ok: true, status: "noop" });
			if (cleared.ok) {
				expect(cleared.message).toMatch(/Cleared obsolete WIP/i);
			}
			expect(await listMigrationIds(paths)).toEqual([]);
			expect((await readSnapshot(paths))?.checksum).toBe(emptySnapshot().checksum);

			const plain = await runGenerate({
				root,
				targetSnapshot: postsWithBodySnapshot(),
				now: () => new Date("2026-06-03T10:00:00.000Z"),
			});
			expect(plain).toMatchObject({
				ok: true,
				status: "written",
				migrationId: "20260603100000_schema_change",
			});
		} finally {
			await cleanup();
		}
	});
});
