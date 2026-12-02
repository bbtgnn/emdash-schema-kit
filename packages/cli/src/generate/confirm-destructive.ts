import type { ClassifiedOp, MigrationApproval } from "@bbtgnn/emdash-schema-kit-core";
import {
	type ApprovalImpactMatchEntry,
	bindDeletes,
} from "../apply/approval-impact.js";
import type { DestructiveDeleteOp } from "../apply/impact-counter.js";

export type ApprovedImpactInput = {
	opIndex?: number;
	op?: "deleteField" | "deleteCollection";
	collection: string;
	field?: string;
	maxNonEmptyValues: number;
};

export type DestructiveConfirmResult =
	| { ok: true; approval?: MigrationApproval }
	| { ok: false; error: string };

/** Flat CLI `--approved-impact` → ApprovalImpact match rows (infer op from field). */
function toMatchEntries(impact: ApprovedImpactInput[]): ApprovalImpactMatchEntry[] {
	return impact.map((entry) => {
		const op =
			entry.op ?? (entry.field !== undefined ? "deleteField" : "deleteCollection");
		return {
			...(entry.opIndex !== undefined ? { opIndex: entry.opIndex } : {}),
			op,
			target: {
				collection: entry.collection,
				...(entry.field !== undefined ? { field: entry.field } : {}),
			},
			maxNonEmptyValues: entry.maxNonEmptyValues,
		};
	});
}

function approvalImpactFromBinding(
	op: DestructiveDeleteOp,
	opIndex: number,
	maxNonEmptyValues: number,
): MigrationApproval["impact"][number] {
	if (op.op === "deleteField") {
		return {
			opIndex,
			op: "deleteField",
			target: { collection: op.collectionSlug, field: op.fieldSlug },
			maxNonEmptyValues,
		};
	}
	return {
		opIndex,
		op: "deleteCollection",
		target: { collection: op.collectionSlug },
		maxNonEmptyValues,
	};
}

export function validateDestructiveConfirmation(
	ops: ClassifiedOp[],
	options: {
		yesDestructive: boolean;
		approvedImpact?: ApprovedImpactInput[];
		confirmedBy?: string;
		confirmedAt?: string;
	},
): DestructiveConfirmResult {
	const deletes = ops
		.map((op, index) => ({ op, index }))
		.filter(
			(row): row is { op: DestructiveDeleteOp; index: number } =>
				row.op.class === "destructive" &&
				(row.op.op === "deleteField" || row.op.op === "deleteCollection"),
		);

	if (deletes.length === 0) {
		return { ok: true };
	}

	if (!options.yesDestructive) {
		return {
			ok: false,
			error:
				"Destructive changes detected (deleteField/deleteCollection). Re-run with --yes-destructive and --approved-impact.",
		};
	}

	const impact = options.approvedImpact;
	if (!impact?.length) {
		return {
			ok: false,
			error:
				"Missing --approved-impact JSON listing each destructive target and maxNonEmptyValues.",
		};
	}

	const bound = bindDeletes(deletes, toMatchEntries(impact));
	if (!bound.ok) {
		const { op, index } = bound.unbound;
		const key =
			op.op === "deleteField"
				? `${op.collectionSlug}:${op.fieldSlug}`
				: `${op.collectionSlug}:`;
		return {
			ok: false,
			error: `No approved impact entry for destructive op ${op.op} at ${key}`,
		};
	}

	const matched: MigrationApproval["impact"] = deletes.map((row, i) => {
		const binding = bound.bindings[i]!;
		return approvalImpactFromBinding(row.op, row.index, binding.entry.maxNonEmptyValues);
	});

	const approval: MigrationApproval = {
		confirmedAt: options.confirmedAt ?? new Date().toISOString(),
		confirmedBy: options.confirmedBy ?? "cli-user",
		impact: matched,
	};

	return { ok: true, approval };
}
