import { describe, expect, it } from "vitest";
import { defineMenu } from "../../src/dsl/define-menu.js";
import { defineMenuItem } from "../../src/dsl/define-menu-item.js";
import { defineSchema } from "../../src/dsl/define-schema.js";
import { normalizeSchema } from "../../src/normalize/normalize-schema.js";

describe("defineMenu → normalize", () => {
	it("normalizes nested menu items with null defaults and preserves child order", () => {
		const schema = defineSchema({
			collections: [],
			menus: [
				defineMenu({
					name: "primary",
					label: "Primary Navigation",
					items: [
						defineMenuItem({ type: "custom", label: "Home", url: "/" }),
						defineMenuItem({
							type: "page",
							label: "About",
							ref: "about",
							collection: "pages",
							children: [defineMenuItem({ type: "custom", label: "Team", url: "/about/team" })],
						}),
					],
				}),
			],
		});

		const normalized = normalizeSchema(schema);
		expect(normalized.menus).toEqual([
			{
				name: "primary",
				label: "Primary Navigation",
				items: [
					{
						type: "custom",
						label: "Home",
						url: "/",
						ref: null,
						collection: null,
						target: null,
						titleAttr: null,
						cssClasses: null,
						children: [],
					},
					{
						type: "page",
						label: "About",
						url: null,
						ref: "about",
						collection: "pages",
						target: null,
						titleAttr: null,
						cssClasses: null,
						children: [
							{
								type: "custom",
								label: "Team",
								url: "/about/team",
								ref: null,
								collection: null,
								target: null,
								titleAttr: null,
								cssClasses: null,
								children: [],
							},
						],
					},
				],
			},
		]);
	});

	it("defaults menus to empty when omitted from defineSchema", () => {
		const schema = defineSchema({ collections: [] });
		expect(schema.menus).toEqual([]);
		expect(normalizeSchema(schema).menus).toEqual([]);
	});
});
