import { describe, expect, it } from "vitest";
import { GUIDANCE } from "../../src/classify/messages.js";
import { defineBlockType } from "../../src/dsl/define-block-type.js";
import { defineCollection } from "../../src/dsl/define-collection.js";
import { defineField } from "../../src/dsl/define-field.js";
import { defineSchema } from "../../src/dsl/define-schema.js";
import { normalizeSchema } from "../../src/normalize/normalize-schema.js";
import { planMigration } from "../../src/plan-migration.js";
import { buildSnapshot } from "../../src/snapshot/build-snapshot.js";

function snap(def: ReturnType<typeof defineSchema>) {
	return buildSnapshot(normalizeSchema(def));
}

describe("planMigration facade", () => {
	it("aggregates unsupported for blocked retype", () => {
		const from = snap(
			defineSchema({
				collections: [
					defineCollection({
						slug: "posts",
						label: "Posts",
						fields: [defineField({ slug: "x", label: "X", type: "number" })],
					}),
				],
			}),
		);
		const to = snap(
			defineSchema({
				collections: [
					defineCollection({
						slug: "posts",
						label: "Posts",
						fields: [defineField({ slug: "x", label: "X", type: "string" })],
					}),
				],
			}),
		);
		const plan = planMigration(from, to);
		expect(plan.unsupported.length).toBeGreaterThan(0);
		expect(plan.ops).toHaveLength(0);
	});

	it("separates needsDataMigration from safe and destructive", () => {
		const from = snap(
			defineSchema({
				collections: [
					defineCollection({
						slug: "posts",
						label: "Posts",
						fields: [
							defineField({ slug: "keep", label: "Keep", type: "string" }),
							defineField({ slug: "drop", label: "Drop", type: "string" }),
						],
					}),
				],
			}),
		);
		const to = snap(
			defineSchema({
				collections: [
					defineCollection({
						slug: "posts",
						label: "Posts",
						fields: [defineField({ slug: "keep", label: "Keep", type: "string", required: true })],
					}),
				],
			}),
		);
		const plan = planMigration(from, to);
		expect(plan.destructive.some((o) => o.op === "deleteField")).toBe(true);
		expect(plan.needsDataMigration.some((o) => o.op === "updateField")).toBe(true);
		expect(plan.ops.length).toBe(plan.destructive.length + plan.needsDataMigration.length);
	});

	it("maps deleteBlockType unsupported op to GUIDANCE", () => {
		const block = defineBlockType({
			slug: "hero",
			label: "Hero",
			currentVersion: 1,
			versions: [
				{
					version: 1,
					fields: [defineField({ slug: "heading", label: "Heading", type: "string" })],
				},
			],
		});
		const from = snap(
			defineSchema({
				blockTypes: [block],
				collections: [defineCollection({ slug: "pages", label: "Pages", fields: [] })],
			}),
		);
		const to = snap(
			defineSchema({
				blockTypes: [],
				collections: [defineCollection({ slug: "pages", label: "Pages", fields: [] })],
			}),
		);
		const plan = planMigration(from, to);
		expect(plan.ops).toHaveLength(0);
		expect(plan.unsupported.some((u) => u.guidance === GUIDANCE.unsupportedBlockDelete)).toBe(true);
	});
});
