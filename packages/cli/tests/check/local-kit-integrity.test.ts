import {
	buildMigration,
	buildSnapshot,
	defineCollection,
	defineField,
	defineSchema,
	emitSeed,
	emptySnapshot,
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
		migrations: [migration],
		seedExtras: {},
		seed: { ok: true, value: emitSeed(to) },
	};
}

describe("assessLocalKitIntegrity", () => {
	it("passes for a valid empty→tip chain with matching seed", () => {
		const kit = kitFromSnapshots(emptySnapshot(), postsSnapshot());
		expect(assessLocalKitIntegrity(kit)).toEqual({ ok: true });
	});

	it("fails when committed snapshot is missing", () => {
		const result = assessLocalKitIntegrity({
			committed: null,
			migrations: [],
			seedExtras: {},
			seed: { ok: true, value: {} },
		});
		expect(result).toEqual({
			ok: false,
			errors: ["Missing committed schema/snapshot.json"],
		});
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
			migrations: [],
			seedExtras: {},
			seed: { ok: true, value: emitSeed(tip) },
		});
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.errors.some((e) => e.includes("No migrations present"))).toBe(true);
		}
	});
});
