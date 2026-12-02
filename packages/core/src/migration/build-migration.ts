import type { SnapshotDocument } from "../dsl/types.js";
import type {
	MigrationApproval,
	MigrationBody,
	MigrationDocument,
	MigrationOp,
} from "../ops/types.js";
import { checksumMigrationBody } from "./checksum.js";

export type BuildMigrationInput = {
	id: string;
	from: SnapshotDocument;
	to: SnapshotDocument;
	ops: MigrationOp[];
	approval?: MigrationApproval;
	deferredContract?: MigrationBody["deferredContract"];
	deferredMigrateBlocks?: MigrationBody["deferredMigrateBlocks"];
	expandsFrom?: MigrationBody["expandsFrom"];
	backfills?: MigrationBody["backfills"];
	dataPreconditions?: MigrationBody["dataPreconditions"];
	/** When true, included on the body and in the checksum; omitted otherwise. */
	wip?: boolean;
};

export function buildMigration(input: BuildMigrationInput): MigrationDocument {
	const destructive = input.ops.some((op) => op.class === "destructive");
	const body: MigrationBody = {
		format: "emdash-schema-kit.migration",
		formatVersion: 1,
		id: input.id,
		fromSnapshot: input.from.checksum,
		toSnapshot: input.to.checksum,
		destructive,
		...(input.approval ? { approval: input.approval } : {}),
		ops: input.ops,
		...(input.deferredContract?.length ? { deferredContract: input.deferredContract } : {}),
		...(input.deferredMigrateBlocks?.length
			? { deferredMigrateBlocks: input.deferredMigrateBlocks }
			: {}),
		...(input.expandsFrom?.length ? { expandsFrom: [...input.expandsFrom] } : {}),
		...(input.backfills?.length ? { backfills: input.backfills } : {}),
		...(input.dataPreconditions?.length ? { dataPreconditions: input.dataPreconditions } : {}),
		...(input.wip === true ? { wip: true } : {}),
	};
	const checksum = checksumMigrationBody(body);
	return { ...body, checksum };
}
