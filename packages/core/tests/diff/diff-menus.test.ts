import { describe, expect, it } from "vitest";
import { diffNormalizedSchemas } from "../../src/diff/diff-snapshots.js";
import { defineMenu } from "../../src/dsl/define-menu.js";
import { defineMenuItem } from "../../src/dsl/define-menu-item.js";
import { defineSchema } from "../../src/dsl/define-schema.js";
import { normalizeSchema } from "../../src/normalize/normalize-schema.js";

function norm(menus: ReturnType<typeof defineMenu>[]) {
	return normalizeSchema(defineSchema({ collections: [], menus }));
}

describe("diff menus", () => {
	it("emits menuCreated when a menu appears", () => {
		const from = norm([]);
		const to = norm([
			defineMenu({
				name: "primary",
				label: "Primary",
				items: [defineMenuItem({ type: "custom", label: "Home", url: "/" })],
			}),
		]);
		const changes = diffNormalizedSchemas(from, to);
		expect(changes).toEqual([
			expect.objectContaining({
				kind: "menuCreated",
				menu: expect.objectContaining({ name: "primary", label: "Primary" }),
			}),
		]);
	});

	it("emits menuItemsChanged when only the item tree differs", () => {
		const from = norm([
			defineMenu({
				name: "primary",
				label: "Primary",
				items: [defineMenuItem({ type: "custom", label: "Home", url: "/" })],
			}),
		]);
		const to = norm([
			defineMenu({
				name: "primary",
				label: "Primary",
				items: [
					defineMenuItem({ type: "custom", label: "Home", url: "/" }),
					defineMenuItem({ type: "custom", label: "About", url: "/about" }),
				],
			}),
		]);
		const changes = diffNormalizedSchemas(from, to);
		expect(changes.map((c) => c.kind)).toEqual(["menuItemsChanged"]);
		expect(changes[0]).toMatchObject({ kind: "menuItemsChanged", menuName: "primary" });
	});

	it("emits menuUpdated when only the label differs", () => {
		const from = norm([defineMenu({ name: "primary", label: "Primary", items: [] })]);
		const to = norm([defineMenu({ name: "primary", label: "Main", items: [] })]);
		const changes = diffNormalizedSchemas(from, to);
		expect(changes).toEqual([
			expect.objectContaining({
				kind: "menuUpdated",
				menuName: "primary",
				changedKeys: ["label"],
			}),
		]);
	});

	it("emits menuDeleted when a menu disappears", () => {
		const from = norm([defineMenu({ name: "primary", label: "Primary", items: [] })]);
		const to = norm([]);
		const changes = diffNormalizedSchemas(from, to);
		expect(changes).toEqual([
			expect.objectContaining({ kind: "menuDeleted", menuName: "primary" }),
		]);
	});
});
