import type {
	MigrationDocument,
	NormalizedSchema,
	OpClass,
	SnapshotDocument,
} from "@bbtgnn/emdash-schema-kit-core";
import type { ListContentClient } from "../content/port.js";
import type { PluginClient } from "../plugin/plugin-client.js";

export type PlanOpSummary = {
	kind: string;
	classification: OpClass;
	summary: string;
};

/** Live impact for one destructive delete op (plan §5). */
export type PlanOpImpact = {
	op: "deleteField" | "deleteCollection" | "deleteMenu";
	/** Display target: `posts.legacy`, collection slug, or menu name. */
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

/** Session options for {@link PlanSession}. Production callers (`runPlan`) supply these. */
export type PlanSessionOptions = {
	environment: string;
	siteUrl: string;
	kitVersion: string;
	/** Locales for destructive impact counts (from resolveLocales). */
	locales: string[];
};

/**
 * External ports for {@link PlanSession}. Production callers (`runPlan`) supply only these.
 * Ledger behind `plugin`; live schema behind `fetchLiveNormalized`; impact counts behind `content`.
 */
export type PlanSessionPorts = {
	plugin: PluginClient;
	fetchLiveNormalized: () => Promise<NormalizedSchema>;
	content: ListContentClient;
};

/** Deep plan module: one `plan` entry point over inventory → summarize → impact → drift → report. */
export type PlanSession = {
	plan(migrations: MigrationDocument[], snapshot: SnapshotDocument): Promise<PlanResult>;
};

export type CreatePlanSessionInput = {
	options: PlanSessionOptions;
	ports: PlanSessionPorts;
};

/** CLI edge options for {@link runPlan}: auth/FS wiring before PlanSession. */
export type RunPlanOptions = {
	environment: string;
	root?: string;
	env?: NodeJS.ProcessEnv;
	format?: "markdown" | "json";
	kitVersion?: string;
};

export type { MigrationDocument };
