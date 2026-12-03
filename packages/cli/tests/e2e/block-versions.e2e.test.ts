/**
 * B1 block versions e2e — gated on a live EmDash site.
 *
 * Prereqs:
 *   export EMDASH_URL=http://127.0.0.1:4321
 *   export EMDASH_TOKEN=…
 *
 * Run:
 *   pnpm --filter @bbtgnn/emdash-schema-kit-cli exec vitest run tests/e2e/block-versions.e2e.test.ts
 *
 * Skips cleanly when EMDASH_URL / EMDASH_TOKEN are absent (CI without secrets).
 */
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { applyOp } from "../../src/apply/idempotent-schema-writer.js";
import { createSchemaKitClient } from "../../src/client.js";
import { getContent, publishContent, updateContent } from "../../src/content/openapi.js";
import { runMigrate } from "../../src/migrate/run-migrate.js";
import {
	buildBlockVersionScenario,
	disposableBlockSlug,
	migrateBlocksMapModuleSource,
} from "./block-version-scenario.js";
import {
	authEnv,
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

describe("B1 block-versions e2e gate", () => {
	it("skips cleanly when live auth env is absent", () => {
		if (!auth) {
			expect(auth).toBeNull();
		} else {
			expect(auth.baseUrl.length).toBeGreaterThan(0);
			expect(auth.token.length).toBeGreaterThan(0);
		}
	});
});

describeLive("B1 block versions e2e", () => {
	const liveAuth = auth as NonNullable<typeof auth>;

	it("create inactive v2 → activate → migrateBlocks preserves _key", async () => {
		const liveFrom = await fetchLiveSnapshot(liveAuth);
		const suffix = randomUUID().replace(/-/g, "").slice(0, 10);
		const blockSlug = disposableBlockSlug("sk_b1", suffix);
		const collectionSlug = disposableCollectionSlug(`b1_${suffix}`);
		const environment = uniqueEnv("b1_blocks");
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
				idStem: "sk_b1",
				labelPrefix: "B1",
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
				holderId: `b1-p1-${suffix}`,
			});
			if (!r1.ok) {
				expect.fail(`phase1 create failed: ${r1.code} — ${r1.messages.join(" | ")}`);
			}

			const created = await createEntry(liveAuth, collectionSlug, {
				locale: "en",
				slug: `b1-${suffix}`,
				data: {
					layout: [
						{
							_type: blockSlug,
							_version: 1,
							_key: "01TESTKEYB1BLOCK0000000001",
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

			const before = await getContent(client, { collection: collectionSlug, id: created.id });
			const beforeBlock = (before.data.layout as Array<Record<string, unknown>>)[0];
			expect(beforeBlock?._key).toBeTruthy();
			expect(beforeBlock?._version).toBe(1);
			const stableKey = beforeBlock?._key;

			const phase2 = await writeKitRoot({
				snapshot: withV2Inactive,
				migrations: [createMig, versionMig],
			});
			try {
				const r2 = await runMigrate({
					environment,
					root: phase2.root,
					env,
					holderId: `b1-p2-${suffix}`,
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
						holderId: `b1-p3-${suffix}`,
					});
					if (!r3.ok) {
						expect.fail(`phase3 activate+migrate failed: ${r3.code} — ${r3.messages.join(" | ")}`);
					}

					const after = await getContent(client, {
						collection: collectionSlug,
						id: created.id,
					});
					const afterBlock = (after.data.layout as Array<Record<string, unknown>>)[0];
					expect(afterBlock?._key).toBe(stableKey);
					expect(afterBlock?._version).toBe(2);

					// Spike: bare migrateBlocks already applied; confirm activate fingerprint path via alreadyHeld.
					const activateAgain = await applyOp(
						{
							op: "activateBlockTypeVersion",
							class: "safe",
							blockTypeSlug: blockSlug,
							version: 2,
						},
						client,
					);
					expect(activateAgain).toEqual({ alreadyHeld: true, wrote: false });

					// Spike note: {_rev, migrateBlocks:true} alone was used by the runner (no data patch).
					const spike = await updateContent(client, {
						collection: collectionSlug,
						id: created.id,
						_rev: after._rev,
						migrateBlocks: true,
					});
					expect(spike._rev).toBeTruthy();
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
