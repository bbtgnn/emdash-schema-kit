import { describe, expect, it } from "vitest";
import { defineCollection } from "../../src/dsl/define-collection.js";
import { defineField } from "../../src/dsl/define-field.js";
import { defineSchema } from "../../src/dsl/define-schema.js";
import { normalizeSchema } from "../../src/normalize/normalize-schema.js";
import { validateSchema } from "../../src/validate/validate-schema.js";

describe("indexed field rules", () => {
	it("allows indexed on string", () => {
		const schema = defineSchema({
			collections: [
				defineCollection({
					slug: "posts",
					label: "Posts",
					fields: [
						defineField({
							slug: "title",
							label: "Title",
							type: "string",
							indexed: true,
						}),
					],
				}),
			],
		});
		expect(validateSchema(normalizeSchema(schema))).toEqual({ ok: true });
	});

	it("rejects indexed on a bound reference", () => {
		const schema = defineSchema({
			collections: [
				defineCollection({
					slug: "authors",
					label: "Authors",
					fields: [defineField({ slug: "name", label: "Name", type: "string" })],
				}),
				defineCollection({
					slug: "posts",
					label: "Posts",
					fields: [
						defineField({
							slug: "author",
							label: "Author",
							type: "reference",
							indexed: true,
							validation: { targetCollection: "authors" },
						}),
					],
				}),
			],
		});
		const result = validateSchema(normalizeSchema(schema));
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.errors).toEqual(
			expect.arrayContaining([expect.objectContaining({ code: "INDEXED_BOUND_REFERENCE" })]),
		);
	});
});
