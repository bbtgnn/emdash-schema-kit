import {
	type NormalizedSchema,
	type SnapshotDocument,
	schemasEqualCanonical,
} from "@bbtgnn/emdash-schema-kit-core";
import type { MigrationRecord } from "../plugin/plugin-client.js";

function snapshotBodyWithoutRelations(snapshot: SnapshotDocument): NormalizedSchema {
	return {
		collections: snapshot.collections,
		blockTypes: snapshot.blockTypes,
		relations: [],
	};
}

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
	const expected = snapshotBodyWithoutRelations(snapshot);
	const liveComparable: NormalizedSchema = {
		collections: live.collections,
		blockTypes: live.blockTypes,
		relations: [],
	};
	return schemasEqualCanonical(liveComparable, expected);
}

export function schemasEqualIgnoringRelations(
	live: NormalizedSchema,
	snapshot: SnapshotDocument,
): boolean {
	return schemasEqualCanonical(
		{ collections: live.collections, blockTypes: live.blockTypes, relations: [] },
		snapshotBodyWithoutRelations(snapshot),
	);
}
