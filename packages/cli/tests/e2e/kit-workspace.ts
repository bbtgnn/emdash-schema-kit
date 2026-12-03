import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
	buildMigration,
	type MigrationDocument,
	planMigration,
	type SnapshotDocument,
} from "@bbtgnn/emdash-schema-kit-core";
import { resolvePaths } from "../../src/fs/paths.js";
import { writeMigration, writeSnapshot } from "../../src/fs/read-write.js";
import { createTempWorkspace } from "../helpers/workspace.js";
import {
	disposableCollectionSlug,
	fetchLiveSnapshot,
	type LiveAuth,
	uniqueEnv,
} from "./live-env.js";
import { addDisposableCollection } from "./snapshot-fixture.js";

/** Match examples/site i18n so e2e backfills visit every live locale (P-06). */
const E2E_DEFAULT_LOCALES = ["en", "fr"] as const;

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
