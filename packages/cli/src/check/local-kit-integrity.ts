import {
	applyOpsToSnapshot,
	checksumMigrationBody,
	checksumOfCanonicalJson,
	diffSnapshots,
	emitSeed,
	emptySnapshot,
	formatDriftDiff,
	type MigrationBody,
	type MigrationDocument,
	type SeedExtras,
	type SnapshotDocument,
	schemasEqualCanonical,
	serializeCanonical,
	snapshotBody,
	snapshotsEquivalent,
} from "@bbtgnn/emdash-schema-kit-core";
import {
	describeDeferredTarget,
	findOutstandingDeferredContracts,
	type OutstandingDeferredContract,
} from "../apply/expand-prereq.js";

/**
 * Observable outcome of LocalKitIntegrity assess (and of the thin check --local facade).
 */
export type CheckLocalResult =
	| { ok: true; notices?: string[] }
	| { ok: false; errors: string[]; notices?: string[] };

/**
 * Loaded kit materials for integrity assessment. FS (or fixtures) supply this;
 * {@link assessLocalKitIntegrity} owns definitions / checksum / chain / replay / seed rules.
 */
export type LocalKitState = {
	readonly committed: SnapshotDocument | null;
	/**
	 * Snapshot built from `schema/index.ts`, or a load/validation failure.
	 * Assess checks definitions ↔ committed snapshot parity and surfaces load/validation errors.
	 */
	readonly definitions: { ok: true; snapshot: SnapshotDocument } | { ok: false; error: string };
	/** Migration documents in id order (same order as on-disk listing). */
	readonly migrations: readonly MigrationDocument[];
	readonly seedExtras: SeedExtras;
	/**
	 * Parsed `seed/seed.json`, or a load failure. Assess maps failure to
	 * `seed check failed: …` (same as the former FS-coupled try/catch).
	 */
	readonly seed: { ok: true; value: unknown } | { ok: false; error: string };
};

const DEFINITIONS_DRIFT_MESSAGE =
	"schema/index.ts has changes not captured in a migration; run `schema-kit generate`";

/**
 * Project the committed snapshot as definitions would declare it mid expand/contract window:
 * drop fields/collections whose deferredContract is still outstanding (live keeps them until the
 * contract migration, definitions already omit them). Returns the projection plus the contracts
 * that were actually present (and therefore pending).
 */
function projectOutstandingContracts(
	committed: SnapshotDocument,
	outstanding: OutstandingDeferredContract[],
): { projected: SnapshotDocument; pending: OutstandingDeferredContract[] } {
	const pending: OutstandingDeferredContract[] = [];
	let collections = committed.collections;
	for (const entry of outstanding) {
		const { note } = entry;
		let present = false;
		if (note.kind === "collection") {
			present = collections.some((c) => c.slug === note.target.slug);
			collections = collections.filter((c) => c.slug !== note.target.slug);
		} else {
			collections = collections.map((c) => {
				if (note.target.collection !== undefined && c.slug !== note.target.collection) return c;
				if (!c.fields.some((f) => f.slug === note.target.slug)) return c;
				present = true;
				return { ...c, fields: c.fields.filter((f) => f.slug !== note.target.slug) };
			});
		}
		if (present) pending.push(entry);
	}
	return { projected: { ...committed, collections }, pending };
}

export type AssessLocalKitIntegrityOptions = {
	/** When true, any `wip: true` migration is an error (exit 1 via check --local). Default: notice only. */
	forbidWip?: boolean;
};

/**
 * Deep local kit integrity: callers learn `assessLocalKitIntegrity(kitState) → CheckLocalResult`.
 * Owns definitions ↔ committed snapshot parity, migration body checksums, fromSnapshot/toSnapshot
 * chain, empty→tip replay vs committed snapshot, and emitSeed parity. No I/O — FS load stays an
 * edge adapter.
 */
export function assessLocalKitIntegrity(
	kitState: LocalKitState,
	options: AssessLocalKitIntegrityOptions = {},
): CheckLocalResult {
	const errors: string[] = [];
	const notices: string[] = [];
	const { committed, migrations } = kitState;
	const forbidWip = options.forbidWip === true;

	const wipIds = migrations.filter((m) => m.wip === true).map((m) => m.id);
	if (wipIds.length === 1) {
		const msg = `WIP migration present (${wipIds[0]}); run \`schema-kit finalize\` before merge, or \`schema-kit generate --wip\` to rewrite.`;
		if (forbidWip) {
			errors.push(msg);
		} else {
			notices.push(msg);
		}
	} else if (wipIds.length > 1) {
		const msg = `Multiple WIP migrations present (${wipIds.join(", ")}); keep at most one.`;
		if (forbidWip) {
			errors.push(msg);
		} else {
			notices.push(msg);
		}
	}

	if (!committed) {
		if (!kitState.definitions.ok) {
			return {
				ok: false,
				errors: [
					...errors,
					kitState.definitions.error,
					"Missing committed schema/snapshot.json",
				],
				...(notices.length > 0 ? { notices } : {}),
			};
		}
		return {
			ok: false,
			errors: [...errors, "Missing committed schema/snapshot.json"],
			...(notices.length > 0 ? { notices } : {}),
		};
	}

	if (!kitState.definitions.ok) {
		errors.push(kitState.definitions.error);
	} else {
		// Between expand and contract the committed snapshot still holds the old field (live has it)
		// while definitions correctly omit it; compare against the committed snapshot minus those.
		const { projected, pending } = projectOutstandingContracts(
			committed,
			findOutstandingDeferredContracts([...migrations]),
		);
		for (const { migrationId, note } of pending) {
			notices.push(`pending contract: ${describeDeferredTarget(note)} (from ${migrationId})`);
		}
		if (
			!schemasEqualCanonical(snapshotBody(projected), snapshotBody(kitState.definitions.snapshot))
		) {
			const { changes } = diffSnapshots(projected, kitState.definitions.snapshot);
			errors.push(DEFINITIONS_DRIFT_MESSAGE, ...formatDriftDiff(changes));
		}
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

	const withNotices = notices.length > 0 ? { notices } : {};
	if (errors.length > 0) {
		return { ok: false, errors, ...withNotices };
	}
	return { ok: true, ...withNotices };
}
