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

describe("runCheckLocal", () => {
	it("loads kit state from FS and assesses (fresh generate chain)", async () => {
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
});
