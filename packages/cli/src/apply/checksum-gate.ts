import {
	checksumMigrationBody,
	type MigrationBody,
	type MigrationDocument,
} from "@bbtgnn/emdash-schema-kit-core";
import type { MigrationRecord } from "../plugin/plugin-client.js";

export type ChecksumGateResult = { ok: true } | { ok: false; errors: string[] };

/**
 * P-07: every ledger applied/baselined/failed entry must match local migration checksums.
 */
export function checksumGate(
	localMigrations: MigrationDocument[],
	ledgerMigrations: MigrationRecord[],
): ChecksumGateResult {
	const byId = new Map(localMigrations.map((doc) => [doc.id, doc]));
	const errors: string[] = [];

	for (const entry of ledgerMigrations) {
		if (entry.status !== "applied" && entry.status !== "baselined" && entry.status !== "failed") {
			continue;
		}
		const local = byId.get(entry.id);
		if (!local) {
			errors.push(`Migration ${entry.id}: present in ledger (${entry.status}) but missing locally`);
			continue;
		}

		const { checksum, ...body } = local;
		const recomputed = checksumMigrationBody(body as MigrationBody);
		if (checksum !== recomputed) {
			errors.push(
				`Migration ${entry.id}: local checksum field does not match recomputed body (file may have been edited)`,
			);
		}
		if (checksum !== entry.checksum) {
			errors.push(
				`Migration ${entry.id}: ledger checksum (${entry.checksum}) does not match local file (${checksum})`,
			);
		}
	}

	if (errors.length > 0) {
		return { ok: false, errors };
	}
	return { ok: true };
}
