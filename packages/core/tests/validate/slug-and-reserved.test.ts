import { describe, expect, it } from "vitest";
import { buildFromDefinitions } from "../../src/build-from-definitions.js";
import { isReservedFieldSlug, isValidSlug, RESERVED_FIELD_SLUGS } from "../../src/dsl/constants.js";
import { defineCollection } from "../../src/dsl/define-collection.js";
import { defineField } from "../../src/dsl/define-field.js";
import { defineSchema } from "../../src/dsl/define-schema.js";
import { normalizeSchema } from "../../src/normalize/normalize-schema.js";
import { validateSchema } from "../../src/validate/validate-schema.js";

describe("slug + reserved constants", () => {
	it("rejects Title as an invalid slug", () => {
		expect(isValidSlug("Title")).toBe(false);
	});

	it("accepts featured_image as a valid slug", () => {
		expect(isValidSlug("featured_image")).toBe(true);
	});

	it("treats slug as a reserved field slug", () => {
		expect(RESERVED_FIELD_SLUGS.has("slug")).toBe(true);
		expect(isReservedFieldSlug("slug")).toBe(true);
	});

	it("does not treat featured_image as reserved", () => {
		expect(isReservedFieldSlug("featured_image")).toBe(false);
	});
});

describe("validateSchema + buildFromDefinitions", () => {
	it("rejects reserved field slug with path and code", () => {
		const schema = defineSchema({
			collections: [
				defineCollection({
					slug: "posts",
					label: "Posts",
					fields: [defineField({ slug: "slug", label: "Slug", type: "string" })],
				}),
			],
		});
		const result = validateSchema(normalizeSchema(schema));
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.errors).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					path: "collections.posts.fields.slug",
					code: "RESERVED_FIELD_SLUG",
				}),
			]),
		);
	});

	it("rejects duplicate field slugs within a collection", () => {
		const schema = defineSchema({
			collections: [
				defineCollection({
					slug: "posts",
					label: "Posts",
					fields: [
						defineField({ slug: "title", label: "Title", type: "string" }),
						defineField({ slug: "title", label: "Title 2", type: "string" }),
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
					path: "collections.posts.fields.title",
					code: "DUPLICATE_FIELD_SLUG",
				}),
			]),
		);
	});

	it("buildFromDefinitions throws on reserved field", () => {
		const schema = defineSchema({
			collections: [
				defineCollection({
					slug: "posts",
					label: "Posts",
					fields: [defineField({ slug: "status", label: "Status", type: "string" })],
				}),
			],
		});
		expect(() => buildFromDefinitions(schema)).toThrow(/RESERVED_FIELD_SLUG/);
	});
});
