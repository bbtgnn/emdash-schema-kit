import { randomUUID as nodeRandomUUID } from "node:crypto";
import type { MigrationDocument, SnapshotDocument } from "@bbtgnn/emdash-schema-kit-core";
import { createMigrationInventory } from "../inventory/migration-inventory.js";
import { classifyMigrationPhase, selectPendingForPhase } from "../migrate/migrate-phase.js";
import type { PluginClient, StepRecord } from "../plugin/plugin-client.js";
import { shouldBaseline } from "./baseline.js";
import {
	type DestructiveGateDecision,
	runDestructiveGate as defaultRunDestructiveGate,
	type P03CheckFailure,
} from "./destructive-gate.js";
import { type PhaseSessionCtx, phaseStepKey, runPhases } from "./phase-runner.js";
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

function isDoneStep(status: StepRecord["status"]): boolean {
	return status === "applied" || status === "skipped";
}

function migrationHasNeedsData(migration: MigrationDocument): boolean {
	return migration.ops.some((op) => op.class === "needs-data-migration");
}

function resolveBackupRef(options: ApplyEngineOptions): string | undefined {
	const raw = options.backupRef?.trim();
	return raw && raw.length > 0 ? raw : undefined;
}

/** Map DestructiveGate refuse → ApplyResult; ApplySession learns no P-03 check ids. */
function mapDestructiveRefuse(
	decision: Extract<DestructiveGateDecision, { proceed: false }>,
): ApplyResult {
	const refuse = decision.refuse;
	switch (refuse.code) {
		case "approval-required":
			return fail("approval-required", refuse.message, 3, refuse.messages, {
				failedChecks: refuse.failedChecks,
			});
		case "staging":
			return fail("staging", refuse.message, 1);
		case "usage":
			return fail("usage", refuse.message, 1);
	}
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
	const runDestructiveGate = hooks.runDestructiveGate ?? defaultRunDestructiveGate;
	if (!options.locales || options.locales.length === 0) {
		return fail(
			"usage",
			"locales required (pass resolveLocales result; refuse empty / invented defaults)",
			1,
		);
	}
	const locales = options.locales;
	const isProduction = isProductionEnvironment(options.environment);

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

		const inventory = createMigrationInventory(migrations, ledgerMigrations);
		if (!inventory.checksum.ok) {
			return fail(
				"checksum",
				inventory.checksum.errors[0] ?? "Checksum gate failed",
				1,
				inventory.checksum.errors,
			);
		}

		if (
			shouldBaseline(ledgerMigrations, (await ports.fetchLiveNormalized()).normalized, snapshot)
		) {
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

			const live = (await ports.fetchLiveNormalized()).normalized;
			if (!inventory.assessDrift(live, snapshot).ok) {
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

		const pending = inventory.pending;
		let toApply = pending;
		if (options.phase !== undefined) {
			const selected = selectPendingForPhase(pending, options.phase);
			if (!selected.ok) {
				return fail("usage", selected.message, 1);
			}
			toApply = selected.selected;
			if (toApply.length === 0) {
				messages.push(`Phase ${options.phase} had no pending work`);
				return {
					ok: true,
					status: "noop",
					appliedMigrationIds: [],
					baselinedMigrationIds: [],
					messages,
					exitCode: 0,
				};
			}
		}

		const doneSteps = new Set(
			ledgerSteps
				.filter((s) => isDoneStep(s.status))
				.map((s) => phaseStepKey(s.migrationId, s.stepIndex)),
		);

		const phaseCtx: PhaseSessionCtx = {
			fenceToken,
			options,
			doneSteps,
			messages,
			ports: {
				plugin: ports.plugin,
				client: ports.client,
				content: ports.content,
				applyOp: ports.applyOp,
			},
			hooks,
			renewLock,
		};

		const appliedMigrationIds: string[] = [];

		for (const migration of toApply) {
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

			if (classifyMigrationPhase(migration) === "post") {
				const decision = await runDestructiveGate({
					migration,
					localMigrations: migrations,
					tipSnapshot: snapshot,
					locales,
					backupRef: resolveBackupRef(options) ?? null,
					...(options.approvedBy !== undefined ? { approvedBy: options.approvedBy } : {}),
					isProduction,
					targetLedger: ledgerMigrations,
					...(ports.stagingLedger !== undefined ? { stagingLedger: ports.stagingLedger } : {}),
					deps: { contentClient: ports.content },
				});
				if (!decision.proceed) {
					return mapDestructiveRefuse(decision);
				}
				destructiveEvidence = {
					approvedBy: decision.approvedBy,
					backupRef: decision.backupRef,
				};
			}

			const phaseFail = await runPhases(migration, phaseCtx);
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

		// Phase filter can leave later pendings (e.g. contract); tip snapshot is only valid once the queue drains.
		const skipTipDrift =
			options.phase !== undefined && pending.some((m) => !appliedMigrationIds.includes(m.id));
		if (!skipTipDrift) {
			const live = (await ports.fetchLiveNormalized()).normalized;
			const drift = inventory.assessDrift(live, snapshot);
			if (!drift.ok) {
				const detail = drift.lines.length > 0 ? `: ${drift.lines.join("; ")}` : "";
				return fail(
					"drift",
					`Live schema does not match committed snapshot after migrate${detail}`,
					1,
				);
			}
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
 * Deep apply module: lock, MigrationInventory, baseline, DestructiveGate, runPhases, ledger.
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
