import { describe, expect, it } from "vitest";
import { defineMenu } from "../../src/dsl/define-menu.js";
import { defineMenuItem } from "../../src/dsl/define-menu-item.js";
import { defineSchema } from "../../src/dsl/define-schema.js";
import type { NormalizedMenu, NormalizedSchema } from "../../src/dsl/types.js";
import { schemasEqualCanonical } from "../../src/iso/snapshot-body.js";
import { menusKind } from "../../src/kinds/menus-kind.js";
import { normalizeSchema } from "../../src/normalize/normalize-schema.js";
import type { MigrationOp } from "../../src/ops/types.js";

function norm(menus: ReturnType<typeof defineMenu>[]): NormalizedSchema {
	return normalizeSchema(defineSchema({ collections: [], menus }));
}

function requireMenu(schema: NormalizedSchema): NormalizedMenu {
	const menu = schema.menus?.[0];
	expect(menu).toBeDefined();
	if (menu === undefined) throw new Error("expected menu");
	return menu;
}

const primaryEmpty = () => defineMenu({ name: "primary", label: "Primary", items: [] });

describe("menusKind", () => {
	it("identifies as menus", () => {
		expect(menusKind.id).toBe("menus");
	});

	describe("diff", () => {
		it("emits menuCreated when a menu appears", () => {
			const from = norm([]);
			const to = norm([
				defineMenu({
					name: "primary",
					label: "Primary",
					items: [defineMenuItem({ type: "custom", label: "Home", url: "/" })],
				}),
			]);
			expect(menusKind.diff(from, to)).toEqual([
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
			const changes = menusKind.diff(from, to);
			expect(changes.map((c) => c.kind)).toEqual(["menuItemsChanged"]);
			expect(changes[0]).toMatchObject({ kind: "menuItemsChanged", menuName: "primary" });
		});

		it("emits menuUpdated when only the label differs", () => {
			const from = norm([primaryEmpty()]);
			const to = norm([defineMenu({ name: "primary", label: "Main", items: [] })]);
			expect(menusKind.diff(from, to)).toEqual([
				expect.objectContaining({
					kind: "menuUpdated",
					menuName: "primary",
					changedKeys: ["label"],
				}),
			]);
		});

		it("emits menuDeleted when a menu disappears", () => {
			const from = norm([primaryEmpty()]);
			const to = norm([]);
			expect(menusKind.diff(from, to)).toEqual([
				expect.objectContaining({ kind: "menuDeleted", menuName: "primary" }),
			]);
		});

		it("returns [] when menus are equal", () => {
			const schema = norm([primaryEmpty()]);
			expect(menusKind.diff(schema, schema)).toEqual([]);
		});
	});

	describe("classify", () => {
		it("classifies menuCreated → createMenu safe", () => {
			const menu = requireMenu(norm([primaryEmpty()]));
			expect(menusKind.classify({ kind: "menuCreated", menu })).toEqual({
				ops: [{ op: "createMenu", class: "safe", menu }],
			});
		});

		it("classifies menuDeleted → deleteMenu destructive", () => {
			const menu = requireMenu(norm([primaryEmpty()]));
			expect(menusKind.classify({ kind: "menuDeleted", menuName: "primary", menu })).toEqual({
				ops: [{ op: "deleteMenu", class: "destructive", menuName: "primary" }],
			});
		});

		it("classifies menuUpdated → updateMenu with label patch", () => {
			const before = requireMenu(norm([primaryEmpty()]));
			const after = requireMenu(norm([defineMenu({ name: "primary", label: "Main", items: [] })]));
			expect(
				menusKind.classify({
					kind: "menuUpdated",
					menuName: "primary",
					before,
					after,
					changedKeys: ["label"],
				}),
			).toEqual({
				ops: [
					{
						op: "updateMenu",
						class: "safe",
						menuName: "primary",
						patch: { label: "Main" },
					},
				],
			});
		});

		it("classifies menuItemsChanged → replaceMenuItems", () => {
			const items = [
				{
					type: "custom" as const,
					label: "Home",
					url: "/",
					ref: null,
					collection: null,
					target: null,
					titleAttr: null,
					cssClasses: null,
					children: [],
				},
			];
			expect(
				menusKind.classify({
					kind: "menuItemsChanged",
					menuName: "primary",
					before: [],
					after: items,
				}),
			).toEqual({
				ops: [
					{
						op: "replaceMenuItems",
						class: "safe",
						menuName: "primary",
						items,
					},
				],
			});
		});

		it("returns null for non-menu changes", () => {
			expect(
				menusKind.classify({
					kind: "collectionsReordered",
					before: [],
					after: [],
				}),
			).toBeNull();
		});
	});

	describe("apply", () => {
		it("applies createMenu / updateMenu / replaceMenuItems / deleteMenu", () => {
			let body = norm([]);
			const created = menusKind.apply(body, {
				op: "createMenu",
				class: "safe",
				menu: { name: "primary", label: "Primary", items: [] },
			});
			expect(created).not.toBeNull();
			expect(created?.menus?.map((m) => m.name)).toEqual(["primary"]);
			if (created === null) return;

			body = created;
			const updated = menusKind.apply(body, {
				op: "updateMenu",
				class: "safe",
				menuName: "primary",
				patch: { label: "Main" },
			});
			expect(updated).not.toBeNull();
			expect(updated?.menus?.[0]?.label).toBe("Main");
			if (updated === null) return;

			body = updated;
			const items = [
				{
					type: "custom" as const,
					label: "Home",
					url: "/",
					ref: null,
					collection: null,
					target: null,
					titleAttr: null,
					cssClasses: null,
					children: [],
				},
			];
			const replaced = menusKind.apply(body, {
				op: "replaceMenuItems",
				class: "safe",
				menuName: "primary",
				items,
			});
			expect(replaced).not.toBeNull();
			expect(replaced?.menus?.[0]?.items).toEqual(items);
			if (replaced === null) return;

			body = replaced;
			const deleted = menusKind.apply(body, {
				op: "deleteMenu",
				class: "destructive",
				menuName: "primary",
			});
			expect(deleted?.menus).toEqual([]);
		});

		it("returns null for non-menu ops", () => {
			const op = {
				op: "deleteCollection",
				class: "destructive",
				collectionSlug: "posts",
			} satisfies MigrationOp;
			expect(menusKind.apply(norm([]), op)).toBeNull();
		});

		it("diff → classify → apply round-trips a create", () => {
			const from = norm([]);
			const to = norm([
				defineMenu({
					name: "primary",
					label: "Primary",
					items: [defineMenuItem({ type: "custom", label: "Home", url: "/" })],
				}),
			]);
			const changes = menusKind.diff(from, to);
			const ops = changes.flatMap((c) => menusKind.classify(c)?.ops ?? []);
			let body: NormalizedSchema = from;
			for (const op of ops) {
				const next = menusKind.apply(body, op);
				expect(next).not.toBeNull();
				if (next === null) return;
				body = next;
			}
			expect(schemasEqualCanonical(body, to)).toBe(true);
		});
	});

	describe("opSortKey", () => {
		it("returns ranked keys for menu ops", () => {
			expect(
				menusKind.opSortKey({
					op: "createMenu",
					class: "safe",
					menu: { name: "primary", label: "Primary", items: [] },
				}),
			).toBe("30:primary");
			expect(
				menusKind.opSortKey({
					op: "updateMenu",
					class: "safe",
					menuName: "primary",
					patch: { label: "Main" },
				}),
			).toBe("50:ua:um:primary");
			expect(
				menusKind.opSortKey({
					op: "replaceMenuItems",
					class: "safe",
					menuName: "primary",
					items: [],
				}),
			).toBe("50:ub:rmi:primary");
			expect(
				menusKind.opSortKey({
					op: "deleteMenu",
					class: "destructive",
					menuName: "primary",
				}),
			).toBe("70:dm:primary");
		});

		it("returns null for non-menu ops", () => {
			expect(
				menusKind.opSortKey({
					op: "deleteCollection",
					class: "destructive",
					collectionSlug: "posts",
				}),
			).toBeNull();
		});
	});

	describe("emitSeed", () => {
		it("emits nested menus and omits null optionals", () => {
			const snapshot = norm([
				defineMenu({
					name: "primary",
					label: "Primary",
					items: [
						defineMenuItem({ type: "custom", label: "Home", url: "/" }),
						defineMenuItem({
							type: "page",
							label: "About",
							ref: "about",
							collection: "pages",
						}),
					],
				}),
			]);
			expect(menusKind.emitSeed(snapshot)).toEqual([
				{
					name: "primary",
					label: "Primary",
					items: [
						{ type: "custom", label: "Home", url: "/" },
						{
							type: "page",
							label: "About",
							ref: "about",
							collection: "pages",
						},
					],
				},
			]);
			expect(JSON.stringify(menusKind.emitSeed(snapshot))).not.toContain(":null");
		});

		it("returns undefined when menus are empty", () => {
			expect(menusKind.emitSeed(norm([]))).toBeUndefined();
		});
	});

	describe("summarizeOp", () => {
		it("summarizes each menu op", () => {
			expect(menusKind.summarizeOp).toBeTypeOf("function");
			const summarize = menusKind.summarizeOp;
			if (summarize === undefined) return;

			expect(
				summarize({
					op: "createMenu",
					class: "safe",
					menu: { name: "primary", label: "Primary", items: [] },
				}),
			).toEqual({
				kind: "createMenu",
				classification: "safe",
				summary: "create menu `primary`",
			});
			expect(
				summarize({
					op: "updateMenu",
					class: "safe",
					menuName: "primary",
					patch: { label: "Main" },
				}),
			).toEqual({
				kind: "updateMenu",
				classification: "safe",
				summary: "update menu `primary`",
			});
			expect(
				summarize({
					op: "replaceMenuItems",
					class: "safe",
					menuName: "primary",
					items: [],
				}),
			).toEqual({
				kind: "replaceMenuItems",
				classification: "safe",
				summary: "replace menu items `primary`",
			});
			expect(
				summarize({
					op: "deleteMenu",
					class: "destructive",
					menuName: "primary",
				}),
			).toEqual({
				kind: "deleteMenu",
				classification: "destructive",
				summary: "delete menu `primary`",
			});
		});

		it("returns null for non-menu ops", () => {
			expect(menusKind.summarizeOp).toBeTypeOf("function");
			const summarize = menusKind.summarizeOp;
			if (summarize === undefined) return;
			expect(
				summarize({
					op: "deleteCollection",
					class: "destructive",
					collectionSlug: "posts",
				}),
			).toBeNull();
		});
	});
});
