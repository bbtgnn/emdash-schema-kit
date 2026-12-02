import type {
	MigrationApproval,
	MigrationDocument,
	MigrationOp,
	OpClass,
} from "@bbtgnn/emdash-schema-kit-core";
import { schemasEqualIgnoringRelations } from "../apply/baseline.js";
import { checksumGate } from "../apply/checksum-gate.js";
import { fetchLiveNormalized } from "../apply/fetch-live.js";
import { countDestructiveImpact, type DestructiveDeleteOp } from "../apply/impact-counter.js";
import { driftDiffLines } from "../check/run-check-env.js";
import { createSchemaKitClient } from "../client.js";
import { createOpenApiContentPort } from "../content/openapi.js";
import type { ListContentClient } from "../content/port.js";
import { resolveAuth } from "../env/resolve-auth.js";
import { type ResolvedLocales, resolveLocales } from "../env/resolve-locales.js";
import { resolvePaths } from "../fs/paths.js";
import { listMigrationIds, readMigration, readSnapshot } from "../fs/read-write.js";
import type { MigrationRecord, PluginClient } from "../plugin/plugin-client.js";
import { createPluginClient } from "../plugin/plugin-client.js";
import type {
	PlanOpImpact,
	PlanOpSummary,
	PlanPendingMigration,
	PlanReport,
	PlanResult,
	RunPlanOptions,
} from "./plan-report.js";
import { renderPlanMarkdown } from "./render-plan-markdown.js";

const DEFAULT_KIT_VERSION = "0.0.0";

function isTerminalMigrationStatus(status: MigrationRecord["status"]): boolean {
	return status === "applied" || status === "baselined";
}

function summarizeOp(op: MigrationOp): PlanOpSummary {
	const classification: OpClass = op.class;
	switch (op.op) {
		case "createCollection":
			return {
				kind: op.op,
				classification,
				summary: `create collection \`${op.collection.slug}\``,
			};
		case "deleteCollection":
			return {
				kind: op.op,
				classification,
				summary: `delete collection \`${op.collectionSlug}\``,
			};
		case "updateCollection":
			return {
				kind: op.op,
				classification,
				summary: `update collection \`${op.collectionSlug}\``,
			};
		case "reorderCollections":
			return { kind: op.op, classification, summary: "reorder collections" };
		case "createField":
			return {
				kind: op.op,
				classification,
				summary: `create field \`${op.collectionSlug}.${op.field.slug}\``,
			};
		case "deleteField":
			return {
				kind: op.op,
				classification,
				summary: `delete field \`${op.collectionSlug}.${op.fieldSlug}\``,
			};
		case "updateField":
			return {
				kind: op.op,
				classification,
				summary: `update field \`${op.collectionSlug}.${op.fieldSlug}\``,
			};
		case "retypeField":
			return {
				kind: op.op,
				classification,
				summary: `retype field \`${op.collectionSlug}.${op.fieldSlug}\` ${op.fromType} → ${op.toType}`,
			};
		case "reorderFields":
			return {
				kind: op.op,
				classification,
				summary: `reorder fields on \`${op.collectionSlug}\``,
			};
		case "createBlockType":
			return {
				kind: op.op,
				classification,
				summary: `create block type \`${op.blockType.slug}\``,
			};
		case "deleteBlockType":
			return {
				kind: op.op,
				classification,
				summary: `delete block type \`${op.blockTypeSlug}\``,
			};
		case "compatibleUpdateBlockType":
			return {
				kind: op.op,
				classification,
				summary: `update block type \`${op.blockTypeSlug}\``,
			};
		case "createBlockTypeVersion":
			return {
				kind: op.op,
				classification,
				summary: `create block type version \`${op.blockTypeSlug}@${op.version}\``,
			};
		case "activateBlockTypeVersion":
			return {
				kind: op.op,
				classification,
				summary: `activate block type version \`${op.blockTypeSlug}@${op.version}\``,
			};
		case "createRelation":
			return {
				kind: op.op,
				classification,
				summary: `create relation \`${op.relation.slug}\``,
			};
		case "deleteRelation":
			return {
				kind: op.op,
				classification,
				summary: `delete relation \`${op.relationSlug}\``,
			};
		case "updateRelation":
			return {
				kind: op.op,
				classification,
				summary: `update relation \`${op.relationSlug}\``,
			};
	}
}

function isDestructiveDeleteOp(op: MigrationOp): op is DestructiveDeleteOp {
	return op.op === "deleteField" || op.op === "deleteCollection";
}

function impactTarget(op: DestructiveDeleteOp): string {
	return op.op === "deleteField" ? `${op.collectionSlug}.${op.fieldSlug}` : op.collectionSlug;
}

function approvedMaxForOp(
	approval: MigrationApproval | undefined,
	op: DestructiveDeleteOp,
	opIndex: number,
): number | undefined {
	const impact = approval?.impact;
	if (!impact?.length) return undefined;

	const covers = (entry: MigrationApproval["impact"][number]): boolean => {
		if (entry.op !== op.op) return false;
		if (op.op === "deleteField") {
			return entry.target.collection === op.collectionSlug && entry.target.field === op.fieldSlug;
		}
		return entry.target.collection === op.collectionSlug && entry.target.field === undefined;
	};

	const byIndex = impact.find((entry) => entry.opIndex === opIndex && covers(entry));
	if (byIndex) return byIndex.maxNonEmptyValues;
	const byTarget = impact.find(covers);
	return byTarget?.maxNonEmptyValues;
}

function pendingFromLedger(
	migrations: MigrationDocument[],
	ledger: MigrationRecord[],
): PlanPendingMigration[] {
	const doneIds = new Set(
		ledger.filter((m) => isTerminalMigrationStatus(m.status)).map((m) => m.id),
	);
	return migrations
		.filter((m) => !doneIds.has(m.id))
		.map((m) => ({
			id: m.id,
			destructive: m.destructive || m.ops.some((op) => op.class === "destructive"),
			opCount: m.ops.length,
			ops: m.ops.map(summarizeOp),
		}));
}

async function attachDestructiveImpacts(
	pending: PlanPendingMigration[],
	migrations: MigrationDocument[],
	locales: string[],
	content: ListContentClient,
): Promise<PlanPendingMigration[]> {
	const byId = new Map(migrations.map((m) => [m.id, m]));
	const out: PlanPendingMigration[] = [];

	for (const row of pending) {
		if (!row.destructive) {
			out.push(row);
			continue;
		}
		const doc = byId.get(row.id);
		if (!doc) {
			out.push(row);
			continue;
		}

		const impacts: PlanOpImpact[] = [];
		for (let i = 0; i < doc.ops.length; i += 1) {
			const op = doc.ops[i];
			if (!op || !isDestructiveDeleteOp(op)) continue;

			const target = impactTarget(op);
			const approvedMax = approvedMaxForOp(doc.approval, op, i);
			try {
				const counted = await countDestructiveImpact(op, locales, { content });
				impacts.push({
					op: op.op,
					target,
					perLocale: counted.perLocale,
					total: counted.total,
					...(approvedMax !== undefined ? { approvedMax } : {}),
				});
			} catch (err) {
				impacts.push({
					op: op.op,
					target,
					perLocale: {},
					total: 0,
					...(approvedMax !== undefined ? { approvedMax } : {}),
					error: err instanceof Error ? err.message : String(err),
				});
			}
		}

		out.push(impacts.length > 0 ? { ...row, impacts } : row);
	}

	return out;
}

function ledgerSummary(
	ledger: MigrationRecord[],
	gate: ReturnType<typeof checksumGate>,
): PlanReport["ledger"] {
	return {
		applied: ledger.filter((m) => m.status === "applied").length,
		baselined: ledger.filter((m) => m.status === "baselined").length,
		failed: ledger.filter((m) => m.status === "failed").length,
		checksumOk: gate.ok,
		checksumErrors: gate.ok ? [] : gate.errors,
	};
}

async function loadLocalMigrations(root: string): Promise<MigrationDocument[]> {
	const paths = resolvePaths(root);
	const ids = await listMigrationIds(paths);
	const docs: MigrationDocument[] = [];
	for (const id of ids) {
		docs.push(await readMigration(paths, id));
	}
	return docs;
}

export type RunPlanDeps = {
	createPlugin?: (auth: { baseUrl: string; token: string }) => PluginClient;
	fetchLive?: (auth: {
		baseUrl: string;
		token: string;
	}) => Promise<Awaited<ReturnType<typeof fetchLiveNormalized>>>;
	/** Inject content client for destructive impact counts (tests). */
	createContentClient?: (auth: { baseUrl: string; token: string }) => ListContentClient;
	resolveLocales?: (root: string) => Promise<ResolvedLocales>;
};

/**
 * Read-only plan: ledger pending + classifications + checksum + drift (no lock).
 */
export async function runPlan(
	options: RunPlanOptions,
	deps: RunPlanDeps = {},
): Promise<PlanResult> {
	const root = options.root ?? process.cwd();
	const kitVersion = options.kitVersion ?? DEFAULT_KIT_VERSION;

	let auth: ReturnType<typeof resolveAuth>;
	try {
		auth = resolveAuth({
			environment: options.environment,
			...(options.env !== undefined ? { env: options.env } : {}),
		});
	} catch (err) {
		return {
			ok: false,
			errors: [err instanceof Error ? err.message : String(err)],
			exitCode: 1,
		};
	}

	const paths = resolvePaths(root);
	let snapshot: Awaited<ReturnType<typeof readSnapshot>>;
	try {
		snapshot = await readSnapshot(paths);
	} catch (err) {
		return {
			ok: false,
			errors: [err instanceof Error ? err.message : String(err)],
			exitCode: 1,
		};
	}
	if (!snapshot) {
		return { ok: false, errors: ["Missing committed schema/snapshot.json"], exitCode: 1 };
	}

	let migrations: MigrationDocument[];
	try {
		migrations = await loadLocalMigrations(root);
	} catch (err) {
		return {
			ok: false,
			errors: [err instanceof Error ? err.message : String(err)],
			exitCode: 1,
		};
	}

	const plugin =
		deps.createPlugin?.({ baseUrl: auth.baseUrl, token: auth.token }) ??
		createPluginClient({ baseUrl: auth.baseUrl, token: auth.token });

	const ledger = await plugin.ledgerGet({ environment: auth.environment });
	if (!ledger.ok) {
		return { ok: false, errors: [ledger.error.message], exitCode: 1 };
	}

	const gate = checksumGate(migrations, ledger.migrations);
	let pending = pendingFromLedger(migrations, ledger.migrations);

	if (pending.some((p) => p.destructive)) {
		const localesResolved = (await deps.resolveLocales?.(root)) ?? (await resolveLocales(root));
		const content =
			deps.createContentClient?.({ baseUrl: auth.baseUrl, token: auth.token }) ??
			createOpenApiContentPort(
				createSchemaKitClient({ baseUrl: auth.baseUrl, token: auth.token }),
			);
		pending = await attachDestructiveImpacts(pending, migrations, localesResolved.locales, content);
	}

	let driftOk = true;
	let driftLines: string[] = [];
	try {
		const live =
			(await deps.fetchLive?.({ baseUrl: auth.baseUrl, token: auth.token })) ??
			(await fetchLiveNormalized(
				createSchemaKitClient({ baseUrl: auth.baseUrl, token: auth.token }),
			));
		driftOk = schemasEqualIgnoringRelations(live, snapshot);
		if (!driftOk) {
			driftLines = driftDiffLines(live, snapshot);
		}
	} catch (err) {
		return {
			ok: false,
			errors: [err instanceof Error ? err.message : String(err)],
			exitCode: 1,
		};
	}

	const report: PlanReport = {
		environment: auth.environment,
		siteUrl: auth.baseUrl,
		kitVersion,
		drift: { ok: driftOk, lines: driftLines },
		ledger: ledgerSummary(ledger.migrations, gate),
		pending,
		localMigrationIds: migrations.map((m) => m.id),
	};

	const markdown = renderPlanMarkdown(report);
	const json = `${JSON.stringify(report, null, 2)}\n`;
	return { ok: true, report, markdown, json };
}
