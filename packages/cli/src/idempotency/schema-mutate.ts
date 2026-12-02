/**
 * Schema mutate idempotency — attach Idempotency-Key on schema REST writes when enabled.
 */
import type { MigrationOp } from "@bbtgnn/emdash-schema-kit-core";
import { generateIdempotencyKey } from "./generate-key.js";
import { idempotencyHeaders, mergeIdempotencyHeaders } from "./headers.js";

/** Optional flag-gated Idempotency-Key context (B3 stub; default off). */
export type ApplyOpIdempotencyContext = {
	migrationId: string;
	stepIndex: number;
	idempotencyEnabled: boolean;
};

type MutateInit = {
	params?: unknown;
	body?: unknown;
	headers?: Record<string, string>;
};

/** Attach Idempotency-Key on mutating REST inits when context is enabled. */
export function withSchemaIdempotency<T extends MutateInit>(
	init: T,
	op: MigrationOp,
	ctx: ApplyOpIdempotencyContext | undefined,
): T {
	if (!ctx?.idempotencyEnabled) return init;
	const key = generateIdempotencyKey({
		migrationId: ctx.migrationId,
		stepIndex: ctx.stepIndex,
		op: `schema.${op.op}`,
	});
	return mergeIdempotencyHeaders(init, idempotencyHeaders(key, true)) as T;
}
