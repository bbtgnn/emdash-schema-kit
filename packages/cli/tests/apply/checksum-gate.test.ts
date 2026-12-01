import type { MigrationDocument } from "@bbtgnn/emdash-schema-kit-core";
import { checksumMigrationBody } from "@bbtgnn/emdash-schema-kit-core";
import { describe, expect, it } from "vitest";
import { checksumGate } from "../../src/apply/checksum-gate.js";
import type { MigrationRecord } from "../../src/plugin/plugin-client.js";

function migration(id: string, ops: MigrationDocument["ops"] = []): MigrationDocument {
	const body = {
		format: "emdash-schema-kit.migration" as const,
		formatVersion: 1 as const,
		id,
		fromSnapshot: "sha256:from",
		toSnapshot: "sha256:to",
		destructive: false,
		ops,
	};
	return { ...body, checksum: checksumMigrationBody(body) };
}

describe("checksumGate", () => {
	it("passes when ledger checksums match local files", () => {
		const doc = migration("20260101000000_a");
		const local = [doc];
		const ledger: MigrationRecord[] = [
			{
				id: doc.id,
				checksum: doc.checksum,
				status: "applied",
				appliedAt: "2026-01-01T00:00:00.000Z",
				environment: "local",
				lastError: null,
			},
		];
		expect(checksumGate(local, ledger)).toEqual({ ok: true });
	});

	it("fails when ledger checksum mismatches local migration", () => {
		const doc = migration("20260101000000_a");
		const local = [doc];
		const ledger: MigrationRecord[] = [
			{
				id: doc.id,
				checksum: "sha256:tampered",
				status: "baselined",
				appliedAt: "2026-01-01T00:00:00.000Z",
				environment: "local",
				lastError: null,
			},
		];
		const result = checksumGate(local, ledger);
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.errors.some((e) => e.includes("20260101000000_a"))).toBe(true);
			expect(result.errors.some((e) => /checksum/i.test(e))).toBe(true);
		}
	});

	it("fails when local file checksum field disagrees with recomputed body", () => {
		const good = migration("20260101000000_a");
		const local = [{ ...good, checksum: "sha256:wrong" }];
		const ledger: MigrationRecord[] = [
			{
				id: good.id,
				checksum: "sha256:wrong",
				status: "applied",
				appliedAt: "2026-01-01T00:00:00.000Z",
				environment: "local",
				lastError: null,
			},
		];
		const result = checksumGate(local, ledger);
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.errors.some((e) => /edited|recomputed|checksum/i.test(e))).toBe(true);
		}
	});

	it("fails when ledger references a missing local migration", () => {
		const result = checksumGate(
			[],
			[
				{
					id: "missing_id",
					checksum: "sha256:x",
					status: "applied",
					appliedAt: "2026-01-01T00:00:00.000Z",
					environment: "local",
					lastError: null,
				},
			],
		);
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.errors.some((e) => e.includes("missing_id"))).toBe(true);
		}
	});
});
