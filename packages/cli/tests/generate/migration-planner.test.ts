import {
	buildSnapshot,
	defineCollection,
	defineField,
	defineSchema,
	emptySnapshot,
	GUIDANCE,
	normalizeSchema,
} from "@bbtgnn/emdash-schema-kit-core";
import { describe, expect, it } from "vitest";
import { planMigrationGenerate } from "../../src/generate/migration-planner.js";

function postsSnapshot(options?: { titleRequired?: boolean; withDrop?: boolean }) {
	const fields = [
		defineField({
			slug: "title",
			label: "Title",
			type: "string",
			required: options?.titleRequired ?? false,
		}),
	];
	if (options?.withDrop) {
		fields.push(defineField({ slug: "drop", label: "Drop", type: "string" }));
	}
	return buildSnapshot(
		normalizeSchema(
			defineSchema({
				collections: [
					defineCollection({
						slug: "posts",
						label: "Posts",
						fields,
					}),
				],
			}),
		),
	);
}

describe("planMigrationGenerate", () => {
	it("returns noop when snapshots match and no backfills", () => {
		const snap = postsSnapshot();
		const result = planMigrationGenerate({
			from: snap,
			to: snap,
			migrationId: "20260101000000_noop",
		});
		expect(result).toEqual({ status: "noop", message: "No changes." });
	});

	it("returns ready backfill-only document when schema unchanged", () => {
		const snap = postsSnapshot();
		const result = planMigrationGenerate({
			from: snap,
			to: snap,
			migrationId: "20260101000000_backfill",
			backfills: [
				{
					id: "copy_posts_a_b",
					collection: "posts",
					kind: "copy",
					fromField: "title",
					toField: "title",
				},
			],
		});
		expect(result.status).toBe("ready");
		if (result.status !== "ready") return;
		expect(result.migration.ops).toEqual([]);
		expect(result.migration.backfills).toHaveLength(1);
		expect(result.tipSnapshot.checksum).toBe(snap.checksum);
	});

	it("blocks unsupported retype without writing rules leaking", () => {
		const from = postsSnapshot();
		const to = buildSnapshot(
			normalizeSchema(
				defineSchema({
					collections: [
						defineCollection({
							slug: "posts",
							label: "Posts",
							fields: [defineField({ slug: "title", label: "Title", type: "number" })],
						}),
					],
				}),
			),
		);
		const result = planMigrationGenerate({
			from,
			to,
			migrationId: "20260101000000_retype",
		});
		expect(result.status).toBe("blocked");
		if (result.status !== "blocked") return;
		expect(result.messages.length).toBeGreaterThan(0);
	});

	it("blocks needs-data without backfill coverage", () => {
		const from = postsSnapshot({ titleRequired: false });
		const to = postsSnapshot({ titleRequired: true });
		const result = planMigrationGenerate({
			from,
			to,
			migrationId: "20260101000000_needs",
		});
		expect(result.status).toBe("blocked");
		if (result.status !== "blocked") return;
		expect(result.messages).toContain(GUIDANCE.needsDataRequired);
	});

	it("rewrites needs-data when backfill + preconditions cover the flip", () => {
		const from = postsSnapshot({ titleRequired: false });
		const to = postsSnapshot({ titleRequired: true });
		const result = planMigrationGenerate({
			from,
			to,
			migrationId: "20260101000000_rewrite",
			backfills: [
				{
					id: "set_title",
					collection: "posts",
					kind: "set",
					toField: "title",
					value: "x",
				},
			],
		});
		expect(result.status).toBe("ready");
		if (result.status !== "ready") return;
		expect(result.migration.ops.every((o) => o.class !== "needs-data-migration")).toBe(true);
		expect(result.migration.ops.some((o) => o.op === "createField")).toBe(true);
		expect(result.migration.deferredContract?.length).toBeGreaterThan(0);
	});

	it("blocks rename ambiguity with structured pending renames", () => {
		const from = postsSnapshot();
		const to = buildSnapshot(
			normalizeSchema(
				defineSchema({
					collections: [
						defineCollection({
							slug: "posts",
							label: "Posts",
							fields: [defineField({ slug: "headline", label: "Headline", type: "string" })],
						}),
					],
				}),
			),
		);
		const result = planMigrationGenerate({
			from,
			to,
			migrationId: "20260101000000_rename",
		});
		expect(result.status).toBe("blocked");
		if (result.status !== "blocked") return;
		expect(result.pending).toEqual({
			renames: [
				{
					kind: "field",
					collectionSlug: "posts",
					deletedSlug: "title",
					createdSlug: "headline",
				},
			],
		});
	});

	it("blocks destructive without confirmation flags", () => {
		const from = postsSnapshot({ withDrop: true });
		const to = postsSnapshot();
		const result = planMigrationGenerate({
			from,
			to,
			migrationId: "20260101000000_delete",
		});
		expect(result.status).toBe("blocked");
		if (result.status !== "blocked") return;
		expect(result.messages[0]).toMatch(/--yes-destructive/);
		expect(result.pending).toEqual({
			destructive: [{ op: "deleteField", collection: "posts", field: "drop" }],
		});
	});

	it("omits pending on non-decision blocks", () => {
		const from = postsSnapshot({ titleRequired: false });
		const to = postsSnapshot({ titleRequired: true });
		const result = planMigrationGenerate({
			from,
			to,
			migrationId: "20260101000000_needs_no_pending",
		});
		expect(result.status).toBe("blocked");
		if (result.status !== "blocked") return;
		expect(result.pending).toBeUndefined();
	});

	it("returns ready destructive migration when confirmed", () => {
		const from = postsSnapshot({ withDrop: true });
		const to = postsSnapshot();
		const result = planMigrationGenerate({
			from,
			to,
			migrationId: "20260101000000_delete_ok",
			yesDestructive: true,
			approvedImpact: [{ collection: "posts", field: "drop", maxNonEmptyValues: 0 }],
			confirmedBy: "test",
			confirmedAt: "2026-01-01T00:00:00.000Z",
		});
		expect(result.status).toBe("ready");
		if (result.status !== "ready") return;
		expect(result.migration.destructive).toBe(true);
		expect(result.migration.approval?.impact).toHaveLength(1);
	});

	it("plans create from empty snapshot", () => {
		const to = postsSnapshot();
		const result = planMigrationGenerate({
			from: emptySnapshot(),
			to,
			migrationId: "20260101000000_init",
		});
		expect(result.status).toBe("ready");
		if (result.status !== "ready") return;
		expect(result.migration.ops.some((o) => o.op === "createCollection")).toBe(true);
	});
});
