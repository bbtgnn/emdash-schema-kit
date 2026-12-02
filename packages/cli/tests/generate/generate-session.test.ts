import {
	buildSnapshot,
	defineCollection,
	defineField,
	defineSchema,
	normalizeSchema,
} from "@bbtgnn/emdash-schema-kit-core";
import { describe, expect, it } from "vitest";
import { resolvePaths } from "../../src/fs/paths.js";
import { listMigrationIds, readMigration } from "../../src/fs/read-write.js";
import { createGenerateSession } from "../../src/generate/generate-session.js";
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

describe("GenerateSession.generate", () => {
	it("returns noop when committed snapshot equals target", async () => {
		const { root, cleanup } = await createTempWorkspace();
		const snap = postsSnapshot();
		await seedWorkspace(root, snap);
		try {
			const session = createGenerateSession({ options: { root } });
			const result = await session.generate(snap);
			expect(result).toMatchObject({ ok: true, status: "noop" });
			expect(await listMigrationIds(resolvePaths(root))).toHaveLength(0);
		} finally {
			await cleanup();
		}
	});

	it("allocates id, plans, and writes migration artifacts", async () => {
		const { root, cleanup } = await createTempWorkspace();
		await seedWorkspace(root, postsSnapshot());
		try {
			const session = createGenerateSession({
				options: { root, name: "add_body" },
				hooks: { now: () => new Date("2026-06-01T12:00:00.000Z") },
			});
			const result = await session.generate(postsWithBodySnapshot());
			expect(result).toMatchObject({
				ok: true,
				status: "written",
				migrationId: "20260601120000_add_body",
			});
			const paths = resolvePaths(root);
			expect(await listMigrationIds(paths)).toEqual(["20260601120000_add_body"]);
			const doc = await readMigration(paths, "20260601120000_add_body");
			expect(doc.ops.some((op) => op.op === "createField")).toBe(true);
		} finally {
			await cleanup();
		}
	});

	it("blocks on invalid backfill flag before planning", async () => {
		const { root, cleanup } = await createTempWorkspace();
		await seedWorkspace(root, postsSnapshot());
		try {
			const session = createGenerateSession({
				options: { root, backfillCopy: ["not-a-valid-flag"] },
			});
			const result = await session.generate(postsSnapshot());
			expect(result.ok).toBe(false);
			if (!result.ok) {
				expect(result.messages.length).toBeGreaterThan(0);
			}
		} finally {
			await cleanup();
		}
	});
});
