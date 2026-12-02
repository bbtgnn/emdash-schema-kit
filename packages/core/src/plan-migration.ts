import { classifyChanges } from "./classify/classify.js";
import { GUIDANCE } from "./classify/messages.js";
import {
	detectAmbiguousRenameScopes,
	detectRenameCandidates,
	resolveRenameCandidates,
} from "./classify/rename-candidates.js";
import { diffSnapshots } from "./diff/diff-snapshots.js";
import type { SnapshotDocument } from "./dsl/types.js";
import { orderOps } from "./ops/order-ops.js";
import type {
	ClassifiedOp,
	DeferredContractNote,
	DeferredMigrateBlocksNote,
	RenameCandidate,
	RenameHints,
	UnsupportedChange,
} from "./ops/types.js";

const DEFERRED_MIGRATE_BLOCKS_MESSAGE =
	"Schema activate does not migrate stored blocks. After deploying a dual renderer, run a migrateBlocks backfill (--backfill-migrate-blocks / hints) per collection. See docs/backfills-playbook.md (block versions).";

function unsupportedOpGuidance(op: ClassifiedOp): string {
	switch (op.op) {
		case "deleteBlockType":
			return GUIDANCE.unsupportedBlockDelete;
		case "deleteRelation":
		case "updateRelation":
			return GUIDANCE.unsupportedRelationEdit;
		default:
			return "This operation is not supported in v1 migrations.";
	}
}

export type PlanMigrationOptions = {
	hints?: RenameHints;
};

export type PlanMigrationResult = {
	ops: ClassifiedOp[];
	unsupported: UnsupportedChange[];
	renameCandidates: RenameCandidate[];
	needsDataMigration: ClassifiedOp[];
	destructive: ClassifiedOp[];
	deferredContract: DeferredContractNote[];
	/** Soft notes when activateBlockTypeVersion is present; not auto-emitted as backfills. */
	deferredMigrateBlocks: DeferredMigrateBlocksNote[];
	unresolvedRenames: RenameCandidate[];
};

/**
 * Core diff→classify→order facade. Generate CLI composes this inside MigrationPlanner
 * (`planMigrationGenerate`); rewrite / block / destructive confirmation live there, not here.
 */
export function planMigration(
	from: SnapshotDocument,
	to: SnapshotDocument,
	options?: PlanMigrationOptions,
): PlanMigrationResult {
	const diff = diffSnapshots(from, to);
	let { ops, unsupported } = classifyChanges(diff.changes);

	const renameCandidates = detectRenameCandidates(diff.changes);
	for (const scope of detectAmbiguousRenameScopes(diff.changes)) {
		const summary =
			scope.kind === "field"
				? `ambiguous rename in collection ${scope.collectionSlug}`
				: "ambiguous collection delete+create";
		unsupported.push({
			reason: "ambiguous-rename",
			guidance: GUIDANCE.renameAmbiguous,
			changeSummary: summary,
		});
	}
	const resolved = resolveRenameCandidates({
		ops,
		candidates: renameCandidates,
		...(options?.hints !== undefined ? { hints: options.hints } : {}),
	});
	ops = resolved.ops;

	for (const candidate of resolved.unresolved) {
		if (renameCandidates.some((r) => r === candidate)) {
			// Keep delete+create ops; CLI will fail generate
		}
	}

	const needsDataMigration = ops.filter((o) => o.class === "needs-data-migration");
	const destructive = ops.filter((o) => o.class === "destructive");
	const unsupportedOps = ops.filter((o) => o.class === "unsupported");
	for (const op of unsupportedOps) {
		unsupported.push({
			reason: `op-${op.op}`,
			guidance: unsupportedOpGuidance(op),
			changeSummary: op.op,
		});
	}
	ops = ops.filter((o) => o.class !== "unsupported");

	const ordered = orderOps(ops);

	const deferredMigrateBlocks: DeferredMigrateBlocksNote[] = [];
	const seenActivate = new Set<string>();
	for (const op of ordered) {
		if (op.op !== "activateBlockTypeVersion") continue;
		if (seenActivate.has(op.blockTypeSlug)) continue;
		seenActivate.add(op.blockTypeSlug);
		deferredMigrateBlocks.push({
			blockTypeSlug: op.blockTypeSlug,
			message: DEFERRED_MIGRATE_BLOCKS_MESSAGE,
		});
	}

	return {
		ops: ordered,
		unsupported,
		renameCandidates,
		needsDataMigration,
		destructive,
		deferredContract: resolved.deferredContract,
		deferredMigrateBlocks,
		unresolvedRenames: resolved.unresolved,
	};
}
