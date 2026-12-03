/**
 * C blocks draft-preserved e2e — gated on a live EmDash site.
 *
 * Prereqs:
 *   export EMDASH_URL=http://127.0.0.1:4321
 *   export EMDASH_TOKEN=…
 *
 * Run:
 *   pnpm --filter @bbtgnn/emdash-schema-kit-cli exec vitest run tests/e2e/blocks-draft-preserved.e2e.test.ts
 *
 * Skips cleanly when EMDASH_URL / EMDASH_TOKEN are absent (CI without secrets).
 */
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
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
	buildBlockVersionScenario,
	disposableBlockSlug,
	migrateBlocksMapModuleSource,
} from "./block-version-scenario.js";
import {
	authEnv,
	createEntry,
	disposableCollectionSlug,
	fetchLiveSnapshot,
	describeLive as liveDescribe,
	readLiveAuthFromEnv,
	uniqueEnv,
	writeKitRoot,
} from "./helpers.js";

const auth = readLiveAuthFromEnv();
const describeLive = liveDescribe(auth);

describe("C blocks-draft-preserved e2e gate", () => {
	it("skips cleanly when live auth env is absent", () => {
		if (!auth) {
			expect(auth).toBeNull();
		} else {
			expect(auth.baseUrl.length).toBeGreaterThan(0);
			expect(auth.token.length).toBeGreaterThan(0);
		}
	});
});

describeLive("C blocks draft-preserved e2e", () => {
	const liveAuth = auth as NonNullable<typeof auth>;

	it("activate+migrateBlocks keeps draftPending and reports draft-preserved", async () => {
		const liveFrom = await fetchLiveSnapshot(liveAuth);
		const suffix = randomUUID().replace(/-/g, "").slice(0, 10);
		const blockSlug = disposableBlockSlug("sk_c", suffix);
		const collectionSlug = disposableCollectionSlug(`c_${suffix}`);
		const environment = uniqueEnv("c_blocks_draft");
		const env = authEnv(liveAuth);
		const client = createSchemaKitClient({
			baseUrl: liveAuth.baseUrl,
			token: liveAuth.token,
		});

		const { withV1, withV2Inactive, withV2Active, createMig, versionMig, activateMig } =
			buildBlockVersionScenario({
				liveFrom,
				blockSlug,
				collectionSlug,
				suffix,
				idStem: "sk_c",
				labelPrefix: "C",
			});

		const phase1 = await writeKitRoot({
			snapshot: withV1,
			migrations: [createMig],
		});
		try {
			const r1 = await runMigrate({
				environment,
				root: phase1.root,
				env,
				holderId: `c-p1-${suffix}`,
			});
			if (!r1.ok) {
				expect.fail(`phase1 create failed: ${r1.code} — ${r1.messages.join(" | ")}`);
			}

			const created = await createEntry(liveAuth, collectionSlug, {
				locale: "en",
				slug: `c-${suffix}`,
				data: {
					layout: [
						{
							_type: blockSlug,
							_version: 1,
							_key: "01TESTKEYCBLOCK000000000001",
							heading: "Hello blocks",
						},
					],
				},
			});
			const fresh = await getContent(client, { collection: collectionSlug, id: created.id });
			await publishContent(client, {
				collection: collectionSlug,
				id: created.id,
				_rev: fresh._rev,
			});

			const published = await getContent(client, { collection: collectionSlug, id: created.id });
			const publishedBlock = (published.data.layout as Array<Record<string, unknown>>)[0];
			expect(publishedBlock?._key).toBeTruthy();
			expect(publishedBlock?._version).toBe(1);
			const stableKey = publishedBlock?._key;

			await updateContent(client, {
				collection: collectionSlug,
				id: created.id,
				_rev: published._rev,
				data: {
					layout: [
						{
							_type: blockSlug,
							_version: 1,
							_key: stableKey,
							heading: "Hello blocks (draft pending)",
						},
					],
				},
			});
			expect(
				(
					await compareContent(client, {
						collection: collectionSlug,
						id: created.id,
					})
				).draftPending,
			).toBe(true);

			const phase2 = await writeKitRoot({
				snapshot: withV2Inactive,
				migrations: [createMig, versionMig],
			});
			try {
				const r2 = await runMigrate({
					environment,
					root: phase2.root,
					env,
					holderId: `c-p2-${suffix}`,
				});
				if (!r2.ok) {
					expect.fail(`phase2 version failed: ${r2.code} — ${r2.messages.join(" | ")}`);
				}

				const phase3 = await writeKitRoot({
					snapshot: withV2Active,
					migrations: [createMig, versionMig, activateMig],
				});
				await writeFile(
					join(phase3.root, "migrate-blocks-map.mjs"),
					migrateBlocksMapModuleSource(blockSlug),
					"utf8",
				);
				try {
					const r3 = await runMigrate({
						environment,
						root: phase3.root,
						env,
						holderId: `c-p3-${suffix}`,
					});
					if (!r3.ok) {
						expect.fail(`phase3 activate+migrate failed: ${r3.code} — ${r3.messages.join(" | ")}`);
					}
					expect(
						r3.messages.some((m) => m.includes("draft-preserved") && m.includes(created.id)),
					).toBe(true);

					const after = await getContent(client, {
						collection: collectionSlug,
						id: created.id,
					});
					const afterBlock = (after.data.layout as Array<Record<string, unknown>>)[0];
					expect(afterBlock?._key).toBe(stableKey);
					expect(afterBlock?._version).toBe(2);
					expect(afterBlock?.heading).toBe("Hello blocks (draft pending)");
					expect(
						(
							await compareContent(client, {
								collection: collectionSlug,
								id: created.id,
							})
						).draftPending,
					).toBe(true);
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
