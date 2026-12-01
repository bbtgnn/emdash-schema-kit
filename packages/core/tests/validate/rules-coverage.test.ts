import { describe, expect, it } from "vitest";
import { defineCollection } from "../../src/dsl/define-collection.js";
import { defineField } from "../../src/dsl/define-field.js";
import { defineRelation } from "../../src/dsl/define-relation.js";
import { defineSchema } from "../../src/dsl/define-schema.js";
import { normalizeSchema } from "../../src/normalize/normalize-schema.js";
import { validateSchema } from "../../src/validate/validate-schema.js";

describe("validateSchema rule coverage", () => {
	it("rejects reserved collection slug media", () => {
		const result = validateSchema(
			normalizeSchema(
				defineSchema({
					collections: [
						defineCollection({
							slug: "media",
							label: "Media",
							fields: [defineField({ slug: "title", label: "Title", type: "string" })],
						}),
					],
				}),
			),
		);
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.errors).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					path: "collections.media",
					code: "RESERVED_COLLECTION_SLUG",
				}),
			]),
		);
	});

	it("rejects INVALID_SLUG via validateSchema", () => {
		const result = validateSchema(
			normalizeSchema(
				defineSchema({
					collections: [
						defineCollection({
							slug: "BadSlug",
							label: "Bad",
							fields: [defineField({ slug: "title", label: "Title", type: "string" })],
						}),
					],
				}),
			),
		);
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.errors).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					path: "collections.BadSlug",
					code: "INVALID_SLUG",
				}),
			]),
		);
	});

	it("rejects LIST_COLUMNS_TOO_MANY and UNKNOWN_LIST_COLUMN", () => {
		const result = validateSchema(
			normalizeSchema(
				defineSchema({
					collections: [
						defineCollection({
							slug: "posts",
							label: "Posts",
							admin: {
								listColumns: ["a", "b", "c", "d", "missing"],
							},
							fields: [
								defineField({ slug: "a", label: "A", type: "string" }),
								defineField({ slug: "b", label: "B", type: "string" }),
								defineField({ slug: "c", label: "C", type: "string" }),
								defineField({ slug: "d", label: "D", type: "string" }),
							],
						}),
					],
				}),
			),
		);
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.errors).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					path: "collections.posts.admin.listColumns",
					code: "LIST_COLUMNS_TOO_MANY",
				}),
				expect.objectContaining({
					path: "collections.posts.admin.listColumns",
					code: "UNKNOWN_LIST_COLUMN",
				}),
			]),
		);
	});

	it("rejects UNKNOWN_TITLE_FIELD and UNKNOWN_DATE_FIELD", () => {
		const result = validateSchema(
			normalizeSchema(
				defineSchema({
					collections: [
						defineCollection({
							slug: "posts",
							label: "Posts",
							titleField: "headline",
							dateField: "event_when",
							fields: [defineField({ slug: "title", label: "Title", type: "string" })],
						}),
					],
				}),
			),
		);
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.errors).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					path: "collections.posts.titleField",
					code: "UNKNOWN_TITLE_FIELD",
				}),
				expect.objectContaining({
					path: "collections.posts.dateField",
					code: "UNKNOWN_DATE_FIELD",
				}),
			]),
		);
	});

	it("rejects UNKNOWN_SUPPORT", () => {
		const result = validateSchema(
			normalizeSchema(
				defineSchema({
					collections: [
						defineCollection({
							slug: "posts",
							label: "Posts",
							supports: ["not-a-token" as "drafts"],
							fields: [defineField({ slug: "title", label: "Title", type: "string" })],
						}),
					],
				}),
			),
		);
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.errors).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					path: "collections.posts.supports",
					code: "UNKNOWN_SUPPORT",
				}),
			]),
		);
	});

	it("rejects UNKNOWN_RELATION and UNKNOWN_RELATION_END", () => {
		const result = validateSchema(
			normalizeSchema(
				defineSchema({
					collections: [
						defineCollection({
							slug: "posts",
							label: "Posts",
							fields: [
								defineField({
									slug: "author",
									label: "Author",
									type: "reference",
									validation: { relation: "post_author" },
								}),
							],
						}),
					],
					relations: [
						defineRelation({
							slug: "orphan_rel",
							parentCollection: "posts",
							childCollection: "authors",
							parentLabel: "Posts",
							childLabel: "Authors",
						}),
					],
				}),
			),
		);
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.errors).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					path: "collections.posts.fields.author.validation.relation",
					code: "UNKNOWN_RELATION",
				}),
				expect.objectContaining({
					path: "relations.orphan_rel.childCollection",
					code: "UNKNOWN_RELATION_END",
				}),
			]),
		);
	});

	it("rejects INVALID_RELATION_SIDE", () => {
		const result = validateSchema(
			normalizeSchema(
				defineSchema({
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
										relation: "post_author",
										relationSide: "sideways" as "parent",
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
							slug: "post_author",
							parentCollection: "posts",
							childCollection: "authors",
							parentLabel: "Posts",
							childLabel: "Authors",
						}),
					],
				}),
			),
		);
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.errors).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					path: "collections.posts.fields.author.validation.relationSide",
					code: "INVALID_RELATION_SIDE",
				}),
			]),
		);
	});
});
