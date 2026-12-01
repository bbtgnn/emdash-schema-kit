import { describe, expect, it } from "vitest";
import { defineCollection } from "../../src/dsl/define-collection.js";
import { defineField } from "../../src/dsl/define-field.js";
import { defineRelation } from "../../src/dsl/define-relation.js";
import { defineSchema } from "../../src/dsl/define-schema.js";
import { normalizeSchema } from "../../src/normalize/normalize-schema.js";
import { validateSchema } from "../../src/validate/validate-schema.js";

describe("reference + relation defs", () => {
	it("rejects reference with both targetCollection and relation", () => {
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
							validation: {
								targetCollection: "authors",
								relation: "post_authors",
							},
						}),
					],
				}),
				defineCollection({
					slug: "authors",
					label: "Authors",
					fields: [defineField({ slug: "name", label: "Name", type: "string" })],
				}),
			],
			relations: [
				defineRelation({
					slug: "post_authors",
					parentCollection: "posts",
					childCollection: "authors",
					parentLabel: "Posts",
					childLabel: "Authors",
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

	it("rejects unknown targetCollection", () => {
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
							validation: { targetCollection: "missing" },
						}),
					],
				}),
			],
		});
		const result = validateSchema(normalizeSchema(schema));
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.errors).toEqual(
			expect.arrayContaining([expect.objectContaining({ code: "UNKNOWN_TARGET_COLLECTION" })]),
		);
	});

	it("accepts a valid relation and bound reference", () => {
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
							validation: { relation: "post_authors" },
						}),
					],
				}),
				defineCollection({
					slug: "authors",
					label: "Authors",
					fields: [defineField({ slug: "name", label: "Name", type: "string" })],
				}),
			],
			relations: [
				defineRelation({
					slug: "post_authors",
					parentCollection: "posts",
					childCollection: "authors",
					parentLabel: "Posts",
					childLabel: "Authors",
					maxChildrenPerParent: 1,
				}),
			],
		});
		const normalized = normalizeSchema(schema);
		expect(validateSchema(normalized)).toEqual({ ok: true });
		expect(normalized.relations[0]?.slug).toBe("post_authors");
	});

	it("defaults reference validation.multiple to false when using targetCollection", () => {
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
							validation: { targetCollection: "authors" },
						}),
					],
				}),
			],
		});
		const field = normalizeSchema(schema).collections.find((c) => c.slug === "posts")?.fields[0];
		expect(field?.validation).toEqual({
			targetCollection: "authors",
			multiple: false,
		});
	});
});
