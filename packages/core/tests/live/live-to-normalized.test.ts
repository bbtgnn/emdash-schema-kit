import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { schemasEqualCanonical } from "../../src/iso/snapshot-body.js";
import { defineCollection } from "../../src/dsl/define-collection.js";
import { defineField } from "../../src/dsl/define-field.js";
import { defineSchema } from "../../src/dsl/define-schema.js";
import type { LiveSchemaPayload } from "../../src/dsl/types.js";
import { liveSchemaToNormalized } from "../../src/live/live-to-normalized.js";
import { normalizeSchema } from "../../src/normalize/normalize-schema.js";

const fixtureDir = dirname(fileURLToPath(import.meta.url));

function loadFixture(name: string): LiveSchemaPayload {
	const raw = readFileSync(join(fixtureDir, "fixtures", name), "utf8");
	return JSON.parse(raw) as LiveSchemaPayload;
}

describe("liveSchemaToNormalized", () => {
	it("strips runtime ids/timestamps and maps hasSeo into supports", () => {
		const live = loadFixture("rest-shaped-posts-pages.json");
		const normalized = liveSchemaToNormalized(live);

		expect(JSON.stringify(normalized)).not.toContain('"id"');
		expect(JSON.stringify(normalized)).not.toContain("createdAt");
		expect(JSON.stringify(normalized)).not.toContain("collectionId");
		expect(JSON.stringify(normalized)).not.toContain("hasSeo");
		expect(JSON.stringify(normalized)).not.toContain('"source"');

		const pages = normalized.collections.find((c) => c.slug === "pages");
		expect(pages?.supports).toContain("seo");
		expect(normalized.collections.map((c) => c.slug)).toEqual(["pages", "posts"]);
		expect(pages?.fields.map((f) => f.slug)).toEqual(["title", "content"]);
	});

	it("equals normalize(defs) for the examples/site schema shape", () => {
		const defs = defineSchema({
			collections: [
				defineCollection({
					slug: "posts",
					label: "Posts",
					labelSingular: "Post",
					urlPattern: "/posts/{slug}",
					supports: ["drafts", "revisions", "preview", "search", "seo"],
					fields: [
						defineField({
							slug: "title",
							label: "Title",
							type: "string",
							required: true,
							searchable: true,
						}),
						defineField({
							slug: "featured_image",
							label: "Featured Image",
							type: "image",
						}),
						defineField({
							slug: "content",
							label: "Content",
							type: "portableText",
							searchable: true,
						}),
						defineField({ slug: "excerpt", label: "Excerpt", type: "text" }),
					],
				}),
				defineCollection({
					slug: "pages",
					label: "Pages",
					labelSingular: "Page",
					urlPattern: "/{slug}",
					supports: ["drafts", "revisions", "preview", "search", "seo"],
					fields: [
						defineField({
							slug: "title",
							label: "Title",
							type: "string",
							required: true,
							searchable: true,
						}),
						defineField({
							slug: "content",
							label: "Content",
							type: "portableText",
							searchable: true,
						}),
					],
				}),
			],
		});

		const fromDefs = normalizeSchema(defs);
		const fromLive = liveSchemaToNormalized(loadFixture("rest-shaped-posts-pages.json"));
		expect(schemasEqualCanonical(fromDefs, fromLive)).toBe(true);
	});

	it("maps EmDash default commentsEnabled:false to null (kit omission)", () => {
		const live: LiveSchemaPayload = {
			collections: [
				{
					slug: "pages",
					label: "Pages",
					supports: ["drafts"],
					hasSeo: false,
					commentsEnabled: false,
					commentsModeration: "first_time",
					fields: [],
				},
			],
		};
		const normalized = liveSchemaToNormalized(live);
		expect(normalized.collections[0].commentsEnabled).toBeNull();
		expect(JSON.stringify(normalized)).not.toContain("commentsModeration");
	});

	it("agrees with normalize when author sets commentsEnabled:false and live returns false", () => {
		const defs = defineSchema({
			collections: [
				defineCollection({
					slug: "pages",
					label: "Pages",
					commentsEnabled: false,
					fields: [defineField({ slug: "title", label: "Title", type: "string" })],
				}),
			],
		});
		const fromDefs = normalizeSchema(defs);
		expect(fromDefs.collections[0].commentsEnabled).toBeNull();

		const fromLive = liveSchemaToNormalized({
			collections: [
				{
					slug: "pages",
					label: "Pages",
					supports: [],
					hasSeo: false,
					commentsEnabled: false,
					fields: [
						{
							slug: "title",
							label: "Title",
							type: "string",
							required: false,
							unique: false,
							searchable: false,
							indexed: false,
							translatable: true,
							sortOrder: 0,
						},
					],
				},
			],
		});
		expect(fromLive.collections[0].commentsEnabled).toBeNull();
		expect(schemasEqualCanonical(fromDefs, fromLive)).toBe(true);
	});

	it("orders fields by sortOrder then slug when live order is shuffled", () => {
		const live: LiveSchemaPayload = {
			collections: [
				{
					slug: "posts",
					label: "Posts",
					labelSingular: null,
					description: null,
					icon: null,
					supports: [],
					urlPattern: null,
					routable: true,
					hasSeo: false,
					hidden: false,
					sortOrder: null,
					editLocking: true,
					fields: [
						{
							slug: "body",
							label: "Body",
							type: "text",
							required: false,
							unique: false,
							searchable: false,
							indexed: false,
							translatable: true,
							sortOrder: 1,
							defaultValue: null,
							validation: null,
							options: null,
							widget: null,
							id: "x",
							createdAt: "t",
							updatedAt: "t",
							collectionId: "c",
						},
						{
							slug: "title",
							label: "Title",
							type: "string",
							required: false,
							unique: false,
							searchable: false,
							indexed: false,
							translatable: true,
							sortOrder: 0,
							defaultValue: null,
							validation: null,
							options: null,
							widget: null,
							id: "y",
							createdAt: "t",
							updatedAt: "t",
							collectionId: "c",
						},
					],
				},
			],
		};

		const normalized = liveSchemaToNormalized(live);
		expect(normalized.collections[0].fields.map((f) => f.slug)).toEqual(["title", "body"]);
	});
});
