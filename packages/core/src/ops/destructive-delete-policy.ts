import type { MigrationOp } from "./types.js";

export type DestructiveDeleteOp = Extract<
	MigrationOp,
	{ op: "deleteField" | "deleteCollection" | "deleteMenu" }
>;

export type DeleteImpactClass = "contentImpacted" | "structureOnly";

export type DestructiveImpact = {
	perLocale: Record<string, number>;
	total: number;
};

export type DestructiveDeletePolicy = {
	impactClass(op: DestructiveDeleteOp): DeleteImpactClass;
	requiresLiveContentCount(op: DestructiveDeleteOp): boolean;
	/** `0` for structureOnly (must bind exactly); `undefined` for contentImpacted. */
	fixedMaxNonEmptyValues(op: DestructiveDeleteOp): number | undefined;
	zeroImpact(locales: string[]): DestructiveImpact;
	assertApprovalMax(
		op: DestructiveDeleteOp,
		maxNonEmptyValues: number,
	): { ok: true } | { ok: false; reason: string };
};

export const destructiveDeletePolicy: DestructiveDeletePolicy = {
	impactClass(op) {
		return op.op === "deleteMenu" ? "structureOnly" : "contentImpacted";
	},
	requiresLiveContentCount(op) {
		return destructiveDeletePolicy.impactClass(op) === "contentImpacted";
	},
	fixedMaxNonEmptyValues(op) {
		return destructiveDeletePolicy.impactClass(op) === "structureOnly" ? 0 : undefined;
	},
	zeroImpact(locales) {
		const perLocale: Record<string, number> = {};
		for (const locale of locales) perLocale[locale] = 0;
		return { perLocale, total: 0 };
	},
	assertApprovalMax(op, maxNonEmptyValues) {
		const fixed = destructiveDeletePolicy.fixedMaxNonEmptyValues(op);
		if (fixed !== undefined && maxNonEmptyValues !== fixed) {
			return {
				ok: false,
				reason: `${op.op} is structureOnly; maxNonEmptyValues must be ${fixed}`,
			};
		}
		if (maxNonEmptyValues < 0) {
			return { ok: false, reason: "maxNonEmptyValues must be >= 0" };
		}
		return { ok: true };
	},
};

export function isDestructiveDeleteOp(op: MigrationOp): op is DestructiveDeleteOp {
	return op.op === "deleteField" || op.op === "deleteCollection" || op.op === "deleteMenu";
}

/** Display / bind key for a destructive delete (collection.field, slug, or menu name). */
export function destructiveOpTargetKey(op: DestructiveDeleteOp): string {
	if (op.op === "deleteField") return `${op.collectionSlug}.${op.fieldSlug}`;
	if (op.op === "deleteMenu") return op.menuName;
	return op.collectionSlug;
}
