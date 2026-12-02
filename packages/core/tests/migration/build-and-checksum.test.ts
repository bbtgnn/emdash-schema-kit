import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { defineCollection } from "../../src/dsl/define-collection.js";
import { defineSchema } from "../../src/dsl/define-schema.js";
import { serializeCanonical } from "../../src/iso/serialize.js";
import { buildMigration } from "../../src/migration/build-migration.js";
import { checksumMigrationBody } from "../../src/migration/checksum.js";
import { emptySnapshot } from "../../src/migration/empty-snapshot.js";
import { normalizeSchema } from "../../src/normalize/normalize-schema.js";
import { buildSnapshot } from "../../src/snapshot/build-snapshot.js";

describe("buildMigration checksum", () => {
	it("stable checksum for same input", () => {
		const from = emptySnapshot();
		const to = buildSnapshot(
			normalizeSchema(
				defineSchema({
					collections: [defineCollection({ slug: "posts", label: "Posts", fields: [] })],
				}),
			),
		);
		const collection = to.collections[0];
		if (collection === undefined) {
			throw new Error("expected collection");
		}
		const ops = [
			{
				op: "createCollection" as const,
				class: "safe" as const,
				collection,
			},
		];
		const a = buildMigration({ id: "20260101120000_test", from, to, ops });
		const b = buildMigration({ id: "20260101120000_test", from, to, ops });
		expect(a.checksum).toBe(b.checksum);
	});

	it("checksum changes when ops change", () => {
		const from = emptySnapshot();
		const to = buildSnapshot(
			normalizeSchema(
				defineSchema({
					collections: [defineCollection({ slug: "posts", label: "Posts", fields: [] })],
				}),
			),
		);
		const collection = to.collections[0];
		if (collection === undefined) {
			throw new Error("expected collection");
		}
		const op1 = [
			{
				op: "createCollection" as const,
				class: "safe" as const,
				collection,
			},
		];
		const m1 = buildMigration({ id: "x", from, to, ops: op1 });
		const m2 = buildMigration({
			id: "x",
			from,
			to,
			ops: [
				...op1,
				{
					op: "updateCollection",
					class: "safe",
					collectionSlug: "posts",
					patch: { label: "Blog" },
				},
			],
		});
		expect(m1.checksum).not.toBe(m2.checksum);
	});

	it("uses sha256 over body without checksum", () => {
		const from = emptySnapshot();
		const to = from;
		const doc = buildMigration({ id: "id", from, to, ops: [] });
		const { checksum, ...body } = doc;
		const expected = `sha256:${createHash("sha256").update(serializeCanonical(body), "utf8").digest("hex")}`;
		expect(checksum).toBe(expected);
		expect(checksum).toBe(checksumMigrationBody(body));
	});

	it("includes expandsFrom in checksum", () => {
		const from = emptySnapshot();
		const to = from;
		const without = buildMigration({ id: "id", from, to, ops: [] });
		const withExpands = buildMigration({
			id: "id",
			from,
			to,
			ops: [],
			expandsFrom: ["20260101000000_expand"],
		});
		expect(withExpands.expandsFrom).toEqual(["20260101000000_expand"]);
		expect(withExpands.checksum).not.toBe(without.checksum);
	});

	it("includes backfills in checksum and omits empty arrays", () => {
		const from = emptySnapshot();
		const to = from;
		const without = buildMigration({ id: "id", from, to, ops: [] });
		const emptyBackfills = buildMigration({
			id: "id",
			from,
			to,
			ops: [],
			backfills: [],
		});
		expect(emptyBackfills.backfills).toBeUndefined();
		expect(emptyBackfills.checksum).toBe(without.checksum);

		const withBackfills = buildMigration({
			id: "id",
			from,
			to,
			ops: [],
			backfills: [
				{
					id: "bf1",
					collection: "posts",
					kind: "copy",
					fromField: "old_title",
					toField: "new_title",
				},
			],
		});
		expect(withBackfills.backfills).toHaveLength(1);
		expect(withBackfills.checksum).not.toBe(without.checksum);
	});

	it("includes dataPreconditions in checksum and omits empty arrays", () => {
		const from = emptySnapshot();
		const to = from;
		const without = buildMigration({ id: "id", from, to, ops: [] });
		const emptyPre = buildMigration({
			id: "id",
			from,
			to,
			ops: [],
			dataPreconditions: [],
		});
		expect(emptyPre.dataPreconditions).toBeUndefined();
		expect(emptyPre.checksum).toBe(without.checksum);

		const withPre = buildMigration({
			id: "id",
			from,
			to,
			ops: [],
			dataPreconditions: [
				{
					id: "pre1",
					collection: "posts",
					assert: "fieldNonEmpty",
					field: "new_title",
				},
			],
		});
		expect(withPre.dataPreconditions).toHaveLength(1);
		expect(withPre.checksum).not.toBe(without.checksum);
	});

	it("includes deferredMigrateBlocks in checksum and omits empty arrays", () => {
		const from = emptySnapshot();
		const to = from;
		const without = buildMigration({ id: "id", from, to, ops: [] });
		const emptyNotes = buildMigration({
			id: "id",
			from,
			to,
			ops: [],
			deferredMigrateBlocks: [],
		});
		expect(emptyNotes.deferredMigrateBlocks).toBeUndefined();
		expect(emptyNotes.checksum).toBe(without.checksum);

		const withNotes = buildMigration({
			id: "id",
			from,
			to,
			ops: [],
			deferredMigrateBlocks: [
				{
					blockTypeSlug: "hero",
					message: "Run migrateBlocks after activate",
				},
			],
		});
		expect(withNotes.deferredMigrateBlocks).toHaveLength(1);
		expect(withNotes.checksum).not.toBe(without.checksum);
	});

	it("includes wip in checksum only when true", () => {
		const from = emptySnapshot();
		const to = from;
		const without = buildMigration({ id: "id", from, to, ops: [] });
		const withFalse = buildMigration({ id: "id", from, to, ops: [], wip: false });
		expect(withFalse.wip).toBeUndefined();
		expect(withFalse.checksum).toBe(without.checksum);

		const withWip = buildMigration({ id: "id", from, to, ops: [], wip: true });
		expect(withWip.wip).toBe(true);
		expect(withWip.checksum).not.toBe(without.checksum);
	});
});
