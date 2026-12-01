import { describe, expect, it } from "vitest";
import { schemasEqual } from "../../src/compare/schemas-equal.js";
import { defineCollection } from "../../src/dsl/define-collection.js";
import { defineField } from "../../src/dsl/define-field.js";
import { defineSchema } from "../../src/dsl/define-schema.js";
import { applyOpsToSnapshot } from "../../src/migration/apply-ops.js";
import { emptySnapshot } from "../../src/migration/empty-snapshot.js";
import { normalizeSchema } from "../../src/normalize/normalize-schema.js";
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
		expect(schemasEqual(bodyA, bodyB)).toBe(true);
	});
});
