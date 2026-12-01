import {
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
import { readMigration, writeMigration, writeSeed } from "../../src/fs/read-write.js";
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

describe("runCheckLocal", () => {
	it("passes for a fresh generate chain", async () => {
		const { root, cleanup } = await createTempWorkspace();
		try {
			await runGenerate({
				root,
				targetSnapshot: postsSnapshot(),
				now: () => new Date("2026-06-01T12:10:00.000Z"),
			});
			const check = await runCheckLocal({ root });
			expect(check).toEqual({ ok: true });
		} finally {
			await cleanup();
		}
	});

	it("fails when migration checksum was tampered", async () => {
		const { root, cleanup } = await createTempWorkspace();
		const paths = resolvePaths(root);
		try {
			await runGenerate({
				root,
				targetSnapshot: postsSnapshot(),
				now: () => new Date("2026-06-01T12:11:00.000Z"),
			});
			const id = "20260601121100_schema_change";
			const migration = await readMigration(paths, id);
			const tampered = { ...migration, checksum: "sha256:deadbeef" };
			await writeMigration(paths, id, tampered);
			const check = await runCheckLocal({ root });
			expect(check.ok).toBe(false);
			if (!check.ok) {
				expect(check.errors.some((e) => e.includes("checksum mismatch"))).toBe(true);
			}
		} finally {
			await cleanup();
		}
	});

	it("fails when seed drifts from emitSeed", async () => {
		const { root, cleanup } = await createTempWorkspace();
		try {
			const snap = postsSnapshot();
			await seedWorkspace(root, emptySnapshot());
			await runGenerate({
				root,
				targetSnapshot: snap,
				now: () => new Date("2026-06-01T12:12:00.000Z"),
			});
			await writeSeed(resolvePaths(root), { version: "1", collections: [] });
			const check = await runCheckLocal({ root });
			expect(check.ok).toBe(false);
			if (!check.ok) {
				expect(check.errors.some((e) => e.includes("seed/seed.json"))).toBe(true);
			}
		} finally {
			await cleanup();
		}
	});
});
