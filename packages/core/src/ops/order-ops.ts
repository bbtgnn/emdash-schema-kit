import type { NormalizedField } from "../dsl/types.js";
import type { MigrationOp } from "./types.js";

type CreateCollectionOp = Extract<MigrationOp, { op: "createCollection" }>;

/**
 * EmDash requires block types to exist before a `blocks` field can name them in
 * `allowedTypes`. `createCollection` applies nested fields immediately, so
 * `createBlockType` must rank before `createCollection` (seed/apply playbook).
 */
const OP_ORDER: Record<MigrationOp["op"], number> = {
	createBlockType: 10,
	createCollection: 20,
	createRelation: 25,
	createMenu: 30,
	createBlockTypeVersion: 35,
	createField: 40,
	activateBlockTypeVersion: 45,
	compatibleUpdateBlockType: 50,
	updateCollection: 50,
	updateField: 50,
	retypeField: 50,
	updateMenu: 50,
	replaceMenuItems: 50,
	// Reorders reflect the final set: after every create/update/delete they list.
	reorderFields: 62,
	reorderCollections: 72,
	updateRelation: 55,
	deleteField: 60,
	deleteCollection: 70,
	deleteBlockType: 65,
	deleteRelation: 55,
	deleteMenu: 70,
};

function opSortKey(op: MigrationOp, collectionRank?: Map<MigrationOp, number>): string {
	switch (op.op) {
		case "createBlockType":
			return `10:${op.blockType.slug}`;
		case "createCollection":
			return `20:${String(collectionRank?.get(op) ?? 0).padStart(6, "0")}:${op.collection.slug}`;
		case "createRelation":
			return `25:${op.relation.slug}`;
		case "createMenu":
			return `30:${op.menu.name}`;
		case "createBlockTypeVersion":
			return `35:bt:${op.blockTypeSlug}:${op.version}`;
		case "createField":
			return `40:${op.collectionSlug}:${String(op.field.sortOrder).padStart(6, "0")}:${op.field.slug}`;
		case "activateBlockTypeVersion":
			return `45:bt:${op.blockTypeSlug}:${op.version}`;
		case "compatibleUpdateBlockType":
			return `50:bt:${op.blockTypeSlug}`;
		case "updateCollection":
			return `50:uc:${op.collectionSlug}`;
		case "updateField":
		case "retypeField":
			return `50:uf:${op.collectionSlug}:${op.fieldSlug}`;
		case "updateMenu":
			return `50:ua:um:${op.menuName}`;
		case "replaceMenuItems":
			return `50:ub:rmi:${op.menuName}`;
		case "reorderCollections":
			return `72:roc`;
		case "reorderFields":
			return `62:rof:${op.collectionSlug}`;
		case "deleteField":
			return `60:${op.collectionSlug}:${op.fieldSlug}`;
		case "deleteCollection":
			return `70:${op.collectionSlug}`;
		case "deleteMenu":
			return `70:dm:${op.menuName}`;
		case "deleteBlockType":
			return `65:${op.blockTypeSlug}`;
		case "deleteRelation":
			return `55:dr:${op.relationSlug}`;
		case "updateRelation":
			return `55:ur:${op.relationSlug}`;
		default: {
			const rank = OP_ORDER[(op as MigrationOp).op] ?? 99;
			return `${rank}:unknown`;
		}
	}
}

function referenceTarget(field: NormalizedField): string | null {
	if (field.type !== "reference") return null;
	const target = field.validation?.targetCollection;
	return typeof target === "string" ? target : null;
}

/**
 * EmDash REST rejects a `targetCollection` reference field whose target does not
 * exist yet (`createFieldRelation` → COLLECTION_NOT_FOUND), and `createCollection`
 * applies its nested fields immediately. So among `createCollection` ops, a
 * referenced collection must come first: Kahn's algorithm, alphabetical
 * tie-break. Self references and targets outside this migration are ignored.
 *
 * When only cycles remain, the smallest slug that lies on a cycle is emitted
 * next with its still-dangling reference fields split into separate
 * `createField` ops (rank 40, i.e. after every `createCollection`).
 */
function orderCreateCollections(ops: MigrationOp[]): {
	ops: MigrationOp[];
	rank: Map<MigrationOp, number>;
} {
	const creates = ops.filter((op): op is CreateCollectionOp => op.op === "createCollection");
	if (creates.length < 2) return { ops, rank: new Map() };

	const bySlug = new Map(creates.map((op) => [op.collection.slug, op]));
	const deps = new Map<string, Set<string>>();
	for (const op of creates) {
		const targets = new Set<string>();
		for (const field of op.collection.fields) {
			const target = referenceTarget(field);
			if (target !== null && target !== op.collection.slug && bySlug.has(target)) {
				targets.add(target);
			}
		}
		deps.set(op.collection.slug, targets);
	}

	const onCycle = (slug: string, remaining: Set<string>): boolean => {
		const seen = new Set<string>();
		const stack = [...(deps.get(slug) ?? [])].filter((d) => remaining.has(d));
		while (stack.length > 0) {
			const next = stack.pop() as string;
			if (next === slug) return true;
			if (seen.has(next)) continue;
			seen.add(next);
			for (const d of deps.get(next) ?? []) if (remaining.has(d)) stack.push(d);
		}
		return false;
	};

	const remaining = new Set(bySlug.keys());
	const rank = new Map<MigrationOp, number>();
	const replaced = new Map<MigrationOp, MigrationOp>();
	const deferred: MigrationOp[] = [];
	let position = 0;

	while (remaining.size > 0) {
		const sorted = [...remaining].sort();
		let pick = sorted.find((slug) =>
			[...(deps.get(slug) ?? [])].every((dep) => !remaining.has(dep)),
		);
		let original = bySlug.get(pick ?? "") as CreateCollectionOp | undefined;
		let emitted: CreateCollectionOp | undefined = original;

		if (pick === undefined) {
			pick = sorted.find((slug) => onCycle(slug, remaining)) ?? (sorted[0] as string);
			original = bySlug.get(pick) as CreateCollectionOp;
			const keep: NormalizedField[] = [];
			for (const field of original.collection.fields) {
				const target = referenceTarget(field);
				if (target !== null && target !== pick && remaining.has(target)) {
					deferred.push({
						op: "createField",
						class: original.class,
						collectionSlug: pick,
						field,
					});
				} else {
					keep.push(field);
				}
			}
			emitted = { ...original, collection: { ...original.collection, fields: keep } };
		}

		remaining.delete(pick);
		if (original === undefined || emitted === undefined) continue;
		rank.set(emitted, position++);
		if (emitted !== original) replaced.set(original, emitted);
	}

	return {
		ops: [...ops.map((op) => replaced.get(op) ?? op), ...deferred],
		rank,
	};
}

export function orderOps(ops: MigrationOp[]): MigrationOp[] {
	const { ops: prepared, rank } = orderCreateCollections(ops);
	return [...prepared].sort((a, b) => {
		const ka = opSortKey(a, rank);
		const kb = opSortKey(b, rank);
		return ka < kb ? -1 : ka > kb ? 1 : 0;
	});
}
