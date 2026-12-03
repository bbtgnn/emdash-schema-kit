/**
 * MenuApply — menu REST ensure/replace/delete choreography.
 * Internal seam of IdempotentSchemaWriter; op-write handlers are thin adapters.
 * Owns alreadyHeld composition across label + item tree for ensure.
 */
import type { LiveMenuItem, MigrationOp, NormalizedMenuItem } from "@bbtgnn/emdash-schema-kit-core";
import { compare, toWire } from "@bbtgnn/emdash-schema-kit-core/iso";
import type { SchemaKitClient } from "../client.js";
import {
	type ApplyOpIdempotencyContext,
	withSchemaIdempotency,
} from "../idempotency/schema-mutate.js";
import {
	type ApplyOpResult,
	createIfAbsent,
	deleteIfPresent,
	isNotFound,
	isSuccess,
	isWriteOk,
	unwrapData,
	updateIfChanged,
} from "./op-write-policy.js";

export type MenuApplyDeps = {
	client: SchemaKitClient;
	idempotency?: ApplyOpIdempotencyContext;
};

function unwrapItem(live: unknown): unknown {
	if (live && typeof live === "object" && "item" in live) {
		return (live as { item: unknown }).item;
	}
	return live;
}

function unwrapMenu(live: unknown): {
	name: string;
	label: string;
	items: Array<Record<string, unknown> & { id: string; parentId?: string | null }>;
} {
	const item = unwrapItem(live) as Record<string, unknown>;
	return {
		name: String(item.name ?? ""),
		label: String(item.label ?? ""),
		items: Array.isArray(item.items)
			? (item.items as Array<Record<string, unknown> & { id: string; parentId?: string | null }>)
			: [],
	};
}

async function createMenuItemsTree(
	client: SchemaKitClient,
	menuName: string,
	items: NormalizedMenuItem[],
	idempotency: ApplyOpIdempotencyContext | undefined,
	op: MigrationOp,
	parentId: string | null = null,
): Promise<void> {
	for (const [sortOrder, item] of items.entries()) {
		const post = await client.POST(
			"/_emdash/api/menus/{name}/items",
			withSchemaIdempotency(
				{
					params: { path: { name: menuName } },
					body: toWire(item, { parentId, sortOrder }) as never,
				},
				op,
				idempotency,
			) as never,
		);
		if (!isSuccess(post)) {
			throw new Error(`Failed to create menu item on ${menuName}`);
		}
		const created = unwrapItem(unwrapData(post)) as { id?: string };
		if (typeof created.id !== "string") {
			throw new Error(`Menu item create on ${menuName} omitted id`);
		}
		if (item.children.length > 0) {
			await createMenuItemsTree(client, menuName, item.children, idempotency, op, created.id);
		}
	}
}

/** Create-if-absent + label reconcile + item tree; owns alreadyHeld across label and items. */
export async function ensureMenu(
	desired: { name: string; label: string; items: NormalizedMenuItem[] },
	deps: MenuApplyDeps,
	op: MigrationOp,
): Promise<ApplyOpResult> {
	const { client, idempotency } = deps;
	const path = { name: desired.name };
	const probe = () => client.GET("/_emdash/api/menus/{name}", { params: { path } });
	const menuResult = await createIfAbsent({
		probe,
		write: () =>
			client.POST(
				"/_emdash/api/menus",
				withSchemaIdempotency(
					{ body: { name: desired.name, label: desired.label } as never },
					op,
					idempotency,
				) as never,
			),
		probeExists: async () => {
			const again = await probe();
			return !isNotFound(again) && isSuccess(again);
		},
	});

	// Fresh create: items are empty — POST the tree without a replace probe race.
	if ("wrote" in menuResult && menuResult.wrote) {
		await createMenuItemsTree(client, desired.name, desired.items, idempotency, op);
		return { alreadyHeld: false, wrote: true };
	}

	const labelResult = await updateMenuLabel(desired.name, desired.label, deps, op);
	const itemsResult = await replaceItems(desired.name, desired.items, deps, op);
	const labelHeld = "alreadyHeld" in labelResult && labelResult.alreadyHeld;
	const itemsHeld = "alreadyHeld" in itemsResult && itemsResult.alreadyHeld;
	if (labelHeld && itemsHeld) {
		return { alreadyHeld: true, wrote: false };
	}
	return { alreadyHeld: false, wrote: true };
}

/** Probe menu, skip when label matches, else PUT label. */
export async function updateMenuLabel(
	menuName: string,
	label: string,
	deps: MenuApplyDeps,
	op: MigrationOp,
): Promise<ApplyOpResult> {
	const { client, idempotency } = deps;
	const path = { name: menuName };
	const probe = () => client.GET("/_emdash/api/menus/{name}", { params: { path } });
	return updateIfChanged({
		probe,
		missingMessage: `Menu ${menuName} missing for label update`,
		isHeld: (live) => unwrapMenu(live).label === label,
		write: () =>
			client.PUT(
				"/_emdash/api/menus/{name}",
				withSchemaIdempotency(
					{ params: { path }, body: { label } as never },
					op,
					idempotency,
				) as never,
			),
		writeFailedMessage: `Failed to update menu ${menuName}`,
	});
}

/** Probe menu, skip when tree matches, else delete roots and recreate item tree. */
export async function replaceItems(
	menuName: string,
	items: NormalizedMenuItem[],
	deps: MenuApplyDeps,
	op: MigrationOp,
): Promise<ApplyOpResult> {
	const { client, idempotency } = deps;
	const probe = await client.GET("/_emdash/api/menus/{name}", {
		params: { path: { name: menuName } },
	});
	if (isNotFound(probe) || !isSuccess(probe)) {
		throw new Error(`Menu ${menuName} missing for replaceMenuItems`);
	}
	const live = unwrapMenu(unwrapData(probe));
	if (compare(live.items as LiveMenuItem[], items)) {
		return { alreadyHeld: true, wrote: false };
	}

	const roots = live.items.filter((item) => item.parentId == null);
	for (const root of roots) {
		const del = await client.DELETE(
			"/_emdash/api/menus/{name}/items/{id}",
			withSchemaIdempotency(
				{ params: { path: { name: menuName, id: root.id } } },
				op,
				idempotency,
			) as never,
		);
		if (!isWriteOk(del) && !isNotFound(del)) {
			throw new Error(`Failed to delete menu item ${root.id} on ${menuName}`);
		}
	}

	await createMenuItemsTree(client, menuName, items, idempotency, op);
	return { alreadyHeld: false, wrote: true };
}

/** Delete-if-present menu resource. */
export async function deleteMenu(
	menuName: string,
	deps: MenuApplyDeps,
	op: MigrationOp,
): Promise<ApplyOpResult> {
	const { client, idempotency } = deps;
	const path = { name: menuName };
	const probe = () =>
		client.GET("/_emdash/api/menus/{name}", {
			params: { path },
		});
	return deleteIfPresent({
		probe,
		probeFailedMessage: `Failed to probe menu ${menuName} before delete`,
		write: () =>
			client.DELETE(
				"/_emdash/api/menus/{name}",
				withSchemaIdempotency({ params: { path } }, op, idempotency) as never,
			),
		writeFailedMessage: `Failed to delete menu ${menuName}`,
	});
}
