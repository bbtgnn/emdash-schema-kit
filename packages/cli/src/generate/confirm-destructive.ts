import {
	type ClassifiedOp,
	type DestructiveDeleteOp,
	destructiveDeletePolicy,
	destructiveOpTargetKey,
	isDestructiveDeleteOp,
	type MigrationApproval,
} from "@bbtgnn/emdash-schema-kit-core";
import { type ApprovalImpactMatchEntry, bindDeletes } from "../apply/approval-impact.js";

export type ApprovedImpactInput = {
	opIndex?: number;
	op?: "deleteField" | "deleteCollection" | "deleteMenu";
	collection?: string;
	field?: string;
	menu?: string;
	maxNonEmptyValues: number;
};

export type DestructiveConfirmResult =
	| { ok: true; approval?: MigrationApproval }
	| { ok: false; error: string };

/** Flat CLI `--approved-impact` → ApprovalImpact match rows (infer op from field/menu). */
function toMatchEntries(impact: ApprovedImpactInput[]): ApprovalImpactMatchEntry[] {
	const entries: ApprovalImpactMatchEntry[] = [];
	for (const entry of impact) {
		const op =
			entry.op ??
			(entry.menu !== undefined
				? "deleteMenu"
				: entry.field !== undefined
					? "deleteField"
					: "deleteCollection");
		const base = {
			...(entry.opIndex !== undefined ? { opIndex: entry.opIndex } : {}),
			maxNonEmptyValues: entry.maxNonEmptyValues,
		};
		if (op === "deleteMenu") {
			if (entry.menu === undefined) continue;
			entries.push({ ...base, op: "deleteMenu", target: { menu: entry.menu } });
			continue;
		}
		if (op === "deleteField") {
			if (entry.collection === undefined || entry.field === undefined) continue;
			entries.push({
				...base,
				op: "deleteField",
				target: { collection: entry.collection, field: entry.field },
			});
			continue;
		}
		if (entry.collection === undefined) continue;
		entries.push({
			...base,
			op: "deleteCollection",
			target: { collection: entry.collection },
		});
	}
	return entries;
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
	if (op.op === "deleteMenu") {
		return {
			opIndex,
			op: "deleteMenu",
			target: { menu: op.menuName },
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
				row.op.class === "destructive" && isDestructiveDeleteOp(row.op),
		);

	if (deletes.length === 0) {
		return { ok: true };
	}

	if (!options.yesDestructive) {
		return {
			ok: false,
			error:
				"Destructive changes detected (deleteField/deleteCollection/deleteMenu). Re-run with --yes-destructive and --approved-impact.",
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
		const { op } = bound.unbound;
		return {
			ok: false,
			error: `No approved impact entry for destructive op ${op.op} at ${destructiveOpTargetKey(op)}`,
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
			return { ok: false, error: maxOk.reason };
		}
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
