import { describe, expect, it } from "vitest";
import { defineCollection } from "../../src/dsl/define-collection.js";
import { defineField } from "../../src/dsl/define-field.js";
import { defineRelation } from "../../src/dsl/define-relation.js";
import { defineSchema } from "../../src/dsl/define-schema.js";
import type { LiveCollection, LiveField, LiveSchemaPayload } from "../../src/dsl/types.js";
import { liveSchemaToNormalized } from "../../src/iso/live-to-normalized.js";
import { comparableSnapshotBody, schemasEqualCanonical } from "../../src/iso/snapshot-body.js";
import { normalizeSchema } from "../../src/normalize/normalize-schema.js";

function liveTitle(): LiveField {
	return {
		slug: "title",
		label: "Title",
		type: "string",
		required: false,
		unique: false,
		searchable: false,
		indexed: false,
		translatable: true,
		sortOrder: 0,
		defaultValue: null,
		validation: null,
		options: null,
		widget: null,
	};
}

function liveCollection(slug: string, fields: LiveField[]): LiveCollection {
	return {
		slug,
		label: slug,
		labelSingular: null,
		description: null,
		icon: null,
		supports: [],
		urlPattern: null,
		routable: true,
		hasSeo: false,
		hidden: false,
		sortOrder: null,
		editLocking: true,
		fields,
	};
}

function liveRef(slug: string, validation: Record<string, unknown>, sortOrder = 1): LiveField {
	return {
		slug,
		label: slug,
		type: "reference",
		required: false,
		unique: false,
		searchable: false,
		indexed: false,
		translatable: true,
		sortOrder,
		defaultValue: null,
		validation,
		options: null,
		widget: null,
	};
}

const tours = () =>
	defineCollection({
		slug: "tours",
		label: "tours",
		fields: [defineField({ slug: "title", label: "Title", type: "string" })],
	});

describe("liveSchemaToNormalized reference fields", () => {
	it("(a) targetCollection reference round-trips: server-derived relation keys are dropped", () => {
		const defs = defineSchema({
			collections: [
				tours(),
				defineCollection({
					slug: "homepage",
					label: "homepage",
					fields: [
						defineField({ slug: "title", label: "Title", type: "string" }),
						defineField({
							slug: "featured_tours",
							label: "featured_tours",
							type: "reference",
							validation: { targetCollection: "tours", multiple: true },
						}),
					],
				}),
			],
		});
		const live: LiveSchemaPayload = {
			collections: [
				liveCollection("tours", [liveTitle()]),
				liveCollection("homepage", [
					liveTitle(),
					liveRef("featured_tours", {
						targetCollection: "tours",
						multiple: true,
						relation: "homepage_featured_tours",
						relationSide: "parent",
					}),
				]),
			],
		};

		const fromLive = liveSchemaToNormalized(live);
		const homepage = fromLive.collections.find((c) => c.slug === "homepage");
		expect(homepage?.fields[1]?.validation).toEqual({ targetCollection: "tours", multiple: true });
		expect(schemasEqualCanonical(normalizeSchema(defs), fromLive)).toBe(true);
	});

	it("(a) handles server-suffixed relation slugs (_2.._5) and omitted multiple", () => {
		const defs = defineSchema({
			collections: [
				tours(),
				defineCollection({
					slug: "homepage",
					label: "homepage",
					fields: [
						defineField({ slug: "title", label: "Title", type: "string" }),
						defineField({
							slug: "hero_tour",
							label: "hero_tour",
							type: "reference",
							validation: { targetCollection: "tours" },
						}),
					],
				}),
			],
		});
		const fromLive = liveSchemaToNormalized({
			collections: [
				liveCollection("tours", [liveTitle()]),
				liveCollection("homepage", [
					liveTitle(),
					liveRef("hero_tour", {
						targetCollection: "tours",
						relation: "homepage_hero_tour_2",
						relationSide: "parent",
					}),
				]),
			],
		});
		expect(schemasEqualCanonical(normalizeSchema(defs), fromLive)).toBe(true);
	});

	it("(b) relation-bound reference keeps relation/relationSide and drops derived targetCollection", () => {
		const defs = defineSchema({
			collections: [
				tours(),
				defineCollection({
					slug: "homepage",
					label: "homepage",
					fields: [
						defineField({ slug: "title", label: "Title", type: "string" }),
						// relationSide omitted: server resolves it from the relation's ends.
						defineField({
							slug: "featured_tours",
							label: "featured_tours",
							type: "reference",
							validation: { relation: "homepage_tours_rel" },
						}),
					],
				}),
			],
			relations: [
				defineRelation({
					slug: "homepage_tours_rel",
					parentCollection: "homepage",
					childCollection: "tours",
					parentLabel: "Homepage",
					childLabel: "Tours",
				}),
			],
		});
		const fromDefs = normalizeSchema(defs);
		const fromLive = liveSchemaToNormalized({
			collections: [
				liveCollection("tours", [liveTitle()]),
				liveCollection("homepage", [
					liveTitle(),
					liveRef("featured_tours", {
						relation: "homepage_tours_rel",
						relationSide: "parent",
						targetCollection: "tours",
					}),
				]),
			],
		});

		const liveHomepage = fromLive.collections.find((c) => c.slug === "homepage");
		expect(liveHomepage?.fields[1]?.validation).toEqual({
			relation: "homepage_tours_rel",
			relationSide: "parent",
		});
		// Live exposes no relations list, so compare collections only.
		expect(comparableSnapshotBody(fromDefs).collections).toEqual(
			comparableSnapshotBody(fromLive).collections,
		);
	});

	it("(b) child-side binding resolves relationSide from the relation ends", () => {
		const withChildField = defineSchema({
			collections: [
				defineCollection({
					slug: "tours",
					label: "tours",
					fields: [
						defineField({ slug: "title", label: "Title", type: "string" }),
						defineField({
							slug: "featured_on",
							label: "featured_on",
							type: "reference",
							validation: { relation: "homepage_tours_rel" },
						}),
					],
				}),
				defineCollection({
					slug: "homepage",
					label: "homepage",
					fields: [defineField({ slug: "title", label: "Title", type: "string" })],
				}),
			],
			relations: [
				defineRelation({
					slug: "homepage_tours_rel",
					parentCollection: "homepage",
					childCollection: "tours",
					parentLabel: "Homepage",
					childLabel: "Tours",
				}),
			],
		});
		const fromDefs = normalizeSchema(withChildField);
		const fromLive = liveSchemaToNormalized({
			collections: [
				liveCollection("tours", [
					liveTitle(),
					liveRef("featured_on", {
						relation: "homepage_tours_rel",
						relationSide: "child",
						targetCollection: "homepage",
					}),
				]),
				liveCollection("homepage", [liveTitle()]),
			],
		});
		expect(comparableSnapshotBody(fromDefs).collections).toEqual(
			comparableSnapshotBody(fromLive).collections,
		);
	});
});
