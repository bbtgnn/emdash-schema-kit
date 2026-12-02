import {
	buildSnapshot,
	checksumMigrationBody,
	defineCollection,
	defineField,
	defineSchema,
	type MigrationDocument,
	type MigrationOp,
	normalizeSchema,
	type SnapshotDocument,
} from "@bbtgnn/emdash-schema-kit-core";
import { describe, expect, it, vi } from "vitest";
import { createApplySession } from "../../src/apply/apply-engine.js";
import type {
	ApplyEngineOptions,
	ApplyResult,
	ApplySessionHooks,
	ApplySessionPorts,
} from "../../src/apply/types.js";
import { BACKFILL_LEDGER_STEP_BASE } from "../../src/apply/types.js";
import type { MigrationRecord, PluginClient, StepRecord } from "../../src/plugin/plugin-client.js";

function postsSnapshot(): SnapshotDocument {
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

function migrationDoc(
	id: string,
	ops: MigrationOp[],
	fromSnapshot: string,
	toSnapshot: string,
): MigrationDocument {
	const body = {
		format: "emdash-schema-kit.migration" as const,
		formatVersion: 1 as const,
		id,
		fromSnapshot,
		toSnapshot,
		destructive: false,
		ops,
	};
	return { ...body, checksum: checksumMigrationBody(body) };
}

function createCollectionOp(): MigrationOp {
	return {
		op: "createCollection",
		class: "safe",
		collection: {
			slug: "posts",
			label: "Posts",
			labelSingular: null,
			description: null,
			icon: null,
			supports: [],
			routable: true,
			urlPattern: null,
			hidden: false,
			group: null,
			sortOrder: null,
			titleField: null,
			dateField: null,
			commentsEnabled: null,
			editLocking: true,
			admin: null,
			fields: [],
		},
	};
}

function deleteFieldOp(fieldSlug = "title"): MigrationOp {
	return {
		op: "deleteField",
		class: "destructive",
		collectionSlug: "posts",
		fieldSlug,
	};
}

/** Tip snapshot where deleted field `legacy` is already absent (P-03 definitions). */
function tipWithoutLegacy(): SnapshotDocument {
	return postsSnapshot();
}

/** Destructive deleteField migration with approval covering the op (real evaluateP03). */
function approvedDestructiveLegacyMigration(): MigrationDocument {
	const ops: MigrationOp[] = [deleteFieldOp("legacy")];
	const body = {
		format: "emdash-schema-kit.migration" as const,
		formatVersion: 1 as const,
		id: "20260201000000_delete_legacy",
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
		ops,
	};
	return { ...body, checksum: checksumMigrationBody(body) };
}

/** SchemaKitClient stub whose listContent returns empty pages (impact = 0). */
function emptyContentClient() {
	return {
		GET: async () => ({
			data: { data: { items: [] } },
			error: undefined,
			response: { status: 200 },
		}),
	} as never;
}

function needsDataMigrationOp(): MigrationOp {
	return {
		op: "updateField",
		class: "needs-data-migration",
		collectionSlug: "posts",
		fieldSlug: "title",
		patch: { required: true },
	};
}

function createFieldOp(): MigrationOp {
	return {
		op: "createField",
		class: "safe",
		collectionSlug: "posts",
		field: {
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
		},
	};
}

type MockState = {
	migrations: MigrationRecord[];
	steps: StepRecord[];
	heldBy: string | null;
	fenceToken: number;
};

function createMockPlugin(state: MockState): PluginClient {
	return {
		lockAcquire: async ({ holderId }) => {
			if (state.heldBy && state.heldBy !== holderId) {
				return {
					ok: true,
					acquired: false,
					lock: {
						holderId: state.heldBy,
						fenceToken: state.fenceToken,
						expiresAt: "2099-01-01T00:00:00.000Z",
						acquiredAt: "2026-01-01T00:00:00.000Z",
					},
				};
			}
			state.heldBy = holderId;
			state.fenceToken += 1;
			return {
				ok: true,
				acquired: true,
				fenceToken: state.fenceToken,
				lock: {
					holderId,
					fenceToken: state.fenceToken,
					expiresAt: "2099-01-01T00:00:00.000Z",
					acquiredAt: "2026-01-01T00:00:00.000Z",
				},
			};
		},
		lockRenew: async ({ holderId, fenceToken }) => {
			if (state.heldBy !== holderId || state.fenceToken !== fenceToken) {
				return { ok: false, error: { code: "STALE_FENCE", message: "stale" } };
			}
			return {
				ok: true,
				renewed: true,
				lock: {
					holderId,
					fenceToken,
					expiresAt: "2099-01-01T00:00:00.000Z",
					acquiredAt: "2026-01-01T00:00:00.000Z",
				},
			};
		},
		lockRelease: async ({ holderId, fenceToken }) => {
			if (state.heldBy === holderId && state.fenceToken === fenceToken) {
				state.heldBy = null;
				return { ok: true, released: true, lock: null };
			}
			return { ok: true, released: false, lock: null };
		},
		lockStatus: async () => ({
			ok: true,
			held: state.heldBy !== null,
			lock: null,
			heldByCaller: false,
		}),
		ledgerGet: async ({ environment } = {}) => ({
			ok: true,
			migrations: environment
				? state.migrations.filter((m) => m.environment === environment)
				: state.migrations,
			steps: state.steps,
		}),
		ledgerRecordMigration: async (input) => {
			const migration: MigrationRecord = {
				id: input.id,
				checksum: input.checksum,
				status: input.status,
				appliedAt: input.appliedAt ?? "2026-01-01T00:00:00.000Z",
				environment: input.environment,
				lastError: input.lastError ?? null,
				...(input.approvedBy !== undefined ? { approvedBy: input.approvedBy } : {}),
				...(input.backupRef !== undefined ? { backupRef: input.backupRef } : {}),
			};
			const idx = state.migrations.findIndex((m) => m.id === input.id);
			if (idx >= 0) state.migrations[idx] = migration;
			else state.migrations.push(migration);
			return { ok: true, migration };
		},
		ledgerRecordStep: async (input) => {
			const step: StepRecord = {
				migrationId: input.migrationId,
				stepIndex: input.stepIndex,
				status: input.status,
				attemptCount: 1,
				lastError: input.lastError ?? null,
				updatedAt: "2026-01-01T00:00:00.000Z",
			};
			const idx = state.steps.findIndex(
				(s) => s.migrationId === input.migrationId && s.stepIndex === input.stepIndex,
			);
			if (idx >= 0) state.steps[idx] = step;
			else state.steps.push(step);
			return { ok: true, step };
		},
		drift: async () => ({ ok: true, equal: true }),
	};
}

function emptyLiveFromSnapshot(snapshot: SnapshotDocument) {
	return {
		collections: snapshot.collections,
		blockTypes: snapshot.blockTypes,
		relations: [] as never[],
	};
}


type TestApplyBag = ApplySessionPorts & ApplySessionHooks;

function applySession(
	migrations: MigrationDocument[],
	snapshot: SnapshotDocument,
	options: ApplyEngineOptions,
	bag: TestApplyBag,
): Promise<ApplyResult> {
	const {
		plugin,
		client,
		applyOp,
		fetchLiveNormalized,
		stagingLedger,
		evaluateP03,
		backfillRunner,
		assertDataPrecondition,
		createBackfillContentClient,
		loadCustomModule,
		now,
		randomUUID,
		sleep,
	} = bag;
	const ports: ApplySessionPorts = {
		plugin,
		client,
		applyOp,
		fetchLiveNormalized,
		...(stagingLedger !== undefined ? { stagingLedger } : {}),
	};
	const hooks: ApplySessionHooks = {
		...(evaluateP03 !== undefined ? { evaluateP03 } : {}),
		...(backfillRunner !== undefined ? { backfillRunner } : {}),
		...(assertDataPrecondition !== undefined ? { assertDataPrecondition } : {}),
		...(createBackfillContentClient !== undefined ? { createBackfillContentClient } : {}),
		...(loadCustomModule !== undefined ? { loadCustomModule } : {}),
		...(now !== undefined ? { now } : {}),
		...(randomUUID !== undefined ? { randomUUID } : {}),
		...(sleep !== undefined ? { sleep } : {}),
	};
	return createApplySession({
		options,
		ports,
		...(Object.keys(hooks).length > 0 ? { hooks } : {}),
	}).apply(migrations, snapshot);
}

describe("ApplySession.apply", () => {
	it("applies pending migrations on a fresh ledger", async () => {
		const snapshot = postsSnapshot();
		const emptyChecksum = "sha256:empty";
		const mig = migrationDoc(
			"20260101120000_add_posts",
			[createCollectionOp(), createFieldOp()],
			emptyChecksum,
			snapshot.checksum,
		);
		const state: MockState = { migrations: [], steps: [], heldBy: null, fenceToken: 0 };
		const applyOp = vi.fn(async () => ({ alreadyHeld: false as const, wrote: true as const }));
		const bag: TestApplyBag = {
			plugin: createMockPlugin(state),
			client: {} as never,
			applyOp,
			fetchLiveNormalized: async () => ({ collections: [], blockTypes: [], relations: [] }),
			randomUUID: () => "holder-1",
		};
		// After apply, drift check uses live === snapshot
		bag.fetchLiveNormalized = vi
			.fn()
			.mockResolvedValueOnce({ collections: [], blockTypes: [], relations: [] }) // baseline probe
			.mockResolvedValueOnce(emptyLiveFromSnapshot(snapshot)); // drift

		const result = await applySession(
			[mig],
			snapshot,
			{ environment: "local", locales: ["en"] },
			bag,
		);

		expect(result.ok).toBe(true);
		if (result.ok) {
			expect(result.status).toBe("applied");
			expect(result.appliedMigrationIds).toEqual([mig.id]);
		}
		expect(applyOp).toHaveBeenCalledTimes(2);
		expect(state.migrations).toEqual([
			expect.objectContaining({ id: mig.id, status: "applied", checksum: mig.checksum }),
		]);
		expect(state.steps).toHaveLength(2);
		expect(state.heldBy).toBeNull();
	});

	it("baselines when ledger empty and live equals snapshot", async () => {
		const snapshot = postsSnapshot();
		const mig = migrationDoc(
			"20260101120000_add_posts",
			[createCollectionOp()],
			"sha256:empty",
			snapshot.checksum,
		);
		const state: MockState = { migrations: [], steps: [], heldBy: null, fenceToken: 0 };
		const applyOp = vi.fn();
		const bag: TestApplyBag = {
			plugin: createMockPlugin(state),
			client: {} as never,
			applyOp,
			fetchLiveNormalized: async () => emptyLiveFromSnapshot(snapshot),
			randomUUID: () => "holder-b",
		};

		const result = await applySession(
			[mig],
			snapshot,
			{ environment: "local", locales: ["en"] },
			bag,
		);

		expect(result.ok).toBe(true);
		if (result.ok) {
			expect(result.status).toBe("baselined");
			expect(result.baselinedMigrationIds).toEqual([mig.id]);
		}
		expect(applyOp).not.toHaveBeenCalled();
		expect(state.migrations[0]).toMatchObject({ status: "baselined", id: mig.id });
	});

	it("resumes mid-migration without re-applying done steps", async () => {
		const snapshot = postsSnapshot();
		const mig = migrationDoc(
			"20260101120000_add_posts",
			[createCollectionOp(), createFieldOp()],
			"sha256:empty",
			snapshot.checksum,
		);
		const state: MockState = {
			migrations: [],
			steps: [
				{
					migrationId: mig.id,
					stepIndex: 0,
					status: "applied",
					attemptCount: 1,
					lastError: null,
					updatedAt: "2026-01-01T00:00:00.000Z",
				},
			],
			heldBy: null,
			fenceToken: 0,
		};
		const applyOp = vi.fn(async () => ({ alreadyHeld: false as const, wrote: true as const }));
		const bag: TestApplyBag = {
			plugin: createMockPlugin(state),
			client: {} as never,
			applyOp,
			fetchLiveNormalized: vi
				.fn()
				.mockResolvedValueOnce({ collections: [], blockTypes: [], relations: [] })
				.mockResolvedValueOnce(emptyLiveFromSnapshot(snapshot)),
			randomUUID: () => "holder-r",
		};

		const result = await applySession(
			[mig],
			snapshot,
			{ environment: "local", locales: ["en"] },
			bag,
		);

		expect(result.ok).toBe(true);
		expect(applyOp).toHaveBeenCalledTimes(1);
		expect(applyOp.mock.calls[0]?.[0]).toMatchObject({ op: "createField" });
		expect(state.steps).toHaveLength(2);
	});

	it("exits locked when acquire fails", async () => {
		const snapshot = postsSnapshot();
		const state: MockState = {
			migrations: [],
			steps: [],
			heldBy: "other",
			fenceToken: 9,
		};
		const result = await applySession(
			[],
			snapshot,
			{ environment: "local", locales: ["en"], holderId: "me" },
			{
				plugin: createMockPlugin(state),
				client: {} as never,
				applyOp: async () => ({ alreadyHeld: false, wrote: true }),
				fetchLiveNormalized: async () => emptyLiveFromSnapshot(snapshot),
			},
		);
		expect(result).toMatchObject({ ok: false, code: "locked", exitCode: 2 });
	});

	it("auto-applies destructive when evaluateP03 passes (approvedBy p03-auto)", async () => {
		const snapshot = postsSnapshot();
		const mig = migrationDoc(
			"20260101120000_delete_title",
			[deleteFieldOp()],
			"sha256:empty",
			snapshot.checksum,
		);
		(mig as { destructive: boolean }).destructive = true;
		const state: MockState = { migrations: [], steps: [], heldBy: null, fenceToken: 0 };
		const applyOp = vi.fn(async () => ({ alreadyHeld: false as const, wrote: true as const }));
		const evaluateP03 = vi.fn(async () => ({
			ok: true as const,
			checks: [
				{ check: "approval" as const, status: "pass" as const, message: "ok" },
				{ check: "impact" as const, status: "pass" as const, message: "ok" },
				{ check: "expand" as const, status: "n/a" as const, message: "n/a" },
				{ check: "definitions" as const, status: "pass" as const, message: "ok" },
				{ check: "staging" as const, status: "n/a" as const, message: "n/a" },
				{ check: "backup-ref" as const, status: "pass" as const, message: "ok" },
			],
		}));
		const bag: TestApplyBag = {
			plugin: createMockPlugin(state),
			client: {} as never,
			applyOp,
			evaluateP03,
			fetchLiveNormalized: vi
				.fn()
				.mockResolvedValueOnce({ collections: [], blockTypes: [], relations: [] })
				.mockResolvedValueOnce(emptyLiveFromSnapshot(snapshot)),
			randomUUID: () => "holder-auto",
		};

		const result = await applySession(
			[mig],
			snapshot,
			{ environment: "local", locales: ["en"], backupRef: "backup-abc" },
			bag,
		);

		expect(result.ok).toBe(true);
		expect(applyOp).toHaveBeenCalledTimes(1);
		expect(evaluateP03).toHaveBeenCalled();
		expect(state.migrations[0]).toMatchObject({
			id: mig.id,
			status: "applied",
			approvedBy: "p03-auto",
			backupRef: "backup-abc",
		});
		expect(state.heldBy).toBeNull();
	});

	it("returns approval-required (exit 3) when P-03 fails without --approved-by", async () => {
		const snapshot = postsSnapshot();
		const mig = migrationDoc(
			"20260101120000_delete_title",
			[deleteFieldOp()],
			"sha256:empty",
			snapshot.checksum,
		);
		(mig as { destructive: boolean }).destructive = true;
		const state: MockState = { migrations: [], steps: [], heldBy: null, fenceToken: 0 };
		const applyOp = vi.fn();
		const failed = [{ check: "impact" as const, message: "total=12 > max=0" }];
		const checks = [
			{ check: "approval" as const, status: "pass" as const, message: "ok" },
			{ check: "impact" as const, status: "fail" as const, message: "total=12 > max=0" },
			{ check: "expand" as const, status: "n/a" as const, message: "n/a" },
			{ check: "definitions" as const, status: "pass" as const, message: "ok" },
			{ check: "staging" as const, status: "n/a" as const, message: "n/a" },
			{ check: "backup-ref" as const, status: "pass" as const, message: "ok" },
		];
		const bag: TestApplyBag = {
			plugin: createMockPlugin(state),
			client: {} as never,
			applyOp,
			evaluateP03: async () => ({ ok: false, failed, checks }),
			fetchLiveNormalized: async () => ({ collections: [], blockTypes: [], relations: [] }),
			randomUUID: () => "holder-ar",
		};

		const result = await applySession(
			[mig],
			snapshot,
			{ environment: "local", locales: ["en"], backupRef: "backup-abc" },
			bag,
		);

		expect(result).toMatchObject({
			ok: false,
			code: "approval-required",
			exitCode: 3,
			failedChecks: failed,
		});
		expect(result.ok === false && result.messages[0]).toMatch(/approval-required: migration/);
		expect(applyOp).not.toHaveBeenCalled();
		expect(state.migrations).toHaveLength(0);
		expect(state.heldBy).toBeNull();
	});

	it("applies with --approved-by override and records flag value", async () => {
		const snapshot = postsSnapshot();
		const mig = migrationDoc(
			"20260101120000_delete_title",
			[deleteFieldOp()],
			"sha256:empty",
			snapshot.checksum,
		);
		(mig as { destructive: boolean }).destructive = true;
		const state: MockState = { migrations: [], steps: [], heldBy: null, fenceToken: 0 };
		const applyOp = vi.fn(async () => ({ alreadyHeld: false as const, wrote: true as const }));
		const failed = [{ check: "approval" as const, message: "missing approval" }];
		const checks = [
			{ check: "approval" as const, status: "fail" as const, message: "missing approval" },
			{ check: "impact" as const, status: "fail" as const, message: "no approval" },
			{ check: "expand" as const, status: "n/a" as const, message: "n/a" },
			{ check: "definitions" as const, status: "pass" as const, message: "ok" },
			{ check: "staging" as const, status: "n/a" as const, message: "n/a" },
			{ check: "backup-ref" as const, status: "pass" as const, message: "ok" },
		];
		const bag: TestApplyBag = {
			plugin: createMockPlugin(state),
			client: {} as never,
			applyOp,
			evaluateP03: async () => ({ ok: false, failed, checks }),
			fetchLiveNormalized: vi
				.fn()
				.mockResolvedValueOnce({ collections: [], blockTypes: [], relations: [] })
				.mockResolvedValueOnce(emptyLiveFromSnapshot(snapshot)),
			randomUUID: () => "holder-override",
		};

		const result = await applySession(
			[mig],
			snapshot,
			{
				environment: "local",
				locales: ["en"],
				approvedBy: "alice@123",
				backupRef: "backup-abc",
			},
			bag,
		);

		expect(result.ok).toBe(true);
		expect(applyOp).toHaveBeenCalledTimes(1);
		expect(state.migrations[0]).toMatchObject({
			approvedBy: "alice@123",
			backupRef: "backup-abc",
		});
	});

	it("production staging hard refuse even with --approved-by (exit 1, mocked gate)", async () => {
		const snapshot = postsSnapshot();
		const mig = migrationDoc(
			"20260101120000_delete_title",
			[deleteFieldOp()],
			"sha256:empty",
			snapshot.checksum,
		);
		(mig as { destructive: boolean }).destructive = true;
		const state: MockState = { migrations: [], steps: [], heldBy: null, fenceToken: 0 };
		const applyOp = vi.fn();
		const failed = [
			{ check: "staging" as const, message: "Migration not found on staging ledger" },
		];
		const checks = [
			{ check: "approval" as const, status: "pass" as const, message: "ok" },
			{ check: "impact" as const, status: "pass" as const, message: "ok" },
			{ check: "expand" as const, status: "n/a" as const, message: "n/a" },
			{ check: "definitions" as const, status: "pass" as const, message: "ok" },
			{
				check: "staging" as const,
				status: "fail" as const,
				message: "Migration not found on staging ledger",
			},
			{ check: "backup-ref" as const, status: "pass" as const, message: "ok" },
		];
		const bag: TestApplyBag = {
			plugin: createMockPlugin(state),
			client: {} as never,
			applyOp,
			evaluateP03: async () => ({ ok: false, failed, checks }),
			stagingLedger: null,
			fetchLiveNormalized: async () => ({ collections: [], blockTypes: [], relations: [] }),
			randomUUID: () => "holder-prod",
		};

		const result = await applySession(
			[mig],
			snapshot,
			{
				environment: "production",
				locales: ["en"],
				approvedBy: "alice@123",
				backupRef: "backup-abc",
			},
			bag,
		);

		expect(result).toMatchObject({ ok: false, code: "staging", exitCode: 1 });
		expect(result.ok === false && result.message).toMatch(/staging hard gate/i);
		expect(applyOp).not.toHaveBeenCalled();
		expect(state.heldBy).toBeNull();
	});

	it("production staging hard refuse with real evaluateP03 when stagingLedger is null", async () => {
		const snapshot = tipWithoutLegacy();
		const mig = approvedDestructiveLegacyMigration();
		const state: MockState = { migrations: [], steps: [], heldBy: null, fenceToken: 0 };
		const applyOp = vi.fn();
		const bag: TestApplyBag = {
			plugin: createMockPlugin(state),
			client: emptyContentClient(),
			applyOp,
			// Real evaluateP03 — do not mock.
			stagingLedger: null,
			fetchLiveNormalized: async () => ({ collections: [], blockTypes: [], relations: [] }),
			randomUUID: () => "holder-real-null",
		};

		const result = await applySession(
			[mig],
			snapshot,
			{
				environment: "production",
				approvedBy: "alice@123",
				backupRef: "backup-abc",
				locales: ["en"],
			},
			bag,
		);

		expect(result).toMatchObject({ ok: false, code: "staging", exitCode: 1 });
		expect(result.ok === false && result.message).toMatch(/staging hard gate/i);
		expect(result.ok === false && result.code).not.toBe("approval-required");
		expect(applyOp).not.toHaveBeenCalled();
		expect(state.migrations).toHaveLength(0);
		expect(state.heldBy).toBeNull();
	});

	it("production staging hard refuse with real evaluateP03 on staging checksum mismatch", async () => {
		const snapshot = tipWithoutLegacy();
		const mig = approvedDestructiveLegacyMigration();
		const state: MockState = { migrations: [], steps: [], heldBy: null, fenceToken: 0 };
		const applyOp = vi.fn();
		const bag: TestApplyBag = {
			plugin: createMockPlugin(state),
			client: emptyContentClient(),
			applyOp,
			stagingLedger: [
				{
					id: mig.id,
					checksum: "sha256:wrong-staging-checksum",
					status: "applied",
					appliedAt: "2026-01-01T00:00:00.000Z",
					environment: "staging",
					lastError: null,
				},
			],
			fetchLiveNormalized: async () => ({ collections: [], blockTypes: [], relations: [] }),
			randomUUID: () => "holder-real-mismatch",
		};

		const result = await applySession(
			[mig],
			snapshot,
			{
				environment: "production",
				approvedBy: "alice@123",
				backupRef: "backup-abc",
				locales: ["en"],
			},
			bag,
		);

		expect(result).toMatchObject({ ok: false, code: "staging", exitCode: 1 });
		expect(result.ok === false && result.message).toMatch(/checksum mismatch|staging hard gate/i);
		expect(applyOp).not.toHaveBeenCalled();
		expect(state.migrations).toHaveLength(0);
		expect(state.heldBy).toBeNull();
	});

	it("refuses --approved-by without backup ref (exit 1, no apply)", async () => {
		const snapshot = postsSnapshot();
		const mig = migrationDoc(
			"20260101120000_delete_title",
			[deleteFieldOp()],
			"sha256:empty",
			snapshot.checksum,
		);
		(mig as { destructive: boolean }).destructive = true;
		const state: MockState = { migrations: [], steps: [], heldBy: null, fenceToken: 0 };
		const applyOp = vi.fn();
		const failed = [
			{ check: "approval" as const, message: "missing approval" },
			{ check: "backup-ref" as const, message: "backup-ref required" },
		];
		const checks = [
			{ check: "approval" as const, status: "fail" as const, message: "missing approval" },
			{ check: "impact" as const, status: "fail" as const, message: "no approval" },
			{ check: "expand" as const, status: "n/a" as const, message: "n/a" },
			{ check: "definitions" as const, status: "pass" as const, message: "ok" },
			{ check: "staging" as const, status: "n/a" as const, message: "n/a" },
			{
				check: "backup-ref" as const,
				status: "fail" as const,
				message: "backup-ref required",
			},
		];
		const bag: TestApplyBag = {
			plugin: createMockPlugin(state),
			client: {} as never,
			applyOp,
			evaluateP03: async () => ({ ok: false, failed, checks }),
			fetchLiveNormalized: async () => ({ collections: [], blockTypes: [], relations: [] }),
			randomUUID: () => "holder-no-backup",
		};

		const result = await applySession(
			[mig],
			snapshot,
			{
				environment: "local",
				locales: ["en"],
				approvedBy: "alice@123",
				// no backupRef
			},
			bag,
		);

		expect(result).toMatchObject({ ok: false, code: "usage", exitCode: 1 });
		expect(result.ok === false && result.message).toMatch(/backup-ref required/i);
		expect(applyOp).not.toHaveBeenCalled();
		expect(state.migrations).toHaveLength(0);
		expect(state.heldBy).toBeNull();
	});

	it("refuses needs-data-migration ops (exit 1)", async () => {
		const snapshot = postsSnapshot();
		const mig = migrationDoc(
			"20260101120000_needs_data",
			[needsDataMigrationOp()],
			"sha256:empty",
			snapshot.checksum,
		);
		const state: MockState = { migrations: [], steps: [], heldBy: null, fenceToken: 0 };
		const applyOp = vi.fn();
		const bag: TestApplyBag = {
			plugin: createMockPlugin(state),
			client: {} as never,
			applyOp,
			fetchLiveNormalized: async () => ({
				collections: [],
				blockTypes: [],
				relations: [],
			}),
			randomUUID: () => "holder-needs-data",
		};

		const result = await applySession(
			[mig],
			snapshot,
			{ environment: "local", locales: ["en"] },
			bag,
		);

		expect(result).toMatchObject({ ok: false, code: "needs-data", exitCode: 1 });
		expect(applyOp).not.toHaveBeenCalled();
		expect(state.migrations).toHaveLength(0);
		expect(state.heldBy).toBeNull();
	});

	it("refuses needs-data-migration even when structurally backed (no in-place PUT)", async () => {
		const snapshot = postsSnapshot();
		const body = {
			format: "emdash-schema-kit.migration" as const,
			formatVersion: 1 as const,
			id: "20260101120000_needs_data_backed",
			fromSnapshot: "sha256:empty",
			toSnapshot: snapshot.checksum,
			destructive: false,
			ops: [needsDataMigrationOp()],
			backfills: [
				{
					id: "set_title",
					collection: "posts",
					kind: "set" as const,
					toField: "title",
					value: "filled",
				},
			],
			dataPreconditions: [
				{
					id: "pre_title",
					collection: "posts",
					assert: "fieldNonEmpty" as const,
					field: "title",
				},
			],
		};
		const mig: MigrationDocument = { ...body, checksum: checksumMigrationBody(body) };
		const state: MockState = { migrations: [], steps: [], heldBy: null, fenceToken: 0 };
		const applyOp = vi.fn();
		const backfillRun = vi.fn();
		const bag: TestApplyBag = {
			plugin: createMockPlugin(state),
			client: {} as never,
			applyOp,
			backfillRunner: { mode: "http", run: backfillRun },
			fetchLiveNormalized: async () => ({
				collections: [],
				blockTypes: [],
				relations: [],
			}),
			randomUUID: () => "holder-backed",
		};

		const result = await applySession(
			[mig],
			snapshot,
			{ environment: "local", locales: ["en"] },
			bag,
		);

		expect(result).toMatchObject({ ok: false, code: "needs-data", exitCode: 1 });
		expect(applyOp).not.toHaveBeenCalled();
		expect(backfillRun).not.toHaveBeenCalled();
	});

	it("runs createBlockTypeVersion → activate → backfill before remaining ops", async () => {
		const snapshot = postsSnapshot();
		const body = {
			format: "emdash-schema-kit.migration" as const,
			formatVersion: 1 as const,
			id: "20260101120000_block_versions_order",
			fromSnapshot: "sha256:empty",
			toSnapshot: snapshot.checksum,
			destructive: false,
			ops: [
				{
					op: "compatibleUpdateBlockType" as const,
					class: "safe" as const,
					blockTypeSlug: "hero",
					patch: { label: "Hero 2" },
				},
				{
					op: "activateBlockTypeVersion" as const,
					class: "safe" as const,
					blockTypeSlug: "hero",
					version: 2,
				},
				{
					op: "createBlockTypeVersion" as const,
					class: "safe" as const,
					blockTypeSlug: "hero",
					version: 2,
					fields: [],
				},
			],
			backfills: [
				{
					id: "migrate_blocks_pages_hero",
					collection: "pages",
					kind: "migrateBlocks" as const,
					blockTypeSlug: "hero",
				},
			],
		};
		const mig: MigrationDocument = { ...body, checksum: checksumMigrationBody(body) };
		const state: MockState = { migrations: [], steps: [], heldBy: null, fenceToken: 0 };
		const order: string[] = [];
		const applyOp = vi.fn(async (op: MigrationOp) => {
			order.push(op.op);
			return { alreadyHeld: false as const, wrote: true as const };
		});
		const backfillRun = vi.fn(async () => {
			order.push("backfill");
			return {
				stepId: "migrate_blocks_pages_hero",
				visited: 0,
				updated: 0,
				published: 0,
				skippedNoop: 0,
				preservedDrafts: [],
				conflictsRetried: 0,
				errors: [],
			};
		});
		const bag: TestApplyBag = {
			plugin: createMockPlugin(state),
			client: {
				GET: vi.fn(async () => ({
					data: { data: { item: { currentVersion: 2 } } },
					response: new Response(null, { status: 200 }),
				})),
			} as never,
			applyOp,
			backfillRunner: { mode: "http", run: backfillRun },
			createBackfillContentClient: () =>
				({
					listContent: async () => ({ items: [] }),
					getContent: async () => {
						throw new Error("unused");
					},
					updateContent: async () => {
						throw new Error("unused");
					},
					publishContent: async () => {
						throw new Error("unused");
					},
					compareContent: async () => ({
						hasChanges: false,
						live: null,
						draft: null,
						draftPending: false,
					}),
					listTranslations: async () => ({ translationGroup: "", translations: [] }),
				}) as never,
			fetchLiveNormalized: vi
				.fn()
				.mockResolvedValueOnce({ collections: [], blockTypes: [], relations: [] })
				.mockResolvedValueOnce(emptyLiveFromSnapshot(snapshot)),
			randomUUID: () => "holder-b1-order",
		};

		const result = await applySession(
			[mig],
			snapshot,
			{ environment: "local", locales: ["en"] },
			bag,
		);

		expect(result.ok).toBe(true);
		expect(order).toEqual([
			"createBlockTypeVersion",
			"activateBlockTypeVersion",
			"backfill",
			"compatibleUpdateBlockType",
		]);
	});

	it("runs expand createField before backfills (ledger order)", async () => {
		const snapshot = postsSnapshot();
		const body = {
			format: "emdash-schema-kit.migration" as const,
			formatVersion: 1 as const,
			id: "20260101120000_backfill_then_ops",
			fromSnapshot: "sha256:empty",
			toSnapshot: snapshot.checksum,
			destructive: false,
			ops: [createFieldOp()],
			backfills: [
				{
					id: "copy_title",
					collection: "posts",
					kind: "copy" as const,
					fromField: "old",
					toField: "title",
				},
			],
		};
		const mig: MigrationDocument = { ...body, checksum: checksumMigrationBody(body) };
		const state: MockState = { migrations: [], steps: [], heldBy: null, fenceToken: 0 };
		const order: string[] = [];
		const applyOp = vi.fn(async () => {
			order.push("op");
			return { alreadyHeld: false as const, wrote: true as const };
		});
		const backfillRun = vi.fn(async () => {
			order.push("backfill");
			return {
				stepId: "copy_title",
				visited: 0,
				updated: 0,
				published: 0,
				skippedNoop: 0,
				preservedDrafts: [{ collection: "posts", id: "entry-1", locale: "en" }],
				conflictsRetried: 0,
				errors: [],
			};
		});
		const bag: TestApplyBag = {
			plugin: createMockPlugin(state),
			client: {} as never,
			applyOp,
			backfillRunner: { mode: "http", run: backfillRun },
			createBackfillContentClient: () =>
				({
					listContent: async () => ({ items: [] }),
					getContent: async () => {
						throw new Error("unused");
					},
					updateContent: async () => {
						throw new Error("unused");
					},
					publishContent: async () => {
						throw new Error("unused");
					},
					compareContent: async () => ({
						hasChanges: false,
						live: null,
						draft: null,
						draftPending: false,
					}),
					listTranslations: async () => ({ translationGroup: "", translations: [] }),
				}) as never,
			fetchLiveNormalized: vi
				.fn()
				.mockResolvedValueOnce({ collections: [], blockTypes: [], relations: [] })
				.mockResolvedValueOnce(emptyLiveFromSnapshot(snapshot)),
			randomUUID: () => "holder-order",
		};

		const result = await applySession(
			[mig],
			snapshot,
			{ environment: "local", locales: ["en", "fr"] },
			bag,
		);

		expect(result.ok).toBe(true);
		expect(order).toEqual(["op", "backfill"]);
		expect(result.ok && result.messages.some((m) => m.startsWith("backfill-report:"))).toBe(true);
		expect(state.steps[0]?.stepIndex).toBe(0);
		expect(state.steps[1]?.stepIndex).toBe(BACKFILL_LEDGER_STEP_BASE);
	});

	it("fails checksum gate when ledger checksum mismatches local", async () => {
		const snapshot = postsSnapshot();
		const mig = migrationDoc(
			"20260101120000_add_posts",
			[createCollectionOp()],
			"sha256:empty",
			snapshot.checksum,
		);
		const state: MockState = {
			migrations: [
				{
					id: mig.id,
					checksum: "sha256:tampered",
					status: "applied",
					appliedAt: "2026-01-01T00:00:00.000Z",
					environment: "local",
					lastError: null,
				},
			],
			steps: [],
			heldBy: null,
			fenceToken: 0,
		};
		const result = await applySession(
			[mig],
			snapshot,
			{ environment: "local", locales: ["en"] },
			{
				plugin: createMockPlugin(state),
				client: {} as never,
				applyOp: async () => ({ alreadyHeld: false, wrote: true }),
				fetchLiveNormalized: async () => emptyLiveFromSnapshot(snapshot),
				randomUUID: () => "holder-c",
			},
		);
		expect(result).toMatchObject({ ok: false, code: "checksum", exitCode: 1 });
		expect(state.heldBy).toBeNull();
	});
});
