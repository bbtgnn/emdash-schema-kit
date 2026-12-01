import {
	buildSnapshot,
	checksumMigrationBody,
	defineCollection,
	defineField,
	defineSchema,
	type MigrationDocument,
	normalizeSchema,
} from "@bbtgnn/emdash-schema-kit-core";
import { describe, expect, it, vi } from "vitest";
import { evaluateP03 } from "../../src/apply/destructive-gate.js";
import type { MigrationRecord } from "../../src/plugin/plugin-client.js";

function tipWithoutLegacy() {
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

function tipWithLegacy() {
	return buildSnapshot(
		normalizeSchema(
			defineSchema({
				collections: [
					defineCollection({
						slug: "posts",
						label: "Posts",
						fields: [
							defineField({ slug: "title", label: "Title", type: "string" }),
							defineField({ slug: "legacy", label: "Legacy", type: "string" }),
						],
					}),
				],
			}),
		),
	);
}

function destructiveMigration(
	overrides: Partial<MigrationDocument> & { id?: string } = {},
): MigrationDocument {
	const body = {
		format: "emdash-schema-kit.migration" as const,
		formatVersion: 1 as const,
		id: overrides.id ?? "20260201000000_contract",
		fromSnapshot: "sha256:from",
		toSnapshot: "sha256:to",
		destructive: true,
		approval: {
			confirmedAt: "2026-01-01T00:00:00.000Z",
			confirmedBy: "tester",
			impact: [
				{
					opIndex: 0,
					op: "deleteField" as const,
					target: { collection: "posts", field: "legacy" },
					maxNonEmptyValues: 0,
				},
			],
		},
		ops: [
			{
				op: "deleteField" as const,
				class: "destructive" as const,
				collectionSlug: "posts",
				fieldSlug: "legacy",
			},
		],
		expandsFrom: ["20260101000000_expand"],
		...overrides,
	};
	const { checksum: _ignored, ...withoutChecksum } = body as MigrationDocument;
	return {
		...withoutChecksum,
		checksum: checksumMigrationBody(withoutChecksum),
	};
}

function ledgerRow(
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

function passingDeps() {
	return {
		countImpact: vi.fn(async () => ({ perLocale: { en: 0 }, total: 0 })),
		contentClient: {
			listContent: vi.fn(async () => ({ items: [] })),
		},
	};
}

function baseCtx(overrides: Partial<Parameters<typeof evaluateP03>[0]> = {}) {
	const migration = overrides.migration ?? destructiveMigration();
	return {
		migration,
		localMigrations: [
			{
				format: "emdash-schema-kit.migration" as const,
				formatVersion: 1 as const,
				id: "20260101000000_expand",
				fromSnapshot: "sha256:a",
				toSnapshot: "sha256:b",
				destructive: false,
				ops: [],
				deferredContract: [
					{
						kind: "field" as const,
						target: { collection: "posts", slug: "legacy" },
						message: "After backfill from legacy to title, delete field legacy.",
					},
				],
				checksum: "sha256:expand",
			},
			migration,
		],
		tipSnapshot: tipWithoutLegacy(),
		locales: ["en"],
		backupRef: "backup-123",
		isProduction: true,
		targetLedger: [
			ledgerRow({
				id: "20260101000000_expand",
				checksum: "sha256:expand",
				status: "applied",
				environment: "production",
			}),
		],
		stagingLedger: [
			ledgerRow({
				id: migration.id,
				checksum: migration.checksum,
				status: "applied",
			}),
		],
		deps: passingDeps(),
		...overrides,
	};
}

describe("evaluateP03", () => {
	it("passes when all six checks succeed", async () => {
		const result = await evaluateP03(baseCtx());
		expect(result.ok).toBe(true);
		if (result.ok) {
			expect(result.checks.every((c) => c.status === "pass" || c.status === "n/a")).toBe(true);
			expect(result.checks.filter((c) => c.status === "fail")).toHaveLength(0);
		}
	});

	it("fails approval alone", async () => {
		const migration = destructiveMigration({
			approval: {
				confirmedAt: "2026-01-01T00:00:00.000Z",
				confirmedBy: "tester",
				// Impact row present for counting, but does not cover deleteField posts.legacy.
				impact: [
					{
						opIndex: 0,
						op: "deleteField",
						target: { collection: "posts", field: "unrelated" },
						maxNonEmptyValues: 0,
					},
				],
			},
		});
		const result = await evaluateP03(baseCtx({ migration }));
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.failed).toEqual([expect.objectContaining({ check: "approval" })]);
		}
	});

	it("fails impact alone", async () => {
		const deps = passingDeps();
		deps.countImpact = vi.fn(async () => ({ perLocale: { en: 5 }, total: 5 }));
		const result = await evaluateP03(baseCtx({ deps }));
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.failed).toEqual([
				expect.objectContaining({ check: "impact", message: expect.stringMatching(/total=5/) }),
			]);
		}
	});

	it("fails expand alone", async () => {
		const result = await evaluateP03(
			baseCtx({
				targetLedger: [],
			}),
		);
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.failed).toEqual([expect.objectContaining({ check: "expand" })]);
		}
	});

	it("fails definitions alone", async () => {
		const result = await evaluateP03(
			baseCtx({
				tipSnapshot: tipWithLegacy(),
			}),
		);
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.failed).toEqual([expect.objectContaining({ check: "definitions" })]);
		}
	});

	it("fails staging alone on production", async () => {
		const result = await evaluateP03(
			baseCtx({
				stagingLedger: [],
			}),
		);
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.failed).toEqual([expect.objectContaining({ check: "staging" })]);
		}
	});

	it("fails backup-ref alone", async () => {
		const result = await evaluateP03(
			baseCtx({
				backupRef: "",
			}),
		);
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.failed).toEqual([expect.objectContaining({ check: "backup-ref" })]);
		}
	});

	it("marks staging n/a for non-production", async () => {
		const result = await evaluateP03(
			baseCtx({
				isProduction: false,
				stagingLedger: null,
			}),
		);
		expect(result.ok).toBe(true);
		if (result.ok) {
			expect(result.checks.find((c) => c.check === "staging")?.status).toBe("n/a");
		}
	});
});
