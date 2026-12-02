import type { NormalizedSchema, SnapshotDocument } from "@bbtgnn/emdash-schema-kit-core";
import { schemasEqualIgnoringRelations } from "../inventory/migration-inventory.js";
import type { MigrationRecord } from "../plugin/plugin-client.js";

export { schemasEqualIgnoringRelations };

/**
 * A-08: empty ledger + live schema ≡ committed snapshot → baseline all local migrations.
 * Live compare ignores relations (D-04). Uses IsoNormalize equality (same as plugin drift).
 */
export function shouldBaseline(
	ledgerMigrations: MigrationRecord[],
	live: NormalizedSchema,
	snapshot: SnapshotDocument,
): boolean {
	if (ledgerMigrations.length > 0) return false;
	return schemasEqualIgnoringRelations(live, snapshot);
}
