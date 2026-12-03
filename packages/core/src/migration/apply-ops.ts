import type { NormalizedSchema, SnapshotDocument } from "../dsl/types.js";
import { snapshotBody } from "../iso/snapshot-body.js";
import type { MigrationOp } from "../ops/types.js";
import { buildSnapshot } from "../snapshot/build-snapshot.js";

function applyOp(body: NormalizedSchema, op: MigrationOp): NormalizedSchema {
	if (op.class === "needs-data-migration" || op.class === "unsupported") {
		throw new Error(`Cannot apply op class ${op.class} in snapshot replay`);
	}

	switch (op.op) {
		case "createCollection":
			return {
				...body,
				collections: [...body.collections, op.collection].sort((a, b) =>
					a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0,
				),
			};
		case "deleteCollection":
			return {
				...body,
				collections: body.collections.filter((c) => c.slug !== op.collectionSlug),
			};
		case "updateCollection": {
			return {
				...body,
				collections: body.collections.map((c) =>
					c.slug === op.collectionSlug ? { ...c, ...op.patch } : c,
				),
			};
		}
		case "reorderCollections": {
			const orderMap = new Map(op.order.map((o) => [o.slug, o.sortOrder]));
			return {
				...body,
				collections: body.collections.map((c) => ({
					...c,
					// Mirrors EmDash: collections left out of the reorder are cleared.
					sortOrder: orderMap.get(c.slug) ?? null,
				})),
			};
		}
		case "createField": {
			return {
				...body,
				collections: body.collections.map((c) =>
					c.slug === op.collectionSlug
						? {
								...c,
								fields: [...c.fields, op.field].sort(
									(a, b) => a.sortOrder - b.sortOrder || a.slug.localeCompare(b.slug),
								),
							}
						: c,
				),
			};
		}
		case "deleteField": {
			return {
				...body,
				collections: body.collections.map((c) =>
					c.slug === op.collectionSlug
						? { ...c, fields: c.fields.filter((f) => f.slug !== op.fieldSlug) }
						: c,
				),
			};
		}
		case "updateField":
		case "retypeField": {
			return {
				...body,
				collections: body.collections.map((c) =>
					c.slug === op.collectionSlug
						? {
								...c,
								fields: c.fields.map((f) =>
									f.slug === op.fieldSlug
										? op.op === "retypeField"
											? { ...f, type: op.toType }
											: { ...f, ...op.patch }
										: f,
								),
							}
						: c,
				),
			};
		}
		case "reorderFields": {
			const orderMap = new Map(op.order.map((o) => [o.slug, o.sortOrder]));
			return {
				...body,
				collections: body.collections.map((c) =>
					c.slug === op.collectionSlug
						? {
								...c,
								fields: c.fields
									.map((f) => ({
										...f,
										sortOrder: orderMap.get(f.slug) ?? f.sortOrder,
									}))
									.sort((a, b) => a.sortOrder - b.sortOrder || a.slug.localeCompare(b.slug)),
							}
						: c,
				),
			};
		}
		case "createBlockType":
			return {
				...body,
				blockTypes: [...body.blockTypes, op.blockType].sort((a, b) => (a.slug < b.slug ? -1 : 1)),
			};
		case "deleteBlockType":
			return {
				...body,
				blockTypes: body.blockTypes.filter((b) => b.slug !== op.blockTypeSlug),
			};
		case "compatibleUpdateBlockType":
			return {
				...body,
				blockTypes: body.blockTypes.map((b) =>
					b.slug === op.blockTypeSlug ? { ...b, ...op.patch } : b,
				),
			};
		case "createBlockTypeVersion":
			return {
				...body,
				blockTypes: body.blockTypes.map((b) =>
					b.slug === op.blockTypeSlug
						? {
								...b,
								versions: [...b.versions, { version: op.version, fields: op.fields }].sort(
									(a, c) => a.version - c.version,
								),
							}
						: b,
				),
			};
		case "activateBlockTypeVersion":
			return {
				...body,
				blockTypes: body.blockTypes.map((b) =>
					b.slug === op.blockTypeSlug ? { ...b, currentVersion: op.version } : b,
				),
			};
		case "createRelation":
			return {
				...body,
				relations: [...body.relations, op.relation].sort((a, b) => a.slug.localeCompare(b.slug)),
			};
		case "deleteRelation":
			return {
				...body,
				relations: body.relations.filter((r) => r.slug !== op.relationSlug),
			};
		case "updateRelation":
			return {
				...body,
				relations: body.relations.map((r) =>
					r.slug === op.relationSlug ? { ...r, ...op.patch } : r,
				),
			};
		case "createMenu":
			return {
				...body,
				menus: [...(body.menus ?? []), op.menu].sort((a, b) =>
					a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
				),
			};
		case "deleteMenu":
			return {
				...body,
				menus: (body.menus ?? []).filter((m) => m.name !== op.menuName),
			};
		case "updateMenu":
			return {
				...body,
				menus: (body.menus ?? []).map((m) => (m.name === op.menuName ? { ...m, ...op.patch } : m)),
			};
		case "replaceMenuItems":
			return {
				...body,
				menus: (body.menus ?? []).map((m) =>
					m.name === op.menuName ? { ...m, items: op.items } : m,
				),
			};
		default: {
			const _exhaustive: never = op;
			return _exhaustive;
		}
	}
}

export function applyOpsToSnapshot(
	snapshot: SnapshotDocument,
	ops: MigrationOp[],
): SnapshotDocument {
	let body = snapshotBody(snapshot);
	for (const op of ops) {
		body = applyOp(body, op);
	}
	return buildSnapshot(body);
}
