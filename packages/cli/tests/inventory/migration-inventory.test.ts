import {
	buildSnapshot,
	checksumMigrationBody,
	defineCollection,
	defineField,
	defineSchema,
	type MigrationDocument,
	normalizeSchema,
} from "@bbtgnn/emdash-schema-kit-core";
import { describe, expect, it } from "vitest";
import { checksumGate, createMigrationInventory } from "../../src/inventory/migration-inventory.js";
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

function postsSnapshot() {
	return buildSnapshot(
		normalizeSchema(
			defineSchema({
				collections: [
					defineCollection({
						slug: "posts",
						label: "Posts",
						fields: [defineField({ slug: "title", label: "Title", type: "string" })],
					}),
				],
			}),
		),
	);
}

describe("createMigrationInventory", () => {
	it("exposes checksum ok, pending locals, and drift assessment", () => {
		const applied = migration("20260101000000_a");
		const pending = migration("20260102000000_b");
		const ledger: MigrationRecord[] = [
			{
				id: applied.id,
				checksum: applied.checksum,
				status: "applied",
				appliedAt: "2026-01-01T00:00:00.000Z",
				environment: "local",
				lastError: null,
			},
		];

		const inventory = createMigrationInventory([applied, pending], ledger);
		expect(inventory.checksum).toEqual({ ok: true });
		expect(inventory.pending.map((m) => m.id)).toEqual([pending.id]);

		const snapshot = postsSnapshot();
		const liveMatch = {
			collections: snapshot.collections,
			blockTypes: snapshot.blockTypes,
			relations: [],
			menus: [],
		};
		expect(inventory.assessDrift(liveMatch, snapshot)).toEqual({ ok: true });

		const liveDrift = normalizeSchema(
			defineSchema({
				collections: [
					defineCollection({
						slug: "posts",
						label: "Posts",
						fields: [
							defineField({ slug: "title", label: "Title", type: "string", required: true }),
						],
					}),
				],
			}),
		);
		const drift = inventory.assessDrift(liveDrift, snapshot);
		expect(drift.ok).toBe(false);
		if (!drift.ok) {
			expect(drift.lines.some((l) => /posts\.title|required/i.test(l))).toBe(true);
		}
	});

	it("treats baselined as terminal for pending", () => {
		const baselined = migration("20260101000000_a");
		const next = migration("20260102000000_b");
		const inventory = createMigrationInventory(
			[baselined, next],
			[
				{
					id: baselined.id,
					checksum: baselined.checksum,
					status: "baselined",
					appliedAt: "2026-01-01T00:00:00.000Z",
					environment: "local",
					lastError: null,
				},
			],
		);
		expect(inventory.pending.map((m) => m.id)).toEqual([next.id]);
	});
});

describe("checksumGate (via inventory)", () => {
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
