import type { DiffChange } from "../diff/types.js";
import type { NormalizedMenu, NormalizedMenuItem } from "../dsl/types.js";
import { omitNullAbsences } from "../iso/emdash-absence.js";
import { serializeCanonical } from "../iso/serialize.js";
import type { SchemaKind } from "./schema-kind.js";

function emitMenuItem(item: NormalizedMenuItem): Record<string, unknown> {
	const emitted = omitNullAbsences({
		type: item.type,
		label: item.label,
		url: item.url,
		ref: item.ref,
		collection: item.collection,
		target: item.target,
		titleAttr: item.titleAttr,
		cssClasses: item.cssClasses,
	}) as Record<string, unknown>;
	if (item.children.length > 0) {
		emitted.children = item.children.map(emitMenuItem);
	}
	return emitted;
}

function emitMenu(menu: NormalizedMenu): Record<string, unknown> {
	return {
		name: menu.name,
		label: menu.label,
		items: menu.items.map(emitMenuItem),
	};
}

export const menusKind: SchemaKind = {
	id: "menus",

	diff(from, to) {
		const changes: DiffChange[] = [];
		const fromMap = new Map((from.menus ?? []).map((m) => [m.name, m]));
		const toMap = new Map((to.menus ?? []).map((m) => [m.name, m]));

		for (const [name, menu] of fromMap) {
			if (!toMap.has(name)) {
				changes.push({ kind: "menuDeleted", menuName: name, menu });
			}
		}
		for (const [name, menu] of toMap) {
			if (!fromMap.has(name)) {
				changes.push({ kind: "menuCreated", menu });
			}
		}
		for (const [name, after] of toMap) {
			const before = fromMap.get(name);
			if (!before) continue;
			const labelChanged = before.label !== after.label;
			if (labelChanged) {
				changes.push({
					kind: "menuUpdated",
					menuName: name,
					before,
					after,
					changedKeys: ["label"],
				});
			}
			if (serializeCanonical(before.items) !== serializeCanonical(after.items)) {
				changes.push({
					kind: "menuItemsChanged",
					menuName: name,
					before: before.items,
					after: after.items,
				});
			}
		}
		return changes;
	},

	classify(change) {
		switch (change.kind) {
			case "menuCreated":
				return {
					ops: [{ op: "createMenu", class: "safe", menu: change.menu }],
				};
			case "menuDeleted":
				return {
					ops: [{ op: "deleteMenu", class: "destructive", menuName: change.menuName }],
				};
			case "menuUpdated":
				return {
					ops: [
						{
							op: "updateMenu",
							class: "safe",
							menuName: change.menuName,
							patch: { label: change.after.label },
						},
					],
				};
			case "menuItemsChanged":
				return {
					ops: [
						{
							op: "replaceMenuItems",
							class: "safe",
							menuName: change.menuName,
							items: change.after,
						},
					],
				};
			default:
				return null;
		}
	},

	apply(body, op) {
		switch (op.op) {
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
					menus: (body.menus ?? []).map((m) =>
						m.name === op.menuName ? { ...m, ...op.patch } : m,
					),
				};
			case "replaceMenuItems":
				return {
					...body,
					menus: (body.menus ?? []).map((m) =>
						m.name === op.menuName ? { ...m, items: op.items } : m,
					),
				};
			default:
				return null;
		}
	},

	opSortKey(op) {
		switch (op.op) {
			case "createMenu":
				return `30:${op.menu.name}`;
			case "updateMenu":
				return `50:ua:um:${op.menuName}`;
			case "replaceMenuItems":
				return `50:ub:rmi:${op.menuName}`;
			case "deleteMenu":
				return `70:dm:${op.menuName}`;
			default:
				return null;
		}
	},

	emitSeed(snapshot) {
		const menus = snapshot.menus ?? [];
		if (menus.length === 0) return undefined;
		return menus.map(emitMenu);
	},

	summarizeOp(op) {
		const classification = op.class;
		switch (op.op) {
			case "createMenu":
				return {
					kind: op.op,
					classification,
					summary: `create menu \`${op.menu.name}\``,
				};
			case "updateMenu":
				return {
					kind: op.op,
					classification,
					summary: `update menu \`${op.menuName}\``,
				};
			case "replaceMenuItems":
				return {
					kind: op.op,
					classification,
					summary: `replace menu items \`${op.menuName}\``,
				};
			case "deleteMenu":
				return {
					kind: op.op,
					classification,
					summary: `delete menu \`${op.menuName}\``,
				};
			default:
				return null;
		}
	},
};
