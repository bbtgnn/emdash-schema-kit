import type { MigrationDocument, OpClass } from "@bbtgnn/emdash-schema-kit-core";

export type PlanOpSummary = {
	kind: string;
	classification: OpClass;
	summary: string;
};

/** Live impact for one destructive delete op (plan §5). */
export type PlanOpImpact = {
	op: "deleteField" | "deleteCollection";
	/** Display target: `posts.legacy` or collection slug. */
	target: string;
	perLocale: Record<string, number>;
	total: number;
	/** From migration.approval.impact when present. */
	approvedMax?: number;
	/** Content API / count failure; plan still succeeds. */
	error?: string;
};

export type PlanPendingMigration = {
	id: string;
	destructive: boolean;
	opCount: number;
	ops: PlanOpSummary[];
	/** Present only when the pending migration has destructive delete ops. */
	impacts?: PlanOpImpact[];
};

export type PlanLedgerSummary = {
	applied: number;
	baselined: number;
	failed: number;
	checksumOk: boolean;
	checksumErrors: string[];
};

export type PlanDriftSummary = {
	ok: boolean;
	lines: string[];
};

export type PlanReport = {
	environment: string;
	siteUrl: string;
	kitVersion: string;
	drift: PlanDriftSummary;
	ledger: PlanLedgerSummary;
	pending: PlanPendingMigration[];
	/** Full local migration docs (optional for JSON consumers). */
	localMigrationIds: string[];
};

export type PlanResult =
	| { ok: true; report: PlanReport; markdown: string; json: string }
	| { ok: false; errors: string[]; exitCode: 1 };

export type RunPlanOptions = {
	environment: string;
	root?: string;
	env?: NodeJS.ProcessEnv;
	format?: "markdown" | "json";
	kitVersion?: string;
};

export type { MigrationDocument };
