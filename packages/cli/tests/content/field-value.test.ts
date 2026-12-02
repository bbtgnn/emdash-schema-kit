import { describe, expect, it } from "vitest";
import { isNonEmptyFieldValue } from "../../src/content/field-value.js";

describe("isNonEmptyFieldValue", () => {
	it("treats null/undefined/empty-string as empty", () => {
		expect(isNonEmptyFieldValue(null)).toBe(false);
		expect(isNonEmptyFieldValue(undefined)).toBe(false);
		expect(isNonEmptyFieldValue("")).toBe(false);
	});

	it("counts numbers, booleans, non-empty arrays/objects/strings", () => {
		expect(isNonEmptyFieldValue(0)).toBe(true);
		expect(isNonEmptyFieldValue(false)).toBe(true);
		expect(isNonEmptyFieldValue("x")).toBe(true);
		expect(isNonEmptyFieldValue([1])).toBe(true);
		expect(isNonEmptyFieldValue([])).toBe(false);
		expect(isNonEmptyFieldValue({ a: 1 })).toBe(true);
		expect(isNonEmptyFieldValue({})).toBe(false);
	});
});
