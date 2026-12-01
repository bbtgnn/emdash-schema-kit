import {
	applyOpsToSnapshot,
	type BackfillStep,
	type DataPrecondition,
	type DeferredContractNote,
	type MigrationOp,
	type SnapshotDocument,
} from "@bbtgnn/emdash-schema-kit-core";

type NormalizedField = Extract<MigrationOp, { op: "createField" }>["field"];

export type NeedsDataRewriteInput = {
	from: SnapshotDocument;
	to: SnapshotDocument;
	ops: MigrationOp[];
	backfills: BackfillStep[];
	dataPreconditions: DataPrecondition[];
	/** `collection.field` → replacement slug */
	replacements?: Record<string, string>;
	/** `--replace-field coll:old:new` values */
	replaceField?: string[];
};

export type NeedsDataRewriteResult = {
	ops: MigrationOp[];
	backfills: BackfillStep[];
	dataPreconditions: DataPrecondition[];
	deferredContract: DeferredContractNote[];
	/** Tip after expand creates (old field kept + replacement with constraints). */
	tipSnapshot: SnapshotDocument;
	/** `collection.oldSlug` → replacement slug */
	replacementByKey: Record<string, string>;
};

function fieldKey(collection: string, field: string): string {
	return `${collection}.${field}`;
}

export function parseReplaceFieldFlag(raw: string): {
	collection: string;
	from: string;
	to: string;
} {
	const parts = raw.split(":");
	if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
		throw new Error(
			`Invalid --replace-field "${raw}": expected <collection>:<oldField>:<newField>`,
		);
	}
	return { collection: parts[0], from: parts[1], to: parts[2] };
}

function resolveReplacements(
	replacements: Record<string, string> | undefined,
	replaceField: string[] | undefined,
): Record<string, string> {
	const out: Record<string, string> = { ...(replacements ?? {}) };
	for (const raw of replaceField ?? []) {
		const parsed = parseReplaceFieldFlag(raw);
		out[fieldKey(parsed.collection, parsed.from)] = parsed.to;
	}
	return out;
}

function findField(
	snapshot: SnapshotDocument,
	collectionSlug: string,
	fieldSlug: string,
): NormalizedField | undefined {
	const collection = snapshot.collections.find((c) => c.slug === collectionSlug);
	return collection?.fields.find((f) => f.slug === fieldSlug);
}

function replacementSlugFor(
	collection: string,
	field: string,
	map: Record<string, string>,
): string {
	return map[fieldKey(collection, field)] ?? `${field}_v2`;
}

/**
 * Rewrite needs-data `updateField` flips into expand→backfill→(deferred) contract:
 * createField on a replacement slug (constraints at create-time), remap backfills /
 * preconditions onto the replacement, defer delete of the old slug.
 *
 * EmDash 1.6.0 never unlocks in-place required/unique/translatable:true→false via PUT.
 */
export function rewriteNeedsDataFlips(input: NeedsDataRewriteInput): NeedsDataRewriteResult {
	const replacementMap = resolveReplacements(input.replacements, input.replaceField);
	const replacementByKey: Record<string, string> = {};
	const deferredContract: DeferredContractNote[] = [];
	const createOps: MigrationOp[] = [];
	const otherOps: MigrationOp[] = [];

	for (const op of input.ops) {
		if (op.class !== "needs-data-migration" || op.op !== "updateField") {
			otherOps.push(op);
			continue;
		}

		const collection = op.collectionSlug;
		const oldSlug = op.fieldSlug;
		const newSlug = replacementSlugFor(collection, oldSlug, replacementMap);
		const key = fieldKey(collection, oldSlug);
		replacementByKey[key] = newSlug;

		const targetField = findField(input.to, collection, oldSlug);
		const sourceField = findField(input.from, collection, oldSlug);
		const base = targetField ?? sourceField;
		if (!base) {
			throw new Error(`Cannot rewrite needs-data flip for ${key}: field missing from snapshots`);
		}

		const replacementField: NormalizedField = {
			...base,
			slug: newSlug,
			...op.patch,
		};

		createOps.push({
			op: "createField",
			class: "safe",
			collectionSlug: collection,
			field: replacementField,
		});

		deferredContract.push({
			kind: "field",
			target: { collection, slug: oldSlug },
			message: `After backfill from ${oldSlug} to ${newSlug}, delete field ${oldSlug} in a follow-up migration (needs-data expand→backfill→contract).`,
		});
	}

	const remapSlug = (collection: string, field: string | undefined): string | undefined => {
		if (!field) return field;
		const key = fieldKey(collection, field);
		return replacementByKey[key] ?? field;
	};

	const backfills: BackfillStep[] = input.backfills.map((step) => {
		if (!step.toField) return step;
		const toField = remapSlug(step.collection, step.toField);
		if (!toField || toField === step.toField) return step;
		return { ...step, toField };
	});

	const dataPreconditions: DataPrecondition[] = input.dataPreconditions.map((pre) => {
		const field = remapSlug(pre.collection, pre.field) ?? pre.field;
		const otherField =
			pre.otherField !== undefined ? remapSlug(pre.collection, pre.otherField) : undefined;
		if (field === pre.field && otherField === pre.otherField) return pre;
		return {
			...pre,
			field,
			...(otherField !== undefined ? { otherField } : {}),
		};
	});

	// Tip must include sibling safe/destructive ops as well as expand creates — otherwise
	// migrate applies full `ops` then drift-fails against an incomplete committed snapshot.
	const expandedOps = [...createOps, ...otherOps];
	const tipSnapshot = applyOpsToSnapshot(input.from, expandedOps);

	return {
		ops: expandedOps,
		backfills,
		dataPreconditions,
		deferredContract,
		tipSnapshot,
		replacementByKey,
	};
}
