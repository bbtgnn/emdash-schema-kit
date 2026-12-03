import {
	buildMigration,
	type DataPrecondition,
	type MigrationDocument,
	type MigrationOp,
	planMigration,
	type SnapshotDocument,
} from "@bbtgnn/emdash-schema-kit-core";
import { collectionWithFields, type LiveFieldSpec, tipWithCollection } from "./live-fixtures.js";

export type ExpandCopyContractField = LiveFieldSpec;

export type ExpandCopyContractScenario = {
	withOld: SnapshotDocument;
	withBoth: SnapshotDocument;
	withContract: SnapshotDocument;
	expandMig: MigrationDocument;
	expandAddFieldId: string;
	expandAddFieldMig: MigrationDocument;
	backfillMig: MigrationDocument;
	contractOps: MigrationOp[];
	deleteFieldIndex: number;
};

/**
 * Expand (collection + fromField) → expand add toField → backfill copy → contract ops.
 * Callers still build contract MigrationDocument with live impact/approval.
 */
export function buildExpandCopyContractScenario(options: {
	liveFrom: SnapshotDocument;
	collectionSlug: string;
	suffix: string;
	/** Migration id stem, e.g. `sk_nd` or `sk_m7`. */
	idStem: string;
	fromField: ExpandCopyContractField;
	toField: ExpandCopyContractField;
	backfillId: string;
	deferredMessage: string;
	dataPreconditions?: DataPrecondition[];
	/**
	 * After deleteField, EmDash keeps the survivor's live sortOrder.
	 * Normalize assigns declaration index — patch post-normalize so tip matches live.
	 * Stays in e2e until a core hint exists.
	 */
	contractSurvivorSortOrder?: number;
}): ExpandCopyContractScenario {
	const {
		liveFrom,
		collectionSlug,
		suffix,
		idStem,
		fromField,
		toField,
		backfillId,
		deferredMessage,
		dataPreconditions,
		contractSurvivorSortOrder = 1,
	} = options;

	const withOld = tipWithCollection(
		liveFrom,
		collectionWithFields(collectionSlug, [fromField]),
	);
	const withBoth = tipWithCollection(
		liveFrom,
		collectionWithFields(collectionSlug, [fromField, toField]),
	);
	const contractOnly = collectionWithFields(collectionSlug, [toField]);
	const survivor = contractOnly.fields.find((f) => f.slug === toField.slug);
	if (survivor) survivor.sortOrder = contractSurvivorSortOrder;
	const withContract = tipWithCollection(liveFrom, contractOnly);

	const expandMig = buildMigration({
		id: `20260101120000_${idStem}_expand_${suffix}`,
		from: liveFrom,
		to: withOld,
		ops: planMigration(liveFrom, withOld).ops,
	});
	const expandAddFieldId = `20260101120100_${idStem}_add_${toField.slug}_${suffix}`;
	const expandAddFieldMig = buildMigration({
		id: expandAddFieldId,
		from: withOld,
		to: withBoth,
		ops: planMigration(withOld, withBoth).ops,
		deferredContract: [
			{
				kind: "field",
				target: { collection: collectionSlug, slug: fromField.slug },
				message: deferredMessage,
			},
		],
	});
	const backfillMig = buildMigration({
		id: `20260101120200_${idStem}_copy_${suffix}`,
		from: withBoth,
		to: withBoth,
		ops: [],
		backfills: [
			{
				id: backfillId,
				collection: collectionSlug,
				kind: "copy",
				fromField: fromField.slug,
				toField: toField.slug,
			},
		],
		...(dataPreconditions !== undefined && dataPreconditions.length > 0
			? { dataPreconditions }
			: {}),
	});

	const contractOps = planMigration(withBoth, withContract).ops;
	const deleteFieldIndex = Math.max(
		0,
		contractOps.findIndex((o) => o.op === "deleteField"),
	);

	return {
		withOld,
		withBoth,
		withContract,
		expandMig,
		expandAddFieldId,
		expandAddFieldMig,
		backfillMig,
		contractOps,
		deleteFieldIndex,
	};
}
