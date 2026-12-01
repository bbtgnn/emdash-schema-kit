import { constants } from "node:fs";
import { access, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type {
	MigrationDocument,
	SeedExtras,
	SnapshotDocument,
} from "@bbtgnn/emdash-schema-kit-core";
import { serializeSnapshot } from "@bbtgnn/emdash-schema-kit-core";
import type { SchemaKitPaths } from "./paths.js";

export async function pathExists(path: string): Promise<boolean> {
	try {
		await access(path, constants.F_OK);
		return true;
	} catch {
		return false;
	}
}

export async function readSnapshot(paths: SchemaKitPaths): Promise<SnapshotDocument | null> {
	if (!(await pathExists(paths.snapshotPath))) {
		return null;
	}
	const raw = await readFile(paths.snapshotPath, "utf8");
	return JSON.parse(raw) as SnapshotDocument;
}

export async function writeSnapshot(
	paths: SchemaKitPaths,
	snapshot: SnapshotDocument,
): Promise<void> {
	await mkdir(paths.schemaDir, { recursive: true });
	await writeFile(paths.snapshotPath, `${JSON.stringify(snapshot, null, 2)}\n`, "utf8");
}

export async function readSeedExtras(paths: SchemaKitPaths): Promise<SeedExtras> {
	if (!(await pathExists(paths.extrasPath))) {
		return {};
	}
	const raw = await readFile(paths.extrasPath, "utf8");
	return JSON.parse(raw) as SeedExtras;
}

export async function writeSeed(paths: SchemaKitPaths, seed: unknown): Promise<void> {
	await mkdir(paths.seedDir, { recursive: true });
	await writeFile(paths.seedPath, `${JSON.stringify(seed, null, 2)}\n`, "utf8");
}

export async function writeMigration(
	paths: SchemaKitPaths,
	id: string,
	migration: MigrationDocument,
): Promise<string> {
	const dir = join(paths.migrationsDir, id);
	await mkdir(dir, { recursive: true });
	const filePath = join(dir, "migration.json");
	await writeFile(filePath, `${JSON.stringify(migration, null, 2)}\n`, "utf8");
	return filePath;
}

export async function listMigrationIds(paths: SchemaKitPaths): Promise<string[]> {
	if (!(await pathExists(paths.migrationsDir))) {
		return [];
	}
	const entries = await readdir(paths.migrationsDir, { withFileTypes: true });
	const ids = entries.filter((e) => e.isDirectory()).map((e) => e.name);
	ids.sort();
	return ids;
}

export async function readMigration(paths: SchemaKitPaths, id: string): Promise<MigrationDocument> {
	const filePath = join(paths.migrationsDir, id, "migration.json");
	const raw = await readFile(filePath, "utf8");
	return JSON.parse(raw) as MigrationDocument;
}

export function canonicalSnapshotString(snapshot: SnapshotDocument): string {
	return serializeSnapshot(snapshot);
}
