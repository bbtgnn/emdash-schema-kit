import { describe, expect, it } from "vitest";
import { defineBlockType } from "../../src/dsl/define-block-type.js";
import { defineCollection } from "../../src/dsl/define-collection.js";
import { defineField } from "../../src/dsl/define-field.js";
import { defineSchema } from "../../src/dsl/define-schema.js";
import { normalizeSchema } from "../../src/normalize/normalize-schema.js";
import { validateSchema } from "../../src/validate/validate-schema.js";

function schemaWithBlockVersionFields(
	fields: ReturnType<typeof defineField>[],
	currentVersion = 1,
) {
	return defineSchema({
		blockTypes: [
			defineBlockType({
				slug: "hero",
				label: "Hero",
				currentVersion,
				versions: [{ version: 1, fields }],
			}),
		],
		collections: [
			defineCollection({
				slug: "pages",
				label: "Pages",
				fields: [defineField({ slug: "title", label: "Title", type: "string" })],
			}),
		],
	});
}

describe("blocks validate seam", () => {
	it("rejects non-contiguous block versions", () => {
		const schema = defineSchema({
			blockTypes: [
				defineBlockType({
					slug: "hero",
					label: "Hero",
					currentVersion: 2,
					versions: [
						{
							version: 1,
							fields: [defineField({ slug: "heading", label: "Heading", type: "string" })],
						},
						{
							version: 3,
							fields: [defineField({ slug: "title", label: "Title", type: "string" })],
						},
					],
				}),
			],
			collections: [
				defineCollection({
					slug: "pages",
					label: "Pages",
					fields: [defineField({ slug: "title", label: "Title", type: "string" })],
				}),
			],
		});
		const result = validateSchema(normalizeSchema(schema));
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.errors).toEqual(
			expect.arrayContaining([expect.objectContaining({ code: "BLOCK_VERSIONS_NOT_CONTIGUOUS" })]),
		);
	});

	it("rejects currentVersion missing from versions", () => {
		const result = validateSchema(
			normalizeSchema(
				schemaWithBlockVersionFields(
					[defineField({ slug: "heading", label: "Heading", type: "string" })],
					2,
				),
			),
		);
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.errors).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					path: "blockTypes.hero.currentVersion",
					code: "BLOCK_CURRENT_VERSION_MISSING",
				}),
			]),
		);
	});

	it("rejects unique on a block version field", () => {
		const result = validateSchema(
			normalizeSchema(
				schemaWithBlockVersionFields([
					defineField({ slug: "heading", label: "Heading", type: "string", unique: true }),
				]),
			),
		);
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.errors).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					path: "blockTypes.hero.versions[1].fields.heading",
					code: "BLOCK_VERSION_UNIQUE",
				}),
			]),
		);
	});

	it("rejects indexed on a scalar block version field", () => {
		const result = validateSchema(
			normalizeSchema(
				schemaWithBlockVersionFields([
					defineField({ slug: "heading", label: "Heading", type: "string", indexed: true }),
				]),
			),
		);
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.errors).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					path: "blockTypes.hero.versions[1].fields.heading",
					code: "BLOCK_VERSION_INDEXED",
				}),
			]),
		);
		expect(result.errors.some((e) => e.code === "INDEXED_NOT_ALLOWED")).toBe(false);
	});

	it("rejects custom widget on a block version field", () => {
		const result = validateSchema(
			normalizeSchema(
				schemaWithBlockVersionFields([
					defineField({
						slug: "heading",
						label: "Heading",
						type: "string",
						widget: "custom_heading",
					}),
				]),
			),
		);
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.errors).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					path: "blockTypes.hero.versions[1].fields.heading",
					code: "BLOCK_VERSION_WIDGET",
				}),
			]),
		);
	});

	it("rejects translatable:true (per-subfield localization) on a block version field", () => {
		const result = validateSchema(
			normalizeSchema(
				schemaWithBlockVersionFields([
					defineField({
						slug: "heading",
						label: "Heading",
						type: "string",
						translatable: true,
					}),
				]),
			),
		);
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.errors).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					path: "blockTypes.hero.versions[1].fields.heading",
					code: "BLOCK_VERSION_TRANSLATABLE",
				}),
			]),
		);
	});

	it("accepts omitted translatable on block version fields (normalize defaults false)", () => {
		const normalized = normalizeSchema(
			schemaWithBlockVersionFields([
				defineField({ slug: "heading", label: "Heading", type: "string" }),
			]),
		);
		expect(normalized.blockTypes[0]?.versions[0]?.fields[0]?.translatable).toBe(false);
		const result = validateSchema(normalized);
		expect(result.ok).toBe(true);
	});
});
