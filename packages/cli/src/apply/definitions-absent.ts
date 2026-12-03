import type { MigrationOp, SnapshotDocument } from "@bbtgnn/emdash-schema-kit-core";
import { isDestructiveDeleteOp } from "./impact-counter.js";

export type DefinitionsAbsentResult = { ok: true } | { ok: false; reason: string };

/**
 * P-03 check #4: tip snapshot must not still contain the deleted field/collection.
 */
export function assertDeletedAbsentFromSnapshot(
	op: MigrationOp,
	tipSnapshot: SnapshotDocument,
): DefinitionsAbsentResult {
	if (op.op === "deleteField") {
		const collection = tipSnapshot.collections.find((c) => c.slug === op.collectionSlug);
		if (!collection) {
			return { ok: true };
		}
		const stillPresent = collection.fields.some((f) => f.slug === op.fieldSlug);
		if (stillPresent) {
			return {
				ok: false,
				reason: `Field ${op.collectionSlug}.${op.fieldSlug} still present in tip snapshot`,
			};
		}
		return { ok: true };
	}

	if (op.op === "deleteCollection") {
		const stillPresent = tipSnapshot.collections.some((c) => c.slug === op.collectionSlug);
		if (stillPresent) {
			return {
				ok: false,
				reason: `Collection ${op.collectionSlug} still present in tip snapshot`,
			};
		}
		return { ok: true };
	}

	if (op.op === "deleteMenu") {
		const stillPresent = (tipSnapshot.menus ?? []).some((m) => m.name === op.menuName);
		if (stillPresent) {
			return {
				ok: false,
				reason: `Menu ${op.menuName} still present in tip snapshot`,
			};
		}
		return { ok: true };
	}

	return { ok: true };
}

/**
 * Assert every destructive delete in `ops` is absent from the tip snapshot.
 */
export function assertDestructiveDeletesAbsentFromSnapshot(
	ops: MigrationOp[],
	tipSnapshot: SnapshotDocument,
): DefinitionsAbsentResult {
	for (const op of ops) {
		if (!isDestructiveDeleteOp(op)) continue;
		const result = assertDeletedAbsentFromSnapshot(op, tipSnapshot);
		if (!result.ok) return result;
	}
	return { ok: true };
}
