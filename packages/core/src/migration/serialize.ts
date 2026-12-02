import type { MigrationDocument } from "../ops/types.js";
import { serializeCanonical } from "../iso/serialize.js";

export function serializeMigration(migration: MigrationDocument): string {
	return serializeCanonical(migration);
}
