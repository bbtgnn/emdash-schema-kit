import { describe, expect, it } from "vitest";
import {
	type DestructiveDeleteOp,
	destructiveDeletePolicy,
	destructiveOpTargetKey,
	isDestructiveDeleteOp,
} from "../../src/ops/destructive-delete-policy.js";
import type { MigrationOp } from "../../src/ops/types.js";

const deleteMenu: DestructiveDeleteOp = {
	op: "deleteMenu",
	class: "destructive",
	menuName: "primary",
};

const deleteField: DestructiveDeleteOp = {
	op: "deleteField",
	class: "destructive",
	collectionSlug: "posts",
	fieldSlug: "legacy",
};

const deleteCollection: DestructiveDeleteOp = {
	op: "deleteCollection",
	class: "destructive",
	collectionSlug: "posts",
};

describe("destructiveDeletePolicy", () => {
	it("classifies deleteMenu as structureOnly", () => {
		expect(destructiveDeletePolicy.impactClass(deleteMenu)).toBe("structureOnly");
		expect(destructiveDeletePolicy.requiresLiveContentCount(deleteMenu)).toBe(false);
		expect(destructiveDeletePolicy.fixedMaxNonEmptyValues(deleteMenu)).toBe(0);
	});

	it("classifies deleteField and deleteCollection as contentImpacted", () => {
		expect(destructiveDeletePolicy.impactClass(deleteField)).toBe("contentImpacted");
		expect(destructiveDeletePolicy.impactClass(deleteCollection)).toBe("contentImpacted");
		expect(destructiveDeletePolicy.requiresLiveContentCount(deleteField)).toBe(true);
		expect(destructiveDeletePolicy.requiresLiveContentCount(deleteCollection)).toBe(true);
		expect(destructiveDeletePolicy.fixedMaxNonEmptyValues(deleteField)).toBeUndefined();
		expect(destructiveDeletePolicy.fixedMaxNonEmptyValues(deleteCollection)).toBeUndefined();
	});

	it("zeroImpact fills each locale with 0", () => {
		expect(destructiveDeletePolicy.zeroImpact(["en", "fr"])).toEqual({
			perLocale: { en: 0, fr: 0 },
			total: 0,
		});
	});

	it("assertApprovalMax requires exact 0 for structureOnly", () => {
		expect(destructiveDeletePolicy.assertApprovalMax(deleteMenu, 0)).toEqual({ ok: true });
		expect(destructiveDeletePolicy.assertApprovalMax(deleteMenu, 5)).toEqual({
			ok: false,
			reason: "deleteMenu is structureOnly; maxNonEmptyValues must be 0",
		});
	});

	it("assertApprovalMax allows any non-negative max for contentImpacted", () => {
		expect(destructiveDeletePolicy.assertApprovalMax(deleteField, 0)).toEqual({ ok: true });
		expect(destructiveDeletePolicy.assertApprovalMax(deleteField, 12)).toEqual({ ok: true });
		expect(destructiveDeletePolicy.assertApprovalMax(deleteCollection, -1)).toEqual({
			ok: false,
			reason: "maxNonEmptyValues must be >= 0",
		});
	});
});

describe("destructive delete op helpers", () => {
	it("isDestructiveDeleteOp narrows delete ops", () => {
		expect(isDestructiveDeleteOp(deleteMenu)).toBe(true);
		expect(isDestructiveDeleteOp(deleteField)).toBe(true);
		const safe: MigrationOp = {
			op: "createMenu",
			class: "safe",
			menu: { name: "primary", label: "Primary", items: [] },
		};
		expect(isDestructiveDeleteOp(safe)).toBe(false);
	});

	it("destructiveOpTargetKey returns field, collection, or menu key", () => {
		expect(destructiveOpTargetKey(deleteField)).toBe("posts.legacy");
		expect(destructiveOpTargetKey(deleteCollection)).toBe("posts");
		expect(destructiveOpTargetKey(deleteMenu)).toBe("primary");
	});
});
