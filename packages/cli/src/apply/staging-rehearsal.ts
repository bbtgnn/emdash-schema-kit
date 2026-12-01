import type { MigrationRecord } from "../plugin/plugin-client.js";

export type StagingRehearsalResult =
	| { ok: true; status: "applied" | "baselined" }
	| { ok: false; reason: string };

/**
 * P-03 check #5: same migration id + checksum must be applied|baselined on staging.
 */
export function assertStagingApplied(
	id: string,
	checksum: string,
	stagingLedger: MigrationRecord[] | null | undefined,
): StagingRehearsalResult {
	if (!stagingLedger) {
		return {
			ok: false,
			reason: "Staging ledger unavailable (set STAGING_EMDASH_URL and STAGING_EMDASH_TOKEN)",
		};
	}

	const match = stagingLedger.find((row) => row.id === id);
	if (!match) {
		return { ok: false, reason: `Migration ${id} not found on staging ledger` };
	}
	if (match.checksum !== checksum) {
		return {
			ok: false,
			reason: `Staging checksum mismatch for ${id}: staging=${match.checksum} local=${checksum}`,
		};
	}
	if (match.status !== "applied" && match.status !== "baselined") {
		return {
			ok: false,
			reason: `Staging migration ${id} status is ${match.status}, expected applied|baselined`,
		};
	}
	return { ok: true, status: match.status };
}

export function isProductionEnvironment(environment: string): boolean {
	return environment === "production";
}
