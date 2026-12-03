import { describe, expect, it } from "vitest";
import { buildFromDefinitions } from "../../src/build-from-definitions.js";
import { defineMenu } from "../../src/dsl/define-menu.js";
import { defineMenuItem } from "../../src/dsl/define-menu-item.js";
import { defineSchema } from "../../src/dsl/define-schema.js";
import { normalizeSchema } from "../../src/normalize/normalize-schema.js";
import { emitSeed } from "../../src/seed/emit-seed.js";
import { buildSnapshot } from "../../src/snapshot/build-snapshot.js";

describe("emitSeed menus", () => {
	it("emits nested menus from snapshot and omits null optionals", () => {
		const defs = defineSchema({
			collections: [],
			menus: [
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
			],
		});
		const snapshot = buildSnapshot(normalizeSchema(defs));
		const seed = emitSeed(snapshot);

		expect(seed.menus).toEqual([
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
		expect(JSON.stringify(seed.menus)).not.toContain(":null");
	});

	it("omits empty menus array from seed", () => {
		const snapshot = buildSnapshot(normalizeSchema(defineSchema({ collections: [] })));
		const seed = emitSeed(snapshot);
		expect(seed).not.toHaveProperty("menus");
	});

	it("merges non-menu extras while rejecting extras.menus", () => {
		const defs = defineSchema({
			collections: [],
			menus: [defineMenu({ name: "primary", label: "Primary", items: [] })],
		});
		const { seed } = buildFromDefinitions(defs, {
			redirects: [{ from: "/old", to: "/new" }],
			taxonomies: [{ name: "tag", label: "Tags" }],
		});
		expect(seed.menus).toEqual([{ name: "primary", label: "Primary", items: [] }]);
		expect(seed.redirects).toEqual([{ from: "/old", to: "/new" }]);
		expect(seed.taxonomies).toEqual([{ name: "tag", label: "Tags" }]);
	});

	it("hard-errors when extras.menus is present", () => {
		const defs = defineSchema({ collections: [] });
		expect(() =>
			buildFromDefinitions(defs, {
				menus: [{ name: "primary", label: "Primary", items: [] }],
			}),
		).toThrow(/defineMenu/);
	});
});
