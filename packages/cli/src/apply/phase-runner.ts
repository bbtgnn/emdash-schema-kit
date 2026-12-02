import type { MigrationDocument, MigrationOp } from "@bbtgnn/emdash-schema-kit-core";
import { createBackfillContentClient as defaultCreateBackfillContentClient } from "../backfill/content-client.js";
import { createBackfillExecutor } from "../backfill/executors/create.js";
import { createPluginBackfillCheckpointStore } from "../backfill/plugin-checkpoint-store.js";
import { assertDataPrecondition as defaultAssertDataPrecondition } from "../backfill/precondition.js";
import { runBackfillStep as defaultRunBackfillStep } from "../backfill/runner.js";
import type { BackfillCtx } from "../backfill/types.js";
import type { SchemaKitClient } from "../client.js";
import type { PluginClient } from "../plugin/plugin-client.js";
import type { ApplyOpIdempotencyContext, ApplyOpResult } from "./op-apply.js";
import type { ApplyEngineOptions, ApplyResult, ApplySessionHooks } from "./types.js";
import { BACKFILL_LEDGER_STEP_BASE } from "./types.js";

/** Expand-phase ops must run before backfills (create-time constraints + copy into new slug). */
export function isExpandSchemaOp(op: MigrationOp): boolean {
	return (
		op.op === "createField" ||
		op.op === "createCollection" ||
		op.op === "createBlockType" ||
		op.op === "createBlockTypeVersion"
	);
}

/** Activate before content migrateBlocks backfills (B1 / EmDash playbook). */
export function isPreBackfillSchemaOp(op: MigrationOp): boolean {
	return op.op === "activateBlockTypeVersion";
}

function formatDraftPreservedLine(entry: {
	collection: string;
	id: string;
	locale?: string;
}): string {
	const localePart = entry.locale ? ` locale=${entry.locale}` : "";
	return `backfill-report: draft-preserved ${entry.collection}/${entry.id}${localePart}`;
}

export type PhaseRunnerFail = (
	code: Extract<ApplyResult, { ok: false }>["code"],
	message: string,
	exitCode: 1 | 2 | 3,
	messages?: string[],
) => ApplyResult;

export type PhaseRunnerInput = {
	migration: MigrationDocument;
	fenceToken: number;
	environment: string;
	locales: string[];
	options: ApplyEngineOptions;
	idempotencyEnabled: boolean;
	doneSteps: Set<string>;
	stepKey: (migrationId: string, stepIndex: number) => string;
	messages: string[];
	plugin: PluginClient;
	client: SchemaKitClient;
	applyOp: (
		op: MigrationOp,
		client: SchemaKitClient,
		idempotency?: ApplyOpIdempotencyContext,
	) => Promise<ApplyOpResult>;
	hooks: ApplySessionHooks;
	loadCustomModule: BackfillCtx["loadCustomModule"] | undefined;
	renewLock: () => Promise<void>;
	fail: PhaseRunnerFail;
};

/**
 * Internal seam: expand → activate → backfills → dataPreconditions → remaining ops.
 * Returns a failure ApplyResult, or null when the migration's phases completed.
 */
export async function runMigrationPhases(input: PhaseRunnerInput): Promise<ApplyResult | null> {
	const {
		migration,
		fenceToken,
		environment,
		locales,
		options,
		idempotencyEnabled,
		doneSteps,
		stepKey,
		messages,
		plugin,
		client,
		applyOp,
		hooks,
		loadCustomModule,
		renewLock,
		fail,
	} = input;

	const runBackfill = hooks.runBackfillStep ?? defaultRunBackfillStep;
	const assertPrecondition = hooks.assertDataPrecondition ?? defaultAssertDataPrecondition;
	const createContent = hooks.createBackfillContentClient ?? defaultCreateBackfillContentClient;

	const contentClient = createContent(client);
	const backfillMode = options.backfillMode ?? "http";
	const backfillExecutor = createBackfillExecutor({
		mode: backfillMode,
		...(options.backfillPageSize !== undefined ? { pageSize: options.backfillPageSize } : {}),
		...(options.backfillConcurrency !== undefined
			? { concurrency: options.backfillConcurrency }
			: {}),
	});
	const checkpointStore =
		backfillMode === "batched"
			? createPluginBackfillCheckpointStore(plugin, fenceToken)
			: undefined;
	const backfillCtxBase: BackfillCtx = {
		locales,
		content: contentClient,
		executor: backfillExecutor,
		idempotencyEnabled,
		...(loadCustomModule !== undefined ? { loadCustomModule } : {}),
		...(hooks.sleep !== undefined ? { sleep: hooks.sleep } : {}),
		...(options.backfillPageSize !== undefined ? { pageSize: options.backfillPageSize } : {}),
		...(options.backfillConcurrency !== undefined
			? { concurrency: options.backfillConcurrency }
			: {}),
		...(checkpointStore !== undefined ? { checkpointStore } : {}),
		resolveBlockTypeCurrentVersion: async (slug) => {
			const get = await client.GET("/_emdash/api/schema/block-types/{slug}", {
				params: { path: { slug } },
			});
			if (get.error || !get.data) return null;
			const data = get.data as unknown as {
				data?: { item?: { currentVersion?: number }; currentVersion?: number };
				item?: { currentVersion?: number };
				currentVersion?: number;
			};
			const payload = data.data ?? data;
			const item = payload.item ?? payload;
			return typeof item.currentVersion === "number" ? item.currentVersion : null;
		},
	};

	const applySchemaOpAt = async (i: number): Promise<ApplyResult | null> => {
		if (doneSteps.has(stepKey(migration.id, i))) {
			return null;
		}

		await renewLock();

		const op = migration.ops[i];
		if (!op) return null;
		try {
			if (op.op === "createRelation") {
				const skipped = await plugin.ledgerRecordStep({
					fenceToken,
					migrationId: migration.id,
					stepIndex: i,
					status: "skipped",
					lastError: "createRelation has no public REST",
				});
				if (!skipped.ok) {
					return fail("plugin", skipped.error.message, 1, [skipped.error.message]);
				}
				doneSteps.add(stepKey(migration.id, i));
				return null;
			}

			await applyOp(op, client, {
				migrationId: migration.id,
				stepIndex: i,
				idempotencyEnabled,
			});
			const recorded = await plugin.ledgerRecordStep({
				fenceToken,
				migrationId: migration.id,
				stepIndex: i,
				status: "applied",
			});
			if (!recorded.ok) {
				return fail("plugin", recorded.error.message, 1, [recorded.error.message]);
			}
			doneSteps.add(stepKey(migration.id, i));
			return null;
		} catch (err) {
			const message = err instanceof Error ? err.message : String(err);
			await plugin.ledgerRecordStep({
				fenceToken,
				migrationId: migration.id,
				stepIndex: i,
				status: "failed",
				lastError: message,
			});
			await plugin.ledgerRecordMigration({
				fenceToken,
				id: migration.id,
				checksum: migration.checksum,
				status: "failed",
				environment,
				lastError: message,
			});
			return fail("apply", `Migration ${migration.id} step ${i} failed: ${message}`, 1);
		}
	};

	// Expand creates before backfills so replacement fields / inactive versions exist.
	for (let i = 0; i < migration.ops.length; i++) {
		const op = migration.ops[i];
		if (!op || !isExpandSchemaOp(op)) continue;
		const expandFail = await applySchemaOpAt(i);
		if (expandFail) return expandFail;
	}

	// Activate before migrateBlocks backfills (renderer deploy is a separate human step).
	for (let i = 0; i < migration.ops.length; i++) {
		const op = migration.ops[i];
		if (!op || !isPreBackfillSchemaOp(op)) continue;
		const activateFail = await applySchemaOpAt(i);
		if (activateFail) return activateFail;
	}

	const backfills = migration.backfills ?? [];
	for (let i = 0; i < backfills.length; i++) {
		const step = backfills[i];
		if (!step) continue;
		const backfillStepIndex = BACKFILL_LEDGER_STEP_BASE + i;
		if (doneSteps.has(stepKey(migration.id, backfillStepIndex))) {
			continue;
		}

		await renewLock();

		try {
			const backfillCtx: BackfillCtx = {
				...backfillCtxBase,
				checkpointKey: {
					migrationId: migration.id,
					stepIndex: backfillStepIndex,
				},
			};
			const report = await runBackfill(step, backfillCtx);
			for (const draft of report.preservedDrafts) {
				messages.push(formatDraftPreservedLine(draft));
			}
			if (report.errors.length > 0) {
				const message = report.errors.map((e) => `${e.id}: ${e.message}`).join("; ");
				await plugin.ledgerRecordStep({
					fenceToken,
					migrationId: migration.id,
					stepIndex: backfillStepIndex,
					status: "failed",
					lastError: message,
				});
				await plugin.ledgerRecordMigration({
					fenceToken,
					id: migration.id,
					checksum: migration.checksum,
					status: "failed",
					environment,
					lastError: message,
				});
				return fail(
					"apply",
					`Migration ${migration.id} backfill ${step.id} failed: ${message}`,
					1,
				);
			}

			const recorded = await plugin.ledgerRecordStep({
				fenceToken,
				migrationId: migration.id,
				stepIndex: backfillStepIndex,
				status: "applied",
			});
			if (!recorded.ok) {
				return fail("plugin", recorded.error.message, 1, [recorded.error.message]);
			}
			doneSteps.add(stepKey(migration.id, backfillStepIndex));
		} catch (err) {
			const message = err instanceof Error ? err.message : String(err);
			await plugin.ledgerRecordStep({
				fenceToken,
				migrationId: migration.id,
				stepIndex: backfillStepIndex,
				status: "failed",
				lastError: message,
			});
			await plugin.ledgerRecordMigration({
				fenceToken,
				id: migration.id,
				checksum: migration.checksum,
				status: "failed",
				environment,
				lastError: message,
			});
			return fail("apply", `Migration ${migration.id} backfill ${step.id} failed: ${message}`, 1);
		}
	}

	const dataPreconditions = migration.dataPreconditions ?? [];
	for (const pre of dataPreconditions) {
		await renewLock();
		const preResult = await assertPrecondition(pre, {
			locales,
			content: {
				listContent: (params) => contentClient.listContent(params),
				getContent: (params) => contentClient.getContent(params),
			},
		});
		if (!preResult.ok) {
			const message = preResult.message;
			await plugin.ledgerRecordMigration({
				fenceToken,
				id: migration.id,
				checksum: migration.checksum,
				status: "failed",
				environment,
				lastError: message,
			});
			return fail(
				"apply",
				`Migration ${migration.id} data precondition ${pre.id} failed: ${message}`,
				1,
			);
		}
	}

	for (let i = 0; i < migration.ops.length; i++) {
		const op = migration.ops[i];
		if (!op || isExpandSchemaOp(op) || isPreBackfillSchemaOp(op)) continue;
		const restFail = await applySchemaOpAt(i);
		if (restFail) return restFail;
	}

	return null;
}
