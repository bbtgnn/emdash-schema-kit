import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
	buildMigration,
	buildSnapshot,
	defineCollection,
	defineField,
	defineSchema,
	type MigrationDocument,
	normalizeSchema,
	planMigration,
	type SnapshotDocument,
} from "@bbtgnn/emdash-schema-kit-core";
import { fetchLiveNormalized } from "../../src/apply/fetch-live.js";
import { createSchemaKitClient } from "../../src/client.js";
import { resolvePaths } from "../../src/fs/paths.js";
import { writeMigration, writeSnapshot } from "../../src/fs/read-write.js";
import { createPluginClient } from "../../src/plugin/plugin-client.js";
import { createTempWorkspace } from "../helpers/workspace.js";

/** Match examples/site i18n so e2e backfills visit every live locale (P-06). */
const E2E_DEFAULT_LOCALES = ["en", "fr"] as const;

export type LiveAuth = {
	baseUrl: string;
	token: string;
};

export function readLiveAuthFromEnv(env: NodeJS.ProcessEnv = process.env): LiveAuth | null {
	const baseUrl = env.EMDASH_URL?.trim();
	const token = env.EMDASH_TOKEN?.trim();
	if (!baseUrl || !token) return null;
	return { baseUrl, token };
}

export function uniqueEnv(prefix: string): string {
	return `${prefix}_${Date.now().toString(36)}_${randomUUID().slice(0, 8)}`;
}

export function disposableCollectionSlug(suffix: string): string {
	// EmDash collection slugs are typically snake_case; keep under length limits.
	const slug = `sk_m4_${suffix}`.replace(/[^a-z0-9_]/g, "_").slice(0, 48);
	return slug.endsWith("_") ? `${slug}x` : slug;
}

export async function fetchLiveSnapshot(auth: LiveAuth): Promise<SnapshotDocument> {
	const client = createSchemaKitClient({ baseUrl: auth.baseUrl, token: auth.token });
	const live = await fetchLiveNormalized(client);
	return buildSnapshot(live.normalized);
}

/**
 * Rebuild a tip from a live/base snapshot, preserving facets the caller does not replace.
 * Omitting `menus` (post menus-as-migrations) would plan `deleteMenu` against live seed menus.
 */
export function tipSnapshot(
	base: SnapshotDocument,
	patch: {
		collections?: SnapshotDocument["collections"];
		blockTypes?: SnapshotDocument["blockTypes"];
		relations?: SnapshotDocument["relations"];
		menus?: NonNullable<SnapshotDocument["menus"]>;
	},
): SnapshotDocument {
	return buildSnapshot({
		collections: patch.collections ?? base.collections,
		blockTypes: patch.blockTypes ?? base.blockTypes,
		relations: patch.relations ?? base.relations,
		menus: patch.menus ?? base.menus ?? [],
	});
}

export function addDisposableCollection(from: SnapshotDocument, slug: string): SnapshotDocument {
	const added = normalizeSchema(
		defineSchema({
			collections: [
				defineCollection({
					slug,
					label: `M4 ${slug}`,
					labelSingular: "Item",
					// EmDash applies drafts+revisions when supports are omitted/empty on create.
					supports: ["drafts", "revisions"],
					fields: [
						defineField({
							slug: "title",
							label: "Title",
							type: "string",
							required: true,
							searchable: true,
						}),
					],
				}),
			],
		}),
	).collections[0];
	if (!added) {
		throw new Error("Failed to normalize disposable collection");
	}
	return tipSnapshot(from, {
		collections: [...from.collections, added].sort((a, b) => a.slug.localeCompare(b.slug)),
	});
}

export async function writeKitRoot(options: {
	snapshot: SnapshotDocument;
	migrations?: MigrationDocument[];
	/** Locales for resolveLocales (temp kit roots have no Astro config). Default en+fr. */
	locales?: string[];
	defaultLocale?: string;
}): Promise<{ root: string; cleanup: () => Promise<void> }> {
	const { root, cleanup } = await createTempWorkspace();
	const paths = resolvePaths(root);
	await writeSnapshot(paths, options.snapshot);
	for (const migration of options.migrations ?? []) {
		await writeMigration(paths, migration.id, migration);
	}
	const locales = options.locales ?? [...E2E_DEFAULT_LOCALES];
	const defaultLocale = options.defaultLocale ?? locales[0] ?? "en";
	const emdashDir = join(root, ".emdash");
	await mkdir(emdashDir, { recursive: true });
	await writeFile(
		join(emdashDir, "migrations.json"),
		`${JSON.stringify({ i18n: { defaultLocale, locales } }, null, 2)}\n`,
		"utf8",
	);
	return { root, cleanup };
}

export function buildSafeMigration(
	id: string,
	from: SnapshotDocument,
	to: SnapshotDocument,
): MigrationDocument {
	const plan = planMigration(from, to);
	if (plan.unsupported.length > 0) {
		throw new Error(
			`Unsupported ops in e2e plan: ${plan.unsupported.map((u) => u.reason).join(", ")}`,
		);
	}
	if (plan.destructive.length > 0 || plan.needsDataMigration.length > 0) {
		throw new Error("E2E fixture unexpectedly produced destructive/needs-data ops");
	}
	return buildMigration({ id, from, to, ops: plan.ops });
}

export async function prepareFreshApplyWorkspace(auth: LiveAuth): Promise<{
	root: string;
	cleanup: () => Promise<void>;
	environment: string;
	collectionSlug: string;
	migrationId: string;
	snapshot: SnapshotDocument;
}> {
	const from = await fetchLiveSnapshot(auth);
	const suffix = randomUUID().replace(/-/g, "").slice(0, 10);
	const collectionSlug = disposableCollectionSlug(suffix);
	const to = addDisposableCollection(from, collectionSlug);
	const migrationId = `20260101120000_sk_m4_${suffix}`;
	const migration = buildSafeMigration(migrationId, from, to);
	const { root, cleanup } = await writeKitRoot({ snapshot: to, migrations: [migration] });
	return {
		root,
		cleanup,
		environment: uniqueEnv("m4_fresh"),
		collectionSlug,
		migrationId,
		snapshot: to,
	};
}

export async function prepareBaselineWorkspace(auth: LiveAuth): Promise<{
	root: string;
	cleanup: () => Promise<void>;
	environment: string;
	migrationId: string;
}> {
	const liveSnap = await fetchLiveSnapshot(auth);
	const migrationId = `20260101100000_sk_m4_baseline_${randomUUID().slice(0, 8)}`;
	// Local history that already matches live — engine should baseline, not apply.
	const doc = buildMigration({
		id: migrationId,
		from: liveSnap,
		to: liveSnap,
		ops: [],
	});
	const { root, cleanup } = await writeKitRoot({ snapshot: liveSnap, migrations: [doc] });
	return {
		root,
		cleanup,
		environment: uniqueEnv("m4_base"),
		migrationId: doc.id,
	};
}

export function authEnv(auth: LiveAuth): NodeJS.ProcessEnv {
	return {
		...process.env,
		EMDASH_URL: auth.baseUrl,
		EMDASH_TOKEN: auth.token,
	};
}

export function pluginClient(auth: LiveAuth) {
	return createPluginClient({ baseUrl: auth.baseUrl, token: auth.token });
}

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

export {
	collectionWithFields,
	createEntry,
	describeLive,
	type LiveFieldSpec,
	tipWithCollection,
} from "./live-fixtures.js";

export {
	buildExpandCopyContractScenario,
	type ExpandCopyContractField,
	type ExpandCopyContractScenario,
} from "./expand-copy-contract-scenario.js";
