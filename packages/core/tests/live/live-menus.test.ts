import { describe, expect, it } from "vitest";
import { defineMenu } from "../../src/dsl/define-menu.js";
import { defineMenuItem } from "../../src/dsl/define-menu-item.js";
import { defineSchema } from "../../src/dsl/define-schema.js";
import type { LiveSchemaPayload } from "../../src/dsl/types.js";
import { liveSchemaToNormalized } from "../../src/iso/live-to-normalized.js";
import { schemasEqualCanonical } from "../../src/iso/snapshot-body.js";
import { normalizeSchema } from "../../src/normalize/normalize-schema.js";

describe("live menus → nested normalized", () => {
	it("rebuilds children from flat parentId + sortOrder", () => {
		const desired = normalizeSchema(
			defineSchema({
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
								children: [defineMenuItem({ type: "custom", label: "Team", url: "/team" })],
							}),
						],
					}),
				],
			}),
		);

		const live: LiveSchemaPayload = {
			collections: [],
			menus: [
				{
					name: "primary",
					label: "Primary",
					items: [
						{
							id: "i1",
							parentId: null,
							sortOrder: 0,
							type: "custom",
							label: "Home",
							customUrl: "/",
							referenceId: null,
							referenceCollection: null,
							target: null,
							titleAttr: null,
							cssClasses: null,
						},
						{
							id: "i2",
							parentId: null,
							sortOrder: 1,
							type: "page",
							label: "About",
							customUrl: null,
							referenceId: "about",
							referenceCollection: "pages",
							target: null,
							titleAttr: null,
							cssClasses: null,
						},
						{
							id: "i3",
							parentId: "i2",
							sortOrder: 0,
							type: "custom",
							label: "Team",
							customUrl: "/team",
							referenceId: null,
							referenceCollection: null,
							target: null,
							titleAttr: null,
							cssClasses: null,
						},
					],
				},
			],
		};

		expect(schemasEqualCanonical(desired, liveSchemaToNormalized(live))).toBe(true);
	});
});
