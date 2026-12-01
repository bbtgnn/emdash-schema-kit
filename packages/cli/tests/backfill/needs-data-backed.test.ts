import type { MigrationBody, MigrationOp } from "@bbtgnn/emdash-schema-kit-core";
import { describe, expect, it } from "vitest";
import { isNeedsDataBacked } from "../../src/backfill/needs-data-backed.js";

function body(partial: Partial<MigrationBody> & Pick<MigrationBody, "ops">): MigrationBody {
	return {
		format: "emdash-schema-kit.migration",
		formatVersion: 1,
		id: "m1",
		fromSnapshot: "sha256:a",
		toSnapshot: "sha256:b",
		destructive: false,
		...partial,
	};
}

const requiredFlip: MigrationOp = {
	op: "updateField",
	class: "needs-data-migration",
	collectionSlug: "posts",
	fieldSlug: "title",
	patch: { required: true },
};

const uniqueFlip: MigrationOp = {
	op: "updateField",
	class: "needs-data-migration",
	collectionSlug: "posts",
	fieldSlug: "code",
	patch: { unique: true },
};

const translatableFlip: MigrationOp = {
	op: "updateField",
	class: "needs-data-migration",
	collectionSlug: "posts",
	fieldSlug: "body",
	patch: { translatable: false },
};

describe("isNeedsDataBacked", () => {
	it("returns true when there are no needs-data ops", () => {
		expect(
			isNeedsDataBacked(
				body({
					ops: [
						{
							op: "updateCollection",
							class: "safe",
							collectionSlug: "posts",
							patch: { label: "Posts" },
						},
					],
				}),
			),
		).toBe(true);
	});

	it("refuses when backfill or precondition missing", () => {
		expect(isNeedsDataBacked(body({ ops: [requiredFlip] }))).toBe(false);
		expect(
			isNeedsDataBacked(
				body({
					ops: [requiredFlip],
					backfills: [
						{
							id: "b1",
							collection: "posts",
							kind: "set",
							toField: "title",
							value: "x",
						},
					],
				}),
			),
		).toBe(false);
	});

	it("accepts matching set + fieldNonEmpty for required flip", () => {
		expect(
			isNeedsDataBacked(
				body({
					ops: [requiredFlip],
					backfills: [
						{
							id: "b1",
							collection: "posts",
							kind: "set",
							toField: "title",
							value: "x",
						},
					],
					dataPreconditions: [
						{
							id: "p1",
							collection: "posts",
							assert: "fieldNonEmpty",
							field: "title",
						},
					],
				}),
			),
		).toBe(true);
	});

	it("accepts collection-level custom backfill", () => {
		expect(
			isNeedsDataBacked(
				body({
					ops: [requiredFlip],
					backfills: [
						{
							id: "b1",
							collection: "posts",
							kind: "custom",
							module: "./fix.js",
						},
					],
					dataPreconditions: [
						{
							id: "p1",
							collection: "posts",
							assert: "fieldNonEmpty",
							field: "title",
						},
					],
				}),
			),
		).toBe(true);
	});

	it("requires coverage for every needs-data op", () => {
		expect(
			isNeedsDataBacked(
				body({
					ops: [requiredFlip, uniqueFlip],
					backfills: [
						{
							id: "b1",
							collection: "posts",
							kind: "set",
							toField: "title",
							value: "x",
						},
					],
					dataPreconditions: [
						{
							id: "p1",
							collection: "posts",
							assert: "fieldNonEmpty",
							field: "title",
						},
					],
				}),
			),
		).toBe(false);
	});

	it("refuses fromField-only coverage (must target toField)", () => {
		expect(
			isNeedsDataBacked(
				body({
					ops: [requiredFlip],
					backfills: [
						{
							id: "b1",
							collection: "posts",
							kind: "copy",
							fromField: "title",
							toField: "elsewhere",
						},
					],
					dataPreconditions: [
						{
							id: "p1",
							collection: "posts",
							assert: "fieldNonEmpty",
							field: "title",
						},
					],
				}),
			),
		).toBe(false);
	});

	it("refuses wrong precondition assert pairing", () => {
		expect(
			isNeedsDataBacked(
				body({
					ops: [requiredFlip],
					backfills: [
						{
							id: "b1",
							collection: "posts",
							kind: "set",
							toField: "title",
							value: "x",
						},
					],
					dataPreconditions: [
						{
							id: "p1",
							collection: "posts",
							assert: "fieldUnique",
							field: "title",
						},
					],
				}),
			),
		).toBe(false);

		expect(
			isNeedsDataBacked(
				body({
					ops: [uniqueFlip],
					backfills: [
						{
							id: "b1",
							collection: "posts",
							kind: "set",
							toField: "code",
							value: "x",
						},
					],
					dataPreconditions: [
						{
							id: "p1",
							collection: "posts",
							assert: "fieldNonEmpty",
							field: "code",
						},
					],
				}),
			),
		).toBe(false);

		expect(
			isNeedsDataBacked(
				body({
					ops: [translatableFlip],
					backfills: [
						{
							id: "b1",
							collection: "posts",
							kind: "copy",
							fromField: "body",
							toField: "body",
						},
					],
					dataPreconditions: [
						{
							id: "p1",
							collection: "posts",
							assert: "fieldNonEmpty",
							field: "body",
						},
					],
				}),
			),
		).toBe(false);
	});

	it("accepts unique + fieldUnique and translatable + fieldsEqualAcrossLocales", () => {
		expect(
			isNeedsDataBacked(
				body({
					ops: [uniqueFlip],
					backfills: [
						{
							id: "b1",
							collection: "posts",
							kind: "custom",
							module: "./uniq.js",
							toField: "code",
						},
					],
					dataPreconditions: [
						{
							id: "p1",
							collection: "posts",
							assert: "fieldUnique",
							field: "code",
						},
					],
				}),
			),
		).toBe(true);

		expect(
			isNeedsDataBacked(
				body({
					ops: [translatableFlip],
					backfills: [
						{
							id: "b1",
							collection: "posts",
							kind: "custom",
							module: "./reconcile.js",
							toField: "body",
						},
					],
					dataPreconditions: [
						{
							id: "p1",
							collection: "posts",
							assert: "fieldsEqualAcrossLocales",
							field: "body",
						},
					],
				}),
			),
		).toBe(true);
	});
});
