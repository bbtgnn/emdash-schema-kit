/**
 * D deleteCollection × locales e2e — gated on a live EmDash site.
 *
 * Prereqs:
 *   export EMDASH_URL=http://127.0.0.1:4321
 *   export EMDASH_TOKEN=…
 *
 * Run:
 *   pnpm --filter @bbtgnn/emdash-schema-kit-cli exec vitest run tests/e2e/delete-collection-locales.e2e.test.ts
 *
 * Skips cleanly when EMDASH_URL / EMDASH_TOKEN are absent (CI without secrets).
 */
import { randomUUID } from "node:crypto";
import {
	buildMigration,
	buildSnapshot,
	type MigrationDocument,
	planMigration,
	type SnapshotDocument,
} from "@bbtgnn/emdash-schema-kit-core";
import { describe, expect, it } from "vitest";
import { createSchemaKitClient } from "../../src/client.js";
import { ContentHttpError } from "../../src/content/http-error.js";
import { getContent, publishContent } from "../../src/content/openapi.js";
import { runMigrate } from "../../src/migrate/run-migrate.js";
import {
	addDisposableCollection,
	authEnv,
	disposableCollectionSlug,
	fetchLiveSnapshot,
	type LiveAuth,
	readLiveAuthFromEnv,
	uniqueEnv,
	writeKitRoot,
} from "./helpers.js";

const auth = readLiveAuthFromEnv();
const describeLive = auth ? describe : describe.skip;

async function createEntry(
	liveAuth: LiveAuth,
	collection: string,
	body: {
		data: Record<string, unknown>;
		locale?: string;
		translationOf?: string;
		slug?: string;
	},
): Promise<{ id: string; _rev: string }> {
	const client = createSchemaKitClient({ baseUrl: liveAuth.baseUrl, token: liveAuth.token });
	const created = await client.POST("/_emdash/api/content/{collection}", {
		params: { path: { collection } },
		body: {
			status: "draft",
			data: body.data,
			...(body.locale !== undefined ? { locale: body.locale } : {}),
			...(body.translationOf !== undefined ? { translationOf: body.translationOf } : {}),
			...(body.slug !== undefined ? { slug: body.slug } : {}),
		} as never,
	});
	if (created.error || !created.data) {
		throw new Error(`createContent failed: ${JSON.stringify(created.error)}`);
	}
	const envelope = created.data as unknown as {
		data?: { item?: { id?: string }; _rev?: string };
		item?: { id?: string };
		_rev?: string;
	};
	const payload = envelope.data ?? envelope;
	const item = (payload.item ?? {}) as { id?: string; _rev?: string };
	const id = typeof item.id === "string" ? item.id : "";
	const rev =
		typeof payload._rev === "string"
			? payload._rev
			: typeof item._rev === "string"
				? item._rev
				: "";
	if (!id) throw new Error("createContent returned no id");
	return { id, _rev: rev };
}

function tipWithoutCollection(base: SnapshotDocument, slug: string): SnapshotDocument {
	return buildSnapshot({
		collections: base.collections.filter((c) => c.slug !== slug),
		blockTypes: base.blockTypes,
		relations: base.relations,
	});
}

describe("D delete-collection-locales e2e gate", () => {
	it("skips cleanly when live auth env is absent", () => {
		if (!auth) {
			expect(auth).toBeNull();
		} else {
			expect(auth.baseUrl.length).toBeGreaterThan(0);
			expect(auth.token.length).toBeGreaterThan(0);
		}
	});
});

describeLive("D deleteCollection × locales e2e", () => {
	const liveAuth = auth as NonNullable<typeof auth>;

	it("create → seed en(+fr) → deleteCollection under destructive gate", async () => {
		const liveFrom = await fetchLiveSnapshot(liveAuth);
		const suffix = randomUUID().replace(/-/g, "").slice(0, 10);
		const collectionSlug = disposableCollectionSlug(`d_${suffix}`);
		const environment = uniqueEnv("d_delete_coll");
		const env = authEnv(liveAuth);
		const client = createSchemaKitClient({
			baseUrl: liveAuth.baseUrl,
			token: liveAuth.token,
		});

		const withCollection = addDisposableCollection(liveFrom, collectionSlug);
		const withoutCollection = tipWithoutCollection(withCollection, collectionSlug);

		const createMig = buildMigration({
			id: `20260101120000_sk_d_create_${suffix}`,
			from: liveFrom,
			to: withCollection,
			ops: planMigration(liveFrom, withCollection).ops,
		});

		const deleteOps = planMigration(withCollection, withoutCollection).ops;
		const deleteIndex = deleteOps.findIndex((o) => o.op === "deleteCollection");
		expect(deleteIndex).toBeGreaterThanOrEqual(0);

		const phase1 = await writeKitRoot({
			snapshot: withCollection,
			migrations: [createMig],
		});
		try {
			const r1 = await runMigrate({
				environment,
				root: phase1.root,
				env,
				holderId: `d-p1-${suffix}`,
			});
			if (!r1.ok) {
				expect.fail(`phase1 create failed: ${r1.code} — ${r1.messages.join(" | ")}`);
			}

			const en = await createEntry(liveAuth, collectionSlug, {
				data: { title: "Hello EN" },
				locale: "en",
				slug: `d-en-${suffix}`,
			});
			const enFresh = await getContent(client, { collection: collectionSlug, id: en.id });
			await publishContent(client, {
				collection: collectionSlug,
				id: en.id,
				_rev: enFresh._rev,
			});

			let frId: string | undefined;
			try {
				const fr = await createEntry(liveAuth, collectionSlug, {
					data: { title: "Bonjour FR" },
					locale: "fr",
					translationOf: en.id,
					slug: `d-fr-${suffix}`,
				});
				frId = fr.id;
				const frFresh = await getContent(client, { collection: collectionSlug, id: fr.id });
				await publishContent(client, {
					collection: collectionSlug,
					id: fr.id,
					_rev: frFresh._rev,
				});
			} catch {
				// Site may lack fr; impact/asserts degrade to en-only (rename-backfill pattern).
				frId = undefined;
			}

			// deleteCollection impact counts items per locale (status=all), not field values.
			const collectionImpact = frId ? 2 : 1;
			const deleteMig: MigrationDocument = buildMigration({
				id: `20260101120100_sk_d_delete_${suffix}`,
				from: withCollection,
				to: withoutCollection,
				ops: deleteOps,
				approval: {
					confirmedAt: "2026-01-01T00:00:00.000Z",
					confirmedBy: "d-e2e",
					impact: [
						{
							opIndex: deleteIndex,
							op: "deleteCollection",
							target: { collection: collectionSlug },
							maxNonEmptyValues: collectionImpact,
						},
					],
				},
			});

			const phase2 = await writeKitRoot({
				snapshot: withoutCollection,
				migrations: [createMig, deleteMig],
			});
			try {
				const r2 = await runMigrate({
					environment,
					root: phase2.root,
					env,
					holderId: `d-p2-${suffix}`,
					backupRef: `d-e2e-backup-${suffix}`,
					approvedBy: "d-e2e",
				});
				if (!r2.ok) {
					expect.fail(`phase2 deleteCollection failed: ${r2.code} — ${r2.messages.join(" | ")}`);
				}

				const liveAfter = await fetchLiveSnapshot(liveAuth);
				expect(liveAfter.collections.some((c) => c.slug === collectionSlug)).toBe(false);

				await expect(
					getContent(client, { collection: collectionSlug, id: en.id }),
				).rejects.toBeInstanceOf(ContentHttpError);

				if (frId) {
					await expect(
						getContent(client, { collection: collectionSlug, id: frId }),
					).rejects.toBeInstanceOf(ContentHttpError);
				}
			} finally {
				await phase2.cleanup();
			}
		} finally {
			await phase1.cleanup();
		}
	}, 180_000);
});
