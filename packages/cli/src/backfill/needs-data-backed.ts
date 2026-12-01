import type {
	BackfillStep,
	DataPrecondition,
	MigrationBody,
	MigrationOp,
} from "@bbtgnn/emdash-schema-kit-core";

function needsDataOps(migration: MigrationBody): MigrationOp[] {
	return migration.ops.filter((op) => op.class === "needs-data-migration");
}

function opTarget(op: MigrationOp): { collection: string; field?: string } | null {
	switch (op.op) {
		case "updateField":
		case "retypeField":
		case "deleteField":
			return { collection: op.collectionSlug, field: op.fieldSlug };
		case "createField":
			return { collection: op.collectionSlug, field: op.field.slug };
		case "updateCollection":
		case "deleteCollection":
			return { collection: op.collectionSlug };
		case "createCollection":
			return { collection: op.collection.slug };
		default:
			return null;
	}
}

/**
 * Field coverage: destination (`toField`) only, or collection-level custom with no to/from.
 * Never treat `fromField` alone as covering a needs-data target.
 */
function backfillCovers(
	backfill: BackfillStep,
	collection: string,
	field: string | undefined,
): boolean {
	if (backfill.collection !== collection) return false;
	if (backfill.kind === "custom" && !backfill.toField && !backfill.fromField) {
		return true;
	}
	if (!field) {
		return true;
	}
	return backfill.toField === field;
}

/** Plan §4 pairing for constraint-tightening flips. */
export function requiredAssertForNeedsDataOp(
	op: MigrationOp,
): DataPrecondition["assert"] | undefined {
	if (op.op !== "updateField" || op.class !== "needs-data-migration") return undefined;
	if (op.patch.required === true) return "fieldNonEmpty";
	if (op.patch.unique === true) return "fieldUnique";
	if (op.patch.translatable === false) return "fieldsEqualAcrossLocales";
	return undefined;
}

function preconditionCovers(
	pre: DataPrecondition,
	collection: string,
	field: string | undefined,
	requiredAssert: DataPrecondition["assert"] | undefined,
): boolean {
	if (pre.collection !== collection) return false;
	if (!field) return true;
	if (pre.field !== field && pre.otherField !== field) return false;
	if (requiredAssert && pre.assert !== requiredAssert) return false;
	return true;
}

/**
 * Structural check: every needs-data-migration op has a matching backfill (toField)
 * and a paired precondition. Used at generate-time for rewrite eligibility — apply
 * must refuse leftover needs-data ops (EmDash never unlocks in-place flips via PUT).
 */
export function isNeedsDataBacked(migration: MigrationBody): boolean {
	const ops = needsDataOps(migration);
	if (ops.length === 0) return true;

	const backfills = migration.backfills ?? [];
	const pres = migration.dataPreconditions ?? [];

	for (const op of ops) {
		const target = opTarget(op);
		if (!target?.collection) return false;

		const requiredAssert = requiredAssertForNeedsDataOp(op);

		const hasBackfill = backfills.some((b) => backfillCovers(b, target.collection, target.field));
		const hasPre = pres.some((p) =>
			preconditionCovers(p, target.collection, target.field, requiredAssert),
		);
		if (!hasBackfill || !hasPre) return false;
	}

	return true;
}
