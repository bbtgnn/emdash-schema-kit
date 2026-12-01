import { readFile } from "node:fs/promises";
import {
	applyOpsToSnapshot,
	checksumMigrationBody,
	checksumOfCanonicalJson,
	emitSeed,
	emptySnapshot,
	type MigrationBody,
	type SnapshotDocument,
	schemasEqual,
	serializeCanonical,
} from "@bbtgnn/emdash-schema-kit-core";
import type { SchemaKitPaths } from "../fs/paths.js";
import { resolvePaths } from "../fs/paths.js";
import { listMigrationIds, readMigration, readSeedExtras, readSnapshot } from "../fs/read-write.js";

export type CheckLocalResult = { ok: true } | { ok: false; errors: string[] };

function snapshotBody(snapshot: SnapshotDocument) {
	const { checksum: _c, format: _f, formatVersion: _v, ...body } = snapshot;
	return body;
}

async function readCommittedSeed(paths: SchemaKitPaths): Promise<unknown> {
	const raw = await readFile(paths.seedPath, "utf8");
	return JSON.parse(raw) as unknown;
}

export async function runCheckLocal(options: { root?: string } = {}): Promise<CheckLocalResult> {
	const root = options.root ?? process.cwd();
	const paths = resolvePaths(root);
	const errors: string[] = [];

	const committed = await readSnapshot(paths);
	if (!committed) {
		return { ok: false, errors: ["Missing committed schema/snapshot.json"] };
	}

	const ids = await listMigrationIds(paths);
	const empty = emptySnapshot();

	let current = empty;
	let previousTo: string | undefined;

	for (const id of ids) {
		const doc = await readMigration(paths, id);
		const { checksum, ...body } = doc;
		const expected = checksumMigrationBody(body as MigrationBody);
		if (checksum !== expected) {
			errors.push(`Migration ${id}: checksum mismatch (file may have been edited)`);
		}

		if (previousTo !== undefined && doc.fromSnapshot !== previousTo) {
			errors.push(`Migration ${id}: fromSnapshot does not link to previous migration toSnapshot`);
		}
		if (ids[0] === id && doc.fromSnapshot !== empty.checksum) {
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

	if (ids.length > 0 && previousTo !== committed.checksum) {
		errors.push("Replayed snapshot checksum does not match committed schema/snapshot.json");
	} else if (ids.length === 0) {
		if (
			committed.checksum !== empty.checksum &&
			!schemasEqual(snapshotBody(committed), snapshotBody(empty))
		) {
			errors.push("No migrations present but snapshot is not empty");
		}
	} else {
		const { checksum: _a, ...bodyA } = current;
		const { checksum: _b, ...bodyB } = committed;
		if (!schemasEqual(bodyA, bodyB)) {
			errors.push("Replayed snapshot body does not match committed snapshot");
		}
	}

	try {
		const extras = await readSeedExtras(paths);
		const expectedSeed = emitSeed(committed, extras);
		const committedSeed = await readCommittedSeed(paths);
		const a = checksumOfCanonicalJson(serializeCanonical(expectedSeed));
		const b = checksumOfCanonicalJson(serializeCanonical(committedSeed));
		if (a !== b) {
			errors.push("seed/seed.json does not match emitSeed(committed snapshot, extras)");
		}
	} catch (err) {
		errors.push(`seed check failed: ${err instanceof Error ? err.message : String(err)}`);
	}

	if (errors.length > 0) {
		return { ok: false, errors };
	}
	return { ok: true };
}
