import { describe, expect, it } from "vitest";
import { buildFromDefinitions } from "../../src/build-from-definitions.js";
import { defineCollection } from "../../src/dsl/define-collection.js";
import { defineField } from "../../src/dsl/define-field.js";
import { defineRelation } from "../../src/dsl/define-relation.js";
import { defineSchema } from "../../src/dsl/define-schema.js";
import { normalizeSchema } from "../../src/normalize/normalize-schema.js";
import { emitSeed } from "../../src/seed/emit-seed.js";
import { buildSnapshot } from "../../src/snapshot/build-snapshot.js";

describe("emitSeed", () => {
	it("emits seed v1 structure from snapshot collections and fields", () => {
		const defs = defineSchema({
			collections: [
				defineCollection({
					slug: "posts",
					label: "Posts",
					labelSingular: "Post",
					urlPattern: "/posts/{slug}",
					supports: ["drafts", "seo"],
					fields: [
						defineField({
							slug: "title",
							label: "Title",
							type: "string",
							required: true,
							searchable: true,
						}),
						defineField({ slug: "excerpt", label: "Excerpt", type: "text" }),
					],
				}),
			],
		});
		const snapshot = buildSnapshot(normalizeSchema(defs));
		const seed = emitSeed(snapshot);

		expect(seed.version).toBe("1");
		expect(seed.collections).toHaveLength(1);
		const posts = seed.collections?.[0] as Record<string, unknown>;
		expect(posts.slug).toBe("posts");
		expect(posts.label).toBe("Posts");
		expect(posts.labelSingular).toBe("Post");
		expect(posts.urlPattern).toBe("/posts/{slug}");
		expect(posts.supports).toEqual(["drafts", "seo"]);
		const fields = posts.fields as Array<Record<string, unknown>>;
		expect(fields.map((f) => f.slug)).toEqual(["title", "excerpt"]);
		expect(fields[0]).toMatchObject({
			slug: "title",
			type: "string",
			required: true,
			searchable: true,
		});
	});

	it("omits null optional props so EmDash seed expects absence, not null", () => {
		const defs = defineSchema({
			collections: [
				defineCollection({
					slug: "pages",
					label: "Pages",
					fields: [defineField({ slug: "title", label: "Title", type: "string" })],
				}),
			],
		});
		const snapshot = buildSnapshot(normalizeSchema(defs));
		expect(snapshot.collections[0].description).toBeNull();
		expect(snapshot.collections[0].fields[0].validation).toBeNull();

		const seed = emitSeed(snapshot);
		const pages = seed.collections?.[0] as Record<string, unknown>;
		expect(pages).not.toHaveProperty("description");
		expect(pages).not.toHaveProperty("admin");
		const title = (pages.fields as Array<Record<string, unknown>>)[0];
		expect(title).not.toHaveProperty("validation");
		expect(title).not.toHaveProperty("defaultValue");
		expect(title).not.toHaveProperty("options");
		expect(title).not.toHaveProperty("widget");
		expect(JSON.stringify(seed)).not.toContain(":null");
	});

	it("emits relations from snapshot and merges SeedExtras without touching snapshot", () => {
		const defs = defineSchema({
			collections: [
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
		const snapshot = buildSnapshot(normalizeSchema(defs));
		const extras = {
			taxonomies: [{ name: "tag", label: "Tags", collections: ["posts"], terms: [] }],
			menus: [{ name: "primary", label: "Primary", items: [] }],
			meta: { name: "Starter" },
			settings: { title: "My Site" },
			defaultLocale: "en",
		};

		const seed = emitSeed(snapshot, extras);

		expect(seed.relations).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					slug: "post_authors",
					parentCollection: "posts",
					childCollection: "authors",
					maxChildrenPerParent: 1,
				}),
			]),
		);
		expect(seed.taxonomies).toEqual(extras.taxonomies);
		expect(seed.menus).toEqual(extras.menus);
		expect(seed.meta).toEqual(extras.meta);
		expect(seed.settings).toEqual(extras.settings);
		expect(seed.defaultLocale).toBe("en");

		// extras must never appear on the snapshot
		expect(snapshot).not.toHaveProperty("taxonomies");
		expect(snapshot).not.toHaveProperty("menus");
		expect(snapshot).not.toHaveProperty("meta");
	});

	it("buildFromDefinitions wires real emitSeed including extras", () => {
		const defs = defineSchema({
			collections: [
				defineCollection({
					slug: "posts",
					label: "Posts",
					fields: [defineField({ slug: "title", label: "Title", type: "string" })],
				}),
			],
		});
		const { seed, snapshot } = buildFromDefinitions(defs, {
			widgetAreas: [{ name: "sidebar", label: "Sidebar", widgets: [] }],
			content: { posts: [] },
		});

		expect(seed.version).toBe("1");
		expect(seed.widgetAreas).toEqual([{ name: "sidebar", label: "Sidebar", widgets: [] }]);
		expect(seed.content).toEqual({ posts: [] });
		expect(seed.collections).toHaveLength(1);
		const pages = seed.collections?.[0] as Record<string, unknown>;
		expect(pages).not.toHaveProperty("description");
		expect(snapshot).not.toHaveProperty("widgetAreas");
	});
});
