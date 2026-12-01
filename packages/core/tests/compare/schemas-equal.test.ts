import { describe, expect, it } from "vitest";
import { schemasEqual } from "../../src/compare/schemas-equal.js";
import { defineCollection } from "../../src/dsl/define-collection.js";
import { defineField } from "../../src/dsl/define-field.js";
import { defineSchema } from "../../src/dsl/define-schema.js";
import { normalizeSchema } from "../../src/normalize/normalize-schema.js";

describe("schemasEqual", () => {
	it("returns true for schemas that only differ by top-level collection order", () => {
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
		const a = normalizeSchema(defineSchema({ collections: [posts, pages] }));
		const b = normalizeSchema(defineSchema({ collections: [pages, posts] }));
		expect(schemasEqual(a, b)).toBe(true);
	});

	it("returns false when labels differ", () => {
		const a = normalizeSchema(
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
		const b = normalizeSchema(
			defineSchema({
				collections: [
					defineCollection({
						slug: "posts",
						label: "Articles",
						fields: [defineField({ slug: "title", label: "Title", type: "string" })],
					}),
				],
			}),
		);
		expect(schemasEqual(a, b)).toBe(false);
	});
});
