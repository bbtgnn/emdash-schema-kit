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
import { buildMigration, type MigrationDocument } from "@bbtgnn/emdash-schema-kit-core";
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
	buildExpandCopyContractScenario,
	createEntry,
	describeLive as liveDescribe,
	disposableCollectionSlug,
	fetchLiveSnapshot,
	readLiveAuthFromEnv,
	uniqueEnv,
	writeKitRoot,
} from "./helpers.js";

const auth = readLiveAuthFromEnv();
const describeLive = liveDescribe(auth);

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

		const {
			withOld,
			withBoth,
			withContract: withV2Only,
			expandMig,
			expandAddFieldId: expandReplaceId,
			expandAddFieldMig: expandReplaceMig,
			backfillMig,
			contractOps,
			deleteFieldIndex: deleteIndex,
		} = buildExpandCopyContractScenario({
			liveFrom,
			collectionSlug,
			suffix,
			idStem: "sk_nd",
			fromField: { slug: "title", label: "Title", required: false },
			toField: { slug: "title_v2", label: "Title required", required: true },
			backfillId: "copy_title_to_v2",
			deferredMessage: "After backfill from title to title_v2, delete field title.",
			dataPreconditions: [
				{
					id: "title_v2_non_empty",
					collection: collectionSlug,
					assert: "fieldNonEmpty",
					field: "title_v2",
				},
			],
		});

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
						// Draft JSON may still carry the deleted slug; schema (liveAfter) is the contract.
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
