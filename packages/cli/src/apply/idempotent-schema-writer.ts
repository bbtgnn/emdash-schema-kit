/**
 * IdempotentSchemaWriter — GET-before-write / alreadyHeld schema apply over SchemaKitClient.
 * Body shaping: OpBodyMapper. Write strategies: OpWritePolicy. Menu REST: MenuApply.
 * Per-op binding: opHandlers. Idempotency-Key attachment: idempotency/schema-mutate.
 */
import type { MigrationOp } from "@bbtgnn/emdash-schema-kit-core";
import type { SchemaKitClient } from "../client.js";
import type { ApplyOpIdempotencyContext } from "../idempotency/schema-mutate.js";
import { type OpApplyContext, opHandlers } from "./op-write-handlers.js";
import type { ApplyOpResult } from "./op-write-policy.js";

export type { ApplyOpIdempotencyContext, ApplyOpResult };

/**
 * Map a safe MigrationOp to OpenAPI REST with GET-before-write idempotency.
 * createRelation is a no-op (no public REST).
 * Optional idempotency context attaches Idempotency-Key on mutating calls (B3 stub).
 */
export async function applyOp(
	op: MigrationOp,
	client: SchemaKitClient,
	idempotency?: ApplyOpIdempotencyContext,
): Promise<ApplyOpResult> {
	const ctx: OpApplyContext = {
		client,
		...(idempotency !== undefined ? { idempotency } : {}),
		applyOp: (nested) => applyOp(nested, client, idempotency),
	};
	const handler = opHandlers[op.op] as (
		op: MigrationOp,
		ctx: OpApplyContext,
	) => Promise<ApplyOpResult>;
	return handler(op, ctx);
}
