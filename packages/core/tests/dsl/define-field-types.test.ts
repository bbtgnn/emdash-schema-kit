import { describe, expect, it } from "vitest";
import { FIELD_TYPES } from "../../src/dsl/constants.js";
import { defineCollection } from "../../src/dsl/define-collection.js";
import { defineField } from "../../src/dsl/define-field.js";
import { defineSchema } from "../../src/dsl/define-schema.js";
import { normalizeSchema } from "../../src/normalize/normalize-schema.js";
import { validateSchema } from "../../src/validate/validate-schema.js";

describe("all FieldType values", () => {
	it("accepts each of the 17 field types", () => {
		expect(FIELD_TYPES).toHaveLength(17);

		const fields = FIELD_TYPES.map((type, index) => {
			if (type === "reference") {
				return defineField({
					slug: `f_${index}`,
					label: `F ${index}`,
					type,
					validation: { targetCollection: "posts" },
				});
			}
			if (type === "blocks") {
				return defineField({
					slug: `f_${index}`,
					label: `F ${index}`,
					type,
					validation: { allowedTypes: [] },
				});
			}
			return defineField({ slug: `f_${index}`, label: `F ${index}`, type });
		});

		const schema = defineSchema({
			collections: [
				defineCollection({
					slug: "posts",
					label: "Posts",
					fields,
				}),
			],
		});

		const result = validateSchema(normalizeSchema(schema));
		expect(result).toEqual({ ok: true });
	});

	it("rejects indexed on portableText", () => {
		const schema = defineSchema({
			collections: [
				defineCollection({
					slug: "posts",
					label: "Posts",
					fields: [
						defineField({
							slug: "body",
							label: "Body",
							type: "portableText",
							indexed: true,
						}),
					],
				}),
			],
		});
		const result = validateSchema(normalizeSchema(schema));
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.errors).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					path: "collections.posts.fields.body",
					code: "INDEXED_NOT_ALLOWED",
				}),
			]),
		);
	});
});
