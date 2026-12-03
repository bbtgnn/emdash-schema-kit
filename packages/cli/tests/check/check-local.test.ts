import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
	buildSnapshot,
	defineCollection,
	defineField,
	defineSchema,
	normalizeSchema,
} from "@bbtgnn/emdash-schema-kit-core";
import { describe, expect, it } from "vitest";
import { runCheckLocal } from "../../src/check/run-check-local.js";
import { runGenerate } from "../../src/generate/run-generate.js";
import { createTempWorkspace } from "../helpers/workspace.js";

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

async function writeDefinitions(root: string, source: string): Promise<void> {
	const schemaDir = join(root, "schema");
	await mkdir(schemaDir, { recursive: true });
	await writeFile(join(schemaDir, "index.ts"), source, "utf8");
}

const POSTS_DEFS_TS = `export default {
	collections: [
		{
			slug: "posts",
			label: "Posts",
			fields: [{ slug: "title", label: "Title", type: "string" }],
		},
	],
	blockTypes: [],
	relations: [],
	menus: [],
};
`;

const POSTS_EDITED_DEFS_TS = `export default {
	collections: [
		{
			slug: "posts",
			label: "Posts",
			fields: [
				{ slug: "title", label: "Title", type: "string" },
				{ slug: "body", label: "Body", type: "string" },
			],
		},
	],
	blockTypes: [],
	relations: [],
	menus: [],
};
`;

const INVALID_DEFS_TS = `export default {
	collections: [
		{
			slug: "posts",
			label: "Posts",
			titleField: "nonexistent",
			fields: [{ slug: "title", label: "Title", type: "string" }],
		},
	],
	blockTypes: [],
	relations: [],
	menus: [],
};
`;

describe("runCheckLocal", () => {
	it("passes when definitions, snapshot, migrations, and seed are in sync", async () => {
		const { root, cleanup } = await createTempWorkspace();
		try {
			await writeDefinitions(root, POSTS_DEFS_TS);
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

	it("fails when schema/index.ts is edited after generate without regenerating", async () => {
		const { root, cleanup } = await createTempWorkspace();
		try {
			await runGenerate({
				root,
				targetSnapshot: postsSnapshot(),
				now: () => new Date("2026-06-01T12:10:00.000Z"),
			});
			await writeDefinitions(root, POSTS_EDITED_DEFS_TS);

			const check = await runCheckLocal({ root });
			expect(check.ok).toBe(false);
			if (!check.ok) {
				expect(
					check.errors.some((e) =>
						e.includes("schema/index.ts has changes not captured in a migration"),
					),
				).toBe(true);
				expect(check.errors.some((e) => e.includes("schema-kit generate"))).toBe(true);
				expect(check.errors).toContain("field added: posts.body");
			}
		} finally {
			await cleanup();
		}
	});

	it("fails when schema/index.ts fails schema validation", async () => {
		const { root, cleanup } = await createTempWorkspace();
		try {
			await runGenerate({
				root,
				targetSnapshot: postsSnapshot(),
				now: () => new Date("2026-06-01T12:10:00.000Z"),
			});
			await writeDefinitions(root, INVALID_DEFS_TS);

			const check = await runCheckLocal({ root });
			expect(check.ok).toBe(false);
			if (!check.ok) {
				expect(check.errors.some((e) => e.includes("Invalid schema"))).toBe(true);
				expect(check.errors.some((e) => e.includes("UNKNOWN_TITLE_FIELD"))).toBe(true);
			}
		} finally {
			await cleanup();
		}
	});

	it("fails with a clear message when schema/index.ts is missing", async () => {
		const { root, cleanup } = await createTempWorkspace();
		try {
			await runGenerate({
				root,
				targetSnapshot: postsSnapshot(),
				now: () => new Date("2026-06-01T12:10:00.000Z"),
			});

			const check = await runCheckLocal({ root });
			expect(check.ok).toBe(false);
			if (!check.ok) {
				expect(check.errors.some((e) => e.includes("schema/index.ts"))).toBe(true);
			}
		} finally {
			await cleanup();
		}
	});

	it("fails when schema/index.ts has no default or named schema export", async () => {
		const { root, cleanup } = await createTempWorkspace();
		try {
			await runGenerate({
				root,
				targetSnapshot: postsSnapshot(),
				now: () => new Date("2026-06-01T12:10:00.000Z"),
			});
			await writeDefinitions(root, "export const notSchema = 42;\n");

			const check = await runCheckLocal({ root });
			expect(check.ok).toBe(false);
			if (!check.ok) {
				expect(check.errors.some((e) => e.includes("must export default or named schema"))).toBe(
					true,
				);
			}
		} finally {
			await cleanup();
		}
	});
});
