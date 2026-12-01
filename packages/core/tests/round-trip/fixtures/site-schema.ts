/**
 * DSL mirroring the schema portions of `examples/site/seed/seed.json`
 * (posts + pages). Extras (taxonomies/menus/…) live in SeedExtras / extras.json.
 */
import { defineCollection } from "../../../src/dsl/define-collection.js";
import { defineField } from "../../../src/dsl/define-field.js";
import { defineSchema } from "../../../src/dsl/define-schema.js";

export const siteSchemaDefs = defineSchema({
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
				defineField({
					slug: "excerpt",
					label: "Excerpt",
					type: "text",
				}),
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
