import { describe, expect, it } from "vitest";
import { diffNormalizedSchemas } from "../../src/diff/diff-snapshots.js";
import {
	filterRelationDiffChanges,
	formatDriftDiff,
	truncateDriftLines,
} from "../../src/diff/format-drift-diff.js";
import type { DiffChange } from "../../src/diff/types.js";
import { defineBlockType } from "../../src/dsl/define-block-type.js";
import { defineCollection } from "../../src/dsl/define-collection.js";
import { defineField } from "../../src/dsl/define-field.js";
import { defineRelation } from "../../src/dsl/define-relation.js";
import { defineSchema } from "../../src/dsl/define-schema.js";
import { normalizeSchema } from "../../src/normalize/normalize-schema.js";

function schema(def: ReturnType<typeof defineSchema>) {
	return normalizeSchema(def);
}

describe("formatDriftDiff", () => {
	it("formats collection add/remove/update", () => {
		const from = schema(
			defineSchema({
				collections: [
					defineCollection({
						slug: "pages",
						label: "Pages",
						fields: [],
					}),
					defineCollection({
						slug: "posts",
						label: "Posts",
						fields: [],
					}),
				],
			}),
		);
		const to = schema(
			defineSchema({
				collections: [
					defineCollection({
						slug: "posts",
						label: "Articles",
						fields: [],
					}),
				],
			}),
		);
		const lines = formatDriftDiff(diffNormalizedSchemas(from, to));
		expect(lines).toEqual(
			expect.arrayContaining([
				"collection removed: pages",
				'collection posts: label "Posts" → "Articles"',
			]),
		);
		expect(lines.some((l) => l.startsWith("collection added:"))).toBe(false);
	});

	it("formats collection added", () => {
		const from = schema(defineSchema({ collections: [] }));
		const to = schema(
			defineSchema({
				collections: [defineCollection({ slug: "posts", label: "Posts", fields: [] })],
			}),
		);
		expect(formatDriftDiff(diffNormalizedSchemas(from, to))).toEqual(["collection added: posts"]);
	});

	it("formats field add/remove/update", () => {
		const from = schema(
			defineSchema({
				collections: [
					defineCollection({
						slug: "posts",
						label: "Posts",
						fields: [
							defineField({ slug: "title", label: "Title", type: "string", required: false }),
							defineField({ slug: "legacy", label: "Legacy", type: "string" }),
						],
					}),
				],
			}),
		);
		const to = schema(
			defineSchema({
				collections: [
					defineCollection({
						slug: "posts",
						label: "Posts",
						fields: [
							defineField({ slug: "title", label: "Title", type: "string", required: true }),
							defineField({ slug: "body", label: "Body", type: "string" }),
						],
					}),
				],
			}),
		);
		const lines = formatDriftDiff(diffNormalizedSchemas(from, to));
		expect(lines).toEqual(
			expect.arrayContaining([
				"field added: posts.body",
				"field removed: posts.legacy",
				"field posts.title: required false → true",
			]),
		);
	});

	it("formats block type added", () => {
		const from = schema(defineSchema({ collections: [], blockTypes: [] }));
		const to = schema(
			defineSchema({
				collections: [],
				blockTypes: [
					defineBlockType({
						slug: "hero",
						label: "Hero",
						versions: [{ version: 1, fields: [] }],
					}),
				],
			}),
		);
		expect(formatDriftDiff(diffNormalizedSchemas(from, to))).toEqual(["block type added: hero"]);
	});

	it("stable-sorts mixed changes by kind then path", () => {
		const changes: DiffChange[] = [
			{
				kind: "fieldCreated",
				collectionSlug: "posts",
				field: {
					slug: "z",
					label: "Z",
					type: "string",
					required: false,
					unique: false,
					searchable: true,
					indexed: false,
					translatable: true,
					sortOrder: 0,
					defaultValue: null,
					validation: null,
					options: null,
					widget: null,
				},
			},
			{
				kind: "collectionCreated",
				collection: {
					slug: "zeta",
					label: "Zeta",
					labelSingular: null,
					description: null,
					icon: null,
					supports: [],
					routable: false,
					urlPattern: null,
					hidden: false,
					group: null,
					sortOrder: null,
					titleField: null,
					dateField: null,
					commentsEnabled: null,
					editLocking: true,
					admin: null,
					fields: [],
				},
			},
			{
				kind: "fieldCreated",
				collectionSlug: "posts",
				field: {
					slug: "a",
					label: "A",
					type: "string",
					required: false,
					unique: false,
					searchable: true,
					indexed: false,
					translatable: true,
					sortOrder: 0,
					defaultValue: null,
					validation: null,
					options: null,
					widget: null,
				},
			},
			{
				kind: "collectionCreated",
				collection: {
					slug: "alpha",
					label: "Alpha",
					labelSingular: null,
					description: null,
					icon: null,
					supports: [],
					routable: false,
					urlPattern: null,
					hidden: false,
					group: null,
					sortOrder: null,
					titleField: null,
					dateField: null,
					commentsEnabled: null,
					editLocking: true,
					admin: null,
					fields: [],
				},
			},
		];
		expect(formatDriftDiff(changes)).toEqual([
			"collection added: alpha",
			"collection added: zeta",
			"field added: posts.a",
			"field added: posts.z",
		]);
	});

	it("truncateDriftLines appends remaining count", () => {
		const lines = ["a", "b", "c", "d"];
		expect(truncateDriftLines(lines, 2)).toEqual(["a", "b", "…2 more"]);
		expect(truncateDriftLines(lines, 10)).toEqual(lines);
	});

	it("filterRelationDiffChanges drops relation kinds for live compare", () => {
		const from = schema(
			defineSchema({
				collections: [
					defineCollection({ slug: "posts", label: "Posts", fields: [] }),
					defineCollection({ slug: "authors", label: "Authors", fields: [] }),
				],
				relations: [
					defineRelation({
						slug: "posts_authors",
						parentCollection: "posts",
						childCollection: "authors",
						parentLabel: "Post",
						childLabel: "Author",
					}),
				],
			}),
		);
		const to = schema(
			defineSchema({
				collections: [
					defineCollection({ slug: "posts", label: "Posts", fields: [] }),
					defineCollection({ slug: "authors", label: "Authors", fields: [] }),
				],
				relations: [],
				menus: [],
			}),
		);
		const changes = diffNormalizedSchemas(from, to);
		expect(changes.some((c) => c.kind === "relationDeleted")).toBe(true);
		expect(filterRelationDiffChanges(changes)).toEqual([]);
		expect(formatDriftDiff(filterRelationDiffChanges(changes))).toEqual([]);
	});
});
