import {
	checksumMigrationBody,
	diffNormalizedSchemas,
	filterRelationDiffChanges,
	formatDriftDiff,
	type MigrationBody,
	type MigrationDocument,
	type NormalizedSchema,
	type SnapshotDocument,
	schemasEqualCanonical,
} from "@bbtgnn/emdash-schema-kit-core";
import { resolvePaths } from "../fs/paths.js";
import { listMigrationIds, readMigration } from "../fs/read-write.js";
import type { MigrationRecord } from "../plugin/plugin-client.js";

export type ChecksumGateResult = { ok: true } | { ok: false; errors: string[] };

export type DriftAssessment = { ok: true } | { ok: false; lines: string[] };

/**
 * Shared pending / checksum / drift view of local migrations vs a ledger.
 * Plan, apply, and check all call this instead of re-deriving the same helpers.
 */
export type MigrationInventory = {
	readonly local: MigrationDocument[];
	readonly ledger: MigrationRecord[];
	readonly checksum: ChecksumGateResult;
	/** Local migrations not yet applied/baselined (local order preserved). */
	readonly pending: MigrationDocument[];
	assessDrift(live: NormalizedSchema, snapshot: SnapshotDocument): DriftAssessment;
};

function isTerminalMigrationStatus(status: MigrationRecord["status"]): boolean {
	return status === "applied" || status === "baselined";
}

function snapshotBodyWithoutRelations(snapshot: SnapshotDocument): NormalizedSchema {
	return {
		collections: snapshot.collections,
		blockTypes: snapshot.blockTypes,
		relations: [],
	};
}

function withoutRelations(schema: {
	collections: NormalizedSchema["collections"];
	blockTypes: NormalizedSchema["blockTypes"];
}): NormalizedSchema {
	return {
		collections: schema.collections,
		blockTypes: schema.blockTypes,
		relations: [],
	};
}

/**
 * Live ≡ snapshot ignoring relations (D-04). Same predicate plan/apply/check use for drift.
 */
export function schemasEqualIgnoringRelations(
	live: NormalizedSchema,
	snapshot: SnapshotDocument,
): boolean {
	return schemasEqualCanonical(
		{ collections: live.collections, blockTypes: live.blockTypes, relations: [] },
		snapshotBodyWithoutRelations(snapshot),
	);
}

/**
 * Diff committed snapshot → live (relations stripped). Named lines for P-01.
 */
export function driftDiffLines(live: NormalizedSchema, snapshot: SnapshotDocument): string[] {
	const changes = filterRelationDiffChanges(
		diffNormalizedSchemas(withoutRelations(snapshot), withoutRelations(live)),
	);
	return formatDriftDiff(changes);
}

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

function pendingFromLedger(
	local: MigrationDocument[],
	ledger: MigrationRecord[],
): MigrationDocument[] {
	const doneIds = new Set(
		ledger.filter((m) => isTerminalMigrationStatus(m.status)).map((m) => m.id),
	);
	return local.filter((m) => !doneIds.has(m.id));
}

function assessDrift(live: NormalizedSchema, snapshot: SnapshotDocument): DriftAssessment {
	if (schemasEqualIgnoringRelations(live, snapshot)) {
		return { ok: true };
	}
	return { ok: false, lines: driftDiffLines(live, snapshot) };
}

/**
 * Deep inventory module: checksum + pending + drift behind one seam.
 */
export function createMigrationInventory(
	local: MigrationDocument[],
	ledger: MigrationRecord[],
): MigrationInventory {
	const checksum = checksumGate(local, ledger);
	const pending = pendingFromLedger(local, ledger);
	return {
		local,
		ledger,
		checksum,
		pending,
		assessDrift,
	};
}

/** Load committed local migration documents in id order. */
export async function loadLocalMigrations(root: string): Promise<MigrationDocument[]> {
	const paths = resolvePaths(root);
	const ids = await listMigrationIds(paths);
	const docs: MigrationDocument[] = [];
	for (const id of ids) {
		docs.push(await readMigration(paths, id));
	}
	return docs;
}
