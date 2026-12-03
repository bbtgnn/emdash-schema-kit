import { describe, expect, it } from "vitest";
import type { LiveMenuItem, NormalizedMenuItem } from "../../src/dsl/types.js";
import { compare, nest, toWire } from "../../src/iso/menu-item-shape.js";

const nestedHomeAbout: NormalizedMenuItem[] = [
	{
		type: "custom",
		label: "Home",
		url: "/",
		ref: null,
		collection: null,
		target: "_blank",
		titleAttr: "Home page",
		cssClasses: "nav-home",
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
				url: "/team",
				ref: null,
				collection: null,
				target: null,
				titleAttr: null,
				cssClasses: null,
				children: [],
			},
		],
	},
];

const flatHomeAbout: LiveMenuItem[] = [
	{
		id: "i1",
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
		id: "i0",
		parentId: null,
		sortOrder: 0,
		type: "custom",
		label: "Home",
		customUrl: "/",
		referenceId: null,
		referenceCollection: null,
		target: "_blank",
		titleAttr: "Home page",
		cssClasses: "nav-home",
	},
	{
		id: "i2",
		parentId: "i1",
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
];

describe("MenuItemShape.nest", () => {
	it("rebuilds a nested tree from flat parentId + sortOrder with wire→kit field names", () => {
		expect(nest(flatHomeAbout)).toEqual(nestedHomeAbout);
	});
});

describe("MenuItemShape.compare", () => {
	it("treats matching flat live items and nested desired as equal", () => {
		expect(compare(flatHomeAbout, nestedHomeAbout)).toBe(true);
	});

	it("rejects when a label differs", () => {
		const [home, about] = nestedHomeAbout;
		expect(home && about).toBeTruthy();
		if (!home || !about) return;
		expect(compare(flatHomeAbout, [{ ...home, label: "Start" }, about])).toBe(false);
	});

	it("ignores live item ids when the tree shape matches", () => {
		const about = flatHomeAbout.find((i) => i.label === "About");
		const home = flatHomeAbout.find((i) => i.label === "Home");
		const team = flatHomeAbout.find((i) => i.label === "Team");
		expect(about && home && team).toBeTruthy();
		if (!about || !home || !team) return;
		const remapped: LiveMenuItem[] = [
			{ ...home, id: "x-home" },
			{ ...about, id: "x-about" },
			{ ...team, id: "x-team", parentId: "x-about" },
		];
		expect(compare(remapped, nestedHomeAbout)).toBe(true);
	});
});

describe("MenuItemShape.toWire", () => {
	it("renames kit url/ref to REST customUrl/referenceId and omits null optionals", () => {
		expect(
			toWire(
				{
					type: "custom",
					label: "Home",
					url: "/",
					ref: null,
					collection: null,
					target: "_blank",
					titleAttr: null,
					cssClasses: "nav-home",
					children: [],
				},
				{ parentId: null, sortOrder: 0 },
			),
		).toEqual({
			type: "custom",
			label: "Home",
			customUrl: "/",
			target: "_blank",
			cssClasses: "nav-home",
			sortOrder: 0,
		});
	});

	it("includes parentId and reference fields when present", () => {
		expect(
			toWire(
				{
					type: "page",
					label: "About",
					url: null,
					ref: "about",
					collection: "pages",
					target: null,
					titleAttr: "About us",
					cssClasses: null,
					children: [],
				},
				{ parentId: "parent-1", sortOrder: 2 },
			),
		).toEqual({
			type: "page",
			label: "About",
			referenceId: "about",
			referenceCollection: "pages",
			titleAttr: "About us",
			parentId: "parent-1",
			sortOrder: 2,
		});
	});
});
