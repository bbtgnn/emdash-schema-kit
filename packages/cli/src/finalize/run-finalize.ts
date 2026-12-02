import { rm } from "node:fs/promises";
import { join } from "node:path";
import {
	checksumMigrationBody,
	type MigrationBody,
	type MigrationDocument,
} from "@bbtgnn/emdash-schema-kit-core";
import { resolvePaths } from "../fs/paths.js";
import { listMigrationIds, pathExists, readMigration, writeMigration } from "../fs/read-write.js";

export type FinalizeResult =
	| { ok: true; status: "finalized"; migrationId: string; previousId: string }
	| { ok: false; status: "blocked"; messages: string[] };

export type RunFinalizeOptions = {
	root?: string;
	/** Non-WIP slug after finalize (default: schema_change). Stamp prefix is preserved. */
	name?: string;
};

const NO_WIP = "No WIP migration found; nothing to finalize.";
const MULTIPLE_WIP = "Multiple WIP migrations found; keep at most one before running finalize.";

function stampPrefix(id: string): string | undefined {
	const match = /^(\d{14})_/.exec(id);
	return match?.[1];
}

async function resolveFinalId(migrationsDir: string, wipId: string, name: string): Promise<string> {
	const stamp = stampPrefix(wipId);
	const base = stamp ? `${stamp}_${name}` : name;
	if (base === wipId) return base;
	let id = base;
	let suffix = 0;
	while (await pathExists(join(migrationsDir, id))) {
		if (id === wipId) return id;
		suffix += 1;
		id = `${base}_${suffix}`;
	}
	return id;
}

function stripWip(doc: MigrationDocument, newId: string): MigrationDocument {
	const { checksum: _checksum, wip: _wip, ...rest } = doc;
	const body: MigrationBody = { ...rest, id: newId };
	return { ...body, checksum: checksumMigrationBody(body) };
}

/**
 * Convert the sole WIP migration into a normal non-wip migration:
 * strip `wip`, rename id/dir (keeping stamp when possible), rechecksum.
 * Does not change tip/seed.
 */
export async function runFinalize(options: RunFinalizeOptions = {}): Promise<FinalizeResult> {
	const root = options.root ?? process.cwd();
	const paths = resolvePaths(root);
	const ids = await listMigrationIds(paths);
	const wipDocs: MigrationDocument[] = [];
	for (const id of ids) {
		const doc = await readMigration(paths, id);
		if (doc.wip === true) wipDocs.push(doc);
	}

	if (wipDocs.length === 0) {
		return { ok: false, status: "blocked", messages: [NO_WIP] };
	}
	if (wipDocs.length > 1) {
		return { ok: false, status: "blocked", messages: [MULTIPLE_WIP] };
	}

	const wip = wipDocs[0];
	if (wip === undefined) {
		return { ok: false, status: "blocked", messages: [NO_WIP] };
	}
	const name = options.name ?? "schema_change";
	const newId = await resolveFinalId(paths.migrationsDir, wip.id, name);
	const finalized = stripWip(wip, newId);

	await writeMigration(paths, newId, finalized);
	if (newId !== wip.id) {
		await rm(join(paths.migrationsDir, wip.id), { recursive: true, force: true });
	}

	return {
		ok: true,
		status: "finalized",
		migrationId: newId,
		previousId: wip.id,
	};
}
