import {
	applyOpsToSnapshot,
	buildMigration,
	buildSnapshot,
	defineCollection,
	defineField,
	defineSchema,
	emitSeed,
	emptySnapshot,
	type MigrationDocument,
	type MigrationOp,
	normalizeSchema,
	planMigration,
	type SnapshotDocument,
} from "@bbtgnn/emdash-schema-kit-core";
import { describe, expect, it } from "vitest";
import {
	assessLocalKitIntegrity,
	type LocalKitState,
} from "../../src/check/local-kit-integrity.js";

function postsSnapshot(): SnapshotDocument {
	return buildSnapshot(
		normalizeSchema(
			defineSchema({
				collections: [
					defineCollection({
						slug: "posts",
						label: "Posts",
						fields: [defineField({ slug: "title", label: "Title", type: "string" })],
					}),
				],
			}),
		),
	);
}

function postsWithBodySnapshot(): SnapshotDocument {
	return buildSnapshot(
		normalizeSchema(
			defineSchema({
				collections: [
					defineCollection({
						slug: "posts",
						label: "Posts",
						fields: [
							defineField({ slug: "title", label: "Title", type: "string", required: true }),
							defineField({ slug: "body", label: "Body", type: "string" }),
						],
					}),
				],
			}),
		),
	);
}

function kitFromSnapshots(from: SnapshotDocument, to: SnapshotDocument): LocalKitState {
	const plan = planMigration(from, to);
	const migration = buildMigration({
		id: "20260601121000_schema_change",
		from,
		to,
		ops: plan.ops,
	});
	return {
		committed: to,
		definitions: { ok: true, snapshot: to },
		migrations: [migration],
		seedExtras: {},
		seed: { ok: true, value: emitSeed(to) },
	};
}

describe("assessLocalKitIntegrity", () => {
	it("passes for a valid empty→tip chain with matching definitions and seed", () => {
		const kit = kitFromSnapshots(emptySnapshot(), postsSnapshot());
		expect(assessLocalKitIntegrity(kit)).toEqual({ ok: true });
	});

	it("emits a soft notice when a WIP migration is present", () => {
		const from = emptySnapshot();
		const to = postsSnapshot();
		const plan = planMigration(from, to);
		const migration = buildMigration({
			id: "20260601121000_wip",
			from,
			to,
			ops: plan.ops,
			wip: true,
		});
		const kit: LocalKitState = {
			committed: to,
			definitions: { ok: true, snapshot: to },
			migrations: [migration],
			seedExtras: {},
			seed: { ok: true, value: emitSeed(to) },
		};
		const result = assessLocalKitIntegrity(kit);
		expect(result.ok).toBe(true);
		expect(result.notices?.some((n) => n.includes("WIP migration present"))).toBe(true);
		expect(result.notices?.some((n) => n.includes("20260601121000_wip"))).toBe(true);

		const forbidden = assessLocalKitIntegrity(kit, { forbidWip: true });
		expect(forbidden.ok).toBe(false);
		if (!forbidden.ok) {
			expect(forbidden.errors.some((e) => e.includes("WIP migration present"))).toBe(true);
			expect(forbidden.errors.some((e) => e.includes("20260601121000_wip"))).toBe(true);
		}
	});

	it("fails when committed snapshot is missing", () => {
		const result = assessLocalKitIntegrity({
			committed: null,
			definitions: { ok: true, snapshot: emptySnapshot() },
			migrations: [],
			seedExtras: {},
			seed: { ok: true, value: {} },
		});
		expect(result).toEqual({
			ok: false,
			errors: ["Missing committed schema/snapshot.json"],
		});
	});

	it("fails with diff paths when definitions differ from committed snapshot", () => {
		const kit = kitFromSnapshots(emptySnapshot(), postsSnapshot());
		const result = assessLocalKitIntegrity({
			...kit,
			definitions: { ok: true, snapshot: postsWithBodySnapshot() },
		});
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(
				result.errors.some((e) =>
					e.includes("schema/index.ts has changes not captured in a migration"),
				),
			).toBe(true);
			expect(result.errors.some((e) => e.includes("schema-kit generate"))).toBe(true);
			expect(result.errors).toContain("field added: posts.body");
			expect(result.errors).toContain("field posts.title: required false → true");
		}
	});

	it("fails when definitions failed to load or validate", () => {
		const kit = kitFromSnapshots(emptySnapshot(), postsSnapshot());
		const result = assessLocalKitIntegrity({
			...kit,
			definitions: {
				ok: false,
				error: "Failed to load schema/index.ts: Invalid schema: UNKNOWN_TITLE_FIELD",
			},
		});
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.errors.some((e) => e.includes("UNKNOWN_TITLE_FIELD"))).toBe(true);
		}
	});

	it("fails when migration checksum was tampered", () => {
		const kit = kitFromSnapshots(emptySnapshot(), postsSnapshot());
		const [migration] = kit.migrations;
		const tampered = { ...migration!, checksum: "sha256:deadbeef" };
		const result = assessLocalKitIntegrity({ ...kit, migrations: [tampered] });
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.errors.some((e) => e.includes("checksum mismatch"))).toBe(true);
		}
	});

	it("fails when seed drifts from emitSeed", () => {
		const kit = kitFromSnapshots(emptySnapshot(), postsSnapshot());
		const result = assessLocalKitIntegrity({
			...kit,
			seed: { ok: true, value: { version: "1", collections: [] } },
		});
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.errors.some((e) => e.includes("seed/seed.json"))).toBe(true);
		}
	});

	it("fails when seed load failed", () => {
		const kit = kitFromSnapshots(emptySnapshot(), postsSnapshot());
		const result = assessLocalKitIntegrity({
			...kit,
			seed: { ok: false, error: "ENOENT: seed missing" },
		});
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.errors.some((e) => e.includes("seed check failed"))).toBe(true);
		}
	});

	it("fails when first fromSnapshot is not empty", () => {
		const tip = postsSnapshot();
		const kit = kitFromSnapshots(emptySnapshot(), tip);
		const [migration] = kit.migrations;
		const broken = { ...migration!, fromSnapshot: tip.checksum };
		const result = assessLocalKitIntegrity({ ...kit, migrations: [broken] });
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.errors.some((e) => e.includes("fromSnapshot must match empty snapshot"))).toBe(
				true,
			);
		}
	});

	it("fails when snapshot is non-empty with no migrations", () => {
		const tip = postsSnapshot();
		const result = assessLocalKitIntegrity({
			committed: tip,
			definitions: { ok: true, snapshot: tip },
			migrations: [],
			seedExtras: {},
			seed: { ok: true, value: emitSeed(tip) },
		});
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.errors.some((e) => e.includes("No migrations present"))).toBe(true);
		}
	});

	describe("outstanding deferred contracts", () => {
		const oldOnly = postsOf(["old_name"]);
		const renamed = postsOf(["new_name"]);
		const createNew: MigrationOp = {
			op: "createField",
			class: "safe",
			collectionSlug: "posts",
			field: renamed.collections[0]!.fields[0]!,
		};
		const deleteOld: MigrationOp = {
			op: "deleteField",
			class: "destructive",
			collectionSlug: "posts",
			fieldSlug: "old_name",
		};

		function postsOf(slugs: string[]): SnapshotDocument {
			return buildSnapshot(
				normalizeSchema(
					defineSchema({
						collections: [
							defineCollection({
								slug: "posts",
								label: "Posts",
								fields: slugs.map((slug) => defineField({ slug, label: slug, type: "string" })),
							}),
						],
					}),
				),
			);
		}

		function windowKit(contract: boolean): LocalKitState {
			const first = buildMigration({
				id: "20260601120000_init",
				from: emptySnapshot(),
				to: oldOnly,
				ops: planMigration(emptySnapshot(), oldOnly).ops,
			});
			const expandTip = applyOpsToSnapshot(oldOnly, [createNew]);
			const expand = buildMigration({
				id: "20260601120200_expand",
				from: oldOnly,
				to: expandTip,
				ops: [createNew],
				deferredContract: [
					{
						kind: "field",
						target: { collection: "posts", slug: "old_name" },
						message: "After backfill from old_name to new_name, delete field old_name.",
					},
				],
			});
			const migrations: MigrationDocument[] = [first, expand];
			let tip = expandTip;
			if (contract) {
				tip = applyOpsToSnapshot(expandTip, [deleteOld]);
				migrations.push(
					buildMigration({
						id: "20260602120000_contract",
						from: expandTip,
						to: tip,
						ops: [deleteOld],
						expandsFrom: [expand.id],
					}),
				);
			}
			return {
				committed: tip,
				definitions: { ok: true, snapshot: renamed },
				migrations,
				seedExtras: {},
				seed: { ok: true, value: emitSeed(tip) },
			};
		}

		it("projects out the old field and reports the pending contract", () => {
			expect(assessLocalKitIntegrity(windowKit(false))).toEqual({
				ok: true,
				notices: ["pending contract: posts.old_name (from 20260601120200_expand)"],
			});
		});

		it("still fails on unrelated drift while a contract is pending", () => {
			const kit = windowKit(false);
			const result = assessLocalKitIntegrity({
				...kit,
				definitions: { ok: true, snapshot: postsOf(["new_name", "extra"]) },
			});
			expect(result.ok).toBe(false);
			if (!result.ok) {
				expect(result.errors).toContain("field added: posts.extra");
			}
		});

		it("fails when definitions keep the old field alongside the new one", () => {
			const kit = windowKit(false);
			const result = assessLocalKitIntegrity({
				...kit,
				definitions: { ok: true, snapshot: postsOf(["old_name", "new_name"]) },
			});
			expect(result.ok).toBe(false);
		});

		it("reports nothing once a later migration contracts via expandsFrom", () => {
			expect(assessLocalKitIntegrity(windowKit(true))).toEqual({ ok: true });
		});
	});
});
