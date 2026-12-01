import { randomUUID as nodeRandomUUID } from "node:crypto";
import { resolve as resolvePath } from "node:path";
import { pathToFileURL } from "node:url";
import type { MigrationDocument, MigrationOp } from "@bbtgnn/emdash-schema-kit-core";
import { createBackfillContentClient as defaultCreateBackfillContentClient } from "../backfill/content-client.js";
import { createBackfillExecutor } from "../backfill/executors/create.js";
import { createPluginBackfillCheckpointStore } from "../backfill/plugin-checkpoint-store.js";
import { assertDataPrecondition as defaultAssertDataPrecondition } from "../backfill/precondition.js";
import { runBackfillStep as defaultRunBackfillStep } from "../backfill/runner.js";
import type { BackfillCtx } from "../backfill/types.js";
import { resolveIdempotencyEnabled } from "../idempotency/resolve.js";
import type { MigrationRecord, PluginClient, StepRecord } from "../plugin/plugin-client.js";
import { schemasEqualIgnoringRelations, shouldBaseline } from "./baseline.js";
import { checksumGate } from "./checksum-gate.js";
import {
	evaluateP03 as defaultEvaluateP03,
	type EvaluateP03Result,
	formatApprovalRequiredStderr,
	type P03CheckFailure,
} from "./destructive-gate.js";
import { isProductionEnvironment } from "./staging-rehearsal.js";
import type { ApplyDeps, ApplyEngineOptions, ApplyResult, RunApplyInput } from "./types.js";
import { BACKFILL_LEDGER_STEP_BASE } from "./types.js";

const DEFAULT_WAIT_MS = 60_000;
const DEFAULT_RENEW_EVERY_MS = 60_000;
const DEFAULT_LOCK_TTL_MS = 300_000;
const ACQUIRE_POLL_MS = 1_000;

function fail(
	code: Extract<ApplyResult, { ok: false }>["code"],
	message: string,
	exitCode: 1 | 2 | 3,
	messages: string[] = [message],
	extra?: { failedChecks?: P03CheckFailure[] },
): ApplyResult {
	return {
		ok: false,
		code,
		message,
		messages,
		exitCode,
		...(extra?.failedChecks !== undefined ? { failedChecks: extra.failedChecks } : {}),
	};
}

function isTerminalMigrationStatus(status: MigrationRecord["status"]): boolean {
	return status === "applied" || status === "baselined";
}

function isDoneStep(status: StepRecord["status"]): boolean {
	return status === "applied" || status === "skipped";
}

function migrationHasNeedsData(migration: MigrationDocument): boolean {
	return migration.ops.some((op) => op.class === "needs-data-migration");
}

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

function migrationIsDestructive(migration: MigrationDocument): boolean {
	return migration.destructive || migration.ops.some((op) => op.class === "destructive");
}

function resolveBackupRef(options: ApplyEngineOptions): string | undefined {
	const raw = options.backupRef?.trim();
	return raw && raw.length > 0 ? raw : undefined;
}

/**
 * P-03 gate decision for a destructive migration (plan §3 / §7.5).
 */
function decideDestructiveGate(
	migrationId: string,
	gate: EvaluateP03Result,
	options: ApplyEngineOptions,
	isProduction: boolean,
):
	| { proceed: true; approvedBy: string; backupRef: string }
	| { proceed: false; result: ApplyResult } {
	const backupRef = resolveBackupRef(options);
	const approvedByFlag = options.approvedBy?.trim();

	if (gate.ok) {
		if (!backupRef) {
			// evaluateP03 should have failed backup-ref; belt-and-suspenders.
			return {
				proceed: false,
				result: fail(
					"usage",
					"backup-ref required for destructive apply (--backup-ref or BACKUP_REF)",
					1,
				),
			};
		}
		return { proceed: true, approvedBy: "p03-auto", backupRef };
	}

	const stagingFailed = gate.failed.some((f) => f.check === "staging");
	const backupFailed = gate.failed.some((f) => f.check === "backup-ref");

	if (approvedByFlag) {
		if (isProduction && stagingFailed) {
			const staging = gate.checks.find((c) => c.check === "staging");
			return {
				proceed: false,
				result: fail(
					"staging",
					`Production staging hard gate failed: ${staging?.message ?? "staging rehearsal failed"}`,
					1,
				),
			};
		}
		if (!backupRef || backupFailed) {
			return {
				proceed: false,
				result: fail(
					"usage",
					"backup-ref required for destructive apply (--backup-ref or BACKUP_REF)",
					1,
				),
			};
		}
		return { proceed: true, approvedBy: approvedByFlag, backupRef };
	}

	const stderr = formatApprovalRequiredStderr(migrationId, gate.checks);
	return {
		proceed: false,
		result: fail(
			"approval-required",
			`approval-required: migration ${migrationId}`,
			3,
			stderr.split("\n"),
			{
				failedChecks: gate.failed,
			},
		),
	};
}

async function acquireWithOptionalWait(
	plugin: PluginClient,
	holderId: string,
	ttlMs: number,
	options: ApplyEngineOptions,
	deps: ApplyDeps,
): Promise<{ ok: true; fenceToken: number } | { ok: false; result: ApplyResult }> {
	const now = deps.now ?? Date.now;
	const sleep = deps.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
	const deadline = now() + (options.waitMs ?? DEFAULT_WAIT_MS);

	for (;;) {
		const acquired = await plugin.lockAcquire({ holderId, ttlMs });
		if (!acquired.ok) {
			return {
				ok: false,
				result: fail("plugin", acquired.error.message, 1, [acquired.error.message]),
			};
		}
		if (acquired.acquired && typeof acquired.fenceToken === "number") {
			return { ok: true, fenceToken: acquired.fenceToken };
		}
		if (!options.wait || now() >= deadline) {
			return {
				ok: false,
				result: fail("locked", "Migration lock is held by another migrator", 2),
			};
		}
		await sleep(ACQUIRE_POLL_MS);
	}
}

async function maybeRenew(
	plugin: PluginClient,
	holderId: string,
	fenceToken: number,
	ttlMs: number,
	lastRenewAt: number,
	renewEveryMs: number,
	now: () => number,
): Promise<number> {
	if (now() - lastRenewAt < renewEveryMs) return lastRenewAt;
	const renewed = await plugin.lockRenew({ holderId, fenceToken, ttlMs });
	if (!renewed.ok || !renewed.renewed) {
		throw new Error(renewed.ok ? "Lock renew failed" : renewed.error.message);
	}
	return now();
}

function formatDraftPreservedLine(entry: {
	collection: string;
	id: string;
	locale?: string;
}): string {
	const localePart = entry.locale ? ` locale=${entry.locale}` : "";
	return `backfill-report: draft-preserved ${entry.collection}/${entry.id}${localePart}`;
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
 * Apply algorithm §7: lock, checksum, baseline, P-03 destructive gate,
 * backfills → dataPreconditions → schema ops, ledger, drift.
 */
export async function runApply(input: RunApplyInput): Promise<ApplyResult> {
	const { migrations, snapshot, options, deps } = input;
	const holderId = options.holderId ?? (deps.randomUUID ?? nodeRandomUUID)();
	const ttlMs = options.lockTtlMs ?? DEFAULT_LOCK_TTL_MS;
	const renewEveryMs = options.renewEveryMs ?? DEFAULT_RENEW_EVERY_MS;
	const now = deps.now ?? Date.now;
	const messages: string[] = [];
	const evaluateP03 = deps.evaluateP03 ?? defaultEvaluateP03;
	const runBackfill = deps.runBackfillStep ?? defaultRunBackfillStep;
	const assertPrecondition = deps.assertDataPrecondition ?? defaultAssertDataPrecondition;
	const createContent = deps.createBackfillContentClient ?? defaultCreateBackfillContentClient;
	if (!options.locales || options.locales.length === 0) {
		return fail(
			"usage",
			"locales required (pass resolveLocales result; refuse empty / invented defaults)",
			1,
		);
	}
	const locales = options.locales;
	const isProduction = isProductionEnvironment(options.environment);
	const loadCustomModule = deps.loadCustomModule ?? defaultLoadCustomModule(options.kitRoot);
	const idempotencyEnabled = resolveIdempotencyEnabled(
		options.idempotencyKeys !== undefined
			? { idempotencyKeys: options.idempotencyKeys }
			: undefined,
	);

	const lock = await acquireWithOptionalWait(deps.plugin, holderId, ttlMs, options, deps);
	if (!lock.ok) return lock.result;

	const fenceToken = lock.fenceToken;
	let lastRenewAt = now();

	try {
		const ledgerRes = await deps.plugin.ledgerGet({ environment: options.environment });
		if (!ledgerRes.ok) {
			return fail("plugin", ledgerRes.error.message, 1, [ledgerRes.error.message]);
		}

		const ledgerMigrations = ledgerRes.migrations;
		const ledgerSteps = ledgerRes.steps;

		const gate = checksumGate(migrations, ledgerMigrations);
		if (!gate.ok) {
			return fail("checksum", gate.errors[0] ?? "Checksum gate failed", 1, gate.errors);
		}

		if (shouldBaseline(ledgerMigrations, await deps.fetchLiveNormalized(), snapshot)) {
			const baselinedMigrationIds: string[] = [];
			for (const migration of migrations) {
				lastRenewAt = await maybeRenew(
					deps.plugin,
					holderId,
					fenceToken,
					ttlMs,
					lastRenewAt,
					renewEveryMs,
					now,
				);
				const recorded = await deps.plugin.ledgerRecordMigration({
					fenceToken,
					id: migration.id,
					checksum: migration.checksum,
					status: "baselined",
					environment: options.environment,
				});
				if (!recorded.ok) {
					return fail("plugin", recorded.error.message, 1, [recorded.error.message]);
				}
				baselinedMigrationIds.push(migration.id);
			}
			messages.push(`Baselined ${baselinedMigrationIds.length} migration(s)`);

			const live = await deps.fetchLiveNormalized();
			if (!schemasEqualIgnoringRelations(live, snapshot)) {
				return fail("drift", "Live schema does not match committed snapshot after baseline", 1);
			}

			return {
				ok: true,
				status: "baselined",
				appliedMigrationIds: [],
				baselinedMigrationIds,
				messages,
				exitCode: 0,
			};
		}

		const doneIds = new Set(
			ledgerMigrations.filter((m) => isTerminalMigrationStatus(m.status)).map((m) => m.id),
		);
		const pending = migrations.filter((m) => !doneIds.has(m.id));
		const stepKey = (migrationId: string, stepIndex: number) => `${migrationId}:${stepIndex}`;
		const doneSteps = new Set(
			ledgerSteps
				.filter((s) => isDoneStep(s.status))
				.map((s) => stepKey(s.migrationId, s.stepIndex)),
		);

		const appliedMigrationIds: string[] = [];

		for (const migration of pending) {
			// EmDash 1.6.0 never unlocks in-place needs-data flips via PUT — refuse leftovers.
			// Generate must rewrite them to expand→backfill→contract before apply.
			if (migrationHasNeedsData(migration)) {
				return fail(
					"needs-data",
					`Migration ${migration.id} contains needs-data-migration ops; refuse REST PUT. Rewrite via expand→backfill→contract at generate (create replacement with constraints → backfill → delete old).`,
					1,
				);
			}

			let destructiveEvidence: { approvedBy: string; backupRef: string } | undefined;

			if (migrationIsDestructive(migration)) {
				const p03 = await evaluateP03({
					migration,
					localMigrations: migrations,
					tipSnapshot: snapshot,
					locales,
					backupRef: resolveBackupRef(options) ?? null,
					isProduction,
					targetLedger: ledgerMigrations,
					...(deps.stagingLedger !== undefined ? { stagingLedger: deps.stagingLedger } : {}),
					deps: { schemaClient: deps.client },
				});

				const decision = decideDestructiveGate(migration.id, p03, options, isProduction);
				if (!decision.proceed) {
					return decision.result;
				}
				destructiveEvidence = {
					approvedBy: decision.approvedBy,
					backupRef: decision.backupRef,
				};
			}

			const contentClient = createContent(deps.client);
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
					? createPluginBackfillCheckpointStore(deps.plugin, fenceToken)
					: undefined;
			const backfillCtxBase: BackfillCtx = {
				locales,
				content: contentClient,
				executor: backfillExecutor,
				idempotencyEnabled,
				...(loadCustomModule !== undefined ? { loadCustomModule } : {}),
				...(deps.sleep !== undefined ? { sleep: deps.sleep } : {}),
				...(options.backfillPageSize !== undefined ? { pageSize: options.backfillPageSize } : {}),
				...(options.backfillConcurrency !== undefined
					? { concurrency: options.backfillConcurrency }
					: {}),
				...(checkpointStore !== undefined ? { checkpointStore } : {}),
				resolveBlockTypeCurrentVersion: async (slug) => {
					const get = await deps.client.GET("/_emdash/api/schema/block-types/{slug}", {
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

				lastRenewAt = await maybeRenew(
					deps.plugin,
					holderId,
					fenceToken,
					ttlMs,
					lastRenewAt,
					renewEveryMs,
					now,
				);

				const op = migration.ops[i];
				if (!op) return null;
				try {
					if (op.op === "createRelation") {
						const skipped = await deps.plugin.ledgerRecordStep({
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

					await deps.applyOp(op, deps.client, {
						migrationId: migration.id,
						stepIndex: i,
						idempotencyEnabled,
					});
					const recorded = await deps.plugin.ledgerRecordStep({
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
					await deps.plugin.ledgerRecordStep({
						fenceToken,
						migrationId: migration.id,
						stepIndex: i,
						status: "failed",
						lastError: message,
					});
					await deps.plugin.ledgerRecordMigration({
						fenceToken,
						id: migration.id,
						checksum: migration.checksum,
						status: "failed",
						environment: options.environment,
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

				lastRenewAt = await maybeRenew(
					deps.plugin,
					holderId,
					fenceToken,
					ttlMs,
					lastRenewAt,
					renewEveryMs,
					now,
				);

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
						await deps.plugin.ledgerRecordStep({
							fenceToken,
							migrationId: migration.id,
							stepIndex: backfillStepIndex,
							status: "failed",
							lastError: message,
						});
						await deps.plugin.ledgerRecordMigration({
							fenceToken,
							id: migration.id,
							checksum: migration.checksum,
							status: "failed",
							environment: options.environment,
							lastError: message,
						});
						return fail(
							"apply",
							`Migration ${migration.id} backfill ${step.id} failed: ${message}`,
							1,
						);
					}

					const recorded = await deps.plugin.ledgerRecordStep({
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
					await deps.plugin.ledgerRecordStep({
						fenceToken,
						migrationId: migration.id,
						stepIndex: backfillStepIndex,
						status: "failed",
						lastError: message,
					});
					await deps.plugin.ledgerRecordMigration({
						fenceToken,
						id: migration.id,
						checksum: migration.checksum,
						status: "failed",
						environment: options.environment,
						lastError: message,
					});
					return fail(
						"apply",
						`Migration ${migration.id} backfill ${step.id} failed: ${message}`,
						1,
					);
				}
			}

			const dataPreconditions = migration.dataPreconditions ?? [];
			for (const pre of dataPreconditions) {
				lastRenewAt = await maybeRenew(
					deps.plugin,
					holderId,
					fenceToken,
					ttlMs,
					lastRenewAt,
					renewEveryMs,
					now,
				);
				const preResult = await assertPrecondition(pre, {
					locales,
					content: {
						listContent: (params) => contentClient.listContent(params),
						getContent: (params) => contentClient.getContent(params),
					},
				});
				if (!preResult.ok) {
					const message = preResult.message;
					await deps.plugin.ledgerRecordMigration({
						fenceToken,
						id: migration.id,
						checksum: migration.checksum,
						status: "failed",
						environment: options.environment,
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

			const recordedMig = await deps.plugin.ledgerRecordMigration({
				fenceToken,
				id: migration.id,
				checksum: migration.checksum,
				status: "applied",
				environment: options.environment,
				...(destructiveEvidence !== undefined
					? {
							approvedBy: destructiveEvidence.approvedBy,
							backupRef: destructiveEvidence.backupRef,
						}
					: {}),
			});
			if (!recordedMig.ok) {
				return fail("plugin", recordedMig.error.message, 1, [recordedMig.error.message]);
			}
			appliedMigrationIds.push(migration.id);
			messages.push(`Applied ${migration.id}`);
		}

		const live = await deps.fetchLiveNormalized();
		if (!schemasEqualIgnoringRelations(live, snapshot)) {
			return fail("drift", "Live schema does not match committed snapshot after migrate", 1);
		}

		return {
			ok: true,
			status: appliedMigrationIds.length === 0 ? "noop" : "applied",
			appliedMigrationIds,
			baselinedMigrationIds: [],
			messages,
			exitCode: 0,
		};
	} finally {
		await deps.plugin.lockRelease({ holderId, fenceToken }).catch(() => undefined);
	}
}
