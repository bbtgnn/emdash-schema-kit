import { describe, expect, it } from "vitest";
import { defineCollection } from "../../src/dsl/define-collection.js";
import { defineField } from "../../src/dsl/define-field.js";
import { defineSchema } from "../../src/dsl/define-schema.js";
import { schemasEqualCanonical, snapshotBody } from "../../src/iso/snapshot-body.js";
import { applyOpsToSnapshot } from "../../src/migration/apply-ops.js";
import { emptySnapshot } from "../../src/migration/empty-snapshot.js";
import { normalizeSchema } from "../../src/normalize/normalize-schema.js";
import type { MigrationOp } from "../../src/ops/types.js";
import { planMigration } from "../../src/plan-migration.js";
import { buildSnapshot } from "../../src/snapshot/build-snapshot.js";

type Spec = { slug: string; sortOrder?: number; fields: string[] };

function snap(specs: Spec[]) {
	return buildSnapshot(
		normalizeSchema(
			defineSchema({
				collections: specs.map((spec) =>
					defineCollection({
						slug: spec.slug,
						label: spec.slug,
						...(spec.sortOrder === undefined ? {} : { sortOrder: spec.sortOrder }),
						fields: spec.fields.map((f) => defineField({ slug: f, label: f, type: "string" })),
					}),
				),
			}),
		),
	);
}

/** Invariant: replaying the plan from `from` reproduces `to` exactly, sortOrder included. */
function replayPlan(from: Spec[] | "empty", to: Spec[]): MigrationOp[] | null {
	const fromSnap = from === "empty" ? emptySnapshot() : snap(from);
	const toSnap = snap(to);
	const plan = planMigration(fromSnap, toSnap);
	// Ambiguous rename guesses are refused by the planner; nothing to replay then.
	if (plan.unsupported.length > 0) return null;
	const replayed = applyOpsToSnapshot(fromSnap, plan.ops);
	expect(schemasEqualCanonical(snapshotBody(replayed), snapshotBody(toSnap))).toBe(true);
	expect(replayed.checksum).toBe(toSnap.checksum);
	return plan.ops;
}

function expectReplayEqualsTarget(from: Spec[] | "empty", to: Spec[]): MigrationOp[] {
	const ops = replayPlan(from, to);
	expect(ops).not.toBeNull();
	return ops ?? [];
}

const kinds = (ops: MigrationOp[]) => ops.map((o) => o.op);

describe("planMigration → applyOpsToSnapshot reproduces target incl. sortOrder", () => {
	it("delete a middle field emits reorderFields after the delete", () => {
		const ops = expectReplayEqualsTarget(
			[{ slug: "posts", fields: ["a", "b", "c"] }],
			[{ slug: "posts", fields: ["a", "c"] }],
		);
		expect(kinds(ops)).toEqual(["deleteField", "reorderFields"]);
	});

	it("insert a middle field", () => {
		const ops = expectReplayEqualsTarget(
			[{ slug: "posts", fields: ["a", "c"] }],
			[{ slug: "posts", fields: ["a", "b", "c"] }],
		);
		expect(kinds(ops)).toEqual(["createField", "reorderFields"]);
	});

	it("append a field needs no reorder", () => {
		const ops = expectReplayEqualsTarget(
			[{ slug: "posts", fields: ["a", "b"] }],
			[{ slug: "posts", fields: ["a", "b", "c"] }],
		);
		expect(kinds(ops)).toEqual(["createField"]);
	});

	it("delete one field and insert another", () => {
		expectReplayEqualsTarget(
			[{ slug: "posts", fields: ["a", "b", "c"] }],
			[{ slug: "posts", fields: ["a", "x", "c"] }],
		);
	});

	it("move a field and add a field", () => {
		const ops = expectReplayEqualsTarget(
			[{ slug: "posts", fields: ["a", "b", "c"] }],
			[{ slug: "posts", fields: ["c", "a", "b", "d"] }],
		);
		expect(ops.filter((o) => o.op === "reorderFields")).toHaveLength(1);
	});

	it("reorder combined with a content change on the same field", () => {
		const from = snap([{ slug: "posts", fields: ["a", "b"] }]);
		const toDefs = defineSchema({
			collections: [
				defineCollection({
					slug: "posts",
					label: "posts",
					fields: [
						defineField({ slug: "b", label: "B renamed", type: "string" }),
						defineField({ slug: "a", label: "a", type: "string" }),
					],
				}),
			],
		});
		const to = buildSnapshot(normalizeSchema(toDefs));
		const plan = planMigration(from, to);
		const replayed = applyOpsToSnapshot(from, plan.ops);
		expect(replayed.checksum).toBe(to.checksum);
		expect(kinds(plan.ops)).toContain("reorderFields");
	});

	it("reorderFields lists only fields that exist after the deletes", () => {
		const ops = expectReplayEqualsTarget(
			[{ slug: "posts", fields: ["a", "b", "c"] }],
			[{ slug: "posts", fields: ["a", "c"] }],
		);
		const reorder = ops.find((o) => o.op === "reorderFields");
		expect(reorder?.op === "reorderFields" && reorder.order).toEqual([
			{ slug: "a", sortOrder: 0 },
			{ slug: "c", sortOrder: 1 },
		]);
	});

	it("creating collections with sortOrder", () => {
		expectReplayEqualsTarget("empty", [
			{ slug: "a", sortOrder: 1, fields: ["x"] },
			{ slug: "b", sortOrder: 0, fields: ["y", "z"] },
		]);
	});

	it("moves a collection 20 -> 25 with an exact updateCollection", () => {
		const ops = expectReplayEqualsTarget(
			[
				{ slug: "a", sortOrder: 10, fields: ["x"] },
				{ slug: "b", sortOrder: 20, fields: ["x"] },
				{ slug: "c", sortOrder: 30, fields: ["x"] },
			],
			[
				{ slug: "a", sortOrder: 10, fields: ["x"] },
				{ slug: "b", sortOrder: 25, fields: ["x"] },
				{ slug: "c", sortOrder: 30, fields: ["x"] },
			],
		);
		expect(ops).toEqual([
			{ op: "updateCollection", class: "safe", collectionSlug: "b", patch: { sortOrder: 25 } },
		]);
	});

	it("inserts a collection at 15 and deletes one, never emitting reorderCollections", () => {
		const ops = expectReplayEqualsTarget(
			[
				{ slug: "a", sortOrder: 10, fields: ["x"] },
				{ slug: "b", sortOrder: 20, fields: ["x"] },
				{ slug: "c", sortOrder: 30, fields: ["x"] },
			],
			[
				{ slug: "a", sortOrder: 10, fields: ["x"] },
				{ slug: "d", sortOrder: 15, fields: ["x"] },
				{ slug: "c", sortOrder: 30, fields: ["x"] },
			],
		);
		expect(kinds(ops)).not.toContain("reorderCollections");
		expect(kinds(ops)).toEqual(expect.arrayContaining(["createCollection", "deleteCollection"]));
	});

	it("moves, creates and deletes collections together with non-contiguous sortOrder", () => {
		const ops = expectReplayEqualsTarget(
			[
				{ slug: "a", sortOrder: 10, fields: ["x"] },
				{ slug: "b", sortOrder: 20, fields: ["x"] },
				{ slug: "c", sortOrder: 30, fields: ["x"] },
				{ slug: "d", sortOrder: 40, fields: ["x"] },
				{ slug: "e", sortOrder: 50, fields: ["x"] },
			],
			[
				{ slug: "a", sortOrder: 50, fields: ["x"] },
				{ slug: "b", sortOrder: 5, fields: ["x"] },
				{ slug: "c", sortOrder: 30, fields: ["x"] },
				{ slug: "d", sortOrder: 40, fields: ["x"] },
				{ slug: "f", sortOrder: 15, fields: ["x"] },
			],
		);
		expect(kinds(ops)).not.toContain("reorderCollections");
	});

	it("clears a collection sortOrder back to null via updateCollection", () => {
		const ops = expectReplayEqualsTarget(
			[{ slug: "a", sortOrder: 10, fields: ["x"] }],
			[{ slug: "a", fields: ["x"] }],
		);
		expect(ops).toEqual([
			{ op: "updateCollection", class: "safe", collectionSlug: "a", patch: { sortOrder: null } },
		]);
	});

	it("replays legacy reorderCollections ops from already-written migrations", () => {
		const from = snap([
			{ slug: "a", sortOrder: 0, fields: ["x"] },
			{ slug: "b", sortOrder: 1, fields: ["x"] },
		]);
		const replayed = applyOpsToSnapshot(from, [
			{
				op: "reorderCollections",
				class: "safe",
				order: [
					{ slug: "b", sortOrder: 0 },
					{ slug: "a", sortOrder: 1 },
				],
			},
		]);
		const bodies = snapshotBody(replayed).collections.map((c) => [c.slug, c.sortOrder]);
		expect(bodies).toEqual([
			["a", 1],
			["b", 0],
		]);
	});

	it("holds across seeded random from/to pairs", () => {
		let seed = 12345;
		const rand = () => {
			seed = (seed * 1664525 + 1013904223) % 4294967296;
			return seed / 4294967296;
		};
		const pool = ["a", "b", "c", "d", "e", "f"];
		const shuffle = <T>(list: T[]) => {
			const copy = [...list];
			for (let i = copy.length - 1; i > 0; i--) {
				const j = Math.floor(rand() * (i + 1));
				[copy[i], copy[j]] = [copy[j] as T, copy[i] as T];
			}
			return copy;
		};
		const randomSpecs = (): Spec[] => {
			const slugs = shuffle(["p", "q", "r", "s"]).slice(0, 1 + Math.floor(rand() * 4));
			const explicit = rand() < 0.5;
			const order = shuffle(slugs.map((_, i) => (i + 1) * 10 + (rand() < 0.3 ? 5 : 0)));
			return slugs.sort().map((slug, i) => ({
				slug,
				...(explicit && rand() < 0.9 ? { sortOrder: order[i] as number } : {}),
				fields: shuffle(pool).slice(0, 1 + Math.floor(rand() * pool.length)),
			}));
		};
		let checked = 0;
		for (let i = 0; i < 300; i++) {
			if (replayPlan(randomSpecs(), randomSpecs()) !== null) checked++;
		}
		expect(checked).toBeGreaterThan(100);
	});
});
