import { describe, expect, it } from "vitest";
import { defineCollection } from "../../src/dsl/define-collection.js";
import { defineField } from "../../src/dsl/define-field.js";
import { defineSchema } from "../../src/dsl/define-schema.js";
import { normalizeSchema } from "../../src/normalize/normalize-schema.js";

describe("normalize defaults and field order", () => {
	it("defaults field.translatable to true and required to false", () => {
		const schema = defineSchema({
			collections: [
				defineCollection({
					slug: "posts",
					label: "Posts",
					fields: [defineField({ slug: "title", label: "Title", type: "string" })],
				}),
			],
		});

		const normalized = normalizeSchema(schema);
		const field = normalized.collections[0]?.fields[0];
		expect(field?.translatable).toBe(true);
		expect(field?.required).toBe(false);
		expect(field?.unique).toBe(false);
		expect(field?.searchable).toBe(false);
		expect(field?.indexed).toBe(false);
	});

	it("assigns field sortOrder from declaration array index", () => {
		const schema = defineSchema({
			collections: [
				defineCollection({
					slug: "posts",
					label: "Posts",
					fields: [
						defineField({ slug: "title", label: "Title", type: "string" }),
						defineField({ slug: "body", label: "Body", type: "text" }),
					],
				}),
			],
		});

		const fields = normalizeSchema(schema).collections[0]?.fields ?? [];
		expect(fields.map((f) => [f.slug, f.sortOrder])).toEqual([
			["title", 0],
			["body", 1],
		]);
	});

	it("defaults collection routable/hidden/editLocking and empty supports", () => {
		const schema = defineSchema({
			collections: [
				defineCollection({
					slug: "posts",
					label: "Posts",
					fields: [defineField({ slug: "title", label: "Title", type: "string" })],
				}),
			],
		});

		const collection = normalizeSchema(schema).collections[0];
		expect(collection?.routable).toBe(true);
		expect(collection?.hidden).toBe(false);
		expect(collection?.editLocking).toBe(true);
		expect(collection?.supports).toEqual([]);
	});

	it("collapses commentsEnabled false and omission to null (EmDash default-off)", () => {
		const omitted = normalizeSchema(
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
		const explicitFalse = normalizeSchema(
			defineSchema({
				collections: [
					defineCollection({
						slug: "posts",
						label: "Posts",
						commentsEnabled: false,
						fields: [defineField({ slug: "title", label: "Title", type: "string" })],
					}),
				],
			}),
		);
		const explicitTrue = normalizeSchema(
			defineSchema({
				collections: [
					defineCollection({
						slug: "posts",
						label: "Posts",
						commentsEnabled: true,
						fields: [defineField({ slug: "title", label: "Title", type: "string" })],
					}),
				],
			}),
		);

		expect(omitted.collections[0]?.commentsEnabled).toBeNull();
		expect(explicitFalse.collections[0]?.commentsEnabled).toBeNull();
		expect(explicitTrue.collections[0]?.commentsEnabled).toBe(true);
	});
});
