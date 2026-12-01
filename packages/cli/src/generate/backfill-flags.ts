import type { BackfillStep, DataPrecondition, MigrationOp } from "@bbtgnn/emdash-schema-kit-core";

/**
 * Parse `--backfill-copy <coll>:<from>:<to>` (repeatable).
 */
export function parseBackfillCopyFlag(raw: string): BackfillStep {
	const parts = raw.split(":");
	if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
		throw new Error(
			`Invalid --backfill-copy "${raw}": expected <collection>:<fromField>:<toField>`,
		);
	}
	const [collection, fromField, toField] = parts;
	return {
		id: `copy_${collection}_${fromField}_${toField}`,
		collection,
		kind: "copy",
		fromField,
		toField,
	};
}

/**
 * Parse `--backfill-migrate-blocks <coll>[:blockTypeSlug]` (repeatable).
 */
export function parseBackfillMigrateBlocksFlag(raw: string): BackfillStep {
	const parts = raw.split(":");
	if (parts.length < 1 || parts.length > 2 || !parts[0]) {
		throw new Error(
			`Invalid --backfill-migrate-blocks "${raw}": expected <collection>[:blockTypeSlug]`,
		);
	}
	const collection = parts[0];
	const blockTypeSlug = parts[1];
	return {
		id: blockTypeSlug
			? `migrate_blocks_${collection}_${blockTypeSlug}`
			: `migrate_blocks_${collection}`,
		collection,
		kind: "migrateBlocks",
		...(blockTypeSlug ? { blockTypeSlug } : {}),
	};
}

/**
 * Parse `--backfill-set <coll>:<field>=<json>` (repeatable).
 */
export function parseBackfillSetFlag(raw: string): BackfillStep {
	const collSep = raw.indexOf(":");
	const eqSep = raw.indexOf("=", collSep + 1);
	if (collSep <= 0 || eqSep <= collSep + 1) {
		throw new Error(`Invalid --backfill-set "${raw}": expected <collection>:<field>=<json>`);
	}
	const collection = raw.slice(0, collSep);
	const toField = raw.slice(collSep + 1, eqSep);
	const jsonRaw = raw.slice(eqSep + 1);
	let value: unknown;
	try {
		value = JSON.parse(jsonRaw);
	} catch {
		throw new Error(`Invalid --backfill-set JSON value for ${collection}.${toField}`);
	}
	return {
		id: `set_${collection}_${toField}`,
		collection,
		kind: "set",
		toField,
		value,
	};
}

/**
 * Derive matching dataPreconditions for needs-data ops that lack coverage.
 * Pairing per M7 plan §4.
 */
export function derivePreconditionsForNeedsData(
	ops: MigrationOp[],
	existing: DataPrecondition[] = [],
): DataPrecondition[] {
	const result = [...existing];
	const covered = new Set(existing.map((p) => `${p.collection}:${p.field}:${p.assert}`));

	for (const op of ops) {
		if (op.class !== "needs-data-migration" || op.op !== "updateField") continue;
		const collection = op.collectionSlug;
		const field = op.fieldSlug;
		let assert: DataPrecondition["assert"] | undefined;
		if (op.patch.required === true) {
			assert = "fieldNonEmpty";
		} else if (op.patch.unique === true) {
			assert = "fieldUnique";
		} else if (op.patch.translatable === false) {
			assert = "fieldsEqualAcrossLocales";
		}
		if (!assert) continue;
		const key = `${collection}:${field}:${assert}`;
		if (covered.has(key)) continue;
		covered.add(key);
		result.push({
			id: `pre_${assert}_${collection}_${field}`,
			collection,
			assert,
			field,
		});
	}

	return result;
}

export function mergeBackfillSteps(
	fromFlags: BackfillStep[],
	fromHints: BackfillStep[] | undefined,
): BackfillStep[] {
	const byId = new Map<string, BackfillStep>();
	for (const step of [...(fromHints ?? []), ...fromFlags]) {
		byId.set(step.id, step);
	}
	return [...byId.values()];
}
