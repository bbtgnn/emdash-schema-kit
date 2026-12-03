import { describe, expect, it } from "vitest";
import type { NormalizedSchema } from "../../src/dsl/types.js";
import {
	COLLECTIONS_DRIFT_SCOPE,
	projectToScope,
	REST_LIVE_DRIFT_SCOPE,
} from "../../src/iso/drift-observation.js";

const fullSchema: NormalizedSchema = {
	collections: [
		{
			slug: "posts",
			label: "Posts",
			labelSingular: null,
			description: null,
			icon: null,
			supports: [],
			routable: true,
			urlPattern: null,
			hidden: false,
			group: null,
			sortOrder: null,
			titleField: null,
			dateField: null,
			commentsEnabled: null,
			editLocking: true,
			admin: null,
			fields: [],
		},
	],
	blockTypes: [
		{
			slug: "hero",
			label: "Hero",
			description: null,
			icon: null,
			category: null,
			currentVersion: 1,
			versions: [],
		},
	],
	relations: [
		{
			slug: "posts-self",
			parentCollection: "posts",
			childCollection: "posts",
			parentLabel: "Posts",
			parentLabelSingular: null,
			childLabel: "Posts",
			childLabelSingular: null,
			maxChildrenPerParent: null,
			maxParentsPerChild: null,
		},
	],
	menus: [{ name: "main", label: "Main", items: [] }],
};

describe("COLLECTIONS_DRIFT_SCOPE", () => {
	it("keeps collections in scope and excludes block types, relations, and menus", () => {
		expect(COLLECTIONS_DRIFT_SCOPE).toEqual({
			collections: true,
			blockTypes: false,
			relations: false,
			menus: false,
		});
	});
});

describe("REST_LIVE_DRIFT_SCOPE", () => {
	it("keeps collections, block types, and menus in scope; excludes relations", () => {
		expect(REST_LIVE_DRIFT_SCOPE).toEqual({
			collections: true,
			blockTypes: true,
			relations: false,
			menus: true,
		});
	});
});

describe("projectToScope", () => {
	it("zeros facets that are out of COLLECTIONS_DRIFT_SCOPE", () => {
		const projected = projectToScope(fullSchema, COLLECTIONS_DRIFT_SCOPE);
		expect(projected.collections).toEqual(fullSchema.collections);
		expect(projected.blockTypes).toEqual([]);
		expect(projected.relations).toEqual([]);
		expect(projected.menus).toEqual([]);
	});

	it("keeps REST_LIVE facets and zeros relations", () => {
		const projected = projectToScope(fullSchema, REST_LIVE_DRIFT_SCOPE);
		expect(projected.collections).toEqual(fullSchema.collections);
		expect(projected.blockTypes).toEqual(fullSchema.blockTypes);
		expect(projected.relations).toEqual([]);
		expect(projected.menus).toEqual(fullSchema.menus);
	});

	it("zeros every facet when all scope flags are false", () => {
		const projected = projectToScope(fullSchema, {
			collections: false,
			blockTypes: false,
			relations: false,
			menus: false,
		});
		expect(projected).toEqual({
			collections: [],
			blockTypes: [],
			relations: [],
			menus: [],
		});
	});
});
