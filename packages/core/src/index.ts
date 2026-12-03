/**
 * @bbtgnn/emdash-schema-kit-core — pure schema-kit types and helpers.
 * No network or filesystem I/O.
 */

export const PACKAGE_NAME = "@bbtgnn/emdash-schema-kit-core" as const;

export function getPackageName(): string {
	return PACKAGE_NAME;
}

// Pipeline
export {
	type BuildFromDefinitionsResult,
	buildFromDefinitions,
} from "./build-from-definitions.js";
export {
	diffBlockVersions,
	isCompatibleBlockFields,
	maxVersionNumber,
} from "./classify/block-version-delta.js";
export { classifyChange, classifyChanges } from "./classify/classify.js";
export { GUIDANCE } from "./classify/messages.js";
export {
	detectRenameCandidates,
	renameCandidateGuidance,
	resolveRenameCandidates,
} from "./classify/rename-candidates.js";
export { diffNormalizedSchemas, diffSnapshots } from "./diff/diff-snapshots.js";
export {
	filterRelationDiffChanges,
	formatDriftDiff,
	truncateDriftLines,
} from "./diff/format-drift-diff.js";
export type { DiffChange, DiffResult } from "./diff/types.js";
// DSL
export {
	BLOCK_FORBIDDEN_FIELD_TYPES,
	FIELD_TYPES,
	INDEXABLE_FIELD_TYPES,
	isIndexableFieldType,
	isReservedCollectionSlug,
	isReservedFieldSlug,
	isValidSlug,
	RESERVED_COLLECTION_SLUGS,
	RESERVED_FIELD_SLUGS,
	SUPPORT_TOKENS,
	SYSTEM_DATE_FIELD_TOKENS,
} from "./dsl/constants.js";
export { defineBlockType } from "./dsl/define-block-type.js";
export { defineCollection } from "./dsl/define-collection.js";
export { defineField } from "./dsl/define-field.js";
export { defineMenu } from "./dsl/define-menu.js";
export { defineMenuItem } from "./dsl/define-menu-item.js";
export { defineRelation } from "./dsl/define-relation.js";
export { defineSchema } from "./dsl/define-schema.js";
export type { InferEntryData, InferSchemaEntries } from "./dsl/infer.js";
export type {
	BlockTypeDefinition,
	CollectionDefinition,
	FieldDefinition,
	FieldType,
	LiveMenu,
	LiveMenuItem,
	LiveSchemaPayload,
	MenuDefinition,
	MenuItemDefinition,
	NormalizedMenu,
	NormalizedMenuItem,
	NormalizedSchema,
	RelationDefinition,
	SchemaDefinitions,
	SeedExtras,
	SeedJson,
	SnapshotDocument,
	SupportToken,
} from "./dsl/types.js";
export type { DriftObservation, DriftScope } from "./iso/drift-observation.js";
export {
	COLLECTIONS_DRIFT_SCOPE,
	projectToScope,
	REST_LIVE_DRIFT_SCOPE,
} from "./iso/drift-observation.js";
export { omitNullAbsences } from "./iso/emdash-absence.js";
export { liveSchemaToNormalized } from "./iso/live-to-normalized.js";
export { orderNormalizedSchema } from "./iso/order-normalized.js";
export { serializeCanonical } from "./iso/serialize.js";
export type { ComparableSnapshotBody } from "./iso/snapshot-body.js";
export {
	comparableSnapshotBody,
	schemasEqualCanonical,
	snapshotBody,
	snapshotsEquivalent,
} from "./iso/snapshot-body.js";
export { menusKind } from "./kinds/menus-kind.js";
export type { SchemaKind } from "./kinds/schema-kind.js";
export { applyOpsToSnapshot } from "./migration/apply-ops.js";
export type { BuildMigrationInput } from "./migration/build-migration.js";
export { buildMigration } from "./migration/build-migration.js";
export { checksumMigrationBody } from "./migration/checksum.js";
export { emptySnapshot } from "./migration/empty-snapshot.js";
export { normalizeSchema } from "./normalize/normalize-schema.js";
export {
	type DeleteImpactClass,
	type DestructiveDeleteOp,
	type DestructiveDeletePolicy,
	type DestructiveImpact,
	destructiveDeletePolicy,
	destructiveOpTargetKey,
	isDestructiveDeleteOp,
} from "./ops/destructive-delete-policy.js";
export { orderOps } from "./ops/order-ops.js";
export type {
	BackfillStep,
	ClassifiedOp,
	DataPrecondition,
	DeferredContractNote,
	DeferredMigrateBlocksNote,
	MigrationApproval,
	MigrationApprovalImpact,
	MigrationBody,
	MigrationDocument,
	MigrationOp,
	OpClass,
	RenameCandidate,
	RenameHints,
	UnsupportedChange,
} from "./ops/types.js";
export type { PlanMigrationOptions, PlanMigrationResult } from "./plan-migration.js";
export { planMigration } from "./plan-migration.js";
export { emitSeed } from "./seed/emit-seed.js";
export { buildSnapshot } from "./snapshot/build-snapshot.js";
export { checksumOfCanonicalJson } from "./snapshot/checksum.js";
export type { ValidationError } from "./validate/messages.js";
export {
	assertValidSchema,
	validateSchema,
} from "./validate/validate-schema.js";
