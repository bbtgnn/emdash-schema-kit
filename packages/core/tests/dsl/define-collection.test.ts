import { describe, expect, it } from "vitest";
import { defineCollection } from "../../src/dsl/define-collection.js";
import { defineField } from "../../src/dsl/define-field.js";
import { defineSchema } from "../../src/dsl/define-schema.js";
import { normalizeSchema } from "../../src/normalize/normalize-schema.js";
import { validateSchema } from "../../src/validate/validate-schema.js";

describe("defineCollection", () => {
	it("preserves author supports order and normalizes admin.quickCreate", () => {
		const schema = defineSchema({
			collections: [
				defineCollection({
					slug: "posts",
					label: "Posts",
					labelSingular: "Post",
					supports: ["seo", "drafts", "search"],
					admin: { listColumns: ["title"] },
					fields: [
						defineField({
							slug: "title",
							label: "Title",
							type: "string",
							required: true,
						}),
					],
				}),
			],
		});
		const collection = normalizeSchema(schema).collections[0];
		expect(collection?.supports).toEqual(["seo", "drafts", "search"]);
		expect(collection?.admin).toEqual({
			listColumns: ["title"],
			quickCreate: true,
		});
		expect(validateSchema(normalizeSchema(schema))).toEqual({ ok: true });
	});
});
