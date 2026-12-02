import { describe, expect, it } from "vitest";
import { defineBlockType } from "../../src/dsl/define-block-type.js";
import { defineCollection } from "../../src/dsl/define-collection.js";
import { defineField } from "../../src/dsl/define-field.js";
import { defineSchema } from "../../src/dsl/define-schema.js";
import type { NormalizedField } from "../../src/dsl/types.js";
import { normalizeSchema } from "../../src/normalize/normalize-schema.js";
import { compareBlockFieldVersions } from "../../src/validate/block-compat.js";
import { validateSchema } from "../../src/validate/validate-schema.js";

type FieldInput = Parameters<typeof defineField>[0];

function twoVersions(v1: FieldInput[], v2: FieldInput[]) {
	return normalizeSchema(
		defineSchema({
			blockTypes: [
				defineBlockType({
					slug: "quote",
					label: "Quote",
					currentVersion: 2,
					versions: [
						{ version: 1, fields: v1.map((f) => defineField(f)) },
						{ version: 2, fields: v2.map((f) => defineField(f)) },
					],
				}),
			],
			collections: [
				defineCollection({
					slug: "pages",
					label: "Pages",
					fields: [defineField({ slug: "title", label: "Title", type: "string" })],
				}),
			],
		}),
	);
}

function codes(v1: FieldInput[], v2: FieldInput[]): string[] {
	const result = validateSchema(twoVersions(v1, v2));
	return result.ok ? [] : result.errors.map((e) => e.code);
}

const quote: FieldInput = { slug: "quote", label: "Quote", type: "text", required: true };
const attribution: FieldInput = { slug: "attribution", label: "Attribution", type: "string" };

describe("block version compatibility (EmDash compareBlockFields port)", () => {
	it("accepts editorial_quote v1 -> v2 adding a required select (breaking)", () => {
		const size: FieldInput = {
			slug: "size",
			label: "Size",
			type: "select",
			required: true,
			defaultValue: "medium",
			validation: { options: ["small", "medium", "large"] },
		};
		expect(codes([quote, attribution], [quote, attribution, size])).toEqual([]);
	});

	it("rejects a new version that only adds an optional field", () => {
		const out = validateSchema(
			twoVersions([quote], [quote, { slug: "note", label: "Note", type: "string" }]),
		);
		expect(out.ok).toBe(false);
		if (!out.ok) {
			expect(out.errors[0]?.code).toBe("BLOCK_VERSION_COMPATIBLE");
			expect(out.errors[0]?.path).toBe("blockTypes.quote.versions[2]");
			expect(out.errors[0]?.message).toMatch(/amend/i);
		}
	});

	it("rejects identical, label-only, default-only and reorder-only versions", () => {
		expect(codes([quote, attribution], [quote, attribution])).toEqual(["BLOCK_VERSION_COMPATIBLE"]);
		expect(codes([quote], [{ ...quote, label: "Renamed" }])).toEqual(["BLOCK_VERSION_COMPATIBLE"]);
		expect(codes([quote, attribution], [attribution, quote])).toEqual(["BLOCK_VERSION_COMPATIBLE"]);
		expect(codes([attribution], [{ ...attribution, defaultValue: "x" }])).toEqual([
			"BLOCK_VERSION_COMPATIBLE",
		]);
		expect(codes([quote], [{ ...quote, required: false }])).toEqual(["BLOCK_VERSION_COMPATIBLE"]);
	});

	it("accepts removed field, type change, and required-optional->required (breaking)", () => {
		expect(codes([quote, attribution], [quote])).toEqual([]);
		expect(codes([quote], [{ ...quote, type: "string" }])).toEqual([]);
		expect(codes([attribution], [{ ...attribution, required: true }])).toEqual([]);
		expect(
			codes([quote], [quote, { slug: "x", label: "X", type: "string", required: true }]),
		).toEqual([]);
	});
});

describe("compareBlockFieldVersions", () => {
	const base = (over: Partial<NormalizedField> = {}): NormalizedField => ({
		slug: "f",
		label: "F",
		type: "string",
		required: false,
		unique: false,
		searchable: false,
		indexed: false,
		translatable: false,
		sortOrder: 0,
		defaultValue: null,
		validation: null,
		options: null,
		widget: null,
		...over,
	});
	const compat = (a: Partial<NormalizedField>, b: Partial<NormalizedField>) =>
		compareBlockFieldVersions([base(a)], [base(b)]).compatible;

	it("bounds: tighten breaks, loosen is compatible", () => {
		const v = (validation: Record<string, unknown> | null) => ({ validation });
		expect(compat(v({ maxLength: 10 }), v({ maxLength: 5 }))).toBe(false);
		expect(compat(v({ maxLength: 10 }), v({ maxLength: 20 }))).toBe(true);
		expect(compat(v({ maxLength: 10 }), v(null))).toBe(true);
		expect(compat(v(null), v({ maxLength: 10 }))).toBe(false);
		expect(compat(v({ minLength: 2 }), v({ minLength: 5 }))).toBe(false);
		expect(compat(v({ minLength: 5 }), v({ minLength: 2 }))).toBe(true);
	});

	it("pattern: any non-removal change breaks", () => {
		expect(compat({ validation: { pattern: "a" } }, { validation: { pattern: "b" } })).toBe(false);
		expect(compat({ validation: null }, { validation: { pattern: "a" } })).toBe(false);
		expect(compat({ validation: { pattern: "a" } }, { validation: null })).toBe(true);
	});

	it("select options: removing a value breaks, adding is compatible", () => {
		const sel = (options: string[]) => ({ type: "select" as const, validation: { options } });
		expect(compat(sel(["a", "b"]), sel(["a"]))).toBe(false);
		expect(compat(sel(["a"]), sel(["a", "b"]))).toBe(true);
	});

	it("darkVariant: enabling is compatible, disabling breaks", () => {
		const img = (darkVariant: boolean) => ({
			type: "image" as const,
			options: { darkVariant },
		});
		expect(compat(img(false), img(true))).toBe(true);
		expect(compat(img(true), img(false))).toBe(false);
	});

	it("repeater sub-fields recurse", () => {
		const rep = (subFields: Record<string, unknown>[]) => ({
			type: "repeater" as const,
			validation: { subFields },
		});
		const a = { slug: "a", label: "A", type: "string" };
		const b = { slug: "b", label: "B", type: "string" };
		expect(compat(rep([a, b]), rep([a]))).toBe(false);
		expect(compat(rep([a]), rep([a, b]))).toBe(true);
		expect(compat(rep([a]), rep([a, { ...b, required: true }]))).toBe(false);
	});
});
