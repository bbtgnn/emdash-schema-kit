import { defineCollection, defineField, defineSchema } from "@bbtgnn/emdash-schema-kit-core";

export default defineSchema({
	collections: [
		defineCollection({
			slug: "posts",
			label: "Posts",
			fields: [defineField({ slug: "title", label: "Title", type: "string" })],
		}),
	],
});
