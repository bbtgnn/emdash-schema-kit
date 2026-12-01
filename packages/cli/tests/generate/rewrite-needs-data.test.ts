import {
	applyOpsToSnapshot,
	buildSnapshot,
	defineCollection,
	defineField,
	defineSchema,
	normalizeSchema,
	planMigration,
} from "@bbtgnn/emdash-schema-kit-core";
import { describe, expect, it } from "vitest";
import { rewriteNeedsDataFlips } from "../../src/generate/rewrite-needs-data.js";

function snapshot(options: { titleRequired?: boolean; bodyLabel?: string }) {
	return buildSnapshot(
		normalizeSchema(
			defineSchema({
				collections: [
					defineCollection({
						slug: "posts",
						label: "Posts",
						fields: [
							defineField({
								slug: "title",
								label: "Title",
								type: "string",
								required: options.titleRequired ?? false,
							}),
							defineField({
								slug: "body",
								label: options.bodyLabel ?? "Body",
								type: "string",
							}),
						],
					}),
				],
			}),
		),
	);
}

describe("rewriteNeedsDataFlips tipSnapshot", () => {
	it("includes sibling safe ops in tip (not only expand creates)", () => {
		const from = snapshot({ titleRequired: false, bodyLabel: "Body" });
		const to = snapshot({ titleRequired: true, bodyLabel: "Body renamed" });
		const plan = planMigration(from, to);

		const rewritten = rewriteNeedsDataFlips({
			from,
			to,
			ops: plan.ops,
			backfills: [
				{
					id: "fill",
					collection: "posts",
					kind: "set",
					toField: "title",
					value: "x",
				},
			],
			dataPreconditions: [
				{
					id: "nonempty",
					collection: "posts",
					assert: "fieldNonEmpty",
					field: "title",
				},
			],
		});

		expect(rewritten.ops.some((o) => o.class === "needs-data-migration")).toBe(false);
		expect(rewritten.tipSnapshot.checksum).toBe(applyOpsToSnapshot(from, rewritten.ops).checksum);

		const body = rewritten.tipSnapshot.collections
			.find((c) => c.slug === "posts")
			?.fields.find((f) => f.slug === "body");
		expect(body?.label).toBe("Body renamed");

		const titleV2 = rewritten.tipSnapshot.collections
			.find((c) => c.slug === "posts")
			?.fields.find((f) => f.slug === "title_v2");
		expect(titleV2?.required).toBe(true);

		const title = rewritten.tipSnapshot.collections
			.find((c) => c.slug === "posts")
			?.fields.find((f) => f.slug === "title");
		expect(title?.required).toBe(false);
	});
});
