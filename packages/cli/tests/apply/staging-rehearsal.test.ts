import { describe, expect, it } from "vitest";
import {
	assertStagingApplied,
	isProductionEnvironment,
} from "../../src/apply/staging-rehearsal.js";
import type { MigrationRecord } from "../../src/plugin/plugin-client.js";

function row(
	partial: Partial<MigrationRecord> & Pick<MigrationRecord, "id" | "checksum">,
): MigrationRecord {
	return {
		status: "applied",
		appliedAt: "2026-01-01T00:00:00.000Z",
		environment: "staging",
		lastError: null,
		...partial,
	};
}

describe("assertStagingApplied", () => {
	it("passes when id+checksum applied on staging", () => {
		const result = assertStagingApplied("m1", "sha256:abc", [
			row({ id: "m1", checksum: "sha256:abc", status: "applied" }),
		]);
		expect(result).toEqual({ ok: true, status: "applied" });
	});

	it("passes for baselined", () => {
		const result = assertStagingApplied("m1", "sha256:abc", [
			row({ id: "m1", checksum: "sha256:abc", status: "baselined" }),
		]);
		expect(result).toEqual({ ok: true, status: "baselined" });
	});

	it("fails when ledger missing", () => {
		const result = assertStagingApplied("m1", "sha256:abc", null);
		expect(result.ok).toBe(false);
	});

	it("fails on checksum mismatch", () => {
		const result = assertStagingApplied("m1", "sha256:abc", [
			row({ id: "m1", checksum: "sha256:other" }),
		]);
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.reason).toMatch(/checksum mismatch/);
		}
	});

	it("fails when migration absent", () => {
		const result = assertStagingApplied("m1", "sha256:abc", []);
		expect(result.ok).toBe(false);
	});
});

describe("isProductionEnvironment", () => {
	it("is exact and case-sensitive", () => {
		expect(isProductionEnvironment("production")).toBe(true);
		expect(isProductionEnvironment("Production")).toBe(false);
		expect(isProductionEnvironment("staging")).toBe(false);
	});
});
