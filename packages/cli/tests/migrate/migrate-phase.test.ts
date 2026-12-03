import {
	checksumMigrationBody,
	type MigrationDocument,
	type MigrationOp,
} from "@bbtgnn/emdash-schema-kit-core";
import { describe, expect, it } from "vitest";
import { classifyMigrationPhase, selectPendingForPhase } from "../../src/migrate/migrate-phase.js";

function migrationDoc(
	id: string,
	ops: MigrationOp[],
	extra: Partial<Omit<MigrationDocument, "checksum" | "ops" | "id">> = {},
): MigrationDocument {
	const body = {
		format: "emdash-schema-kit.migration" as const,
		formatVersion: 1 as const,
		id,
		fromSnapshot: "sha256:from",
		toSnapshot: "sha256:to",
		destructive: false,
		ops,
		...extra,
	};
	return { ...body, checksum: checksumMigrationBody(body) };
}

function createFieldOp(): MigrationOp {
	return {
		op: "createField",
		class: "safe",
		collectionSlug: "posts",
		field: {
			slug: "title",
			label: "Title",
			type: "string",
			required: false,
			unique: false,
			searchable: false,
			indexed: false,
			translatable: true,
			sortOrder: 0,
			defaultValue: null,
			validation: null,
			options: null,
			widget: null,
		},
	};
}

function deleteFieldOp(fieldSlug = "title"): MigrationOp {
	return {
		op: "deleteField",
		class: "destructive",
		collectionSlug: "posts",
		fieldSlug,
	};
}

function deleteCollectionOp(collectionSlug = "posts"): MigrationOp {
	return {
		op: "deleteCollection",
		class: "destructive",
		collectionSlug,
	};
}

describe("classifyMigrationPhase", () => {
	it("classifies expand (safe ops) as pre", () => {
		const doc = migrationDoc("20260101000000_expand", [createFieldOp()]);
		expect(classifyMigrationPhase(doc)).toBe("pre");
	});

	it("classifies backfill-only (empty ops + backfills) as pre", () => {
		const doc = migrationDoc("20260102000000_backfill", [], {
			fromSnapshot: "sha256:same",
			toSnapshot: "sha256:same",
			backfills: [
				{
					id: "copy_titles",
					kind: "copy",
					collection: "posts",
					fromField: "old_title",
					toField: "new_title",
				},
			],
		});
		expect(classifyMigrationPhase(doc)).toBe("pre");
	});

	it("classifies deleteField op as post", () => {
		const doc = migrationDoc("20260103000000_delete_field", [deleteFieldOp("legacy")]);
		expect(classifyMigrationPhase(doc)).toBe("post");
	});

	it("classifies deleteCollection op as post", () => {
		const doc = migrationDoc("20260104000000_delete_collection", [
			deleteCollectionOp("legacy_posts"),
		]);
		expect(classifyMigrationPhase(doc)).toBe("post");
	});

	it("classifies destructive:true even without destructive ops as post", () => {
		const doc = migrationDoc("20260105000000_flagged", [createFieldOp()], {
			destructive: true,
		});
		expect(classifyMigrationPhase(doc)).toBe("post");
	});
});

describe("selectPendingForPhase", () => {
	it("for pre, stops at the first post migration", () => {
		const expand = migrationDoc("20260101000000_expand", [createFieldOp()]);
		const backfill = migrationDoc("20260102000000_backfill", [], {
			fromSnapshot: "sha256:same",
			toSnapshot: "sha256:same",
			backfills: [
				{
					id: "copy_titles",
					kind: "copy",
					collection: "posts",
					fromField: "old_title",
					toField: "new_title",
				},
			],
		});
		const contract = migrationDoc("20260103000000_contract", [deleteFieldOp("legacy")]);
		const laterPre = migrationDoc("20260104000000_later_pre", [createFieldOp()]);

		const result = selectPendingForPhase([expand, backfill, contract, laterPre], "pre");

		expect(result).toEqual({ ok: true, selected: [expand, backfill] });
	});

	it("for post, fails when an earlier pre is still pending", () => {
		const expand = migrationDoc("20260101000000_expand", [createFieldOp()]);
		const contract = migrationDoc("20260103000000_contract", [deleteFieldOp("legacy")]);

		const result = selectPendingForPhase([expand, contract], "post");

		expect(result).toEqual({
			ok: false,
			code: "post-blocked-by-pre",
			blockingMigrationId: "20260101000000_expand",
			message: expect.stringContaining("run --phase pre first"),
		});
	});

	it("for post, selects only post migrations when earlier pres are absent from pending", () => {
		const contract = migrationDoc("20260103000000_contract", [deleteFieldOp("legacy")]);
		const anotherPost = migrationDoc("20260104000000_delete_collection", [
			deleteCollectionOp("legacy_posts"),
		]);

		const result = selectPendingForPhase([contract, anotherPost], "post");

		expect(result).toEqual({ ok: true, selected: [contract, anotherPost] });
	});

	it("returns empty selection ok when pending is empty", () => {
		expect(selectPendingForPhase([], "pre")).toEqual({ ok: true, selected: [] });
		expect(selectPendingForPhase([], "post")).toEqual({ ok: true, selected: [] });
	});
});
