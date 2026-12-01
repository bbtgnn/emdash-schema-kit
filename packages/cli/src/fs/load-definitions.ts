import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
	assertValidSchema,
	buildFromDefinitions,
	buildSnapshot,
	type SchemaDefinitions,
	type SnapshotDocument,
} from "@bbtgnn/emdash-schema-kit-core";

export async function loadSnapshotFromDefinitions(
	root: string,
	definitionsExport?: string,
): Promise<SnapshotDocument> {
	const entry = definitionsExport ?? join(root, "schema", "index.ts");
	const mod = (await import(pathToFileURL(entry).href)) as {
		default?: SchemaDefinitions;
		schema?: SchemaDefinitions;
	};
	const defs = mod.default ?? mod.schema;
	if (!defs) {
		throw new Error(`Definitions module ${entry} must export default or named schema`);
	}
	const built = buildFromDefinitions(defs);
	assertValidSchema(built.normalized);
	return buildSnapshot(built.normalized);
}
