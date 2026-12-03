/**
 * Regression: tip rebuilds must keep live menus (menus-as-migrations) so
 * create/expand fixtures do not plan deleteMenu / trip the destructive gate.
 */
import {
	buildSnapshot,
	defineCollection,
	defineField,
	defineMenu,
	defineMenuItem,
	defineSchema,
	normalizeSchema,
	planMigration,
} from "@bbtgnn/emdash-schema-kit-core";
import { describe, expect, it } from "vitest";
import { buildSafeMigration } from "./helpers.js";
import { addDisposableCollection, tipSnapshot } from "./snapshot-fixture.js";

function snapshotWithPrimaryMenu() {
	return buildSnapshot(
		normalizeSchema(
			defineSchema({
				collections: [
					defineCollection({
						slug: "posts",
						label: "Posts",
						labelSingular: "Post",
						supports: ["drafts"],
						fields: [
							defineField({ slug: "title", label: "Title", type: "string", required: true }),
						],
					}),
				],
				menus: [
					defineMenu({
						name: "primary",
						label: "Primary",
						items: [defineMenuItem({ type: "custom", label: "Home", url: "/" })],
					}),
				],
			}),
		),
	);
}

describe("e2e tipSnapshot preserves menus", () => {
	it("addDisposableCollection does not plan deleteMenu against live menus", () => {
		const from = snapshotWithPrimaryMenu();
		const to = addDisposableCollection(from, "sk_m4_tip_menus");
		expect(to.menus).toEqual(from.menus);
		expect(() => buildSafeMigration("20260101120000_tip_menus", from, to)).not.toThrow();
		const plan = planMigration(from, to);
		expect(plan.destructive).toEqual([]);
		expect(plan.ops.some((o) => o.op === "createCollection")).toBe(true);
	});

	it("tipSnapshot defaults keep menus when only collections are patched", () => {
		const from = snapshotWithPrimaryMenu();
		const dropped = buildSnapshot({
			collections: from.collections,
			blockTypes: from.blockTypes,
			relations: from.relations,
		});
		expect(planMigration(from, dropped).destructive.some((o) => o.op === "deleteMenu")).toBe(true);

		const kept = tipSnapshot(from, { collections: from.collections });
		expect(kept.menus).toEqual(from.menus);
		expect(planMigration(from, kept).destructive).toEqual([]);
	});
});
