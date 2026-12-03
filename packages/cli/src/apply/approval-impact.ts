import type { MigrationApproval, MigrationApprovalImpact } from "@bbtgnn/emdash-schema-kit-core";
import type { DestructiveDeleteOp } from "./impact-counter.js";

/** One row of `MigrationApproval.impact` (P-03 cover / max matching). */
export type ApprovalImpactEntry = MigrationApproval["impact"][number];

/**
 * Impact row for cover/bind matching. `opIndex` optional so generate-time CLI
 * `--approved-impact` (flat collection/field, often no index) can bind via the
 * same rules as stored approval rows. Target remains discriminated by `op`.
 */
export type ApprovalImpactMatchEntry =
	| (Omit<Extract<MigrationApprovalImpact, { op: "deleteField" }>, "opIndex"> & {
			opIndex?: number;
	  })
	| (Omit<Extract<MigrationApprovalImpact, { op: "deleteCollection" }>, "opIndex"> & {
			opIndex?: number;
	  })
	| (Omit<Extract<MigrationApprovalImpact, { op: "deleteMenu" }>, "opIndex"> & {
			opIndex?: number;
	  });

export type BindDeletesResult =
	| {
			ok: true;
			bindings: Array<{
				deleteIndex: number;
				entryIndex: number;
				entry: ApprovalImpactMatchEntry;
			}>;
	  }
	| { ok: false; unbound: { op: DestructiveDeleteOp; index: number } };

/**
 * Whether an approval.impact entry covers a destructive delete op (op + target).
 * Shared by plan (display max), DestructiveGate (P-03 approval bind), and
 * generate-time confirm-destructive (CLI impact → approval).
 */
export function covers(entry: ApprovalImpactMatchEntry, op: DestructiveDeleteOp): boolean {
	if (entry.op !== op.op) return false;
	if (entry.op === "deleteField" && op.op === "deleteField") {
		return entry.target.collection === op.collectionSlug && entry.target.field === op.fieldSlug;
	}
	if (entry.op === "deleteMenu" && op.op === "deleteMenu") {
		return entry.target.menu === op.menuName;
	}
	if (entry.op === "deleteCollection" && op.op === "deleteCollection") {
		return entry.target.collection === op.collectionSlug;
	}
	return false;
}

/**
 * Approved max for a delete: prefer opIndex+cover, then cover-only. Non-exclusive
 * (plan display); gate uses {@link bindDeletes} for exclusive assignment.
 */
export function resolveMax(
	impact: ApprovalImpactMatchEntry[] | undefined,
	op: DestructiveDeleteOp,
	opIndex: number,
): number | undefined {
	if (!impact?.length) return undefined;

	const byIndex = impact.find((entry) => entry.opIndex === opIndex && covers(entry, op));
	if (byIndex) return byIndex.maxNonEmptyValues;
	const byTarget = impact.find((entry) => covers(entry, op));
	return byTarget?.maxNonEmptyValues;
}

/**
 * Exclusively bind each destructive delete to one unused approval.impact entry
 * (opIndex+cover, then cover-only). Used by DestructiveGate P-03 and generate-time
 * confirm-destructive after CLI impact is normalized to match entries.
 */
export function bindDeletes(
	deletes: Array<{ op: DestructiveDeleteOp; index: number }>,
	impact: ApprovalImpactMatchEntry[],
): BindDeletesResult {
	const used = new Set<number>();
	const bindings: Array<{
		deleteIndex: number;
		entryIndex: number;
		entry: ApprovalImpactMatchEntry;
	}> = [];

	for (const { op, index } of deletes) {
		let entryIndex = impact.findIndex(
			(entry, i) => !used.has(i) && entry.opIndex === index && covers(entry, op),
		);
		if (entryIndex < 0) {
			entryIndex = impact.findIndex((entry, i) => !used.has(i) && covers(entry, op));
		}
		if (entryIndex < 0) {
			return { ok: false, unbound: { op, index } };
		}
		const entry = impact[entryIndex];
		if (entry === undefined) {
			return { ok: false, unbound: { op, index } };
		}
		used.add(entryIndex);
		bindings.push({ deleteIndex: index, entryIndex, entry });
	}

	return { ok: true, bindings };
}
