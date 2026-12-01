export const GUIDANCE = {
	unsupportedRetype:
		"Retype outside string/text/slug is unsupported. Use expand→backfill→contract or keep the existing type.",
	unsupportedReferenceTarget:
		"Changing a reference field's target collection is unsupported via auto-migration.",
	unsupportedRelationEdit:
		"Relation definition edits are unsupported; relations are seed-only in v1.",
	unsupportedBlockBreaking:
		"Breaking block type changes require version activation (deferred). Use compatible additive updates only.",
	needsDataRequired:
		"required flip is blocked in-place on EmDash 1.6.0 (PUT never unlocks). Supply backfills (+ preconditions) so generate can rewrite to expand→backfill→contract: create replacement with required set, copy/set into it, deferred delete of the old slug (default staging slug <field>_v2 or --replace-field / hints.replacements).",
	needsDataUnique:
		"unique flip is blocked in-place on EmDash 1.6.0 (PUT never unlocks). Supply backfills (+ preconditions) so generate can rewrite to expand→backfill→contract (create replacement with unique set → backfill → deferred delete old).",
	needsDataTranslatable:
		"translatable true→false is blocked in-place on EmDash 1.6.0 (PUT never unlocks). Supply backfills (+ preconditions) so generate can rewrite to expand→backfill→contract (create non-translatable replacement → reconcile locales → deferred delete old).",
	renameUseHints:
		"Detected delete+create rename candidate. Supply --hints to expand (keep old slug) and schedule contract in a later migration.",
	renameAmbiguous:
		"Multiple field or collection delete+create pairs in one diff; split the migration or supply --hints per pair. Do not guess renames.",
	unsupportedBlockDelete: "Deleting a block type is unsupported in v1 auto-migrations.",
	emptyMigrationPlan:
		"Snapshots differ but no migration operations were produced; resolve unsupported or needs-data changes before generating.",
} as const;
