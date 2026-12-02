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
});
