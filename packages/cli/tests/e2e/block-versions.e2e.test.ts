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
import {
	buildMigration,
	buildSnapshot,
	defineBlockType,
	defineCollection,
	defineField,
	defineSchema,
	normalizeSchema,
	planMigration,
	type SnapshotDocument,
} from "@bbtgnn/emdash-schema-kit-core";
import { describe, expect, it } from "vitest";
import { applyOp } from "../../src/apply/op-apply.js";
import { createSchemaKitClient } from "../../src/client.js";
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

function disposableBlockSlug(suffix: string): string {
	const slug = `sk_b1_${suffix}`.replace(/[^a-z0-9_]/g, "_").slice(0, 48);
	return slug.endsWith("_") ? `${slug}x` : slug;
}

function tipWithBlockAndCollection(
	base: SnapshotDocument,
	blockSlug: string,
	collectionSlug: string,
	currentVersion: number,
	includeV2: boolean,
): SnapshotDocument {
	const versions = [
		{
			version: 1,
			fields: [
				defineField({ slug: "heading", label: "Heading", type: "string", required: true }),
				// Optional field removed in v2 — EmDash treats removal as breaking
				// (additive optional alone amends v1 even with breaking:true).
				defineField({ slug: "note", label: "Note", type: "string" }),
			],
		},
	];
	if (includeV2) {
		versions.push({
			version: 2,
			fields: [
				defineField({ slug: "heading", label: "Heading", type: "string", required: true }),
			],
		});
	}
	const normalized = normalizeSchema(
		defineSchema({
			blockTypes: [
				defineBlockType({
					slug: blockSlug,
					label: `B1 ${blockSlug}`,
					currentVersion,
					versions,
				}),
			],
			collections: [
				defineCollection({
					slug: collectionSlug,
					label: `B1 ${collectionSlug}`,
					labelSingular: "Page",
					supports: ["drafts", "revisions"],
					fields: [
						defineField({
							slug: "layout",
							label: "Layout",
							type: "blocks",
							validation: { allowedTypes: [blockSlug], maxItems: 10 },
						}),
					],
				}),
			],
		}),
	);
	const blockType = normalized.blockTypes[0];
	const collection = normalized.collections[0];
	if (!blockType || !collection) throw new Error("normalize failed");
	return buildSnapshot({
		collections: [...base.collections.filter((c) => c.slug !== collectionSlug), collection].sort(
			(a, b) => a.slug.localeCompare(b.slug),
		),
		blockTypes: [...base.blockTypes.filter((b) => b.slug !== blockSlug), blockType].sort((a, b) =>
			a.slug.localeCompare(b.slug),
		),
		relations: base.relations,
	});
}

async function createEntry(
	liveAuth: LiveAuth,
	collection: string,
	body: { data: Record<string, unknown>; locale?: string; slug?: string },
): Promise<{ id: string; _rev: string }> {
	const client = createSchemaKitClient({ baseUrl: liveAuth.baseUrl, token: liveAuth.token });
	const created = await client.POST("/_emdash/api/content/{collection}", {
		params: { path: { collection } },
		body: {
			status: "draft",
			data: body.data,
			...(body.locale !== undefined ? { locale: body.locale } : {}),
			...(body.slug !== undefined ? { slug: body.slug } : {}),
		} as never,
	});
	if (created.error || !created.data) {
		throw new Error(`createContent failed: ${JSON.stringify(created.error)}`);
	}
	const envelope = created.data as unknown as {
		data?: { item?: { id?: string }; _rev?: string };
		item?: { id?: string; _rev?: string };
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
		const blockSlug = disposableBlockSlug(suffix);
		const collectionSlug = disposableCollectionSlug(`b1_${suffix}`);
		const environment = uniqueEnv("b1_blocks");
		const env = authEnv(liveAuth);
		const client = createSchemaKitClient({
			baseUrl: liveAuth.baseUrl,
			token: liveAuth.token,
		});

		const withV1 = tipWithBlockAndCollection(liveFrom, blockSlug, collectionSlug, 1, false);
		const withV2Inactive = tipWithBlockAndCollection(liveFrom, blockSlug, collectionSlug, 1, true);
		const withV2Active = tipWithBlockAndCollection(liveFrom, blockSlug, collectionSlug, 2, true);

		const createMig = buildMigration({
			id: `20260101120000_sk_b1_create_${suffix}`,
			from: liveFrom,
			to: withV1,
			ops: planMigration(liveFrom, withV1).ops,
		});
		const versionMig = buildMigration({
			id: `20260101120100_sk_b1_version_${suffix}`,
			from: withV1,
			to: withV2Inactive,
			ops: planMigration(withV1, withV2Inactive).ops,
		});
		const activateMig = buildMigration({
			id: `20260101120200_sk_b1_activate_${suffix}`,
			from: withV2Inactive,
			to: withV2Active,
			ops: planMigration(withV2Inactive, withV2Active).ops,
			deferredMigrateBlocks: planMigration(withV2Inactive, withV2Active).deferredMigrateBlocks,
			backfills: [
				{
					id: `migrate_blocks_${collectionSlug}_${blockSlug}`,
					collection: collectionSlug,
					kind: "migrateBlocks",
					blockTypeSlug: blockSlug,
					// EmDash migrateBlocks:true alone does not reshape removed fields —
					// mapEntry must bump _version and drop retired keys while preserving _key.
					module: "./migrate-blocks-map.mjs",
				},
			],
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
					`export function mapEntry(entry) {
  const blockTypeSlug = ${JSON.stringify(blockSlug)};
  const data = { ...entry.data };
  for (const [key, value] of Object.entries(data)) {
    if (!Array.isArray(value)) continue;
    data[key] = value.map((block) => {
      if (!block || typeof block !== "object" || block._type !== blockTypeSlug) return block;
      return {
        _type: block._type,
        _version: 2,
        _key: block._key,
        heading: block.heading,
      };
    });
  }
  return { data };
}
`,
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
