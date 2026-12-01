import { describe, expect, it } from "vitest";
import { defineBlockType } from "../../src/dsl/define-block-type.js";
import { defineCollection } from "../../src/dsl/define-collection.js";
import { defineField } from "../../src/dsl/define-field.js";
import { defineSchema } from "../../src/dsl/define-schema.js";
import { normalizeSchema } from "../../src/normalize/normalize-schema.js";
import { validateSchema } from "../../src/validate/validate-schema.js";

function schemaWithBlocks(
	blocksField: ReturnType<typeof defineField>,
	blockFields: ReturnType<typeof defineField>[] = [
		defineField({ slug: "heading", label: "Heading", type: "string" }),
	],
) {
	return defineSchema({
		blockTypes: [
			defineBlockType({
				slug: "hero",
				label: "Hero",
				currentVersion: 1,
				versions: [{ version: 1, fields: blockFields }],
			}),
		],
		collections: [
			defineCollection({
				slug: "pages",
				label: "Pages",
				fields: [defineField({ slug: "title", label: "Title", type: "string" }), blocksField],
			}),
		],
	});
}

describe("block types + blocks field", () => {
	it("rejects maxItems greater than 100", () => {
		const result = validateSchema(
			normalizeSchema(
				schemaWithBlocks(
					defineField({
						slug: "layout",
						label: "Layout",
						type: "blocks",
						validation: { allowedTypes: ["hero"], maxItems: 101 },
					}),
				),
			),
		);
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.errors).toEqual(
			expect.arrayContaining([expect.objectContaining({ code: "BLOCKS_MAX_ITEMS" })]),
		);
	});

	it("rejects blocks with required: true", () => {
		const result = validateSchema(
			normalizeSchema(
				schemaWithBlocks(
					defineField({
						slug: "layout",
						label: "Layout",
						type: "blocks",
						required: true,
						validation: { allowedTypes: ["hero"] },
					}),
				),
			),
		);
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.errors).toEqual(
			expect.arrayContaining([expect.objectContaining({ code: "BLOCKS_REQUIRED" })]),
		);
	});

	it("rejects blocks unique/searchable/indexed/custom widget", () => {
		const result = validateSchema(
			normalizeSchema(
				schemaWithBlocks(
					defineField({
						slug: "layout",
						label: "Layout",
						type: "blocks",
						unique: true,
						searchable: true,
						indexed: true,
						widget: "blocks_custom",
						validation: { allowedTypes: ["hero"] },
					}),
				),
			),
		);
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.errors).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ code: "BLOCKS_UNIQUE" }),
				expect.objectContaining({ code: "BLOCKS_SEARCHABLE" }),
				expect.objectContaining({ code: "BLOCKS_INDEXED" }),
				expect.objectContaining({ code: "BLOCKS_WIDGET" }),
			]),
		);
	});

	it("rejects unknown allowedTypes", () => {
		const result = validateSchema(
			normalizeSchema(
				schemaWithBlocks(
					defineField({
						slug: "layout",
						label: "Layout",
						type: "blocks",
						validation: { allowedTypes: ["missing"] },
					}),
				),
			),
		);
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.errors).toEqual(
			expect.arrayContaining([expect.objectContaining({ code: "UNKNOWN_BLOCK_TYPE" })]),
		);
	});

	it("rejects forbidden nested reference in block version", () => {
		const result = validateSchema(
			normalizeSchema(
				schemaWithBlocks(
					defineField({
						slug: "layout",
						label: "Layout",
						type: "blocks",
						validation: { allowedTypes: ["hero"] },
					}),
					[
						defineField({
							slug: "related",
							label: "Related",
							type: "reference",
							validation: { targetCollection: "pages" },
						}),
					],
				),
			),
		);
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.errors).toEqual(
			expect.arrayContaining([expect.objectContaining({ code: "BLOCK_FORBIDDEN_FIELD_TYPE" })]),
		);
	});
});
