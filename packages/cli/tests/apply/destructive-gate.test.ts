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
import {
	decideDestructiveGate,
	type EvaluateP03Result,
	evaluateP03,
	type P03CheckResult,
	runDestructiveGate,
} from "../../src/apply/destructive-gate.js";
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

	it("fails impact when contentClient is missing (no SchemaKitClient fallback)", async () => {
		const result = await evaluateP03(
			baseCtx({
				deps: {
					countImpact: vi.fn(async () => ({ perLocale: { en: 0 }, total: 0 })),
				},
			}),
		);
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.failed).toEqual([
				expect.objectContaining({
					check: "impact",
					message: "content client required for live impact counts",
				}),
			]);
		}
	});

	it("passes content-only deps into countImpact", async () => {
		const countImpact = vi.fn(async () => ({ perLocale: { en: 0 }, total: 0 }));
		const contentClient = {
			listContent: vi.fn(async () => ({ items: [] })),
		};
		const result = await evaluateP03(baseCtx({ deps: { countImpact, contentClient } }));
		expect(result.ok).toBe(true);
		expect(countImpact).toHaveBeenCalledWith(
			expect.objectContaining({ op: "deleteField", fieldSlug: "legacy" }),
			["en"],
			{ content: contentClient },
		);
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

	it("passes deleteMenu when approval binds menu target (impact always 0)", async () => {
		const migration = destructiveMigration({
			approval: {
				confirmedAt: "2026-01-01T00:00:00.000Z",
				confirmedBy: "tester",
				impact: [
					{
						opIndex: 0,
						op: "deleteMenu",
						target: { menu: "primary" },
						maxNonEmptyValues: 0,
					},
				],
			},
			ops: [{ op: "deleteMenu", class: "destructive", menuName: "primary" }],
			expandsFrom: undefined,
		});
		const countImpact = vi.fn(async () => ({ perLocale: { en: 0 }, total: 0 }));
		const result = await evaluateP03(
			baseCtx({
				migration,
				deps: {
					countImpact,
					contentClient: { listContent: vi.fn(async () => ({ items: [] })) },
				},
			}),
		);
		expect(result.ok).toBe(true);
		expect(countImpact).not.toHaveBeenCalled();
	});

	it("passes structureOnly deleteMenu without contentClient", async () => {
		const migration = destructiveMigration({
			approval: {
				confirmedAt: "2026-01-01T00:00:00.000Z",
				confirmedBy: "tester",
				impact: [
					{
						opIndex: 0,
						op: "deleteMenu",
						target: { menu: "primary" },
						maxNonEmptyValues: 0,
					},
				],
			},
			ops: [{ op: "deleteMenu", class: "destructive", menuName: "primary" }],
			expandsFrom: undefined,
		});
		const result = await evaluateP03(
			baseCtx({
				migration,
				deps: {},
			}),
		);
		expect(result.ok).toBe(true);
	});

	it("fails when structureOnly deleteMenu binds maxNonEmptyValues !== 0", async () => {
		const migration = destructiveMigration({
			approval: {
				confirmedAt: "2026-01-01T00:00:00.000Z",
				confirmedBy: "tester",
				impact: [
					{
						opIndex: 0,
						op: "deleteMenu",
						target: { menu: "primary" },
						maxNonEmptyValues: 5,
					},
				],
			},
			ops: [{ op: "deleteMenu", class: "destructive", menuName: "primary" }],
			expandsFrom: undefined,
		});
		const result = await evaluateP03(baseCtx({ migration, deps: {} }));
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.failed).toEqual(
				expect.arrayContaining([
					expect.objectContaining({
						message: expect.stringMatching(/structureOnly.*maxNonEmptyValues must be 0/),
					}),
				]),
			);
		}
	});

	it("fails approval when deleteMenu impact target does not bind", async () => {
		const migration = destructiveMigration({
			approval: {
				confirmedAt: "2026-01-01T00:00:00.000Z",
				confirmedBy: "tester",
				impact: [
					{
						opIndex: 0,
						op: "deleteMenu",
						target: { menu: "footer" },
						maxNonEmptyValues: 0,
					},
				],
			},
			ops: [{ op: "deleteMenu", class: "destructive", menuName: "primary" }],
			expandsFrom: undefined,
		});
		const result = await evaluateP03(baseCtx({ migration }));
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.failed).toEqual([
				expect.objectContaining({
					check: "approval",
					message: expect.stringMatching(/deleteMenu primary/),
				}),
			]);
		}
	});

	it("fails deleteMenu without approval (approval-required path)", async () => {
		const migration = destructiveMigration({
			approval: undefined,
			ops: [{ op: "deleteMenu", class: "destructive", menuName: "primary" }],
			expandsFrom: undefined,
		});
		const decision = await runDestructiveGate(
			baseCtx({
				migration,
				deps: {},
			}),
		);
		expect(decision.proceed).toBe(false);
		if (!decision.proceed) {
			expect(decision.refuse.code).toBe("approval-required");
		}
	});
});

function allPassChecks(): P03CheckResult[] {
	return [
		{ check: "approval", status: "pass", message: "ok" },
		{ check: "impact", status: "pass", message: "ok" },
		{ check: "expand", status: "n/a", message: "n/a" },
		{ check: "definitions", status: "pass", message: "ok" },
		{ check: "staging", status: "n/a", message: "n/a" },
		{ check: "backup-ref", status: "pass", message: "ok" },
	];
}

describe("decideDestructiveGate", () => {
	const migrationId = "20260201000000_contract";

	it("proceeds with p03-auto when evaluation ok and backup-ref present", () => {
		const gate: EvaluateP03Result = { ok: true, checks: allPassChecks() };
		const decision = decideDestructiveGate(migrationId, gate, {
			backupRef: "backup-abc",
			isProduction: false,
		});
		expect(decision).toEqual({
			proceed: true,
			approvedBy: "p03-auto",
			backupRef: "backup-abc",
		});
	});

	it("refuses approval-required when checks fail without approved-by", () => {
		const failed = [{ check: "impact" as const, message: "total=12 > max=0" }];
		const checks = allPassChecks().map((c) =>
			c.check === "impact" ? { ...c, status: "fail" as const, message: "total=12 > max=0" } : c,
		);
		const gate: EvaluateP03Result = { ok: false, failed, checks };
		const decision = decideDestructiveGate(migrationId, gate, {
			backupRef: "backup-abc",
			isProduction: false,
		});
		expect(decision.proceed).toBe(false);
		if (!decision.proceed) {
			expect(decision.refuse.code).toBe("approval-required");
			expect(decision.refuse.code === "approval-required" && decision.refuse.failedChecks).toEqual(
				failed,
			);
		}
	});

	it("proceeds with approved-by override when auto checks fail", () => {
		const failed = [{ check: "approval" as const, message: "missing approval" }];
		const checks = allPassChecks().map((c) =>
			c.check === "approval" ? { ...c, status: "fail" as const, message: "missing approval" } : c,
		);
		const gate: EvaluateP03Result = { ok: false, failed, checks };
		const decision = decideDestructiveGate(migrationId, gate, {
			approvedBy: "alice@123",
			backupRef: "backup-abc",
			isProduction: false,
		});
		expect(decision).toEqual({
			proceed: true,
			approvedBy: "alice@123",
			backupRef: "backup-abc",
		});
	});

	it("hard-refuses production staging even with approved-by", () => {
		const failed = [
			{ check: "staging" as const, message: "Migration not found on staging ledger" },
		];
		const checks = allPassChecks().map((c) =>
			c.check === "staging"
				? {
						...c,
						status: "fail" as const,
						message: "Migration not found on staging ledger",
					}
				: c,
		);
		const gate: EvaluateP03Result = { ok: false, failed, checks };
		const decision = decideDestructiveGate(migrationId, gate, {
			approvedBy: "alice@123",
			backupRef: "backup-abc",
			isProduction: true,
		});
		expect(decision.proceed).toBe(false);
		if (!decision.proceed) {
			expect(decision.refuse).toMatchObject({
				code: "staging",
				message: expect.stringMatching(/staging hard gate/i),
			});
		}
	});

	it("refuses usage when approved-by lacks backup-ref", () => {
		const failed = [
			{ check: "approval" as const, message: "missing approval" },
			{ check: "backup-ref" as const, message: "backup-ref required" },
		];
		const checks = allPassChecks().map((c) => {
			if (c.check === "approval") {
				return { ...c, status: "fail" as const, message: "missing approval" };
			}
			if (c.check === "backup-ref") {
				return { ...c, status: "fail" as const, message: "backup-ref required" };
			}
			return c;
		});
		const gate: EvaluateP03Result = { ok: false, failed, checks };
		const decision = decideDestructiveGate(migrationId, gate, {
			approvedBy: "alice@123",
			backupRef: "",
			isProduction: false,
		});
		expect(decision.proceed).toBe(false);
		if (!decision.proceed) {
			expect(decision.refuse.code).toBe("usage");
		}
	});
});

describe("runDestructiveGate", () => {
	it("composes evaluate + decide into p03-auto proceed", async () => {
		const decision = await runDestructiveGate(baseCtx());
		expect(decision).toEqual({
			proceed: true,
			approvedBy: "p03-auto",
			backupRef: "backup-123",
		});
	});

	it("composes evaluate + decide into staging refuse under approved-by", async () => {
		const decision = await runDestructiveGate(
			baseCtx({
				stagingLedger: null,
				approvedBy: "alice@123",
			}),
		);
		expect(decision.proceed).toBe(false);
		if (!decision.proceed) {
			expect(decision.refuse.code).toBe("staging");
		}
	});
});
