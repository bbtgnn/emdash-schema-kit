import { describe, expect, it } from "vitest";
import { classifyChanges } from "../../src/classify/classify.js";
import { GUIDANCE } from "../../src/classify/messages.js";
import {
	detectAmbiguousRenameScopes,
	detectRenameCandidates,
	resolveRenameCandidates,
} from "../../src/classify/rename-candidates.js";
import { diffSnapshots } from "../../src/diff/diff-snapshots.js";
import { defineCollection } from "../../src/dsl/define-collection.js";
import { defineField } from "../../src/dsl/define-field.js";
import { defineSchema } from "../../src/dsl/define-schema.js";
import { normalizeSchema } from "../../src/normalize/normalize-schema.js";
import { planMigration } from "../../src/plan-migration.js";
import { buildSnapshot } from "../../src/snapshot/build-snapshot.js";

function snap(def: ReturnType<typeof defineSchema>) {
	return buildSnapshot(normalizeSchema(def));
}

describe("rename expand via hints", () => {
	it("without hints leaves delete+create and marks unresolved", () => {
		const from = snap(
			defineSchema({
				collections: [
					defineCollection({
						slug: "posts",
						label: "Posts",
						fields: [defineField({ slug: "old_name", label: "Old", type: "string" })],
					}),
				],
			}),
		);
		const to = snap(
			defineSchema({
				collections: [
					defineCollection({
						slug: "posts",
						label: "Posts",
						fields: [defineField({ slug: "new_name", label: "New", type: "string" })],
					}),
				],
			}),
		);
		const plan = planMigration(from, to);
		expect(plan.renameCandidates).toHaveLength(1);
		expect(plan.unresolvedRenames).toHaveLength(1);
		expect(plan.ops.some((o) => o.op === "deleteField")).toBe(true);
		expect(plan.ops.some((o) => o.op === "createField")).toBe(true);
		expect(plan.ops.every((o) => o.op !== "renameField")).toBe(true);
	});

	it("with hints removes delete, keeps create, adds deferredContract", () => {
		const from = snap(
			defineSchema({
				collections: [
					defineCollection({
						slug: "posts",
						label: "Posts",
						fields: [defineField({ slug: "old_name", label: "Old", type: "string" })],
					}),
				],
			}),
		);
		const to = snap(
			defineSchema({
				collections: [
					defineCollection({
						slug: "posts",
						label: "Posts",
						fields: [defineField({ slug: "new_name", label: "New", type: "string" })],
					}),
				],
			}),
		);
		const plan = planMigration(from, to, {
			hints: { fields: { "posts.old_name": "new_name" } },
		});
		expect(plan.unresolvedRenames).toHaveLength(0);
		expect(plan.ops.some((o) => o.op === "deleteField")).toBe(false);
		expect(plan.ops.some((o) => o.op === "createField" && o.field.slug === "new_name")).toBe(true);
		expect(plan.deferredContract.length).toBe(1);
	});

	it("resolveRenameCandidates never emits native rename op", () => {
		const from = snap(
			defineSchema({
				collections: [
					defineCollection({
						slug: "posts",
						label: "Posts",
						fields: [defineField({ slug: "a", label: "A", type: "string" })],
					}),
				],
			}),
		);
		const to = snap(
			defineSchema({
				collections: [
					defineCollection({
						slug: "posts",
						label: "Posts",
						fields: [defineField({ slug: "b", label: "B", type: "string" })],
					}),
				],
			}),
		);
		const diff = diffSnapshots(from, to);
		const candidates = detectRenameCandidates(diff.changes);
		const { ops } = classifyChanges(diff.changes);
		const resolved = resolveRenameCandidates({
			ops,
			candidates,
			hints: { fields: { "posts.a": "b" } },
		});
		expect(
			resolved.ops.every((o) => !("op" in o && (o as { op: string }).op.includes("rename"))),
		).toBe(true);
	});

	it("flags ambiguous multi delete+create in planMigration", () => {
		const from = snap(
			defineSchema({
				collections: [
					defineCollection({
						slug: "posts",
						label: "Posts",
						fields: [
							defineField({ slug: "old_a", label: "A", type: "string" }),
							defineField({ slug: "old_b", label: "B", type: "string" }),
						],
					}),
				],
			}),
		);
		const to = snap(
			defineSchema({
				collections: [
					defineCollection({
						slug: "posts",
						label: "Posts",
						fields: [
							defineField({ slug: "new_a", label: "A", type: "string" }),
							defineField({ slug: "new_b", label: "B", type: "string" }),
						],
					}),
				],
			}),
		);
		const diff = diffSnapshots(from, to);
		expect(detectAmbiguousRenameScopes(diff.changes)).toEqual([
			{ kind: "field", collectionSlug: "posts" },
		]);
		const plan = planMigration(from, to);
		expect(plan.renameCandidates).toHaveLength(0);
		expect(plan.unsupported.some((u) => u.guidance === GUIDANCE.renameAmbiguous)).toBe(true);
	});
});
