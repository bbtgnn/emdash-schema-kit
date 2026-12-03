import { describe, expect, it } from "vitest";
import { validateDestructiveConfirmation } from "../../src/generate/confirm-destructive.js";

describe("validateDestructiveConfirmation", () => {
	it("requires --yes-destructive for deleteMenu", () => {
		const result = validateDestructiveConfirmation(
			[{ op: "deleteMenu", class: "destructive", menuName: "primary" }],
			{ yesDestructive: false },
		);
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.error).toMatch(/--yes-destructive/);
		}
	});

	it("accepts deleteMenu with maxNonEmptyValues 0", () => {
		const result = validateDestructiveConfirmation(
			[{ op: "deleteMenu", class: "destructive", menuName: "primary" }],
			{
				yesDestructive: true,
				approvedImpact: [{ menu: "primary", maxNonEmptyValues: 0 }],
				confirmedBy: "tester",
				confirmedAt: "2026-01-01T00:00:00.000Z",
			},
		);
		expect(result.ok).toBe(true);
		if (result.ok) {
			expect(result.approval?.impact[0]).toMatchObject({
				op: "deleteMenu",
				target: { menu: "primary" },
				maxNonEmptyValues: 0,
			});
		}
	});

	it("rejects deleteMenu when maxNonEmptyValues is not 0", () => {
		const result = validateDestructiveConfirmation(
			[{ op: "deleteMenu", class: "destructive", menuName: "primary" }],
			{
				yesDestructive: true,
				approvedImpact: [{ menu: "primary", maxNonEmptyValues: 3 }],
			},
		);
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.error).toMatch(/structureOnly.*maxNonEmptyValues must be 0/);
		}
	});
});
