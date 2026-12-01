import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SeedExtras, SnapshotDocument } from "@bbtgnn/emdash-schema-kit-core";
import { resolvePaths } from "../../src/fs/paths.js";
import { writeSeed, writeSnapshot } from "../../src/fs/read-write.js";

export async function createTempWorkspace(): Promise<{
	root: string;
	paths: ReturnType<typeof resolvePaths>;
	cleanup: () => Promise<void>;
}> {
	const root = await mkdtemp(join(tmpdir(), "schema-kit-cli-"));
	const paths = resolvePaths(root);
	return {
		root,
		paths,
		cleanup: () => rm(root, { recursive: true, force: true }),
	};
}

export async function seedWorkspace(
	root: string,
	snapshot: SnapshotDocument,
	extras: SeedExtras = {},
): Promise<void> {
	const paths = resolvePaths(root);
	await writeSnapshot(paths, snapshot);
	const { emitSeed } = await import("@bbtgnn/emdash-schema-kit-core");
	await writeSeed(paths, emitSeed(snapshot, extras));
}
