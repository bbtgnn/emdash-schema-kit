import { describe, expect, it } from "vitest";
import { defineMenu } from "../../src/dsl/define-menu.js";
import { defineMenuItem } from "../../src/dsl/define-menu-item.js";
import { defineSchema } from "../../src/dsl/define-schema.js";
import { schemasEqualCanonical, snapshotBody } from "../../src/iso/snapshot-body.js";
import { applyOpsToSnapshot } from "../../src/migration/apply-ops.js";
import { emptySnapshot } from "../../src/migration/empty-snapshot.js";
import { normalizeSchema } from "../../src/normalize/normalize-schema.js";
import { planMigration } from "../../src/plan-migration.js";
import { buildSnapshot } from "../../src/snapshot/build-snapshot.js";

function snap(menus: ReturnType<typeof defineMenu>[]) {
	return buildSnapshot(normalizeSchema(defineSchema({ collections: [], menus })));
}

describe("classify/generate menus", () => {
	it("add menu → createMenu safe (items nested)", () => {
		const from = emptySnapshot();
		const to = snap([
			defineMenu({
				name: "primary",
				label: "Primary",
				items: [defineMenuItem({ type: "custom", label: "Home", url: "/" })],
			}),
		]);
		const plan = planMigration(from, to);
		expect(plan.ops).toEqual([
			expect.objectContaining({
				op: "createMenu",
				class: "safe",
				menu: expect.objectContaining({ name: "primary" }),
			}),
		]);
		const replayed = applyOpsToSnapshot(from, plan.ops);
		expect(schemasEqualCanonical(snapshotBody(replayed), snapshotBody(to))).toBe(true);
	});

	it("change items only → replaceMenuItems safe", () => {
		const from = snap([
			defineMenu({
				name: "primary",
				label: "Primary",
				items: [defineMenuItem({ type: "custom", label: "Home", url: "/" })],
			}),
		]);
		const to = snap([
			defineMenu({
				name: "primary",
				label: "Primary",
				items: [
					defineMenuItem({ type: "custom", label: "Home", url: "/" }),
					defineMenuItem({ type: "custom", label: "Blog", url: "/posts" }),
				],
			}),
		]);
		const plan = planMigration(from, to);
		expect(plan.ops).toEqual([
			{
				op: "replaceMenuItems",
				class: "safe",
				menuName: "primary",
				items: to.menus[0]?.items ?? [],
			},
		]);
		const replayed = applyOpsToSnapshot(from, plan.ops);
		expect(schemasEqualCanonical(snapshotBody(replayed), snapshotBody(to))).toBe(true);
	});

	it("delete menu → deleteMenu destructive", () => {
		const from = snap([defineMenu({ name: "primary", label: "Primary", items: [] })]);
		const to = emptySnapshot();
		const plan = planMigration(from, to);
		expect(plan.ops).toEqual([{ op: "deleteMenu", class: "destructive", menuName: "primary" }]);
		const replayed = applyOpsToSnapshot(from, plan.ops);
		expect(schemasEqualCanonical(snapshotBody(replayed), snapshotBody(to))).toBe(true);
	});

	it("label + items → updateMenu then replaceMenuItems", () => {
		const from = snap([
			defineMenu({
				name: "primary",
				label: "Primary",
				items: [defineMenuItem({ type: "custom", label: "Home", url: "/" })],
			}),
		]);
		const to = snap([
			defineMenu({
				name: "primary",
				label: "Main Nav",
				items: [defineMenuItem({ type: "custom", label: "Start", url: "/" })],
			}),
		]);
		const plan = planMigration(from, to);
		expect(plan.ops.map((o) => o.op)).toEqual(["updateMenu", "replaceMenuItems"]);
		expect(plan.ops[0]).toMatchObject({
			op: "updateMenu",
			class: "safe",
			menuName: "primary",
			patch: { label: "Main Nav" },
		});
	});
});
