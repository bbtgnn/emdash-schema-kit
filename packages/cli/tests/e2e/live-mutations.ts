import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { MigrationDocument } from "@bbtgnn/emdash-schema-kit-core";
import { createSchemaKitClient } from "../../src/client.js";
import { resolvePaths } from "../../src/fs/paths.js";
import type { LiveAuth } from "./live-env.js";

export async function mutateAppliedMigrationChecksum(
	root: string,
	migrationId: string,
): Promise<void> {
	const filePath = join(resolvePaths(root).migrationsDir, migrationId, "migration.json");
	const raw = await readFile(filePath, "utf8");
	const doc = JSON.parse(raw) as MigrationDocument;
	doc.ops = [
		...doc.ops,
		{
			op: "updateCollection",
			class: "safe",
			collectionSlug: "sk_m4_mutated_marker",
			patch: { label: `mutated-${Date.now()}` },
		},
	];
	// Leave checksum field stale so gate detects file edit.
	await writeFile(filePath, `${JSON.stringify(doc, null, 2)}\n`, "utf8");
}

/**
 * Outside-kit drift: add a field on live via OpenAPI without updating the kit snapshot.
 */
export async function mutateLiveAddField(
	auth: LiveAuth,
	collectionSlug: string,
	fieldSlug: string,
): Promise<void> {
	const client = createSchemaKitClient({ baseUrl: auth.baseUrl, token: auth.token });
	const existing = await client.GET("/_emdash/api/schema/collections/{slug}/fields/{fieldSlug}", {
		params: { path: { slug: collectionSlug, fieldSlug } },
	});
	if (!existing.error && existing.data) {
		return;
	}
	const created = await client.POST("/_emdash/api/schema/collections/{slug}/fields", {
		params: { path: { slug: collectionSlug } },
		body: {
			slug: fieldSlug,
			label: `Outside kit ${fieldSlug}`,
			type: "string",
			required: false,
			searchable: true,
		} as never,
	});
	if (created.error) {
		throw new Error(
			`Failed to mutate live field ${collectionSlug}.${fieldSlug}: ${JSON.stringify(created.error)}`,
		);
	}
}
