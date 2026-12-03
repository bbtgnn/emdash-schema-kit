/**
 * Needs-data required flip e2e — expand → backfill copy → contract.
 * Gated on a live examples/site (same auth pattern as rename-backfill).
 *
 * Prereqs:
 *   export EMDASH_URL=http://127.0.0.1:4321
 *   export EMDASH_TOKEN=…
 *
 * Run:
 *   pnpm --filter @bbtgnn/emdash-schema-kit-cli exec vitest run tests/e2e/needs-data-required.e2e.test.ts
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
import {
	compareContent,
	getContent,
	publishContent,
	updateContent,
} from "../../src/content/openapi.js";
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

type FieldSpec = {
	slug: string;
	label: string;
	required?: boolean;
	sortOrder?: number;
};

function collectionWithFields(
	slug: string,
	fields: FieldSpec[],
): ReturnType<typeof normalizeSchema>["collections"][number] {
	const normalized = normalizeSchema(
		defineSchema({
			collections: [
				defineCollection({
					slug,
					label: `B ${slug}`,
					labelSingular: "Item",
					supports: ["drafts", "revisions"],
					fields: fields.map((f) =>
						defineField({
							slug: f.slug,
							label: f.label,
							type: "string",
							required: f.required ?? false,
							translatable: true,
							...(f.sortOrder !== undefined ? { sortOrder: f.sortOrder } : {}),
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

describe("B needs-data-required e2e gate", () => {
	it("skips cleanly when live auth env is absent", () => {
		if (!auth) {
			expect(auth).toBeNull();
		} else {
			expect(auth.baseUrl.length).toBeGreaterThan(0);
			expect(auth.token.length).toBeGreaterThan(0);
		}
	});
});

describeLive("B needs-data-required expand→backfill→contract e2e", () => {
	const liveAuth = auth as NonNullable<typeof auth>;

	it("required flip via title → title_v2 with published + draftPending", async () => {
		const liveFrom = await fetchLiveSnapshot(liveAuth);
		const suffix = randomUUID().replace(/-/g, "").slice(0, 10);
		const collectionSlug = disposableCollectionSlug(`nd_${suffix}`);
		const environment = uniqueEnv("b_needs_data");
		const env = authEnv(liveAuth);
		const client = createSchemaKitClient({
			baseUrl: liveAuth.baseUrl,
			token: liveAuth.token,
		});

		const withOld = tipWithCollection(
			liveFrom,
			collectionWithFields(collectionSlug, [
				{ slug: "title", label: "Title", required: false },
			]),
		);
		const withBoth = tipWithCollection(
			liveFrom,
			collectionWithFields(collectionSlug, [
				{ slug: "title", label: "Title", required: false },
				{ slug: "title_v2", label: "Title required", required: true },
			]),
		);
		// After deleteField, EmDash keeps title_v2.sortOrder=1 (normalize always
		// assigns declaration index — patch after normalize so contract tip matches live).
		const v2OnlyCollection = collectionWithFields(collectionSlug, [
			{ slug: "title_v2", label: "Title required", required: true },
		]);
		const v2Field = v2OnlyCollection.fields.find((f) => f.slug === "title_v2");
		if (v2Field) v2Field.sortOrder = 1;
		const withV2Only = tipWithCollection(liveFrom, v2OnlyCollection);

		const expandMig = buildMigration({
			id: `20260101120000_sk_nd_expand_${suffix}`,
			from: liveFrom,
			to: withOld,
			ops: planMigration(liveFrom, withOld).ops,
		});
		const expandReplaceId = `20260101120100_sk_nd_add_v2_${suffix}`;
		const expandReplaceMig = buildMigration({
			id: expandReplaceId,
			from: withOld,
			to: withBoth,
			ops: planMigration(withOld, withBoth).ops,
			deferredContract: [
				{
					kind: "field",
					target: { collection: collectionSlug, slug: "title" },
					message: "After backfill from title to title_v2, delete field title.",
				},
			],
		});
		const backfillMig = buildMigration({
			id: `20260101120200_sk_nd_copy_${suffix}`,
			from: withBoth,
			to: withBoth,
			ops: [],
			backfills: [
				{
					id: "copy_title_to_v2",
					collection: collectionSlug,
					kind: "copy",
					fromField: "title",
					toField: "title_v2",
				},
			],
			dataPreconditions: [
				{
					id: "title_v2_non_empty",
					collection: collectionSlug,
					assert: "fieldNonEmpty",
					field: "title_v2",
				},
			],
		});

		const contractOps = planMigration(withBoth, withV2Only).ops;
		const deleteIndex = Math.max(
			0,
			contractOps.findIndex((o) => o.op === "deleteField"),
		);

		const phase1 = await writeKitRoot({ snapshot: withOld, migrations: [expandMig] });
		try {
			const r1 = await runMigrate({
				environment,
				root: phase1.root,
				env,
				holderId: `nd-p1-${suffix}`,
			});
			if (!r1.ok) {
				expect.fail(`phase1 expand failed: ${r1.code} — ${r1.messages.join(" | ")}`);
			}

			const en = await createEntry(liveAuth, collectionSlug, {
				data: { title: "Hello EN" },
				locale: "en",
				slug: `nd-en-${suffix}`,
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
					slug: `nd-fr-${suffix}`,
				});
				frId = fr.id;
				const frFresh = await getContent(client, { collection: collectionSlug, id: fr.id });
				await publishContent(client, {
					collection: collectionSlug,
					id: fr.id,
					_rev: frFresh._rev,
				});
			} catch {
				// Site may lack fr; impact/asserts degrade to en-only.
				frId = undefined;
			}

			// Copy does not clear title — P-03 impact is locale count still holding values.
			const oldTitleImpact = frId ? 2 : 1;
			const contractMig: MigrationDocument = buildMigration({
				id: `20260101120300_sk_nd_contract_${suffix}`,
				from: withBoth,
				to: withV2Only,
				ops: contractOps,
				expandsFrom: [expandReplaceId],
				approval: {
					confirmedAt: "2026-01-01T00:00:00.000Z",
					confirmedBy: "nd-e2e",
					impact: [
						{
							opIndex: deleteIndex,
							op: "deleteField",
							target: { collection: collectionSlug, field: "title" },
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
				data: { title: "Hello EN (draft pending)" },
			});
			expect(
				(
					await compareContent(client, {
						collection: collectionSlug,
						id: en.id,
					})
				).draftPending,
			).toBe(true);

			const phase2 = await writeKitRoot({
				snapshot: withBoth,
				migrations: [expandMig, expandReplaceMig],
			});
			try {
				const r2 = await runMigrate({
					environment,
					root: phase2.root,
					env,
					holderId: `nd-p2-${suffix}`,
				});
				if (!r2.ok) {
					expect.fail(`phase2 add title_v2 failed: ${r2.code} — ${r2.messages.join(" | ")}`);
				}

				const createOp = expandReplaceMig.ops.find((o) => o.op === "createField");
				expect(createOp).toMatchObject({
					op: "createField",
					field: { slug: "title_v2", required: true },
				});

				const phase3 = await writeKitRoot({
					snapshot: withBoth,
					migrations: [expandMig, expandReplaceMig, backfillMig],
				});
				try {
					const r3 = await runMigrate({
						environment,
						root: phase3.root,
						env,
						holderId: `nd-p3-${suffix}`,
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
					expect(afterEn.data.title_v2).toBe("Hello EN (draft pending)");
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
						expect(afterFr.data.title_v2).toBe("Bonjour FR");
					}

					const phase4 = await writeKitRoot({
						snapshot: withV2Only,
						migrations: [expandMig, expandReplaceMig, backfillMig, contractMig],
					});
					try {
						const r4 = await runMigrate({
							environment,
							root: phase4.root,
							env,
							holderId: `nd-p4-${suffix}`,
							backupRef: `nd-e2e-backup-${suffix}`,
							approvedBy: "nd-e2e",
						});
						if (!r4.ok) {
							expect.fail(`phase4 contract failed: ${r4.code} — ${r4.messages.join(" | ")}`);
						}

						const liveAfter = await fetchLiveSnapshot(liveAuth);
						const liveColl = liveAfter.collections.find((c) => c.slug === collectionSlug);
						expect(liveColl?.fields.some((f) => f.slug === "title")).toBe(false);
						expect(liveColl?.fields.some((f) => f.slug === "title_v2" && f.required)).toBe(true);

						const finalEn = await getContent(client, {
							collection: collectionSlug,
							id: en.id,
						});
						expect(finalEn.data.title_v2).toBe("Hello EN (draft pending)");
						expect(finalEn.data.title).toBeUndefined();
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
