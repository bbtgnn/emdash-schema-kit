import {
	applyOpsToSnapshot,
	checksumMigrationBody,
	checksumOfCanonicalJson,
	emitSeed,
	emptySnapshot,
	type MigrationBody,
	type MigrationDocument,
	type SeedExtras,
	type SnapshotDocument,
	schemasEqualCanonical,
	serializeCanonical,
	snapshotBody,
	snapshotsEquivalent,
} from "@bbtgnn/emdash-schema-kit-core";

/**
 * Observable outcome of LocalKitIntegrity assess (and of the thin check --local facade).
 */
export type CheckLocalResult = { ok: true } | { ok: false; errors: string[] };

/**
 * Loaded kit materials for integrity assessment. FS (or fixtures) supply this;
 * {@link assessLocalKitIntegrity} owns checksum / chain / replay / seed rules.
 */
export type LocalKitState = {
	readonly committed: SnapshotDocument | null;
	/** Migration documents in id order (same order as on-disk listing). */
	readonly migrations: readonly MigrationDocument[];
	readonly seedExtras: SeedExtras;
	/**
	 * Parsed `seed/seed.json`, or a load failure. Assess maps failure to
	 * `seed check failed: …` (same as the former FS-coupled try/catch).
	 */
	readonly seed: { ok: true; value: unknown } | { ok: false; error: string };
};

/**
 * Deep local kit integrity: callers learn `assessLocalKitIntegrity(kitState) → CheckLocalResult`.
 * Owns migration body checksums, fromSnapshot/toSnapshot chain, empty→tip replay vs committed
 * snapshot, and emitSeed parity. No I/O — FS load stays an edge adapter.
 */
export function assessLocalKitIntegrity(kitState: LocalKitState): CheckLocalResult {
	const errors: string[] = [];
	const { committed, migrations } = kitState;

	if (!committed) {
		return { ok: false, errors: ["Missing committed schema/snapshot.json"] };
	}

	const empty = emptySnapshot();
	let current = empty;
	let previousTo: string | undefined;

	for (const doc of migrations) {
		const id = doc.id;
		const { checksum, ...body } = doc;
		const expected = checksumMigrationBody(body as MigrationBody);
		if (checksum !== expected) {
			errors.push(`Migration ${id}: checksum mismatch (file may have been edited)`);
		}

		if (previousTo !== undefined && doc.fromSnapshot !== previousTo) {
			errors.push(`Migration ${id}: fromSnapshot does not link to previous migration toSnapshot`);
		}
		if (migrations[0] === doc && doc.fromSnapshot !== empty.checksum) {
			errors.push(`Migration ${id}: fromSnapshot must match empty snapshot for first migration`);
		}

		try {
			current = applyOpsToSnapshot(current, doc.ops);
		} catch (err) {
			errors.push(
				`Migration ${id}: replay failed: ${err instanceof Error ? err.message : String(err)}`,
			);
		}
		previousTo = doc.toSnapshot;
	}

	if (migrations.length > 0 && previousTo !== committed.checksum) {
		errors.push("Replayed snapshot checksum does not match committed schema/snapshot.json");
	} else if (migrations.length === 0) {
		if (!snapshotsEquivalent(committed, empty)) {
			errors.push("No migrations present but snapshot is not empty");
		}
	} else if (!schemasEqualCanonical(snapshotBody(current), snapshotBody(committed))) {
		errors.push("Replayed snapshot body does not match committed snapshot");
	}

	if (!kitState.seed.ok) {
		errors.push(`seed check failed: ${kitState.seed.error}`);
	} else {
		const expectedSeed = emitSeed(committed, kitState.seedExtras);
		const a = checksumOfCanonicalJson(serializeCanonical(expectedSeed));
		const b = checksumOfCanonicalJson(serializeCanonical(kitState.seed.value));
		if (a !== b) {
			errors.push("seed/seed.json does not match emitSeed(committed snapshot, extras)");
		}
	}

	if (errors.length > 0) {
		return { ok: false, errors };
	}
	return { ok: true };
}
