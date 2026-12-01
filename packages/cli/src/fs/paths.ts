import { join } from "node:path";

export type SchemaKitPaths = {
	root: string;
	schemaDir: string;
	seedDir: string;
	snapshotPath: string;
	migrationsDir: string;
	seedPath: string;
	extrasPath: string;
};

export function resolvePaths(root: string): SchemaKitPaths {
	const schemaDir = join(root, "schema");
	const seedDir = join(root, "seed");
	return {
		root,
		schemaDir,
		seedDir,
		snapshotPath: join(schemaDir, "snapshot.json"),
		migrationsDir: join(schemaDir, "migrations"),
		seedPath: join(seedDir, "seed.json"),
		extrasPath: join(seedDir, "extras.json"),
	};
}
