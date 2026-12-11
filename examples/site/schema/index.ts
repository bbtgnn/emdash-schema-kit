import {
	defineCollection,
	defineField,
	defineMenu,
	defineMenuItem,
	defineSchema,
} from "@bbtgnn/emdash-schema-kit";

export default defineSchema({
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
	menus: [
		defineMenu({
			name: "primary",
			label: "Primary Navigation",
			items: [
				defineMenuItem({ type: "custom", label: "Home", url: "/" }),
				defineMenuItem({ type: "custom", label: "Posts", url: "/posts" }),
				defineMenuItem({ type: "custom", label: "About", url: "/about" }),
			],
		}),
	],
});
