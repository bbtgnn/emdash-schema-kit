import type { MigrationDocument } from "../ops/types.js";
import { serializeCanonical } from "../snapshot/serialize.js";

export function serializeMigration(migration: MigrationDocument): string {
	return serializeCanonical(migration);
}
