import { describe, expect, it } from "vitest";
import { defineCollection } from "../../src/dsl/define-collection.js";
import { defineField } from "../../src/dsl/define-field.js";
import { defineSchema } from "../../src/dsl/define-schema.js";
import { normalizeSchema } from "../../src/normalize/normalize-schema.js";
import { serializeCanonical } from "../../src/iso/serialize.js";
import { buildSnapshot } from "../../src/snapshot/build-snapshot.js";

describe("snapshot determinism", () => {
	it("produces byte-identical serializeCanonical when collection array order differs", () => {
		const posts = defineCollection({
			slug: "posts",
			label: "Posts",
			fields: [defineField({ slug: "title", label: "Title", type: "string" })],
		});
		const pages = defineCollection({
			slug: "pages",
			label: "Pages",
			fields: [defineField({ slug: "title", label: "Title", type: "string" })],
		});

		const a = buildSnapshot(normalizeSchema(defineSchema({ collections: [posts, pages] })));
		const b = buildSnapshot(normalizeSchema(defineSchema({ collections: [pages, posts] })));

		expect(serializeCanonical(a)).toBe(serializeCanonical(b));
		expect(a.checksum).toBe(b.checksum);
	});

	it("changes checksum when a label changes", () => {
		const base = buildSnapshot(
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
		const changed = buildSnapshot(
			normalizeSchema(
				defineSchema({
					collections: [
						defineCollection({
							slug: "posts",
							label: "Articles",
							fields: [defineField({ slug: "title", label: "Title", type: "string" })],
						}),
					],
				}),
			),
		);
		expect(changed.checksum).not.toBe(base.checksum);
	});

	it("changes checksum when field declaration order changes (sortOrder)", () => {
		const title = defineField({ slug: "title", label: "Title", type: "string" });
		const body = defineField({ slug: "body", label: "Body", type: "text" });

		const a = buildSnapshot(
			normalizeSchema(
				defineSchema({
					collections: [
						defineCollection({
							slug: "posts",
							label: "Posts",
							fields: [title, body],
						}),
					],
				}),
			),
		);
		const b = buildSnapshot(
			normalizeSchema(
				defineSchema({
					collections: [
						defineCollection({
							slug: "posts",
							label: "Posts",
							fields: [body, title],
						}),
					],
				}),
			),
		);
		expect(a.checksum).not.toBe(b.checksum);
	});
});
