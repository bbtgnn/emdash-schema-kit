import type { MigrationBody } from "../ops/types.js";
import { checksumOfCanonicalJson } from "../snapshot/checksum.js";
import { serializeCanonical } from "../snapshot/serialize.js";

export function checksumMigrationBody(bodyWithoutChecksum: MigrationBody): string {
	return checksumOfCanonicalJson(serializeCanonical(bodyWithoutChecksum));
}
