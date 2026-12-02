import { serializeCanonical } from "../iso/serialize.js";
import type { MigrationBody } from "../ops/types.js";
import { checksumOfCanonicalJson } from "../snapshot/checksum.js";

export function checksumMigrationBody(bodyWithoutChecksum: MigrationBody): string {
	return checksumOfCanonicalJson(serializeCanonical(bodyWithoutChecksum));
}
