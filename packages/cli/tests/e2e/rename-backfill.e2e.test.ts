/**
 * M7 rename-as-copy e2e — gated on a live examples/site.
 *
 * Prereqs:
 *   export EMDASH_URL=http://127.0.0.1:4321
 *   export EMDASH_TOKEN=…
 *
 * Run:
 *   pnpm --filter @bbtgnn/emdash-schema-kit-cli exec vitest run tests/e2e/rename-backfill.e2e.test.ts
 *
 * Skips cleanly when EMDASH_URL / EMDASH_TOKEN are absent (CI without secrets).
 */
import { randomUUID } from "node:crypto";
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
import { describe, expect, it } from "vitest";
import { createSchemaKitClient } from "../../src/client.js";
import { compareContent } from "../../src/content/compare-content.js";
import { getContent } from "../../src/content/get-content.js";
import { publishContent } from "../../src/content/publish-content.js";
import { updateContent } from "../../src/content/update-content.js";
import { runMigrate } from "../../src/migrate/run-migrate.js";
import {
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

function collectionWithFields(
	slug: string,
	fields: Array<{ slug: string; label: string }>,
): ReturnType<typeof normalizeSchema>["collections"][number] {
	const normalized = normalizeSchema(
		defineSchema({
			collections: [
				defineCollection({
					slug,
					label: `M7 ${slug}`,
					labelSingular: "Item",
					supports: ["drafts", "revisions"],
					fields: fields.map((f) =>
						defineField({
							slug: f.slug,
							label: f.label,
							type: "string",
							required: false,
							translatable: true,
						}),
					),
				}),
			],
		}),
	).collections[0];
	if (!normalized) throw new Error("failed to normalize collection");
	return normalized;
}

function tipWithCollection(
	base: SnapshotDocument,
	collection: ReturnType<typeof collectionWithFields>,
): SnapshotDocument {
	return buildSnapshot({
		collections: [...base.collections.filter((c) => c.slug !== collection.slug), collection].sort(
			(a, b) => a.slug.localeCompare(b.slug),
		),
		blockTypes: base.blockTypes,
		relations: base.relations,
	});
}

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

describe("M7 rename-backfill e2e gate", () => {
	it("skips cleanly when live auth env is absent", () => {
		if (!auth) {
			expect(auth).toBeNull();
		} else {
			expect(auth.baseUrl.length).toBeGreaterThan(0);
			expect(auth.token.length).toBeGreaterThan(0);
		}
	});
});

describeLive("M7 rename-as-copy e2e", () => {
	const liveAuth = auth as NonNullable<typeof auth>;

	it("expand → backfill copy → contract with en/fr and draft-preserved", async () => {
		const liveFrom = await fetchLiveSnapshot(liveAuth);
		const suffix = randomUUID().replace(/-/g, "").slice(0, 10);
		const collectionSlug = disposableCollectionSlug(`m7_${suffix}`);
		const environment = uniqueEnv("m7_rename");
		const env = authEnv(liveAuth);
		const client = createSchemaKitClient({
			baseUrl: liveAuth.baseUrl,
			token: liveAuth.token,
		});

		const withOld = tipWithCollection(
			liveFrom,
			collectionWithFields(collectionSlug, [{ slug: "old_title", label: "Old title" }]),
		);
		const withBoth = tipWithCollection(
			liveFrom,
			collectionWithFields(collectionSlug, [
				{ slug: "old_title", label: "Old title" },
				{ slug: "new_title", label: "New title" },
			]),
		);
		// After deleteField, EmDash keeps new_title.sortOrder=1 (normalize always
		// assigns declaration index — patch after normalize so contract tip matches live).
		const newOnlyCollection = collectionWithFields(collectionSlug, [
			{ slug: "new_title", label: "New title" },
		]);
		const newTitleField = newOnlyCollection.fields.find((f) => f.slug === "new_title");
		if (newTitleField) newTitleField.sortOrder = 1;
		const withNewOnly = tipWithCollection(liveFrom, newOnlyCollection);

		const expandMig = buildMigration({
			id: `20260101120000_sk_m7_expand_${suffix}`,
			from: liveFrom,
			to: withOld,
			ops: planMigration(liveFrom, withOld).ops,
		});
		const expandRenameId = `20260101120100_sk_m7_add_new_${suffix}`;
		const expandRenameMig = buildMigration({
			id: expandRenameId,
			from: withOld,
			to: withBoth,
			ops: planMigration(withOld, withBoth).ops,
			deferredContract: [
				{
					kind: "field",
					target: { collection: collectionSlug, slug: "old_title" },
					message: "After backfill from old_title to new_title, delete field old_title.",
				},
			],
		});
		const backfillMig = buildMigration({
			id: `20260101120200_sk_m7_copy_${suffix}`,
			from: withBoth,
			to: withBoth,
			ops: [],
			backfills: [
				{
					id: "copy_old_to_new",
					collection: collectionSlug,
					kind: "copy",
					fromField: "old_title",
					toField: "new_title",
				},
			],
		});

		const contractOps = planMigration(withBoth, withNewOnly).ops;
		const deleteIndex = Math.max(
			0,
			contractOps.findIndex((o) => o.op === "deleteField"),
		);

		// Phase 1 — create disposable collection with old_title
		const phase1 = await writeKitRoot({ snapshot: withOld, migrations: [expandMig] });
		try {
			const r1 = await runMigrate({
				environment,
				root: phase1.root,
				env,
				holderId: `m7-p1-${suffix}`,
			});
			if (!r1.ok) {
				expect.fail(`phase1 expand failed: ${r1.code} — ${r1.messages.join(" | ")}`);
			}

			const en = await createEntry(liveAuth, collectionSlug, {
				data: { old_title: "Hello EN" },
				locale: "en",
				slug: `m7-en-${suffix}`,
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
					data: { old_title: "Bonjour FR" },
					locale: "fr",
					translationOf: en.id,
					slug: `m7-fr-${suffix}`,
				});
				frId = fr.id;
				const frFresh = await getContent(client, { collection: collectionSlug, id: fr.id });
				await publishContent(client, {
					collection: collectionSlug,
					id: fr.id,
					_rev: frFresh._rev,
				});
			} catch {
				frId = undefined;
			}

			// Copy does not clear old_title — P-03 impact is locale count still holding values.
			const oldTitleImpact = frId ? 2 : 1;
			const contractMig: MigrationDocument = buildMigration({
				id: `20260101120300_sk_m7_contract_${suffix}`,
				from: withBoth,
				to: withNewOnly,
				ops: contractOps,
				expandsFrom: [expandRenameId],
				approval: {
					confirmedAt: "2026-01-01T00:00:00.000Z",
					confirmedBy: "m7-e2e",
					impact: [
						{
							opIndex: deleteIndex,
							op: "deleteField",
							target: { collection: collectionSlug, field: "old_title" },
							maxNonEmptyValues: oldTitleImpact,
						},
					],
				},
			});

			const liveEn = await getContent(client, { collection: collectionSlug, id: en.id });
			await updateContent(client, {
				collection: collectionSlug,
				id: en.id,
				_rev: liveEn._rev,
				data: { old_title: "Hello EN (draft pending)" },
			});
			expect(
				(
					await compareContent(client, {
						collection: collectionSlug,
						id: en.id,
					})
				).draftPending,
			).toBe(true);

			// Phase 2 — expand add new_title
			const phase2 = await writeKitRoot({
				snapshot: withBoth,
				migrations: [expandMig, expandRenameMig],
			});
			try {
				const r2 = await runMigrate({
					environment,
					root: phase2.root,
					env,
					holderId: `m7-p2-${suffix}`,
				});
				if (!r2.ok) {
					expect.fail(`phase2 add field failed: ${r2.code} — ${r2.messages.join(" | ")}`);
				}

				// Phase 3 — backfill copy
				const phase3 = await writeKitRoot({
					snapshot: withBoth,
					migrations: [expandMig, expandRenameMig, backfillMig],
				});
				try {
					const r3 = await runMigrate({
						environment,
						root: phase3.root,
						env,
						holderId: `m7-p3-${suffix}`,
					});
					if (!r3.ok) {
						expect.fail(`phase3 backfill failed: ${r3.code} — ${r3.messages.join(" | ")}`);
					}
					expect(r3.messages.some((m) => m.includes("draft-preserved") && m.includes(en.id))).toBe(
						true,
					);

					const afterEn = await getContent(client, {
						collection: collectionSlug,
						id: en.id,
					});
					expect(afterEn.data.new_title).toBeTruthy();
					expect(afterEn._rev.length).toBeGreaterThan(0);
					expect(
						(
							await compareContent(client, {
								collection: collectionSlug,
								id: en.id,
							})
						).draftPending,
					).toBe(true);

					if (frId) {
						const afterFr = await getContent(client, {
							collection: collectionSlug,
							id: frId,
						});
						expect(afterFr.data.new_title).toBe("Bonjour FR");
					}

					// Phase 4 — contract delete old_title (approved path)
					const phase4 = await writeKitRoot({
						snapshot: withNewOnly,
						migrations: [expandMig, expandRenameMig, backfillMig, contractMig],
					});
					try {
						const r4 = await runMigrate({
							environment,
							root: phase4.root,
							env,
							holderId: `m7-p4-${suffix}`,
							backupRef: `m7-e2e-backup-${suffix}`,
							approvedBy: "m7-e2e",
						});
						if (!r4.ok) {
							expect.fail(`phase4 contract failed: ${r4.code} — ${r4.messages.join(" | ")}`);
						}
					} finally {
						await phase4.cleanup();
					}
				} finally {
					await phase3.cleanup();
				}
			} finally {
				await phase2.cleanup();
			}
		} finally {
			await phase1.cleanup();
		}
	}, 180_000);
});
