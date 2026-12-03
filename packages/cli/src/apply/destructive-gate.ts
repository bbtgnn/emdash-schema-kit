import {
	type DestructiveDeleteOp,
	type DestructiveImpact,
	destructiveDeletePolicy,
	destructiveOpTargetKey,
	isDestructiveDeleteOp,
	type MigrationDocument,
	type MigrationOp,
	type SnapshotDocument,
} from "@bbtgnn/emdash-schema-kit-core";
import type { ListContentClient } from "../content/port.js";
import type { MigrationRecord } from "../plugin/plugin-client.js";
import { bindDeletes } from "./approval-impact.js";
import { assertDestructiveDeletesAbsentFromSnapshot } from "./definitions-absent.js";
import { resolveExpandPrerequisites } from "./expand-prereq.js";
import { type CountDestructiveImpactDeps, countDestructiveImpact } from "./impact-counter.js";
import { assertStagingApplied } from "./staging-rehearsal.js";

export type P03CheckId =
	| "approval"
	| "impact"
	| "expand"
	| "definitions"
	| "staging"
	| "backup-ref";

export type P03CheckStatus = "pass" | "fail" | "n/a";

export type P03CheckResult = {
	check: P03CheckId;
	status: P03CheckStatus;
	message: string;
};

export type P03CheckFailure = {
	check: P03CheckId;
	message: string;
};

export type EvaluateP03Result =
	| { ok: true; checks: P03CheckResult[] }
	| { ok: false; failed: P03CheckFailure[]; checks: P03CheckResult[] };

export type EvaluateP03Deps = {
	countImpact?: (
		op: DestructiveDeleteOp,
		locales: string[],
		deps: CountDestructiveImpactDeps,
	) => Promise<DestructiveImpact>;
	/** Content seam for live impact counts; callers build adapters at the edge. */
	contentClient?: ListContentClient;
};

export type EvaluateP03Context = {
	migration: MigrationDocument;
	localMigrations: MigrationDocument[];
	tipSnapshot: SnapshotDocument;
	locales: string[];
	/** From `--backup-ref` or `BACKUP_REF`. */
	backupRef?: string | null;
	isProduction: boolean;
	/** Target env ledger (for expand applied status). */
	targetLedger: MigrationRecord[];
	/** Staging ledger rows; null/undefined means unavailable. */
	stagingLedger?: MigrationRecord[] | null;
	deps?: EvaluateP03Deps;
};

/** Context for {@link runDestructiveGate}: P-03 evaluation plus human override flag. */
export type RunDestructiveGateContext = EvaluateP03Context & {
	/** Human override after Environment gate (`--approved-by`). */
	approvedBy?: string | null;
};

/** Domain refuse from DestructiveGate — ApplySession maps these to ApplyResult. */
export type DestructiveGateRefuse =
	| {
			code: "approval-required";
			message: string;
			messages: string[];
			failedChecks: P03CheckFailure[];
	  }
	| { code: "staging"; message: string }
	| { code: "usage"; message: string };

export type DestructiveGateDecision =
	| { proceed: true; approvedBy: string; backupRef: string }
	| { proceed: false; refuse: DestructiveGateRefuse };

function destructiveOps(ops: MigrationOp[]): DestructiveDeleteOp[] {
	return ops.filter(isDestructiveDeleteOp);
}

function checkApproval(migration: MigrationDocument): P03CheckResult {
	const deletes = migration.ops
		.map((op, index) => ({ op, index }))
		.filter(
			(row): row is { op: DestructiveDeleteOp; index: number } =>
				row.op.class === "destructive" && isDestructiveDeleteOp(row.op),
		);

	if (deletes.length === 0) {
		return { check: "approval", status: "n/a", message: "no destructive deletes" };
	}

	const approval = migration.approval;
	if (!approval?.impact?.length) {
		return {
			check: "approval",
			status: "fail",
			message: "missing approval.impact covering destructive ops",
		};
	}

	const bound = bindDeletes(deletes, approval.impact);
	if (!bound.ok) {
		const deleteOp = bound.unbound.op;
		return {
			check: "approval",
			status: "fail",
			message: `approval.impact missing entry for ${deleteOp.op} ${destructiveOpTargetKey(deleteOp)}`,
		};
	}

	for (const binding of bound.bindings) {
		const deleteRow = deletes.find((row) => row.index === binding.deleteIndex);
		if (!deleteRow) continue;
		const maxOk = destructiveDeletePolicy.assertApprovalMax(
			deleteRow.op,
			binding.entry.maxNonEmptyValues,
		);
		if (!maxOk.ok) {
			return { check: "approval", status: "fail", message: maxOk.reason };
		}
	}

	return {
		check: "approval",
		status: "pass",
		message: `approval covers ${deletes.length} destructive op(s)`,
	};
}

async function checkImpact(ctx: EvaluateP03Context): Promise<P03CheckResult> {
	const approval = ctx.migration.approval;
	if (!approval?.impact?.length) {
		return {
			check: "impact",
			status: "fail",
			message: "cannot verify impact without approval.impact",
		};
	}

	const countImpact = ctx.deps?.countImpact ?? countDestructiveImpact;
	const lines: string[] = [];
	for (const entry of approval.impact) {
		const op: DestructiveDeleteOp =
			entry.op === "deleteField"
				? {
						op: "deleteField",
						class: "destructive",
						collectionSlug: entry.target.collection,
						fieldSlug: entry.target.field,
					}
				: entry.op === "deleteMenu"
					? {
							op: "deleteMenu",
							class: "destructive",
							menuName: entry.target.menu,
						}
					: {
							op: "deleteCollection",
							class: "destructive",
							collectionSlug: entry.target.collection,
						};

		const maxOk = destructiveDeletePolicy.assertApprovalMax(op, entry.maxNonEmptyValues);
		if (!maxOk.ok) {
			return { check: "impact", status: "fail", message: maxOk.reason };
		}

		let impact: DestructiveImpact;
		if (!destructiveDeletePolicy.requiresLiveContentCount(op)) {
			impact = destructiveDeletePolicy.zeroImpact(ctx.locales);
		} else {
			const content = ctx.deps?.contentClient;
			if (!content) {
				return {
					check: "impact",
					status: "fail",
					message: "content client required for live impact counts",
				};
			}
			impact = await countImpact(op, ctx.locales, { content });
		}

		const localeSummary = Object.entries(impact.perLocale)
			.map(([locale, count]) => `${locale}=${count}`)
			.join(", ");
		const target = destructiveOpTargetKey(op);

		if (impact.total > entry.maxNonEmptyValues) {
			return {
				check: "impact",
				status: "fail",
				message: `${target} total=${impact.total} > max=${entry.maxNonEmptyValues} (${localeSummary})`,
			};
		}
		lines.push(`${target} total=${impact.total}≤${entry.maxNonEmptyValues}`);
	}

	return { check: "impact", status: "pass", message: lines.join("; ") };
}

function checkExpand(ctx: EvaluateP03Context): P03CheckResult {
	const resolved = resolveExpandPrerequisites(ctx.migration, ctx.localMigrations);
	if (resolved === "n/a") {
		return { check: "expand", status: "n/a", message: "expand: n/a (pure delete)" };
	}

	const missing: string[] = [];
	for (const id of resolved) {
		const row = ctx.targetLedger.find((r) => r.id === id);
		if (!row || (row.status !== "applied" && row.status !== "baselined")) {
			missing.push(id);
		}
	}
	if (missing.length > 0) {
		return {
			check: "expand",
			status: "fail",
			message: `expand prerequisites not applied on target: ${missing.join(", ")}`,
		};
	}
	return {
		check: "expand",
		status: "pass",
		message: `expand prerequisites applied: ${resolved.join(", ")}`,
	};
}

function checkDefinitions(ctx: EvaluateP03Context): P03CheckResult {
	const result = assertDestructiveDeletesAbsentFromSnapshot(ctx.migration.ops, ctx.tipSnapshot);
	if (!result.ok) {
		return { check: "definitions", status: "fail", message: result.reason };
	}
	return {
		check: "definitions",
		status: "pass",
		message: "deleted elements absent from tip snapshot",
	};
}

function checkStaging(ctx: EvaluateP03Context): P03CheckResult {
	if (!ctx.isProduction) {
		return {
			check: "staging",
			status: "n/a",
			message: "staging rehearsal skipped (non-production)",
		};
	}
	const result = assertStagingApplied(ctx.migration.id, ctx.migration.checksum, ctx.stagingLedger);
	if (!result.ok) {
		return { check: "staging", status: "fail", message: result.reason };
	}
	return {
		check: "staging",
		status: "pass",
		message: `staging ${result.status} with matching checksum`,
	};
}

function checkBackupRef(backupRef: string | null | undefined): P03CheckResult {
	if (typeof backupRef === "string" && backupRef.trim().length > 0) {
		return { check: "backup-ref", status: "pass", message: "backup-ref present" };
	}
	return {
		check: "backup-ref",
		status: "fail",
		message: "backup-ref required (--backup-ref or BACKUP_REF)",
	};
}

/**
 * Evaluate all six P-03 automated checks for a destructive migration.
 * Building block for {@link runDestructiveGate}; ApplySession must not call this.
 */
export async function evaluateP03(ctx: EvaluateP03Context): Promise<EvaluateP03Result> {
	const deletes = destructiveOps(ctx.migration.ops);
	if (deletes.length === 0 && !ctx.migration.destructive) {
		return {
			ok: true,
			checks: [
				{ check: "approval", status: "n/a", message: "not destructive" },
				{ check: "impact", status: "n/a", message: "not destructive" },
				{ check: "expand", status: "n/a", message: "not destructive" },
				{ check: "definitions", status: "n/a", message: "not destructive" },
				{ check: "staging", status: "n/a", message: "not destructive" },
				{ check: "backup-ref", status: "n/a", message: "not destructive" },
			],
		};
	}

	const checks: P03CheckResult[] = [
		checkApproval(ctx.migration),
		await checkImpact(ctx),
		checkExpand(ctx),
		checkDefinitions(ctx),
		checkStaging(ctx),
		checkBackupRef(ctx.backupRef),
	];

	const failed: P03CheckFailure[] = checks
		.filter((c) => c.status === "fail")
		.map((c) => ({ check: c.check, message: c.message }));

	if (failed.length > 0) {
		return { ok: false, failed, checks };
	}
	return { ok: true, checks };
}

function resolveBackupRef(backupRef: string | null | undefined): string | undefined {
	const raw = backupRef?.trim();
	return raw && raw.length > 0 ? raw : undefined;
}

/**
 * P-03 proceed / refuse over an evaluation (plan §3 / §7.5).
 * Owns approved-by override, production staging hard gate, and backup-ref evidence.
 */
export function decideDestructiveGate(
	migrationId: string,
	gate: EvaluateP03Result,
	opts: {
		approvedBy?: string | null;
		backupRef?: string | null;
		isProduction: boolean;
	},
): DestructiveGateDecision {
	const backupRef = resolveBackupRef(opts.backupRef);
	const approvedByFlag = opts.approvedBy?.trim();

	if (gate.ok) {
		if (!backupRef) {
			// evaluateP03 should have failed backup-ref; belt-and-suspenders.
			return {
				proceed: false,
				refuse: {
					code: "usage",
					message: "backup-ref required for destructive apply (--backup-ref or BACKUP_REF)",
				},
			};
		}
		return { proceed: true, approvedBy: "p03-auto", backupRef };
	}

	const stagingFailed = gate.failed.some((f) => f.check === "staging");
	const backupFailed = gate.failed.some((f) => f.check === "backup-ref");

	if (approvedByFlag) {
		if (opts.isProduction && stagingFailed) {
			const staging = gate.checks.find((c) => c.check === "staging");
			return {
				proceed: false,
				refuse: {
					code: "staging",
					message: `Production staging hard gate failed: ${staging?.message ?? "staging rehearsal failed"}`,
				},
			};
		}
		if (!backupRef || backupFailed) {
			return {
				proceed: false,
				refuse: {
					code: "usage",
					message: "backup-ref required for destructive apply (--backup-ref or BACKUP_REF)",
				},
			};
		}
		return { proceed: true, approvedBy: approvedByFlag, backupRef };
	}

	const stderr = formatApprovalRequiredStderr(migrationId, gate.checks);
	return {
		proceed: false,
		refuse: {
			code: "approval-required",
			message: `approval-required: migration ${migrationId}`,
			messages: stderr.split("\n"),
			failedChecks: gate.failed,
		},
	};
}

/**
 * Deep P-03 gate: evaluate checks then decide proceed | refuse.
 * ApplySession maps refuse → ApplyResult; it does not re-learn staging/backup-ref.
 */
export async function runDestructiveGate(
	ctx: RunDestructiveGateContext,
): Promise<DestructiveGateDecision> {
	const gate = await evaluateP03(ctx);
	return decideDestructiveGate(ctx.migration.id, gate, {
		...(ctx.approvedBy !== undefined ? { approvedBy: ctx.approvedBy } : {}),
		...(ctx.backupRef !== undefined ? { backupRef: ctx.backupRef } : {}),
		isProduction: ctx.isProduction,
	});
}

/**
 * Format machine-friendly + human stderr for exit 3 (plan §3.7).
 */
export function formatApprovalRequiredStderr(
	migrationId: string,
	checks: P03CheckResult[],
): string {
	const lines = [`approval-required: migration ${migrationId}`];
	for (const check of checks) {
		lines.push(`- ${check.check}: ${check.status} — ${check.message}`);
	}
	return lines.join("\n");
}
