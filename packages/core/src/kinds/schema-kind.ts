import type { DiffChange } from "../diff/types.js";
import type { NormalizedSchema } from "../dsl/types.js";
import type { MigrationOp, OpClass } from "../ops/types.js";

export type SchemaKind = {
	readonly id: "menus";
	diff(from: NormalizedSchema, to: NormalizedSchema): DiffChange[];
	classify(change: DiffChange): { ops: MigrationOp[] } | null;
	apply(body: NormalizedSchema, op: MigrationOp): NormalizedSchema | null;
	/** Return sort key for menu ops; null if op is not this kind’s. */
	opSortKey(op: MigrationOp): string | null;
	emitSeed(snapshot: NormalizedSchema): unknown[] | undefined;
	/** Optional: plan summary for this kind’s ops; null if not this kind. */
	summarizeOp?(op: MigrationOp): { kind: string; classification: OpClass; summary: string } | null;
};
