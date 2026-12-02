import { describe, expect, it } from "vitest";
import { defineBlockType } from "../../src/dsl/define-block-type.js";
import { defineCollection } from "../../src/dsl/define-collection.js";
import { defineField } from "../../src/dsl/define-field.js";
import { defineSchema } from "../../src/dsl/define-schema.js";
import { schemasEqualCanonical } from "../../src/iso/snapshot-body.js";
import { applyOpsToSnapshot } from "../../src/migration/apply-ops.js";
import { emptySnapshot } from "../../src/migration/empty-snapshot.js";
import { normalizeSchema } from "../../src/normalize/normalize-schema.js";
import type { MigrationOp } from "../../src/ops/types.js";
import { planMigration } from "../../src/plan-migration.js";
import { buildSnapshot } from "../../src/snapshot/build-snapshot.js";

function snap(def: ReturnType<typeof defineSchema>) {
	return buildSnapshot(normalizeSchema(def));
}

describe("applyOpsToSnapshot", () => {
	it("replays create update delete to target snapshot", () => {
		const target = snap(
			defineSchema({
				collections: [
					defineCollection({
						slug: "posts",
						label: "Blog",
						fields: [defineField({ slug: "title", label: "Title", type: "string" })],
					}),
				],
			}),
		);
		const mid = snap(
			defineSchema({
				collections: [
					defineCollection({
						slug: "posts",
						label: "Posts",
						fields: [
							defineField({ slug: "title", label: "Title", type: "string" }),
							defineField({ slug: "body", label: "Body", type: "text" }),
						],
					}),
				],
			}),
		);

		const plan1 = planMigration(emptySnapshot(), mid);
		let current = applyOpsToSnapshot(emptySnapshot(), plan1.ops);

		const plan2 = planMigration(mid, target);
		current = applyOpsToSnapshot(current, plan2.ops);

		const { checksum: _a, ...bodyA } = current;
		const { checksum: _b, ...bodyB } = target;
		expect(schemasEqualCanonical(bodyA, bodyB)).toBe(true);
	});

	it("replays createBlockTypeVersion and activateBlockTypeVersion", () => {
		const v1Fields = [defineField({ slug: "heading", label: "Heading", type: "string" })];
		const v2Fields = [
			defineField({ slug: "heading", label: "Heading", type: "string" }),
			defineField({ slug: "sub", label: "Sub", type: "string" }),
		];
		const from = snap(
			defineSchema({
				blockTypes: [
					defineBlockType({
						slug: "hero",
						label: "Hero",
						currentVersion: 1,
						versions: [{ version: 1, fields: v1Fields }],
					}),
				],
				collections: [defineCollection({ slug: "pages", label: "Pages", fields: [] })],
			}),
		);
		const target = snap(
			defineSchema({
				blockTypes: [
					defineBlockType({
						slug: "hero",
						label: "Hero",
						currentVersion: 2,
						versions: [
							{ version: 1, fields: v1Fields },
							{ version: 2, fields: v2Fields },
						],
					}),
				],
				collections: [defineCollection({ slug: "pages", label: "Pages", fields: [] })],
			}),
		);

		const plan = planMigration(from, target);
		const current = applyOpsToSnapshot(from, plan.ops);
		const { checksum: _a, ...bodyA } = current;
		const { checksum: _b, ...bodyB } = target;
		expect(schemasEqualCanonical(bodyA, bodyB)).toBe(true);
	});

	it("replays compatibleUpdateBlockType field amend on active version", () => {
		const from = snap(
			defineSchema({
				blockTypes: [
					defineBlockType({
						slug: "hero",
						label: "Hero",
						currentVersion: 1,
						versions: [
							{
								version: 1,
								fields: [defineField({ slug: "heading", label: "Heading", type: "string" })],
							},
						],
					}),
				],
				collections: [defineCollection({ slug: "pages", label: "Pages", fields: [] })],
			}),
		);
		const target = snap(
			defineSchema({
				blockTypes: [
					defineBlockType({
						slug: "hero",
						label: "Hero",
						currentVersion: 1,
						versions: [
							{
								version: 1,
								fields: [
									defineField({ slug: "heading", label: "Heading", type: "string" }),
									defineField({ slug: "cta", label: "CTA", type: "string" }),
								],
							},
						],
					}),
				],
				collections: [defineCollection({ slug: "pages", label: "Pages", fields: [] })],
			}),
		);
		const plan = planMigration(from, target);
		expect(plan.ops[0]?.op).toBe("compatibleUpdateBlockType");
		const current = applyOpsToSnapshot(from, plan.ops as MigrationOp[]);
		const { checksum: _a, ...bodyA } = current;
		const { checksum: _b, ...bodyB } = target;
		expect(schemasEqualCanonical(bodyA, bodyB)).toBe(true);
	});
});
