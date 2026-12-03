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
import { createMemoryContentPort } from "../../src/content/memory.js";
import type { ContentPort } from "../../src/content/port.js";
import { createMemoryPluginClient } from "../../src/plugin/memory.js";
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

/** Destructive deleteField migration with approval covering the op (real DestructiveGate). */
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

async function readLedger(
	plugin: PluginClient,
	environment = "local",
): Promise<{ migrations: MigrationRecord[]; steps: StepRecord[] }> {
	const res = await plugin.ledgerGet({ environment });
	expect(res.ok).toBe(true);
	if (!res.ok) {
		throw new Error(res.error.message);
	}
	return { migrations: res.migrations, steps: res.steps };
}

async function expectUnlocked(plugin: PluginClient): Promise<void> {
	const status = await plugin.lockStatus();
	expect(status).toMatchObject({ ok: true, held: false });
}

function emptyLiveFromSnapshot(snapshot: SnapshotDocument) {
	return {
		collections: snapshot.collections,
		blockTypes: snapshot.blockTypes,
		relations: [] as never[],
	};
}

type TestApplyBag = Omit<ApplySessionPorts, "content"> &
	ApplySessionHooks & {
		content?: ContentPort;
	};

function applySession(
	migrations: MigrationDocument[],
	snapshot: SnapshotDocument,
	options: ApplyEngineOptions,
	bag: TestApplyBag,
): Promise<ApplyResult> {
	const {
		plugin,
		client,
		content,
		applyOp,
		fetchLiveNormalized,
		stagingLedger,
		runDestructiveGate,
		backfillRunner,
		assertDataPrecondition,
		loadCustomModule,
		now,
		randomUUID,
		sleep,
	} = bag;
	const ports: ApplySessionPorts = {
		plugin,
		client,
		content: content ?? createMemoryContentPort(),
		applyOp,
		fetchLiveNormalized,
		...(stagingLedger !== undefined ? { stagingLedger } : {}),
	};
	const hooks: ApplySessionHooks = {
		...(runDestructiveGate !== undefined ? { runDestructiveGate } : {}),
		...(backfillRunner !== undefined ? { backfillRunner } : {}),
		...(assertDataPrecondition !== undefined ? { assertDataPrecondition } : {}),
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
		const plugin = createMemoryPluginClient();
		const applyOp = vi.fn(async () => ({ alreadyHeld: false as const, wrote: true as const }));
		const bag: TestApplyBag = {
			plugin,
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
		{
			const ledger = await readLedger(plugin);
			expect(ledger.migrations).toEqual([
				expect.objectContaining({ id: mig.id, status: "applied", checksum: mig.checksum }),
			]);
			expect(ledger.steps).toHaveLength(2);
		}
		await expectUnlocked(plugin);
	});

	it("baselines when ledger empty and live equals snapshot", async () => {
		const snapshot = postsSnapshot();
		const mig = migrationDoc(
			"20260101120000_add_posts",
			[createCollectionOp()],
			"sha256:empty",
			snapshot.checksum,
		);
		const plugin = createMemoryPluginClient();
		const applyOp = vi.fn();
		const bag: TestApplyBag = {
			plugin,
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
		{
			const ledger = await readLedger(plugin);
			expect(ledger.migrations[0]).toMatchObject({ status: "baselined", id: mig.id });
		}
	});

	it("resumes mid-migration without re-applying done steps", async () => {
		const snapshot = postsSnapshot();
		const mig = migrationDoc(
			"20260101120000_add_posts",
			[createCollectionOp(), createFieldOp()],
			"sha256:empty",
			snapshot.checksum,
		);
		const plugin = createMemoryPluginClient({
			steps: [
				{
					migrationId: mig.id,
					stepIndex: 0,
					status: "applied",
					attemptCount: 1,
					lastError: null,
					updatedAt: "2026-01-01T00:00:00.000Z",
					// Steps are environment-scoped: only this environment's steps count as done.
					environment: "local",
				},
			],
		});
		const applyOp = vi.fn(async () => ({ alreadyHeld: false as const, wrote: true as const }));
		const bag: TestApplyBag = {
			plugin,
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
		{
			const ledger = await readLedger(plugin);
			expect(ledger.steps).toHaveLength(2);
		}
	});

	it("does not treat another environment's applied steps as done", async () => {
		const snapshot = postsSnapshot();
		const mig = migrationDoc(
			"20260101120000_add_posts",
			[createCollectionOp(), createFieldOp()],
			"sha256:empty",
			snapshot.checksum,
		);
		const plugin = createMemoryPluginClient({
			steps: [
				{
					migrationId: mig.id,
					stepIndex: 0,
					status: "applied",
					attemptCount: 1,
					lastError: null,
					updatedAt: "2026-01-01T00:00:00.000Z",
					environment: "staging",
				},
			],
		});
		const applyOp = vi.fn(async () => ({ alreadyHeld: false as const, wrote: true as const }));
		const result = await applySession(
			[mig],
			snapshot,
			{ environment: "local", locales: ["en"] },
			{
				plugin,
				client: {} as never,
				applyOp,
				fetchLiveNormalized: vi
					.fn()
					.mockResolvedValueOnce({ collections: [], blockTypes: [], relations: [] })
					.mockResolvedValueOnce(emptyLiveFromSnapshot(snapshot)),
				randomUUID: () => "holder-r",
			},
		);

		expect(result.ok).toBe(true);
		expect(applyOp).toHaveBeenCalledTimes(2);
		const staging = await plugin.ledgerGet({ environment: "staging" });
		const local = await plugin.ledgerGet({ environment: "local" });
		expect(staging.ok && staging.steps).toHaveLength(1);
		expect(local.ok && local.steps.map((s) => s.environment)).toEqual(["local", "local"]);
	});

	it("exits locked when acquire fails", async () => {
		const snapshot = postsSnapshot();
		const plugin = createMemoryPluginClient({
			lock: {
				holderId: "other",
				fenceToken: 9,
				acquiredAt: "2026-01-01T00:00:00.000Z",
				expiresAt: "2099-01-01T00:00:00.000Z",
			},
		});
		const result = await applySession(
			[],
			snapshot,
			{ environment: "local", locales: ["en"], holderId: "me" },
			{
				plugin,
				client: {} as never,
				applyOp: async () => ({ alreadyHeld: false, wrote: true }),
				fetchLiveNormalized: async () => emptyLiveFromSnapshot(snapshot),
			},
		);
		expect(result).toMatchObject({ ok: false, code: "locked", exitCode: 2 });
	});

	it("auto-applies destructive when DestructiveGate proceeds (approvedBy p03-auto)", async () => {
		const snapshot = postsSnapshot();
		const mig = migrationDoc(
			"20260101120000_delete_title",
			[deleteFieldOp()],
			"sha256:empty",
			snapshot.checksum,
		);
		(mig as { destructive: boolean }).destructive = true;
		const plugin = createMemoryPluginClient();
		const applyOp = vi.fn(async () => ({ alreadyHeld: false as const, wrote: true as const }));
		const runDestructiveGate = vi.fn(async () => ({
			proceed: true as const,
			approvedBy: "p03-auto",
			backupRef: "backup-abc",
		}));
		const bag: TestApplyBag = {
			plugin,
			client: {} as never,
			applyOp,
			runDestructiveGate,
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
		expect(runDestructiveGate).toHaveBeenCalled();
		{
			const ledger = await readLedger(plugin);
			expect(ledger.migrations[0]).toMatchObject({
				id: mig.id,
				status: "applied",
				approvedBy: "p03-auto",
				backupRef: "backup-abc",
			});
		}
		await expectUnlocked(plugin);
	});

	it("maps DestructiveGate approval-required refuse to exit 3", async () => {
		const snapshot = postsSnapshot();
		const mig = migrationDoc(
			"20260101120000_delete_title",
			[deleteFieldOp()],
			"sha256:empty",
			snapshot.checksum,
		);
		(mig as { destructive: boolean }).destructive = true;
		const plugin = createMemoryPluginClient();
		const applyOp = vi.fn();
		const failed = [{ check: "impact" as const, message: "total=12 > max=0" }];
		const bag: TestApplyBag = {
			plugin,
			client: {} as never,
			applyOp,
			runDestructiveGate: async () => ({
				proceed: false,
				refuse: {
					code: "approval-required",
					message: `approval-required: migration ${mig.id}`,
					messages: [`approval-required: migration ${mig.id}`, "- impact: fail — total=12 > max=0"],
					failedChecks: failed,
				},
			}),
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
		{
			const ledger = await readLedger(plugin);
			expect(ledger.migrations).toHaveLength(0);
		}
		await expectUnlocked(plugin);
	});

	it("applies with gate proceed using --approved-by evidence", async () => {
		const snapshot = postsSnapshot();
		const mig = migrationDoc(
			"20260101120000_delete_title",
			[deleteFieldOp()],
			"sha256:empty",
			snapshot.checksum,
		);
		(mig as { destructive: boolean }).destructive = true;
		const plugin = createMemoryPluginClient();
		const applyOp = vi.fn(async () => ({ alreadyHeld: false as const, wrote: true as const }));
		const bag: TestApplyBag = {
			plugin,
			client: {} as never,
			applyOp,
			runDestructiveGate: async () => ({
				proceed: true,
				approvedBy: "alice@123",
				backupRef: "backup-abc",
			}),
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
		{
			const ledger = await readLedger(plugin);
			expect(ledger.migrations[0]).toMatchObject({
				approvedBy: "alice@123",
				backupRef: "backup-abc",
			});
		}
	});

	it("maps DestructiveGate staging refuse to exit 1", async () => {
		const snapshot = postsSnapshot();
		const mig = migrationDoc(
			"20260101120000_delete_title",
			[deleteFieldOp()],
			"sha256:empty",
			snapshot.checksum,
		);
		(mig as { destructive: boolean }).destructive = true;
		const plugin = createMemoryPluginClient();
		const applyOp = vi.fn();
		const bag: TestApplyBag = {
			plugin,
			client: {} as never,
			applyOp,
			runDestructiveGate: async () => ({
				proceed: false,
				refuse: {
					code: "staging",
					message: "Production staging hard gate failed: Migration not found on staging ledger",
				},
			}),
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
		await expectUnlocked(plugin);
	});

	it("production staging hard refuse with real DestructiveGate when stagingLedger is null", async () => {
		const snapshot = tipWithoutLegacy();
		const mig = approvedDestructiveLegacyMigration();
		const plugin = createMemoryPluginClient();
		const applyOp = vi.fn();
		const bag: TestApplyBag = {
			plugin,
			client: emptyContentClient(),
			applyOp,
			// Real runDestructiveGate — do not mock.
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
		{
			const ledger = await readLedger(plugin);
			expect(ledger.migrations).toHaveLength(0);
		}
		await expectUnlocked(plugin);
	});

	it("production staging hard refuse with real DestructiveGate on staging checksum mismatch", async () => {
		const snapshot = tipWithoutLegacy();
		const mig = approvedDestructiveLegacyMigration();
		const plugin = createMemoryPluginClient();
		const applyOp = vi.fn();
		const bag: TestApplyBag = {
			plugin,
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
		{
			const ledger = await readLedger(plugin);
			expect(ledger.migrations).toHaveLength(0);
		}
		await expectUnlocked(plugin);
	});

	it("maps DestructiveGate usage refuse when backup-ref missing", async () => {
		const snapshot = postsSnapshot();
		const mig = migrationDoc(
			"20260101120000_delete_title",
			[deleteFieldOp()],
			"sha256:empty",
			snapshot.checksum,
		);
		(mig as { destructive: boolean }).destructive = true;
		const plugin = createMemoryPluginClient();
		const applyOp = vi.fn();
		const bag: TestApplyBag = {
			plugin,
			client: {} as never,
			applyOp,
			runDestructiveGate: async () => ({
				proceed: false,
				refuse: {
					code: "usage",
					message: "backup-ref required for destructive apply (--backup-ref or BACKUP_REF)",
				},
			}),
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
		{
			const ledger = await readLedger(plugin);
			expect(ledger.migrations).toHaveLength(0);
		}
		await expectUnlocked(plugin);
	});

	it("refuses needs-data-migration ops (exit 1)", async () => {
		const snapshot = postsSnapshot();
		const mig = migrationDoc(
			"20260101120000_needs_data",
			[needsDataMigrationOp()],
			"sha256:empty",
			snapshot.checksum,
		);
		const plugin = createMemoryPluginClient();
		const applyOp = vi.fn();
		const bag: TestApplyBag = {
			plugin,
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
		{
			const ledger = await readLedger(plugin);
			expect(ledger.migrations).toHaveLength(0);
		}
		await expectUnlocked(plugin);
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
		const plugin = createMemoryPluginClient();
		const applyOp = vi.fn();
		const backfillRun = vi.fn();
		const bag: TestApplyBag = {
			plugin,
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
		const plugin = createMemoryPluginClient();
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
			plugin,
			client: {
				GET: vi.fn(async () => ({
					data: { data: { item: { currentVersion: 2 } } },
					response: new Response(null, { status: 200 }),
				})),
			} as never,
			applyOp,
			backfillRunner: { mode: "http", run: backfillRun },
			content: createMemoryContentPort(),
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
		const plugin = createMemoryPluginClient();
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
			plugin,
			client: {} as never,
			applyOp,
			backfillRunner: { mode: "http", run: backfillRun },
			content: createMemoryContentPort(),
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
		{
			const ledger = await readLedger(plugin);
			expect(ledger.steps[0]?.stepIndex).toBe(0);
			expect(ledger.steps[1]?.stepIndex).toBe(BACKFILL_LEDGER_STEP_BASE);
		}
	});

	it("fails checksum gate when ledger checksum mismatches local", async () => {
		const snapshot = postsSnapshot();
		const mig = migrationDoc(
			"20260101120000_add_posts",
			[createCollectionOp()],
			"sha256:empty",
			snapshot.checksum,
		);
		const plugin = createMemoryPluginClient({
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
		});
		const result = await applySession(
			[mig],
			snapshot,
			{ environment: "local", locales: ["en"] },
			{
				plugin,
				client: {} as never,
				applyOp: async () => ({ alreadyHeld: false, wrote: true }),
				fetchLiveNormalized: async () => emptyLiveFromSnapshot(snapshot),
				randomUUID: () => "holder-c",
			},
		);
		expect(result).toMatchObject({ ok: false, code: "checksum", exitCode: 1 });
		await expectUnlocked(plugin);
	});
});

describe("ApplySession.apply phase selection", () => {
	function sandwichMigrations(snapshot: SnapshotDocument): {
		expand: MigrationDocument;
		backfill: MigrationDocument;
		contract: MigrationDocument;
	} {
		const expand = migrationDoc(
			"20260101000000_expand",
			[createFieldOp()],
			"sha256:empty",
			"sha256:mid",
		);
		const backfillBody = {
			format: "emdash-schema-kit.migration" as const,
			formatVersion: 1 as const,
			id: "20260102000000_backfill",
			fromSnapshot: "sha256:mid",
			toSnapshot: "sha256:mid",
			destructive: false,
			ops: [] as MigrationOp[],
			backfills: [
				{
					id: "copy_titles",
					kind: "copy" as const,
					collection: "posts",
					fromField: "old_title",
					toField: "title",
				},
			],
		};
		const backfill: MigrationDocument = {
			...backfillBody,
			checksum: checksumMigrationBody(backfillBody),
		};
		const contract = migrationDoc(
			"20260103000000_contract",
			[deleteFieldOp("legacy")],
			"sha256:mid",
			snapshot.checksum,
		);
		(contract as { destructive: boolean }).destructive = true;
		return { expand, backfill, contract };
	}

	it("phase pre applies expand+backfill and leaves contract pending", async () => {
		const snapshot = postsSnapshot();
		const { expand, backfill, contract } = sandwichMigrations(snapshot);
		const plugin = createMemoryPluginClient();
		const applyOp = vi.fn(async () => ({ alreadyHeld: false as const, wrote: true as const }));
		const backfillRun = vi.fn(async () => ({
			stepId: "copy_titles",
			visited: 0,
			updated: 0,
			published: 0,
			skippedNoop: 0,
			preservedDrafts: [],
			conflictsRetried: 0,
			errors: [],
		}));
		const bag: TestApplyBag = {
			plugin,
			client: {} as never,
			applyOp,
			backfillRunner: { mode: "http", run: backfillRun },
			content: createMemoryContentPort(),
			fetchLiveNormalized: vi
				.fn()
				.mockResolvedValueOnce({ collections: [], blockTypes: [], relations: [] }),
			randomUUID: () => "holder-phase-pre",
		};

		const result = await applySession(
			[expand, backfill, contract],
			snapshot,
			{ environment: "local", locales: ["en"], phase: "pre" },
			bag,
		);

		expect(result.ok).toBe(true);
		if (result.ok) {
			expect(result.status).toBe("applied");
			expect(result.appliedMigrationIds).toEqual([expand.id, backfill.id]);
		}
		expect(applyOp).toHaveBeenCalledTimes(1);
		expect(backfillRun).toHaveBeenCalledTimes(1);
		{
			const ledger = await readLedger(plugin);
			expect(ledger.migrations.map((m) => m.id)).toEqual([expand.id, backfill.id]);
			expect(ledger.migrations.every((m) => m.status === "applied")).toBe(true);
		}
		await expectUnlocked(plugin);
	});

	it("phase post applies contract after expand+backfill are already applied", async () => {
		const snapshot = postsSnapshot();
		const { expand, backfill, contract } = sandwichMigrations(snapshot);
		const plugin = createMemoryPluginClient({
			migrations: [
				{
					id: expand.id,
					checksum: expand.checksum,
					status: "applied",
					appliedAt: "2026-01-01T00:00:00.000Z",
					environment: "local",
					lastError: null,
				},
				{
					id: backfill.id,
					checksum: backfill.checksum,
					status: "applied",
					appliedAt: "2026-01-01T00:00:00.000Z",
					environment: "local",
					lastError: null,
				},
			],
		});
		const applyOp = vi.fn(async () => ({ alreadyHeld: false as const, wrote: true as const }));
		const bag: TestApplyBag = {
			plugin,
			client: {} as never,
			applyOp,
			runDestructiveGate: async () => ({
				proceed: true,
				approvedBy: "p03-auto",
				backupRef: "backup-abc",
			}),
			fetchLiveNormalized: vi
				.fn()
				.mockResolvedValueOnce({ collections: [], blockTypes: [], relations: [] })
				.mockResolvedValueOnce(emptyLiveFromSnapshot(snapshot)),
			randomUUID: () => "holder-phase-post",
		};

		const result = await applySession(
			[expand, backfill, contract],
			snapshot,
			{
				environment: "local",
				locales: ["en"],
				phase: "post",
				backupRef: "backup-abc",
			},
			bag,
		);

		expect(result.ok).toBe(true);
		if (result.ok) {
			expect(result.status).toBe("applied");
			expect(result.appliedMigrationIds).toEqual([contract.id]);
		}
		expect(applyOp).toHaveBeenCalledTimes(1);
		{
			const ledger = await readLedger(plugin);
			expect(ledger.migrations.map((m) => m.id)).toEqual([expand.id, backfill.id, contract.id]);
		}
		await expectUnlocked(plugin);
	});

	it("phase post fails when earlier pre is still pending", async () => {
		const snapshot = postsSnapshot();
		const { expand, backfill, contract } = sandwichMigrations(snapshot);
		const plugin = createMemoryPluginClient();
		const applyOp = vi.fn();
		const bag: TestApplyBag = {
			plugin,
			client: {} as never,
			applyOp,
			fetchLiveNormalized: async () => ({ collections: [], blockTypes: [], relations: [] }),
			randomUUID: () => "holder-phase-blocked",
		};

		const result = await applySession(
			[expand, backfill, contract],
			snapshot,
			{ environment: "local", locales: ["en"], phase: "post" },
			bag,
		);

		expect(result).toMatchObject({
			ok: false,
			code: "usage",
			exitCode: 1,
		});
		expect(result.ok === false && result.message).toMatch(/run --phase pre first/);
		expect(applyOp).not.toHaveBeenCalled();
		{
			const ledger = await readLedger(plugin);
			expect(ledger.migrations).toHaveLength(0);
		}
		await expectUnlocked(plugin);
	});

	it("without phase applies expand+backfill+contract", async () => {
		const snapshot = postsSnapshot();
		const { expand, backfill, contract } = sandwichMigrations(snapshot);
		const plugin = createMemoryPluginClient();
		const applyOp = vi.fn(async () => ({ alreadyHeld: false as const, wrote: true as const }));
		const backfillRun = vi.fn(async () => ({
			stepId: "copy_titles",
			visited: 0,
			updated: 0,
			published: 0,
			skippedNoop: 0,
			preservedDrafts: [],
			conflictsRetried: 0,
			errors: [],
		}));
		const bag: TestApplyBag = {
			plugin,
			client: {} as never,
			applyOp,
			backfillRunner: { mode: "http", run: backfillRun },
			content: createMemoryContentPort(),
			runDestructiveGate: async () => ({
				proceed: true,
				approvedBy: "p03-auto",
				backupRef: "backup-abc",
			}),
			fetchLiveNormalized: vi
				.fn()
				.mockResolvedValueOnce({ collections: [], blockTypes: [], relations: [] })
				.mockResolvedValueOnce(emptyLiveFromSnapshot(snapshot)),
			randomUUID: () => "holder-phase-all",
		};

		const result = await applySession(
			[expand, backfill, contract],
			snapshot,
			{ environment: "local", locales: ["en"], backupRef: "backup-abc" },
			bag,
		);

		expect(result.ok).toBe(true);
		if (result.ok) {
			expect(result.status).toBe("applied");
			expect(result.appliedMigrationIds).toEqual([expand.id, backfill.id, contract.id]);
		}
		expect(applyOp).toHaveBeenCalledTimes(2);
		expect(backfillRun).toHaveBeenCalledTimes(1);
		await expectUnlocked(plugin);
	});

	it("empty phase selection returns noop exit 0", async () => {
		const snapshot = postsSnapshot();
		const contract = migrationDoc(
			"20260103000000_contract",
			[deleteFieldOp("legacy")],
			"sha256:from",
			snapshot.checksum,
		);
		(contract as { destructive: boolean }).destructive = true;
		const plugin = createMemoryPluginClient();
		const applyOp = vi.fn();
		const bag: TestApplyBag = {
			plugin,
			client: {} as never,
			applyOp,
			fetchLiveNormalized: async () => ({ collections: [], blockTypes: [], relations: [] }),
			randomUUID: () => "holder-phase-empty",
		};

		const result = await applySession(
			[contract],
			snapshot,
			{ environment: "local", locales: ["en"], phase: "pre" },
			bag,
		);

		expect(result.ok).toBe(true);
		if (result.ok) {
			expect(result.status).toBe("noop");
			expect(result.appliedMigrationIds).toEqual([]);
			expect(result.messages.some((m) => /no pending work/i.test(m))).toBe(true);
		}
		expect(applyOp).not.toHaveBeenCalled();
		{
			const ledger = await readLedger(plugin);
			expect(ledger.migrations).toHaveLength(0);
		}
		await expectUnlocked(plugin);
	});
});
