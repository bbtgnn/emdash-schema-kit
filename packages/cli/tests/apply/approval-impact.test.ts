import { describe, expect, it } from "vitest";
import {
	type ApprovalImpactEntry,
	bindDeletes,
	covers,
	resolveMax,
} from "../../src/apply/approval-impact.js";
import type { DestructiveDeleteOp } from "../../src/apply/impact-counter.js";

const deleteField: DestructiveDeleteOp = {
	op: "deleteField",
	class: "destructive",
	collectionSlug: "posts",
	fieldSlug: "legacy",
};

const deleteCollection: DestructiveDeleteOp = {
	op: "deleteCollection",
	class: "destructive",
	collectionSlug: "drafts",
};

const fieldEntry: ApprovalImpactEntry = {
	opIndex: 0,
	op: "deleteField",
	target: { collection: "posts", field: "legacy" },
	maxNonEmptyValues: 3,
};

const collectionEntry: ApprovalImpactEntry = {
	opIndex: 1,
	op: "deleteCollection",
	target: { collection: "drafts" },
	maxNonEmptyValues: 0,
};

const deleteMenu: DestructiveDeleteOp = {
	op: "deleteMenu",
	class: "destructive",
	menuName: "primary",
};

const menuEntry: ApprovalImpactEntry = {
	opIndex: 2,
	op: "deleteMenu",
	target: { menu: "primary" },
	maxNonEmptyValues: 0,
};

describe("covers", () => {
	it("matches deleteField by op + collection + field", () => {
		expect(covers(fieldEntry, deleteField)).toBe(true);
		expect(
			covers(fieldEntry, {
				...deleteField,
				fieldSlug: "other",
			}),
		).toBe(false);
	});

	it("matches deleteCollection by op + collection", () => {
		expect(covers(collectionEntry, deleteCollection)).toBe(true);
		expect(
			covers(collectionEntry, {
				...deleteCollection,
				collectionSlug: "other",
			}),
		).toBe(false);
	});

	it("matches deleteMenu by op + menu", () => {
		expect(covers(menuEntry, deleteMenu)).toBe(true);
		expect(
			covers(menuEntry, {
				...deleteMenu,
				menuName: "footer",
			}),
		).toBe(false);
	});

	it("rejects op kind mismatch", () => {
		expect(covers(fieldEntry, deleteCollection)).toBe(false);
		expect(covers(collectionEntry, deleteField)).toBe(false);
		expect(covers(menuEntry, deleteField)).toBe(false);
		expect(covers(fieldEntry, deleteMenu)).toBe(false);
	});
});

describe("resolveMax", () => {
	it("returns undefined when impact is missing or empty", () => {
		expect(resolveMax(undefined, deleteField, 0)).toBeUndefined();
		expect(resolveMax([], deleteField, 0)).toBeUndefined();
	});

	it("prefers opIndex+cover over cover-only", () => {
		const impact: ApprovalImpactEntry[] = [
			{ ...fieldEntry, opIndex: 2, maxNonEmptyValues: 9 },
			{ ...fieldEntry, opIndex: 0, maxNonEmptyValues: 1 },
		];
		expect(resolveMax(impact, deleteField, 0)).toBe(1);
		expect(resolveMax(impact, deleteField, 2)).toBe(9);
	});

	it("falls back to cover-only when opIndex misses", () => {
		expect(resolveMax([fieldEntry], deleteField, 99)).toBe(3);
	});
});

describe("bindDeletes", () => {
	it("binds each delete exclusively (opIndex then cover)", () => {
		const otherField: DestructiveDeleteOp = {
			op: "deleteField",
			class: "destructive",
			collectionSlug: "posts",
			fieldSlug: "old",
		};
		const impact: ApprovalImpactEntry[] = [
			fieldEntry,
			{
				opIndex: 2,
				op: "deleteField",
				target: { collection: "posts", field: "old" },
				maxNonEmptyValues: 5,
			},
		];
		const bound = bindDeletes(
			[
				{ op: deleteField, index: 0 },
				{ op: otherField, index: 2 },
			],
			impact,
		);
		expect(bound.ok).toBe(true);
		if (!bound.ok) return;
		expect(bound.bindings.map((b) => b.entryIndex)).toEqual([0, 1]);
		expect(bound.bindings[1]?.entry.maxNonEmptyValues).toBe(5);
	});

	it("fails on the first unbound delete", () => {
		const bound = bindDeletes([{ op: deleteField, index: 0 }], [collectionEntry]);
		expect(bound).toEqual({
			ok: false,
			unbound: { op: deleteField, index: 0 },
		});
	});

	it("binds deleteMenu exclusively by menu target", () => {
		const bound = bindDeletes([{ op: deleteMenu, index: 2 }], [menuEntry]);
		expect(bound.ok).toBe(true);
		if (!bound.ok) return;
		expect(bound.bindings).toEqual([{ deleteIndex: 2, entryIndex: 0, entry: menuEntry }]);
	});

	it("does not reuse an impact entry for two deletes", () => {
		const twin: DestructiveDeleteOp = {
			op: "deleteField",
			class: "destructive",
			collectionSlug: "posts",
			fieldSlug: "legacy",
		};
		const bound = bindDeletes(
			[
				{ op: deleteField, index: 0 },
				{ op: twin, index: 1 },
			],
			[fieldEntry],
		);
		expect(bound.ok).toBe(false);
		if (bound.ok) return;
		expect(bound.unbound.index).toBe(1);
	});
});
