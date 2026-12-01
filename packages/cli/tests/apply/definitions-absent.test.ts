import {
	buildSnapshot,
	defineCollection,
	defineField,
	defineSchema,
	normalizeSchema,
} from "@bbtgnn/emdash-schema-kit-core";
import { describe, expect, it } from "vitest";
import {
	assertDeletedAbsentFromSnapshot,
	assertDestructiveDeletesAbsentFromSnapshot,
} from "../../src/apply/definitions-absent.js";

function tipWithPostsField(fieldSlug?: string) {
	return buildSnapshot(
		normalizeSchema(
			defineSchema({
				collections: [
					defineCollection({
						slug: "posts",
						label: "Posts",
						fields: fieldSlug ? [defineField({ slug: fieldSlug, label: "F", type: "string" })] : [],
					}),
				],
			}),
		),
	);
}

describe("assertDeletedAbsentFromSnapshot", () => {
	it("passes when deleteField target is absent", () => {
		const tip = tipWithPostsField("title");
		const result = assertDeletedAbsentFromSnapshot(
			{
				op: "deleteField",
				class: "destructive",
				collectionSlug: "posts",
				fieldSlug: "legacy",
			},
			tip,
		);
		expect(result).toEqual({ ok: true });
	});

	it("fails when deleteField target is still present", () => {
		const tip = tipWithPostsField("legacy");
		const result = assertDeletedAbsentFromSnapshot(
			{
				op: "deleteField",
				class: "destructive",
				collectionSlug: "posts",
				fieldSlug: "legacy",
			},
			tip,
		);
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.reason).toMatch(/legacy/);
		}
	});

	it("fails when deleteCollection target is still present", () => {
		const tip = tipWithPostsField();
		const result = assertDeletedAbsentFromSnapshot(
			{
				op: "deleteCollection",
				class: "destructive",
				collectionSlug: "posts",
			},
			tip,
		);
		expect(result.ok).toBe(false);
	});

	it("passes when deleteCollection target is absent", () => {
		const tip = tipWithPostsField();
		const result = assertDeletedAbsentFromSnapshot(
			{
				op: "deleteCollection",
				class: "destructive",
				collectionSlug: "legacy_posts",
			},
			tip,
		);
		expect(result).toEqual({ ok: true });
	});

	it("assertDestructiveDeletesAbsentFromSnapshot aggregates ops", () => {
		const tip = tipWithPostsField("title");
		expect(
			assertDestructiveDeletesAbsentFromSnapshot(
				[
					{
						op: "deleteField",
						class: "destructive",
						collectionSlug: "posts",
						fieldSlug: "legacy",
					},
				],
				tip,
			),
		).toEqual({ ok: true });
	});
});
