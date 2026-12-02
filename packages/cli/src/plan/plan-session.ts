import type {
	MigrationApproval,
	MigrationDocument,
	MigrationOp,
	OpClass,
	SnapshotDocument,
} from "@bbtgnn/emdash-schema-kit-core";
import { countDestructiveImpact, type DestructiveDeleteOp } from "../apply/impact-counter.js";
import type { ListContentClient } from "../content/port.js";
import {
	type ChecksumGateResult,
	createMigrationInventory,
} from "../inventory/migration-inventory.js";
import type { MigrationRecord } from "../plugin/plugin-client.js";
import type {
	CreatePlanSessionInput,
	PlanOpImpact,
	PlanOpSummary,
	PlanPendingMigration,
	PlanReport,
	PlanResult,
	PlanSession,
	PlanSessionOptions,
	PlanSessionPorts,
} from "./plan-report.js";
import { renderPlanMarkdown } from "./render-plan-markdown.js";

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

function summarizePending(migrations: MigrationDocument[]): PlanPendingMigration[] {
	return migrations.map((m) => ({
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
	gate: ChecksumGateResult,
): PlanReport["ledger"] {
	return {
		applied: ledger.filter((m) => m.status === "applied").length,
		baselined: ledger.filter((m) => m.status === "baselined").length,
		failed: ledger.filter((m) => m.status === "failed").length,
		checksumOk: gate.ok,
		checksumErrors: gate.ok ? [] : gate.errors,
	};
}

async function planWithSession(
	migrations: MigrationDocument[],
	snapshot: SnapshotDocument,
	options: PlanSessionOptions,
	ports: PlanSessionPorts,
): Promise<PlanResult> {
	const ledger = await ports.plugin.ledgerGet({ environment: options.environment });
	if (!ledger.ok) {
		return { ok: false, errors: [ledger.error.message], exitCode: 1 };
	}

	const inventory = createMigrationInventory(migrations, ledger.migrations);
	let pending = summarizePending(inventory.pending);

	if (pending.some((p) => p.destructive)) {
		pending = await attachDestructiveImpacts(
			pending,
			migrations,
			options.locales,
			ports.content,
		);
	}

	let driftOk = true;
	let driftLines: string[] = [];
	try {
		const live = await ports.fetchLiveNormalized();
		const drift = inventory.assessDrift(live, snapshot);
		driftOk = drift.ok;
		if (!drift.ok) {
			driftLines = drift.lines;
		}
	} catch (err) {
		return {
			ok: false,
			errors: [err instanceof Error ? err.message : String(err)],
			exitCode: 1,
		};
	}

	const report: PlanReport = {
		environment: options.environment,
		siteUrl: options.siteUrl,
		kitVersion: options.kitVersion,
		drift: { ok: driftOk, lines: driftLines },
		ledger: ledgerSummary(ledger.migrations, inventory.checksum),
		pending,
		localMigrationIds: migrations.map((m) => m.id),
	};

	const markdown = renderPlanMarkdown(report);
	const json = `${JSON.stringify(report, null, 2)}\n`;
	return { ok: true, report, markdown, json };
}

/**
 * Deep plan module: MigrationInventory, op summaries, destructive impact, drift, report.
 * Callers learn `session.plan(migrations, snapshot)` — not summarize/impact/render injectables.
 */
export function createPlanSession(input: CreatePlanSessionInput): PlanSession {
	return {
		plan(migrations, snapshot) {
			return planWithSession(migrations, snapshot, input.options, input.ports);
		},
	};
}
