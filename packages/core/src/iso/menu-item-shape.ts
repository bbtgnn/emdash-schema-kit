import type { LiveMenuItem, MenuItemType, NormalizedMenuItem } from "../dsl/types.js";
import { omitNullAbsences } from "./emdash-absence.js";
import { serializeCanonical } from "./serialize.js";

const MENU_ITEM_TYPES = new Set<MenuItemType>(["custom", "page", "post", "taxonomy", "collection"]);

function mapMenuItemType(type: string): MenuItemType {
	return MENU_ITEM_TYPES.has(type as MenuItemType) ? (type as MenuItemType) : "custom";
}

function nullableString(value: unknown): string | null {
	if (value === undefined || value === null) return null;
	return typeof value === "string" ? value : null;
}

function mapLiveMenuItem(item: LiveMenuItem): Omit<NormalizedMenuItem, "children"> & {
	id: string;
	parentId: string | null;
	sortOrder: number;
} {
	return {
		id: item.id,
		parentId: item.parentId ?? null,
		sortOrder: typeof item.sortOrder === "number" ? item.sortOrder : 0,
		type: mapMenuItemType(item.type),
		label: item.label,
		url: nullableString(item.customUrl),
		ref: nullableString(item.referenceId),
		collection: nullableString(item.referenceCollection),
		target: nullableString(item.target),
		titleAttr: nullableString(item.titleAttr),
		cssClasses: nullableString(item.cssClasses),
	};
}

/**
 * Flat live menu items (`parentId` + `sortOrder`, wire `customUrl`/`referenceId`)
 * → nested NormalizedMenuItem trees (kit `url`/`ref`).
 */
export function nest(items: LiveMenuItem[]): NormalizedMenuItem[] {
	const mapped = items.map(mapLiveMenuItem);
	const byParent = new Map<string | null, typeof mapped>();
	for (const item of mapped) {
		const key = item.parentId;
		const list = byParent.get(key) ?? [];
		list.push(item);
		byParent.set(key, list);
	}
	for (const list of byParent.values()) {
		list.sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id));
	}

	const build = (parentId: string | null): NormalizedMenuItem[] => {
		const children = byParent.get(parentId) ?? [];
		return children.map(({ id, parentId: _p, sortOrder: _s, ...rest }) => ({
			...rest,
			children: build(id),
		}));
	};

	return build(null);
}

/** Canonical equality of flat live items vs a desired nested tree (ids ignored). */
export function compare(liveItems: LiveMenuItem[], desired: NormalizedMenuItem[]): boolean {
	return serializeCanonical(nest(liveItems)) === serializeCanonical(desired);
}

/**
 * Normalized item → REST create body: kit `url`/`ref` → wire `customUrl`/`referenceId`.
 * Null optionals become absent keys (EmDashAbsence).
 */
export function toWire(
	item: NormalizedMenuItem,
	opts: { parentId?: string | null; sortOrder: number },
): Record<string, unknown> {
	return omitNullAbsences({
		type: item.type,
		label: item.label,
		customUrl: item.url,
		referenceId: item.ref,
		referenceCollection: item.collection,
		target: item.target,
		titleAttr: item.titleAttr,
		cssClasses: item.cssClasses,
		parentId: opts.parentId ?? undefined,
		sortOrder: opts.sortOrder,
	}) as Record<string, unknown>;
}
