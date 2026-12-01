import { describe, expect, it } from "vitest";
import { defineCollection } from "../../src/dsl/define-collection.js";
import { defineField } from "../../src/dsl/define-field.js";
import { defineSchema } from "../../src/dsl/define-schema.js";
import { normalizeSchema } from "../../src/normalize/normalize-schema.js";
import { validateSchema } from "../../src/validate/validate-schema.js";

describe("reference validate seam", () => {
	it("rejects reference with neither targetCollection nor relation", () => {
		const schema = defineSchema({
			collections: [
				defineCollection({
					slug: "posts",
					label: "Posts",
					fields: [
						defineField({
							slug: "author",
							label: "Author",
							type: "reference",
						}),
					],
				}),
			],
		});
		const result = validateSchema(normalizeSchema(schema));
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.errors).toEqual(
			expect.arrayContaining([expect.objectContaining({ code: "REFERENCE_XOR" })]),
		);
	});
});
