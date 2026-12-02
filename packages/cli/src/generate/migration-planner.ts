import {
	type BackfillStep,
	buildMigration,
	type DataPrecondition,
	type DeferredMigrateBlocksNote,
	GUIDANCE,
	type MigrationDocument,
	type MigrationOp,
	planMigration,
	type RenameHints,
	renameCandidateGuidance,
	type SnapshotDocument,
	schemasEqual,
} from "@bbtgnn/emdash-schema-kit-core";
import {
	type ExpandPrereqMigration,
	findExpandPrerequisitesForDeletes,
} from "../apply/expand-prereq.js";
import { isNeedsDataBacked } from "../backfill/needs-data-backed.js";
import { derivePreconditionsForNeedsData } from "./backfill-flags.js";
import {
	type ApprovedImpactInput,
	validateDestructiveConfirmation,
} from "./confirm-destructive.js";
import { rewriteNeedsDataFlips } from "./rewrite-needs-data.js";

/**
 * Deep generate-time planner: snapshots + declared inputs → document | blocked | noop.
 * Callers learn {@link planMigrationGenerate}; rewrite/block/destructive rules stay behind this seam.
 * Core {@link planMigration} remains the diff/classify facade used internally.
 */
export type MigrationPlannerInput = {
	from: SnapshotDocument;
	to: SnapshotDocument;
	migrationId: string;
	backfills?: BackfillStep[];
	dataPreconditions?: DataPrecondition[];
	renameHints?: RenameHints;
	/** `collection.field` → replacement slug for needs-data expand rewrite */
	replacements?: Record<string, string>;
	/** `--replace-field coll:old:new` values */
	replaceField?: string[];
	yesDestructive?: boolean;
	approvedImpact?: ApprovedImpactInput[];
	confirmedBy?: string;
	confirmedAt?: string;
	/** Earlier local migrations for `expandsFrom` (caller loads from FS). */
	earlierMigrations?: ExpandPrereqMigration[];
};

export type MigrationPlanResult =
	| { status: "noop"; message: string }
	| { status: "blocked"; messages: string[] }
	| {
			status: "ready";
			migration: MigrationDocument;
			tipSnapshot: SnapshotDocument;
			deferredMigrateBlocks?: DeferredMigrateBlocksNote[];
	  };

function snapshotBody(snapshot: SnapshotDocument) {
	const { checksum: _c, format: _f, formatVersion: _v, ...body } = snapshot;
	return body;
}

function snapshotsEquivalent(from: SnapshotDocument, to: SnapshotDocument): boolean {
	if (from.checksum === to.checksum) return true;
	return schemasEqual(snapshotBody(from), snapshotBody(to));
}

function collectBlockMessages(
	plan: ReturnType<typeof planMigration>,
	needsDataRewritable: boolean,
): string[] {
	const messages: string[] = [];
	if (plan.unsupported.length > 0) {
		for (const u of plan.unsupported) {
			messages.push(u.guidance);
		}
	}
	if (plan.needsDataMigration.length > 0 && !needsDataRewritable) {
		for (const op of plan.needsDataMigration) {
			if (op.op === "updateField" && op.patch.required !== undefined) {
				messages.push(GUIDANCE.needsDataRequired);
			} else if (op.op === "updateField" && op.patch.unique !== undefined) {
				messages.push(GUIDANCE.needsDataUnique);
			} else if (op.op === "updateField" && op.patch.translatable === false) {
				messages.push(GUIDANCE.needsDataTranslatable);
			} else {
				messages.push(
					"Changes require a content backfill migration (M7) before generate can proceed.",
				);
			}
		}
	}
	if (plan.unresolvedRenames.length > 0) {
		messages.push(renameCandidateGuidance());
		for (const c of plan.unresolvedRenames) {
			if (c.kind === "field") {
				messages.push(
					`Rename candidate: collection ${c.collectionSlug} field ${c.deletedSlug} → ${c.createdSlug}`,
				);
			} else {
				messages.push(`Rename candidate: collection ${c.deletedSlug} → ${c.createdSlug}`);
			}
		}
	}
	return [...new Set(messages)];
}

/**
 * Plan a generate outcome without FS I/O.
 * @see MigrationPlannerInput
 */
export function planMigrationGenerate(input: MigrationPlannerInput): MigrationPlanResult {
	const backfillsIn = input.backfills ?? [];
	const dataPreconditionsIn = input.dataPreconditions ?? [];
	const schemaUnchanged = snapshotsEquivalent(input.from, input.to);

	if (schemaUnchanged) {
		if (backfillsIn.length === 0) {
			return { status: "noop", message: "No changes." };
		}
		const migration = buildMigration({
			id: input.migrationId,
			from: input.from,
			to: input.to,
			ops: [],
			backfills: backfillsIn,
			...(dataPreconditionsIn.length > 0 ? { dataPreconditions: dataPreconditionsIn } : {}),
		});
		return {
			status: "ready",
			migration,
			tipSnapshot: input.to,
		};
	}

	const plan = planMigration(
		input.from,
		input.to,
		input.renameHints ? { hints: input.renameHints } : undefined,
	);

	const candidatePres = derivePreconditionsForNeedsData(
		plan.needsDataMigration,
		dataPreconditionsIn,
	);
	const needsDataRewritable =
		plan.needsDataMigration.length > 0 &&
		isNeedsDataBacked({
			format: "emdash-schema-kit.migration",
			formatVersion: 1,
			id: "candidate",
			fromSnapshot: input.from.checksum,
			toSnapshot: input.to.checksum,
			destructive: false,
			ops: plan.ops,
			backfills: backfillsIn,
			dataPreconditions: candidatePres,
		});

	const blocked = collectBlockMessages(plan, needsDataRewritable);
	if (blocked.length > 0) {
		return { status: "blocked", messages: blocked };
	}
	if (plan.ops.length === 0 && backfillsIn.length === 0) {
		return { status: "blocked", messages: [GUIDANCE.emptyMigrationPlan] };
	}

	let ops: MigrationOp[] = plan.ops;
	let backfills = backfillsIn;
	let dataPreconditions: DataPrecondition[] =
		needsDataRewritable || dataPreconditionsIn.length > 0
			? derivePreconditionsForNeedsData(plan.ops, dataPreconditionsIn)
			: dataPreconditionsIn;
	let deferredContract = [...plan.deferredContract];
	const deferredMigrateBlocks: DeferredMigrateBlocksNote[] = [...plan.deferredMigrateBlocks];
	let tipSnapshot = input.to;

	if (needsDataRewritable) {
		const rewritten = rewriteNeedsDataFlips({
			from: input.from,
			to: input.to,
			ops: plan.ops,
			backfills,
			dataPreconditions,
			...(input.replacements !== undefined ? { replacements: input.replacements } : {}),
			...(input.replaceField !== undefined ? { replaceField: input.replaceField } : {}),
		});
		ops = rewritten.ops;
		backfills = rewritten.backfills;
		dataPreconditions = rewritten.dataPreconditions;
		deferredContract = [...deferredContract, ...rewritten.deferredContract];
		tipSnapshot = rewritten.tipSnapshot;

		if (ops.some((o) => o.class === "needs-data-migration")) {
			return {
				status: "blocked",
				messages: [
					"needs-data-migration ops remained after expand rewrite; refuse in-place flips.",
				],
			};
		}
	}

	const destructiveConfirm = validateDestructiveConfirmation(ops, {
		yesDestructive: input.yesDestructive === true,
		...(input.approvedImpact !== undefined ? { approvedImpact: input.approvedImpact } : {}),
		...(input.confirmedBy !== undefined ? { confirmedBy: input.confirmedBy } : {}),
		...(input.confirmedAt !== undefined ? { confirmedAt: input.confirmedAt } : {}),
	});
	if (!destructiveConfirm.ok) {
		return { status: "blocked", messages: [destructiveConfirm.error] };
	}

	const expandsFrom = findExpandPrerequisitesForDeletes(ops, input.earlierMigrations ?? []);

	const migration = buildMigration({
		id: input.migrationId,
		from: input.from,
		to: tipSnapshot,
		ops,
		...(destructiveConfirm.approval !== undefined ? { approval: destructiveConfirm.approval } : {}),
		...(deferredContract.length ? { deferredContract } : {}),
		...(deferredMigrateBlocks.length ? { deferredMigrateBlocks } : {}),
		...(expandsFrom.length > 0 ? { expandsFrom } : {}),
		...(backfills.length > 0 ? { backfills } : {}),
		...(dataPreconditions.length > 0 ? { dataPreconditions } : {}),
	});

	return {
		status: "ready",
		migration,
		tipSnapshot,
		...(deferredMigrateBlocks.length ? { deferredMigrateBlocks } : {}),
	};
}
