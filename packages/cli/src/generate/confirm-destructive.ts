import type { ClassifiedOp, MigrationApproval } from "@bbtgnn/emdash-schema-kit-core";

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

function destructiveTargetKey(op: ClassifiedOp): string | null {
	if (op.op === "deleteField") {
		return `${op.collectionSlug}:${op.fieldSlug}`;
	}
	if (op.op === "deleteCollection") {
		return `${op.collectionSlug}:`;
	}
	return null;
}

function impactTargetKey(entry: ApprovedImpactInput): string {
	return `${entry.collection}:${entry.field ?? ""}`;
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
	const destructiveIndices = ops
		.map((op, index) => ({ op, index }))
		.filter(({ op }) => op.class === "destructive");

	if (destructiveIndices.length === 0) {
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

	const usedImpact = new Set<number>();
	const matched: MigrationApproval["impact"] = [];

	for (const { op, index: opIndex } of destructiveIndices) {
		const key = destructiveTargetKey(op);
		if (!key) continue;

		let entryIndex = impact.findIndex(
			(e, i) =>
				!usedImpact.has(i) &&
				(e.opIndex === undefined || e.opIndex === opIndex) &&
				impactTargetKey(e) === key &&
				(e.op === undefined || e.op === op.op),
		);

		if (entryIndex < 0) {
			entryIndex = impact.findIndex((e, i) => !usedImpact.has(i) && impactTargetKey(e) === key);
		}

		if (entryIndex < 0) {
			return {
				ok: false,
				error: `No approved impact entry for destructive op ${op.op} at ${key}`,
			};
		}

		usedImpact.add(entryIndex);
		const entry = impact[entryIndex];
		if (entry === undefined) {
			return {
				ok: false,
				error: `No approved impact entry for destructive op ${op.op} at ${key}`,
			};
		}

		if (op.op === "deleteField") {
			matched.push({
				opIndex,
				op: "deleteField",
				target: { collection: op.collectionSlug, field: op.fieldSlug },
				maxNonEmptyValues: entry.maxNonEmptyValues,
			});
		} else if (op.op === "deleteCollection") {
			matched.push({
				opIndex,
				op: "deleteCollection",
				target: { collection: op.collectionSlug },
				maxNonEmptyValues: entry.maxNonEmptyValues,
			});
		}
	}

	const approval: MigrationApproval = {
		confirmedAt: options.confirmedAt ?? new Date().toISOString(),
		confirmedBy: options.confirmedBy ?? "cli-user",
		impact: matched,
	};

	return { ok: true, approval };
}
