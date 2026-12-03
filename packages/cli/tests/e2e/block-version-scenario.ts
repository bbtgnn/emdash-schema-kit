import {
	buildMigration,
	defineBlockType,
	defineCollection,
	defineField,
	defineSchema,
	type MigrationDocument,
	normalizeSchema,
	planMigration,
	type SnapshotDocument,
} from "@bbtgnn/emdash-schema-kit-core";
import { tipSnapshot } from "./snapshot-fixture.js";

export type BlockVersionScenario = {
	withV1: SnapshotDocument;
	withV2Inactive: SnapshotDocument;
	withV2Active: SnapshotDocument;
	createMig: MigrationDocument;
	versionMig: MigrationDocument;
	activateMig: MigrationDocument;
};

export function disposableBlockSlug(prefix: string, suffix: string): string {
	const slug = `${prefix}_${suffix}`.replace(/[^a-z0-9_]/g, "_").slice(0, 48);
	return slug.endsWith("_") ? `${slug}x` : slug;
}

export function tipWithBlockAndCollection(
	base: SnapshotDocument,
	blockSlug: string,
	collectionSlug: string,
	currentVersion: number,
	includeV2: boolean,
	options?: { labelPrefix?: string },
): SnapshotDocument {
	const labelPrefix = options?.labelPrefix ?? "E2E";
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
			fields: [defineField({ slug: "heading", label: "Heading", type: "string", required: true })],
		});
	}
	const normalized = normalizeSchema(
		defineSchema({
			blockTypes: [
				defineBlockType({
					slug: blockSlug,
					label: `${labelPrefix} ${blockSlug}`,
					currentVersion,
					versions,
				}),
			],
			collections: [
				defineCollection({
					slug: collectionSlug,
					label: `${labelPrefix} ${collectionSlug}`,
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
	return tipSnapshot(base, {
		collections: [...base.collections.filter((c) => c.slug !== collectionSlug), collection].sort(
			(a, b) => a.slug.localeCompare(b.slug),
		),
		blockTypes: [...base.blockTypes.filter((b) => b.slug !== blockSlug), blockType].sort((a, b) =>
			a.slug.localeCompare(b.slug),
		),
	});
}

/** mapEntry source that bumps matching blocks to v2 and drops retired keys. */
export function migrateBlocksMapModuleSource(blockSlug: string): string {
	return `export function mapEntry(entry) {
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
`;
}

/**
 * Create v1 → add inactive v2 → activate v2 + migrateBlocks backfill ladder.
 */
export function buildBlockVersionScenario(options: {
	liveFrom: SnapshotDocument;
	blockSlug: string;
	collectionSlug: string;
	suffix: string;
	/** Migration id stem, e.g. `sk_c` or `sk_b1`. */
	idStem: string;
	labelPrefix?: string;
}): BlockVersionScenario {
	const { liveFrom, blockSlug, collectionSlug, suffix, idStem, labelPrefix } = options;
	const tipOpts = labelPrefix !== undefined ? { labelPrefix } : undefined;

	const withV1 = tipWithBlockAndCollection(
		liveFrom,
		blockSlug,
		collectionSlug,
		1,
		false,
		tipOpts,
	);
	const withV2Inactive = tipWithBlockAndCollection(
		liveFrom,
		blockSlug,
		collectionSlug,
		1,
		true,
		tipOpts,
	);
	const withV2Active = tipWithBlockAndCollection(
		liveFrom,
		blockSlug,
		collectionSlug,
		2,
		true,
		tipOpts,
	);

	const createMig = buildMigration({
		id: `20260101120000_${idStem}_create_${suffix}`,
		from: liveFrom,
		to: withV1,
		ops: planMigration(liveFrom, withV1).ops,
	});
	const versionMig = buildMigration({
		id: `20260101120100_${idStem}_version_${suffix}`,
		from: withV1,
		to: withV2Inactive,
		ops: planMigration(withV1, withV2Inactive).ops,
	});
	const activateMig = buildMigration({
		id: `20260101120200_${idStem}_activate_${suffix}`,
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

	return {
		withV1,
		withV2Inactive,
		withV2Active,
		createMig,
		versionMig,
		activateMig,
	};
}
