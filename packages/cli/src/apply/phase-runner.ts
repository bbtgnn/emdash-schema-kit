import { resolve as resolvePath } from "node:path";
import { pathToFileURL } from "node:url";
import type { MigrationDocument, MigrationOp } from "@bbtgnn/emdash-schema-kit-core";
import { createBackfillRunner } from "../backfill/executors/create.js";
import { createPluginBackfillCheckpointStore } from "../backfill/plugin-checkpoint-store.js";
import { assertDataPrecondition as defaultAssertDataPrecondition } from "../backfill/precondition.js";
import { coalesceRenew } from "../backfill/renew-lock.js";
import type { BackfillCtx } from "../backfill/types.js";
import { resolveIdempotencyEnabled } from "../idempotency/resolve.js";
import type { PluginClient } from "../plugin/plugin-client.js";
import type {
	ApplyEngineOptions,
	ApplyResult,
	ApplySessionHooks,
	ApplySessionPorts,
} from "./types.js";
import { BACKFILL_LEDGER_STEP_BASE } from "./types.js";

/** Expand-phase ops must run before backfills (create-time constraints + copy into new slug). */
function isExpandSchemaOp(op: MigrationOp): boolean {
	return (
		op.op === "createField" ||
		op.op === "createCollection" ||
		op.op === "createBlockType" ||
		op.op === "createBlockTypeVersion"
	);
}

/** Activate before content migrateBlocks backfills (B1 / EmDash playbook). */
function isPreBackfillSchemaOp(op: MigrationOp): boolean {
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

function fail(
	code: Extract<ApplyResult, { ok: false }>["code"],
	message: string,
	exitCode: 1 | 2 | 3,
	messages: string[] = [message],
): ApplyResult {
	return { ok: false, code, message, messages, exitCode };
}

/** Ledger step key invariant for {@link PhaseSessionCtx.doneSteps}. */
export function phaseStepKey(migrationId: string, stepIndex: number): string {
	return `${migrationId}:${stepIndex}`;
}

function defaultLoadCustomModule(
	kitRoot: string | undefined,
): BackfillCtx["loadCustomModule"] | undefined {
	if (!kitRoot) return undefined;
	return async (modulePath: string) => {
		const absolute = resolvePath(kitRoot, modulePath);
		return import(pathToFileURL(absolute).href);
	};
}

/**
 * Session-scoped state for {@link runPhases}. Built once per ApplySession apply;
 * callers learn migration + this ctx — not fail helpers, step keys, or backfill wiring.
 */
export type PhaseSessionCtx = {
	fenceToken: number;
	options: ApplyEngineOptions;
	/** Keys via {@link phaseStepKey}; mutated as steps complete. */
	doneSteps: Set<string>;
	messages: string[];
	ports: Pick<ApplySessionPorts, "plugin" | "client" | "content" | "applyOp">;
	hooks: ApplySessionHooks;
	renewLock: () => Promise<void>;
};

type StepLedgerFailArgs = {
	plugin: PluginClient;
	fenceToken: number;
	migration: MigrationDocument;
	environment: string;
	stepIndex: number;
	lastError: string;
	failMessage: string;
};

/** Record step+migration failed in the ledger, then return an apply failure. */
async function failAfterStepError(args: StepLedgerFailArgs): Promise<ApplyResult> {
	const { plugin, fenceToken, migration, environment, stepIndex, lastError, failMessage } = args;
	await plugin.ledgerRecordStep({
		fenceToken,
		environment,
		migrationId: migration.id,
		stepIndex,
		status: "failed",
		lastError,
	});
	await plugin.ledgerRecordMigration({
		fenceToken,
		id: migration.id,
		checksum: migration.checksum,
		status: "failed",
		environment,
		lastError,
	});
	return fail("apply", failMessage, 1);
}

function pluginLedgerFail(errorMessage: string): ApplyResult {
	return fail("plugin", errorMessage, 1, [errorMessage]);
}

/**
 * Internal ApplySession seam: expand → activate → backfills → dataPreconditions → remaining ops.
 * Returns a failure ApplyResult, or null when the migration's phases completed.
 */
export async function runPhases(
	migration: MigrationDocument,
	ctx: PhaseSessionCtx,
): Promise<ApplyResult | null> {
	const { fenceToken, options, doneSteps, messages, ports, hooks } = ctx;
	const renewLock = coalesceRenew(ctx.renewLock);
	const { plugin, client, content, applyOp } = ports;
	const environment = options.environment;
	const locales = options.locales ?? [];
	const idempotencyEnabled = resolveIdempotencyEnabled(
		options.idempotencyKeys !== undefined
			? { idempotencyKeys: options.idempotencyKeys }
			: undefined,
	);
	const loadCustomModule = hooks.loadCustomModule ?? defaultLoadCustomModule(options.kitRoot);

	const assertPrecondition = hooks.assertDataPrecondition ?? defaultAssertDataPrecondition;
	const backfillMode = options.backfillMode ?? "http";
	const backfillRunner =
		hooks.backfillRunner ??
		createBackfillRunner({
			mode: backfillMode,
			...(options.backfillPageSize !== undefined ? { pageSize: options.backfillPageSize } : {}),
			...(options.backfillConcurrency !== undefined
				? { concurrency: options.backfillConcurrency }
				: {}),
		});
	const checkpointStore =
		backfillMode === "batched"
			? createPluginBackfillCheckpointStore(plugin, fenceToken, environment)
			: undefined;
	const backfillCtxBase: BackfillCtx = {
		locales,
		content,
		idempotencyEnabled,
		renewLock,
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
		if (doneSteps.has(phaseStepKey(migration.id, i))) {
			return null;
		}

		await renewLock();

		const op = migration.ops[i];
		if (!op) return null;
		try {
			if (op.op === "createRelation") {
				const skipped = await plugin.ledgerRecordStep({
					fenceToken,
					environment,
					migrationId: migration.id,
					stepIndex: i,
					status: "skipped",
					lastError: "createRelation has no public REST",
				});
				if (!skipped.ok) {
					return pluginLedgerFail(skipped.error.message);
				}
				doneSteps.add(phaseStepKey(migration.id, i));
				return null;
			}

			await applyOp(op, client, {
				migrationId: migration.id,
				stepIndex: i,
				idempotencyEnabled,
			});
			const recorded = await plugin.ledgerRecordStep({
				fenceToken,
				environment,
				migrationId: migration.id,
				stepIndex: i,
				status: "applied",
			});
			if (!recorded.ok) {
				return pluginLedgerFail(recorded.error.message);
			}
			doneSteps.add(phaseStepKey(migration.id, i));
			return null;
		} catch (err) {
			const lastError = err instanceof Error ? err.message : String(err);
			return failAfterStepError({
				plugin,
				fenceToken,
				migration,
				environment,
				stepIndex: i,
				lastError,
				failMessage: `Migration ${migration.id} step ${i} failed: ${lastError}`,
			});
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
		if (doneSteps.has(phaseStepKey(migration.id, backfillStepIndex))) {
			continue;
		}

		try {
			await renewLock();
			const backfillCtx: BackfillCtx = {
				...backfillCtxBase,
				checkpointKey: {
					migrationId: migration.id,
					stepIndex: backfillStepIndex,
				},
			};
			const report = await backfillRunner.run(step, backfillCtx);
			for (const draft of report.preservedDrafts) {
				messages.push(formatDraftPreservedLine(draft));
			}
			if (report.errors.length > 0) {
				const lastError = report.errors.map((e) => `${e.id}: ${e.message}`).join("; ");
				return failAfterStepError({
					plugin,
					fenceToken,
					migration,
					environment,
					stepIndex: backfillStepIndex,
					lastError,
					failMessage: `Migration ${migration.id} backfill ${step.id} failed: ${lastError}`,
				});
			}

			await renewLock();
			const recorded = await plugin.ledgerRecordStep({
				fenceToken,
				environment,
				migrationId: migration.id,
				stepIndex: backfillStepIndex,
				status: "applied",
			});
			if (!recorded.ok) {
				return pluginLedgerFail(recorded.error.message);
			}
			doneSteps.add(phaseStepKey(migration.id, backfillStepIndex));
		} catch (err) {
			const lastError = err instanceof Error ? err.message : String(err);
			return failAfterStepError({
				plugin,
				fenceToken,
				migration,
				environment,
				stepIndex: backfillStepIndex,
				lastError,
				failMessage: `Migration ${migration.id} backfill ${step.id} failed: ${lastError}`,
			});
		}
	}

	const dataPreconditions = migration.dataPreconditions ?? [];
	for (const pre of dataPreconditions) {
		try {
			await renewLock();
			const preResult = await assertPrecondition(pre, {
				locales,
				content: {
					listContent: (params) => content.listContent(params),
					getContent: (params) => content.getContent(params),
				},
				renewLock,
			});
			if (!preResult.ok) {
				const lastError = preResult.message;
				await plugin.ledgerRecordMigration({
					fenceToken,
					id: migration.id,
					checksum: migration.checksum,
					status: "failed",
					environment,
					lastError,
				});
				return fail(
					"apply",
					`Migration ${migration.id} data precondition ${pre.id} failed: ${lastError}`,
					1,
				);
			}
		} catch (err) {
			const lastError = err instanceof Error ? err.message : String(err);
			await plugin.ledgerRecordMigration({
				fenceToken,
				id: migration.id,
				checksum: migration.checksum,
				status: "failed",
				environment,
				lastError,
			});
			return fail(
				"apply",
				`Migration ${migration.id} data precondition ${pre.id} failed: ${lastError}`,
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
