/**
 * Schema op apply port — stable import path for ApplySession / PhaseRunner.
 * Implementation: IdempotentSchemaWriter + OpBodyMapper.
 */
export {
	applyOp,
	type ApplyOpIdempotencyContext,
	type ApplyOpResult,
} from "./idempotent-schema-writer.js";
