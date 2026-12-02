import { describe, expect, it } from "vitest";
import { diffSnapshots } from "../../src/diff/diff-snapshots.js";
import { defineCollection } from "../../src/dsl/define-collection.js";
import { defineField } from "../../src/dsl/define-field.js";
import { defineSchema } from "../../src/dsl/define-schema.js";
import { emptySnapshot } from "../../src/migration/empty-snapshot.js";
import { normalizeSchema } from "../../src/normalize/normalize-schema.js";
import { buildSnapshot } from "../../src/snapshot/build-snapshot.js";

function snap(def: ReturnType<typeof defineSchema>) {
	return buildSnapshot(normalizeSchema(def));
}

describe("diffSnapshots", () => {
	it("returns no changes when snapshots are equal", () => {
		const a = snap(
			defineSchema({
				collections: [
					defineCollection({
						slug: "posts",
						label: "Posts",
						fields: [defineField({ slug: "title", label: "Title", type: "string" })],
					}),
				],
			}),
		);
		expect(diffSnapshots(a, a).changes).toEqual([]);
	});

	it("ignores validation key order when another change is present", () => {
		const posts = (validation: Record<string, unknown>, label: string) =>
			defineCollection({
				slug: "posts",
				label,
				fields: [
					defineField({ slug: "title", label: "Title", type: "string" }),
					defineField({ slug: "related", label: "Related", type: "reference", validation }),
				],
			});
		const from = snap(
			defineSchema({
				collections: [posts({ multiple: true, targetCollection: "posts" }, "Posts")],
			}),
		);
		const to = snap(
			defineSchema({
				collections: [posts({ targetCollection: "posts", multiple: true }, "Articles")],
			}),
		);
		const changes = diffSnapshots(from, to).changes;
		expect(changes.map((c) => c.kind)).toEqual(["collectionUpdated"]);
	});

	it("detects createCollection from empty", () => {
		const from = emptySnapshot();
		const to = snap(
			defineSchema({
				collections: [
					defineCollection({
						slug: "posts",
						label: "Posts",
						fields: [],
					}),
				],
			}),
		);
		const result = diffSnapshots(from, to);
		expect(result.changes).toHaveLength(1);
		expect(result.changes[0]?.kind).toBe("collectionCreated");
	});

	it("detects deleteCollection to empty", () => {
		const from = snap(
			defineSchema({
				collections: [
					defineCollection({
						slug: "posts",
						label: "Posts",
						fields: [],
					}),
				],
			}),
		);
		const to = emptySnapshot();
		const result = diffSnapshots(from, to);
		expect(result.changes).toHaveLength(1);
		expect(result.changes[0]?.kind).toBe("collectionDeleted");
	});

	it("detects createField", () => {
		const from = snap(
			defineSchema({
				collections: [
					defineCollection({
						slug: "posts",
						label: "Posts",
						fields: [],
					}),
				],
			}),
		);
		const to = snap(
			defineSchema({
				collections: [
					defineCollection({
						slug: "posts",
						label: "Posts",
						fields: [defineField({ slug: "title", label: "Title", type: "string" })],
					}),
				],
			}),
		);
		const kinds = diffSnapshots(from, to).changes.map((c) => c.kind);
		expect(kinds).toContain("fieldCreated");
	});

	it("detects deleteField", () => {
		const from = snap(
			defineSchema({
				collections: [
					defineCollection({
						slug: "posts",
						label: "Posts",
						fields: [defineField({ slug: "title", label: "Title", type: "string" })],
					}),
				],
			}),
		);
		const to = snap(
			defineSchema({
				collections: [
					defineCollection({
						slug: "posts",
						label: "Posts",
						fields: [],
					}),
				],
			}),
		);
		const kinds = diffSnapshots(from, to).changes.map((c) => c.kind);
		expect(kinds).toContain("fieldDeleted");
	});

	it("detects fieldsReordered when only sortOrder changes", () => {
		const from = snap(
			defineSchema({
				collections: [
					defineCollection({
						slug: "posts",
						label: "Posts",
						fields: [
							defineField({ slug: "a", label: "A", type: "string" }),
							defineField({ slug: "b", label: "B", type: "string" }),
						],
					}),
				],
			}),
		);
		const to = snap(
			defineSchema({
				collections: [
					defineCollection({
						slug: "posts",
						label: "Posts",
						fields: [
							defineField({ slug: "b", label: "B", type: "string" }),
							defineField({ slug: "a", label: "A", type: "string" }),
						],
					}),
				],
			}),
		);
		const kinds = diffSnapshots(from, to).changes.map((c) => c.kind);
		expect(kinds).toEqual(["fieldsReordered"]);
	});
});
