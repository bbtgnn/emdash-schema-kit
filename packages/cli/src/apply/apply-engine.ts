import { randomUUID as nodeRandomUUID } from "node:crypto";
import { resolve as resolvePath } from "node:path";
import { pathToFileURL } from "node:url";
import type { MigrationDocument, SnapshotDocument } from "@bbtgnn/emdash-schema-kit-core";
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
import { runMigrationPhases } from "./phase-runner.js";
import { isProductionEnvironment } from "./staging-rehearsal.js";
import type {
	ApplyEngineOptions,
	ApplyResult,
	ApplySession,
	ApplySessionHooks,
	ApplySessionPorts,
	CreateApplySessionInput,
} from "./types.js";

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
	hooks: ApplySessionHooks,
): Promise<{ ok: true; fenceToken: number } | { ok: false; result: ApplyResult }> {
	const now = hooks.now ?? Date.now;
	const sleep = hooks.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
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

function defaultLoadCustomModule(
	kitRoot: string | undefined,
): BackfillCtx["loadCustomModule"] | undefined {
	if (!kitRoot) return undefined;
	return async (modulePath: string) => {
		const absolute = resolvePath(kitRoot, modulePath);
		return import(pathToFileURL(absolute).href);
	};
}

async function applyWithSession(
	migrations: MigrationDocument[],
	snapshot: SnapshotDocument,
	options: ApplyEngineOptions,
	ports: ApplySessionPorts,
	hooks: ApplySessionHooks,
): Promise<ApplyResult> {
	const holderId = options.holderId ?? (hooks.randomUUID ?? nodeRandomUUID)();
	const ttlMs = options.lockTtlMs ?? DEFAULT_LOCK_TTL_MS;
	const renewEveryMs = options.renewEveryMs ?? DEFAULT_RENEW_EVERY_MS;
	const now = hooks.now ?? Date.now;
	const messages: string[] = [];
	const evaluateP03 = hooks.evaluateP03 ?? defaultEvaluateP03;
	if (!options.locales || options.locales.length === 0) {
		return fail(
			"usage",
			"locales required (pass resolveLocales result; refuse empty / invented defaults)",
			1,
		);
	}
	const locales = options.locales;
	const isProduction = isProductionEnvironment(options.environment);
	const loadCustomModule = hooks.loadCustomModule ?? defaultLoadCustomModule(options.kitRoot);
	const idempotencyEnabled = resolveIdempotencyEnabled(
		options.idempotencyKeys !== undefined
			? { idempotencyKeys: options.idempotencyKeys }
			: undefined,
	);

	const lock = await acquireWithOptionalWait(ports.plugin, holderId, ttlMs, options, hooks);
	if (!lock.ok) return lock.result;

	const fenceToken = lock.fenceToken;
	let lastRenewAt = now();

	const renewLock = async () => {
		lastRenewAt = await maybeRenew(
			ports.plugin,
			holderId,
			fenceToken,
			ttlMs,
			lastRenewAt,
			renewEveryMs,
			now,
		);
	};

	try {
		const ledgerRes = await ports.plugin.ledgerGet({ environment: options.environment });
		if (!ledgerRes.ok) {
			return fail("plugin", ledgerRes.error.message, 1, [ledgerRes.error.message]);
		}

		const ledgerMigrations = ledgerRes.migrations;
		const ledgerSteps = ledgerRes.steps;

		const gate = checksumGate(migrations, ledgerMigrations);
		if (!gate.ok) {
			return fail("checksum", gate.errors[0] ?? "Checksum gate failed", 1, gate.errors);
		}

		if (shouldBaseline(ledgerMigrations, await ports.fetchLiveNormalized(), snapshot)) {
			const baselinedMigrationIds: string[] = [];
			for (const migration of migrations) {
				await renewLock();
				const recorded = await ports.plugin.ledgerRecordMigration({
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

			const live = await ports.fetchLiveNormalized();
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
					...(ports.stagingLedger !== undefined ? { stagingLedger: ports.stagingLedger } : {}),
					deps: { schemaClient: ports.client },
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

			const phaseFail = await runMigrationPhases({
				migration,
				fenceToken,
				environment: options.environment,
				locales,
				options,
				idempotencyEnabled,
				doneSteps,
				stepKey,
				messages,
				plugin: ports.plugin,
				client: ports.client,
				applyOp: ports.applyOp,
				hooks,
				loadCustomModule,
				renewLock,
				fail,
			});
			if (phaseFail) return phaseFail;

			const recordedMig = await ports.plugin.ledgerRecordMigration({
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

		const live = await ports.fetchLiveNormalized();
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
		await ports.plugin.lockRelease({ holderId, fenceToken }).catch(() => undefined);
	}
}

/**
 * Deep apply module: lock, checksum, baseline, P-03, PhaseRunner, ledger, drift.
 * Callers learn `session.apply(migrations, snapshot)` — not lock/phase/P-03 injectables.
 */
export function createApplySession(input: CreateApplySessionInput): ApplySession {
	const hooks = input.hooks ?? {};
	return {
		apply(migrations, snapshot) {
			return applyWithSession(migrations, snapshot, input.options, input.ports, hooks);
		},
	};
}
