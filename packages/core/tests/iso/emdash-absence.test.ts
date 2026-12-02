import { describe, expect, it } from "vitest";
import { omitNullAbsences } from "../../src/iso/emdash-absence.js";

describe("EmDashAbsence (omitNullAbsences)", () => {
	it("drops object keys whose value is null", () => {
		expect(omitNullAbsences({ a: 1, b: null, c: "x" })).toEqual({ a: 1, c: "x" });
	});

	it("recurses into nested objects", () => {
		expect(
			omitNullAbsences({
				outer: { keep: true, drop: null },
				also: null,
			}),
		).toEqual({ outer: { keep: true } });
	});

	it("recurses arrays but keeps null slots", () => {
		expect(omitNullAbsences([1, null, { a: null, b: 2 }])).toEqual([1, null, { b: 2 }]);
	});

	it("preserves undefined, primitives, and empty objects after omit", () => {
		expect(omitNullAbsences(undefined)).toBeUndefined();
		expect(omitNullAbsences(0)).toBe(0);
		expect(omitNullAbsences("")).toBe("");
		expect(omitNullAbsences(false)).toBe(false);
		expect(omitNullAbsences({ onlyNull: null })).toEqual({});
		expect(omitNullAbsences({ maybe: undefined })).toEqual({ maybe: undefined });
	});

	it("does not mutate the input object", () => {
		const input = { a: null, b: { c: null, d: 1 } };
		const out = omitNullAbsences(input) as Record<string, unknown>;
		expect(out).toEqual({ b: { d: 1 } });
		expect(input).toEqual({ a: null, b: { c: null, d: 1 } });
	});
});
