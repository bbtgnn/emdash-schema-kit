import { describe, expect, it } from "vitest";
import { defineCollection } from "../../src/dsl/define-collection.js";
import { defineSchema } from "../../src/dsl/define-schema.js";
import { normalizeSchema } from "../../src/normalize/normalize-schema.js";
import { orderOps } from "../../src/ops/order-ops.js";
import type { MigrationOp } from "../../src/ops/types.js";
import { buildSnapshot } from "../../src/snapshot/build-snapshot.js";

describe("orderOps", () => {
	it("orders createCollection before createField before deleteField", () => {
		const collection = buildSnapshot(
			normalizeSchema(
				defineSchema({
					collections: [defineCollection({ slug: "posts", label: "Posts", fields: [] })],
				}),
			),
		).collections[0];
		if (collection === undefined) {
			throw new Error("expected collection");
		}

		const field = {
			slug: "title",
			label: "Title",
			type: "string" as const,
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
		};

		const ops: MigrationOp[] = [
			{ op: "deleteField", class: "destructive", collectionSlug: "posts", fieldSlug: "old" },
			{ op: "createField", class: "safe", collectionSlug: "posts", field },
			{ op: "createCollection", class: "safe", collection },
		];

		const ordered = orderOps(ops);
		expect(ordered.map((o) => o.op)).toEqual(["createCollection", "createField", "deleteField"]);
	});

	it("orders createBlockType before createCollection (blocks allowedTypes prereq)", () => {
		const collection = buildSnapshot(
			normalizeSchema(
				defineSchema({
					collections: [defineCollection({ slug: "pages", label: "Pages", fields: [] })],
				}),
			),
		).collections[0];
		if (collection === undefined) {
			throw new Error("expected collection");
		}
		const blockField = {
			slug: "heading",
			label: "Heading",
			type: "string" as const,
			required: true,
			unique: false,
			searchable: false,
			indexed: false,
			translatable: false,
			sortOrder: 0,
			defaultValue: null,
			validation: null,
			options: null,
			widget: null,
		};
		const blockType = {
			slug: "hero",
			label: "Hero",
			description: null,
			icon: null,
			category: null,
			currentVersion: 1,
			versions: [{ version: 1, fields: [blockField] }],
		};

		const ops: MigrationOp[] = [
			{ op: "createCollection", class: "safe", collection },
			{ op: "createBlockType", class: "safe", blockType },
		];

		const ordered = orderOps(ops);
		expect(ordered.map((o) => o.op)).toEqual(["createBlockType", "createCollection"]);
	});

	it("orders createBlockTypeVersion before activateBlockTypeVersion", () => {
		const field = {
			slug: "heading",
			label: "Heading",
			type: "string" as const,
			required: false,
			unique: false,
			searchable: false,
			indexed: false,
			translatable: false,
			sortOrder: 0,
			defaultValue: null,
			validation: null,
			options: null,
			widget: null,
		};
		const ops: MigrationOp[] = [
			{
				op: "activateBlockTypeVersion",
				class: "safe",
				blockTypeSlug: "hero",
				version: 2,
			},
			{
				op: "createBlockTypeVersion",
				class: "safe",
				blockTypeSlug: "hero",
				version: 2,
				fields: [field],
			},
			{
				op: "compatibleUpdateBlockType",
				class: "safe",
				blockTypeSlug: "hero",
				patch: { label: "Hero" },
			},
		];
		const ordered = orderOps(ops);
		expect(ordered.map((o) => o.op)).toEqual([
			"createBlockTypeVersion",
			"activateBlockTypeVersion",
			"compatibleUpdateBlockType",
		]);
	});
	describe("reference-dependent createCollection ordering", () => {
		const baseField = {
			label: "f",
			required: false,
			unique: false,
			searchable: false,
			indexed: false,
			translatable: true,
			defaultValue: null,
			options: null,
			widget: null,
		};
		const titleField = {
			...baseField,
			slug: "title",
			type: "string" as const,
			sortOrder: 0,
			validation: null,
		};
		const refField = (slug: string, target: string, sortOrder: number) => ({
			...baseField,
			slug,
			type: "reference" as const,
			sortOrder,
			validation: { targetCollection: target, multiple: false },
		});
		const create = (
			slug: string,
			fields: ReturnType<typeof refField>[] | (typeof titleField)[],
		): MigrationOp => ({
			op: "createCollection",
			class: "safe",
			collection: {
				slug,
				label: slug,
				labelSingular: null,
				description: null,
				icon: null,
				supports: [],
				routable: true,
				urlPattern: null,
				hidden: false,
				group: null,
				sortOrder: null,
				titleField: null,
				dateField: null,
				commentsEnabled: null,
				editLocking: true,
				admin: null,
				fields: fields as never,
			},
		});
		const slugs = (ops: MigrationOp[]) =>
			ops.flatMap((o) => (o.op === "createCollection" ? [o.collection.slug] : []));

		it("creates referenced collections first (homepage -> tours)", () => {
			const ordered = orderOps([
				create("homepage", [titleField, refField("featured_tours", "tours", 1)]),
				create("tours", [titleField]),
			]);
			expect(slugs(ordered)).toEqual(["tours", "homepage"]);
		});

		it("follows transitive chains and tie-breaks alphabetically", () => {
			const ordered = orderOps([
				create("a", [refField("to_b", "b", 0)]),
				create("b", [refField("to_c", "c", 0)]),
				create("c", [titleField]),
				create("d", [titleField]),
				create("e", [refField("to_d", "d", 0)]),
			]);
			expect(slugs(ordered)).toEqual(["c", "b", "a", "d", "e"]);
		});

		it("ignores self references and references to collections outside the migration", () => {
			const ordered = orderOps([
				create("b", [refField("parent", "b", 0), refField("ext", "already_live", 1)]),
				create("a", [titleField]),
			]);
			expect(slugs(ordered)).toEqual(["a", "b"]);
			expect(ordered.some((o) => o.op === "createField")).toBe(false);
		});

		it("splits cyclic reference fields into later createField ops", () => {
			const ordered = orderOps([
				create("b", [titleField, refField("to_a", "a", 1)]),
				create("a", [titleField, refField("to_b", "b", 1)]),
			]);
			// Deterministic: smallest slug in the cycle goes first, its dangling
			// reference is deferred until every collection exists.
			expect(ordered.map((o) => o.op)).toEqual([
				"createCollection",
				"createCollection",
				"createField",
			]);
			expect(slugs(ordered)).toEqual(["a", "b"]);
			const [first, second, deferred] = ordered;
			if (first?.op !== "createCollection" || second?.op !== "createCollection") {
				throw new Error("expected createCollection ops");
			}
			expect(first.collection.fields.map((f) => f.slug)).toEqual(["title"]);
			expect(second.collection.fields.map((f) => f.slug)).toEqual(["title", "to_a"]);
			expect(deferred).toMatchObject({
				op: "createField",
				collectionSlug: "a",
				field: { slug: "to_b" },
			});
		});

		it("is deterministic regardless of input order", () => {
			const ops = [
				create("a", [refField("to_b", "b", 0)]),
				create("b", [refField("to_a", "a", 0)]),
				create("c", [refField("to_a", "a", 0)]),
			];
			expect(orderOps([...ops].reverse())).toEqual(orderOps(ops));
		});

		it("keeps createField ops after all createCollection ops", () => {
			const ordered = orderOps([
				{
					op: "createField",
					class: "safe",
					collectionSlug: "live_one",
					field: refField("to_new", "zzz", 3),
				},
				create("zzz", [titleField]),
			]);
			expect(ordered.map((o) => o.op)).toEqual(["createCollection", "createField"]);
		});
	});
});
