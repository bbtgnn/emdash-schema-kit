import { describe, expect, it } from "vitest";
import {
	findExpandPrerequisitesForDeletes,
	resolveExpandPrerequisites,
} from "../../src/apply/expand-prereq.js";

describe("resolveExpandPrerequisites", () => {
	it("returns explicit expandsFrom when set", () => {
		const migration = {
			id: "20260201000000_contract",
			ops: [
				{
					op: "deleteField" as const,
					class: "destructive" as const,
					collectionSlug: "posts",
					fieldSlug: "old_name",
				},
			],
			expandsFrom: ["20260101000000_expand"],
		};
		expect(resolveExpandPrerequisites(migration, [])).toEqual(["20260101000000_expand"]);
	});

	it("heuristically finds earlier deferredContract matches", () => {
		const expand = {
			id: "20260101000000_expand",
			ops: [
				{
					op: "createField" as const,
					class: "safe" as const,
					collectionSlug: "posts",
					field: {
						slug: "new_name",
						label: "New",
						type: "string" as const,
						required: false,
						unique: false,
						searchable: true,
						indexed: false,
						translatable: true,
						sortOrder: 0,
						defaultValue: null,
						validation: null,
						options: null,
						widget: null,
					},
				},
			],
			deferredContract: [
				{
					kind: "field" as const,
					target: { collection: "posts", slug: "old_name" },
					message: "After backfill from old_name to new_name, delete field old_name.",
				},
			],
		};
		const contract = {
			id: "20260201000000_contract",
			ops: [
				{
					op: "deleteField" as const,
					class: "destructive" as const,
					collectionSlug: "posts",
					fieldSlug: "old_name",
				},
			],
		};
		expect(resolveExpandPrerequisites(contract, [expand])).toEqual(["20260101000000_expand"]);
	});

	it("returns n/a for pure deletes with no prerequisites", () => {
		const migration = {
			id: "20260201000000_delete",
			ops: [
				{
					op: "deleteField" as const,
					class: "destructive" as const,
					collectionSlug: "posts",
					fieldSlug: "unused",
				},
			],
		};
		expect(resolveExpandPrerequisites(migration, [])).toBe("n/a");
	});
});

describe("findExpandPrerequisitesForDeletes", () => {
	it("matches collection deferredContract notes", () => {
		const expand = {
			id: "20260101000000_expand",
			ops: [],
			deferredContract: [
				{
					kind: "collection" as const,
					target: { slug: "legacy_posts" },
					message: "After backfill, delete collection legacy_posts.",
				},
			],
		};
		const ids = findExpandPrerequisitesForDeletes(
			[
				{
					op: "deleteCollection",
					class: "destructive",
					collectionSlug: "legacy_posts",
				},
			],
			[expand],
		);
		expect(ids).toEqual(["20260101000000_expand"]);
	});
});
