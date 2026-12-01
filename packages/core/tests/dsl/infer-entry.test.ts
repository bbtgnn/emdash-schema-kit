import { describe, expectTypeOf, it } from "vitest";
import { defineCollection } from "../../src/dsl/define-collection.js";
import { defineField } from "../../src/dsl/define-field.js";
import { defineSchema } from "../../src/dsl/define-schema.js";
import type { InferEntryData, InferSchemaEntries } from "../../src/dsl/infer.js";

describe("InferEntryData / InferSchemaEntries", () => {
	it("infers required and optional field value types", () => {
		const posts = defineCollection({
			slug: "posts",
			label: "Posts",
			fields: [
				defineField({
					slug: "title",
					label: "Title",
					type: "string",
					required: true,
				}),
				defineField({ slug: "excerpt", label: "Excerpt", type: "text" }),
				defineField({
					slug: "published",
					label: "Published",
					type: "boolean",
					required: true,
				}),
			],
		});

		type Entry = InferEntryData<typeof posts>;
		expectTypeOf<Entry>().toMatchTypeOf<{
			title: string;
			excerpt: string | undefined;
			published: boolean;
		}>();
	});

	it("infers a schema entries map by collection slug", () => {
		const schema = defineSchema({
			collections: [
				defineCollection({
					slug: "posts",
					label: "Posts",
					fields: [
						defineField({
							slug: "title",
							label: "Title",
							type: "string",
							required: true,
						}),
					],
				}),
				defineCollection({
					slug: "pages",
					label: "Pages",
					fields: [
						defineField({
							slug: "title",
							label: "Title",
							type: "string",
							required: true,
						}),
					],
				}),
			],
		});

		type Entries = InferSchemaEntries<typeof schema>;
		expectTypeOf<Entries["posts"]>().toMatchTypeOf<{ title: string }>();
		expectTypeOf<Entries["pages"]>().toMatchTypeOf<{ title: string }>();
	});
});
