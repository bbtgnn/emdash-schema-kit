import type { MigrationOp } from "./types.js";

/**
 * EmDash requires block types to exist before a `blocks` field can name them in
 * `allowedTypes`. `createCollection` applies nested fields immediately, so
 * `createBlockType` must rank before `createCollection` (seed/apply playbook).
 */
const OP_ORDER: Record<MigrationOp["op"], number> = {
	createBlockType: 10,
	createCollection: 20,
	createRelation: 25,
	createBlockTypeVersion: 35,
	createField: 40,
	activateBlockTypeVersion: 45,
	compatibleUpdateBlockType: 50,
	updateCollection: 50,
	updateField: 50,
	retypeField: 50,
	reorderCollections: 50,
	reorderFields: 50,
	updateRelation: 55,
	deleteField: 60,
	deleteCollection: 70,
	deleteBlockType: 65,
	deleteRelation: 55,
};

function opSortKey(op: MigrationOp): string {
	switch (op.op) {
		case "createBlockType":
			return `10:${op.blockType.slug}`;
		case "createCollection":
			return `20:${op.collection.slug}`;
		case "createRelation":
			return `25:${op.relation.slug}`;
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
		case "reorderCollections":
			return `50:roc`;
		case "reorderFields":
			return `50:rof:${op.collectionSlug}`;
		case "deleteField":
			return `60:${op.collectionSlug}:${op.fieldSlug}`;
		case "deleteCollection":
			return `70:${op.collectionSlug}`;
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

export function orderOps(ops: MigrationOp[]): MigrationOp[] {
	return [...ops].sort((a, b) => {
		const ka = opSortKey(a);
		const kb = opSortKey(b);
		return ka < kb ? -1 : ka > kb ? 1 : 0;
	});
}
