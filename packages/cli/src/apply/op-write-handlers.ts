/**
 * Op write handlers — per-op adapters over OpWritePolicy + OpBodyMapper.
 * Dispatched by IdempotentSchemaWriter.applyOp (handler table).
 */
import type { MigrationOp, NormalizedMenuItem } from "@bbtgnn/emdash-schema-kit-core";
import { omitNullAbsences } from "@bbtgnn/emdash-schema-kit-core/iso";
import type { SchemaKitClient } from "../client.js";
import {
	type ApplyOpIdempotencyContext,
	withSchemaIdempotency,
} from "../idempotency/schema-mutate.js";
import {
	collectionUpdateExpectation,
	fieldsEquivalent,
	liveValueMatches,
	mapBlockCreate,
	mapBlockField,
	mapCollectionCreate,
	mapCollectionCreateFollowUp,
	mapCollectionUpdate,
	mapField,
	mapFieldUpdate,
	mapMenuCreate,
	mapMenuItemCreate,
	mapMenuUpdate,
	menuItemsEquivalent,
	sortedBlockVersions,
} from "./op-body-mapper.js";
import {
	type ApplyOpResult,
	createIfAbsent,
	deleteIfPresent,
	isNotFound,
	isSuccess,
	isWriteOk,
	unwrapData,
	updateIfChanged,
	writeAlways,
} from "./op-write-policy.js";

export type OpApplyContext = {
	client: SchemaKitClient;
	idempotency?: ApplyOpIdempotencyContext;
	/** Nested apply (e.g. createCollection → createField). */
	applyOp: (op: MigrationOp) => Promise<ApplyOpResult>;
};

type OpHandler<O extends MigrationOp> = (op: O, ctx: OpApplyContext) => Promise<ApplyOpResult>;

type LiveBlockVersion = {
	version?: number;
	active?: boolean;
	fingerprint?: string;
	fields?: unknown[];
};

type LiveBlockType = {
	label?: string;
	description?: string;
	icon?: string;
	category?: string;
	currentVersion?: number;
	versions?: LiveBlockVersion[];
};

function unwrapBlockType(result: { data?: unknown }): LiveBlockType {
	const liveRaw = unwrapData(result) as LiveBlockType & { item?: LiveBlockType };
	return liveRaw.item ?? liveRaw;
}

function activeBlockVersion(live: LiveBlockType): LiveBlockVersion | undefined {
	return live.versions?.find((version) => version.active) ?? live.versions?.[0];
}

/**
 * EmDash collection/field GET wraps the resource as `data.item` (handler truth; the
 * pinned spec's flat Collection schema disagrees). Accept both so comparisons see the
 * resource itself.
 */
function unwrapItem(live: unknown): unknown {
	if (live && typeof live === "object" && "item" in live) {
		return (live as { item: unknown }).item;
	}
	return live;
}

function unsupported(opName: string): ApplyOpResult {
	throw new Error(`Op ${opName} is unsupported — blocked (M7+)`);
}

const createRelation: OpHandler<Extract<MigrationOp, { op: "createRelation" }>> = async () => ({
	skipped: true,
	reason: "createRelation has no public REST",
});

const createCollection: OpHandler<Extract<MigrationOp, { op: "createCollection" }>> = async (
	op,
	ctx,
) => {
	const { client, idempotency, applyOp } = ctx;
	const probe = () =>
		client.GET("/_emdash/api/schema/collections/{slug}", {
			params: { path: { slug: op.collection.slug } },
		});
	const collectionResult = await createIfAbsent({
		probe,
		write: () =>
			client.POST(
				"/_emdash/api/schema/collections",
				withSchemaIdempotency(
					{ body: mapCollectionCreate(op.collection) as never },
					op,
					idempotency,
				) as never,
			),
		probeExists: async () => {
			const again = await probe();
			return !isNotFound(again) && isSuccess(again);
		},
	});

	// Diff emits nested fields on createCollection (not separate fieldCreated
	// for brand-new collections). Apply them via field REST after the parent exists.
	let wroteNested = false;
	for (const field of op.collection.fields) {
		const fieldResult = await applyOp({
			op: "createField",
			class: "safe",
			collectionSlug: op.collection.slug,
			field,
		});
		if ("wrote" in fieldResult && fieldResult.wrote) {
			wroteNested = true;
		}
	}

	// EmDash 1.6.0 CreateCollectionBody lacks titleField/dateField/commentsEnabled
	// (UpdateCollectionBody has them). titleField/dateField must reference an existing
	// field, so apply them via the (probe-and-compare) update handler after fields exist.
	let wroteFollowUp = false;
	const followUp = mapCollectionCreateFollowUp(op.collection);
	if (Object.keys(followUp).length > 0) {
		const followUpResult = await applyOp({
			op: "updateCollection",
			class: "safe",
			collectionSlug: op.collection.slug,
			patch: followUp,
		});
		wroteFollowUp = "wrote" in followUpResult && followUpResult.wrote;
	}

	if (
		"alreadyHeld" in collectionResult &&
		collectionResult.alreadyHeld &&
		!wroteNested &&
		!wroteFollowUp
	) {
		return { alreadyHeld: true, wrote: false };
	}
	return { alreadyHeld: false, wrote: true };
};

const updateCollection: OpHandler<Extract<MigrationOp, { op: "updateCollection" }>> = async (
	op,
	ctx,
) => {
	const { client, idempotency } = ctx;
	const desired = mapCollectionUpdate(op.patch);
	return updateIfChanged({
		probe: () =>
			client.GET("/_emdash/api/schema/collections/{slug}", {
				params: { path: { slug: op.collectionSlug } },
			}),
		missingMessage: `Collection ${op.collectionSlug} not found for update`,
		isHeld: (live) => liveValueMatches(unwrapItem(live), collectionUpdateExpectation(desired)),
		write: () =>
			client.PUT(
				"/_emdash/api/schema/collections/{slug}",
				withSchemaIdempotency(
					{
						params: { path: { slug: op.collectionSlug } },
						body: desired as never,
					},
					op,
					idempotency,
				) as never,
			),
		writeFailedMessage: `Failed to update collection ${op.collectionSlug}`,
	});
};

const createField: OpHandler<Extract<MigrationOp, { op: "createField" }>> = async (op, ctx) => {
	const { client, idempotency } = ctx;
	const probe = () =>
		client.GET("/_emdash/api/schema/collections/{slug}/fields/{fieldSlug}", {
			params: { path: { slug: op.collectionSlug, fieldSlug: op.field.slug } },
		});
	return createIfAbsent({
		probe,
		write: () =>
			client.POST(
				"/_emdash/api/schema/collections/{slug}/fields",
				withSchemaIdempotency(
					{
						params: { path: { slug: op.collectionSlug } },
						body: mapField(op.field) as never,
					},
					op,
					idempotency,
				) as never,
			),
		probeExists: async () => {
			const again = await probe();
			return !isNotFound(again) && isSuccess(again);
		},
	});
};

const updateField: OpHandler<Extract<MigrationOp, { op: "updateField" }>> = async (op, ctx) => {
	const { client, idempotency } = ctx;
	const desired = mapFieldUpdate(op.patch);
	return updateIfChanged({
		probe: () =>
			client.GET("/_emdash/api/schema/collections/{slug}/fields/{fieldSlug}", {
				params: { path: { slug: op.collectionSlug, fieldSlug: op.fieldSlug } },
			}),
		missingMessage: `Field ${op.collectionSlug}.${op.fieldSlug} not found for update`,
		isHeld: (live) => liveValueMatches(unwrapItem(live), desired),
		write: () =>
			client.PUT(
				"/_emdash/api/schema/collections/{slug}/fields/{fieldSlug}",
				withSchemaIdempotency(
					{
						params: { path: { slug: op.collectionSlug, fieldSlug: op.fieldSlug } },
						body: desired as never,
					},
					op,
					idempotency,
				) as never,
			),
		writeFailedMessage: `Failed to update field ${op.collectionSlug}.${op.fieldSlug}`,
	});
};

const retypeField: OpHandler<Extract<MigrationOp, { op: "retypeField" }>> = async (op, ctx) => {
	const { client, idempotency } = ctx;
	return updateIfChanged({
		probe: () =>
			client.GET("/_emdash/api/schema/collections/{slug}/fields/{fieldSlug}", {
				params: { path: { slug: op.collectionSlug, fieldSlug: op.fieldSlug } },
			}),
		missingMessage: `Field ${op.collectionSlug}.${op.fieldSlug} not found for retype`,
		isHeld: (live) => (unwrapItem(live) as { type?: string } | null)?.type === op.toType,
		write: () =>
			client.PUT(
				"/_emdash/api/schema/collections/{slug}/fields/{fieldSlug}",
				withSchemaIdempotency(
					{
						params: { path: { slug: op.collectionSlug, fieldSlug: op.fieldSlug } },
						body: { type: op.toType } as never,
					},
					op,
					idempotency,
				) as never,
			),
		writeFailedMessage: `Failed to retype field ${op.collectionSlug}.${op.fieldSlug}`,
	});
};

const reorderCollections: OpHandler<Extract<MigrationOp, { op: "reorderCollections" }>> = async (
	op,
	ctx,
) => {
	const slugs = [...op.order]
		.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
		.map((entry) => entry.slug);
	return writeAlways({
		write: () =>
			ctx.client.POST(
				"/_emdash/api/schema/collections/reorder",
				withSchemaIdempotency({ body: { slugs } as never }, op, ctx.idempotency) as never,
			),
		failedMessage: "Failed to reorder collections",
	});
};

const reorderFields: OpHandler<Extract<MigrationOp, { op: "reorderFields" }>> = async (op, ctx) => {
	const fieldSlugs = [...op.order]
		.sort((a, b) => a.sortOrder - b.sortOrder)
		.map((entry) => entry.slug);
	return writeAlways({
		write: () =>
			ctx.client.POST(
				"/_emdash/api/schema/collections/{slug}/fields/reorder",
				withSchemaIdempotency(
					{
						params: { path: { slug: op.collectionSlug } },
						body: { fieldSlugs } as never,
					},
					op,
					ctx.idempotency,
				) as never,
			),
		failedMessage: `Failed to reorder fields for ${op.collectionSlug}`,
	});
};

const createBlockType: OpHandler<Extract<MigrationOp, { op: "createBlockType" }>> = async (
	op,
	ctx,
) => {
	const { client, idempotency, applyOp } = ctx;
	const { blockType } = op;
	const probe = () =>
		client.GET("/_emdash/api/schema/block-types/{slug}", {
			params: { path: { slug: blockType.slug } },
		});
	// EmDash creates a block type as version 1 holding the posted fields (first version
	// only). Later versions + the active pointer are separate server operations.
	const created = await createIfAbsent({
		probe,
		write: () =>
			client.POST(
				"/_emdash/api/schema/block-types",
				withSchemaIdempotency(
					{ body: mapBlockCreate(blockType) as never },
					op,
					idempotency,
				) as never,
			),
		probeExists: async () => {
			const again = await probe();
			return !isNotFound(again) && isSuccess(again);
		},
	});

	// Resume-safe: createBlockTypeVersion is alreadyHeld per existing version, and
	// activateBlockTypeVersion is alreadyHeld when currentVersion already matches.
	const [first, ...later] = sortedBlockVersions(blockType);
	let wroteFollowUp = false;
	for (const version of later) {
		const result = await applyOp({
			op: "createBlockTypeVersion",
			class: "safe",
			blockTypeSlug: blockType.slug,
			version: version.version,
			fields: version.fields,
		});
		if ("wrote" in result && result.wrote) wroteFollowUp = true;
	}
	if (first && blockType.currentVersion !== first.version) {
		const result = await applyOp({
			op: "activateBlockTypeVersion",
			class: "safe",
			blockTypeSlug: blockType.slug,
			version: blockType.currentVersion,
		});
		if ("wrote" in result && result.wrote) wroteFollowUp = true;
	}

	if ("alreadyHeld" in created && created.alreadyHeld && !wroteFollowUp) {
		return { alreadyHeld: true, wrote: false };
	}
	return { alreadyHeld: false, wrote: true };
};

const compatibleUpdateBlockType: OpHandler<
	Extract<MigrationOp, { op: "compatibleUpdateBlockType" }>
> = async (op, ctx) => {
	const { client, idempotency } = ctx;
	const get = await client.GET("/_emdash/api/schema/block-types/{slug}", {
		params: { path: { slug: op.blockTypeSlug } },
	});
	if (isNotFound(get) || !isSuccess(get)) {
		throw new Error(`Block type ${op.blockTypeSlug} not found for update`);
	}
	const live = unwrapBlockType(get);
	const desiredMeta = omitNullAbsences({
		label: op.patch.label,
		description: op.patch.description,
		icon: op.patch.icon,
		category: op.patch.category,
	}) as Record<string, unknown>;

	const patchVersions = op.patch.versions;
	const activeVersionNumber = live.currentVersion ?? activeBlockVersion(live)?.version;
	const patchActiveFields =
		patchVersions === undefined
			? undefined
			: patchVersions.find((v) => v.version === activeVersionNumber)?.fields;

	const metaHeld = liveValueMatches(live, desiredMeta);
	const fieldsHeld =
		patchActiveFields === undefined ||
		fieldsEquivalent(
			live.versions?.find((v) => v.version === activeVersionNumber)?.fields ??
				activeBlockVersion(live)?.fields,
			patchActiveFields,
		);
	if (metaHeld && fieldsHeld) {
		return { alreadyHeld: true, wrote: false };
	}

	const active = activeBlockVersion(live);
	const expectedFingerprint = active?.fingerprint;
	if (!expectedFingerprint) {
		throw new Error(`Block type ${op.blockTypeSlug} missing version fingerprint`);
	}
	const put = await client.PUT(
		"/_emdash/api/schema/block-types/{slug}",
		withSchemaIdempotency(
			{
				params: { path: { slug: op.blockTypeSlug } },
				body: {
					expectedFingerprint,
					...desiredMeta,
					...(patchActiveFields !== undefined
						? { fields: patchActiveFields.map((f) => mapBlockField(f)) }
						: {}),
				} as never,
			},
			op,
			idempotency,
		) as never,
	);
	if (!isSuccess(put)) {
		throw new Error(`Failed to update block type ${op.blockTypeSlug}`);
	}
	return { alreadyHeld: false, wrote: true };
};

const createBlockTypeVersion: OpHandler<
	Extract<MigrationOp, { op: "createBlockTypeVersion" }>
> = async (op, ctx) => {
	const { client, idempotency } = ctx;
	const get = await client.GET("/_emdash/api/schema/block-types/{slug}", {
		params: { path: { slug: op.blockTypeSlug } },
	});
	if (isNotFound(get) || !isSuccess(get)) {
		throw new Error(`Block type ${op.blockTypeSlug} not found for createBlockTypeVersion`);
	}
	const live = unwrapBlockType(get);
	const existing = live.versions?.find((v) => v.version === op.version);
	if (existing) {
		if (fieldsEquivalent(existing.fields, op.fields)) {
			return { alreadyHeld: true, wrote: false };
		}
		throw new Error(
			`Block type ${op.blockTypeSlug} version ${op.version} exists with different fields`,
		);
	}
	const active = activeBlockVersion(live);
	const expectedFingerprint = active?.fingerprint;
	if (!expectedFingerprint) {
		throw new Error(`Block type ${op.blockTypeSlug} missing version fingerprint`);
	}
	const put = await client.PUT(
		"/_emdash/api/schema/block-types/{slug}",
		withSchemaIdempotency(
			{
				params: { path: { slug: op.blockTypeSlug } },
				body: {
					expectedFingerprint,
					fields: op.fields.map((f) => mapBlockField(f)),
					breaking: true,
				} as never,
			},
			op,
			idempotency,
		) as never,
	);
	if (!isSuccess(put)) {
		throw new Error(`Failed to create block type version ${op.blockTypeSlug}@${op.version}`);
	}
	const after = unwrapBlockType(put);
	const created = after.versions?.find((v) => v.version === op.version);
	if (!created) {
		throw new Error(
			`Breaking PUT for ${op.blockTypeSlug} did not create version ${op.version} (EmDash assigns next integer — DSL must be contiguous max+1)`,
		);
	}
	return { alreadyHeld: false, wrote: true };
};

const activateBlockTypeVersion: OpHandler<
	Extract<MigrationOp, { op: "activateBlockTypeVersion" }>
> = async (op, ctx) => {
	const { client, idempotency } = ctx;
	const get = await client.GET("/_emdash/api/schema/block-types/{slug}", {
		params: { path: { slug: op.blockTypeSlug } },
	});
	if (isNotFound(get) || !isSuccess(get)) {
		throw new Error(`Block type ${op.blockTypeSlug} not found for activate`);
	}
	const live = unwrapBlockType(get);
	// Prefer currentVersion over version.active alone (active flag can lag / disagree).
	if (live.currentVersion === op.version) {
		return { alreadyHeld: true, wrote: false };
	}
	const active = activeBlockVersion(live);
	const expectedFingerprint = active?.fingerprint;
	if (!expectedFingerprint) {
		throw new Error(`Block type ${op.blockTypeSlug} missing version fingerprint`);
	}
	const post = await client.POST(
		"/_emdash/api/schema/block-types/{slug}/versions/{version}/activate",
		withSchemaIdempotency(
			{
				params: { path: { slug: op.blockTypeSlug, version: op.version } },
				body: { expectedFingerprint } as never,
			},
			op,
			idempotency,
		) as never,
	);
	if (!isSuccess(post)) {
		throw new Error(`Failed to activate block type ${op.blockTypeSlug} version ${op.version}`);
	}
	const after = unwrapBlockType(post);
	if (after.currentVersion !== op.version) {
		throw new Error(
			`Activate ${op.blockTypeSlug}@${op.version} response omitted or mismatched currentVersion (got ${String(after.currentVersion)})`,
		);
	}
	return { alreadyHeld: false, wrote: true };
};

const deleteField: OpHandler<Extract<MigrationOp, { op: "deleteField" }>> = async (op, ctx) => {
	const path = { slug: op.collectionSlug, fieldSlug: op.fieldSlug };
	const probe = () =>
		ctx.client.GET("/_emdash/api/schema/collections/{slug}/fields/{fieldSlug}", {
			params: { path },
		});
	return deleteIfPresent({
		probe,
		probeFailedMessage: `Failed to probe field ${op.collectionSlug}.${op.fieldSlug} before delete`,
		write: () =>
			ctx.client.DELETE(
				"/_emdash/api/schema/collections/{slug}/fields/{fieldSlug}",
				withSchemaIdempotency({ params: { path } }, op, ctx.idempotency) as never,
			),
		writeFailedMessage: `Failed to delete field ${op.collectionSlug}.${op.fieldSlug}`,
	});
};

const deleteCollection: OpHandler<Extract<MigrationOp, { op: "deleteCollection" }>> = async (
	op,
	ctx,
) => {
	const path = { slug: op.collectionSlug };
	const probe = () =>
		ctx.client.GET("/_emdash/api/schema/collections/{slug}", {
			params: { path },
		});
	return deleteIfPresent({
		probe,
		probeFailedMessage: `Failed to probe collection ${op.collectionSlug} before delete`,
		write: () =>
			ctx.client.DELETE(
				"/_emdash/api/schema/collections/{slug}",
				withSchemaIdempotency({ params: { path } }, op, ctx.idempotency) as never,
			),
		writeFailedMessage: `Failed to delete collection ${op.collectionSlug}`,
	});
};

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
					body: mapMenuItemCreate(item, { parentId, sortOrder }) as never,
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

async function replaceMenuItemsBody(
	ctx: OpApplyContext,
	menuName: string,
	items: NormalizedMenuItem[],
	op: MigrationOp,
): Promise<ApplyOpResult> {
	const { client, idempotency } = ctx;
	const probe = await client.GET("/_emdash/api/menus/{name}", {
		params: { path: { name: menuName } },
	});
	if (isNotFound(probe) || !isSuccess(probe)) {
		throw new Error(`Menu ${menuName} missing for replaceMenuItems`);
	}
	const live = unwrapMenu(unwrapData(probe));
	if (menuItemsEquivalent(live, items)) {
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

const createMenu: OpHandler<Extract<MigrationOp, { op: "createMenu" }>> = async (op, ctx) => {
	const { client, idempotency } = ctx;
	const path = { name: op.menu.name };
	const probe = () => client.GET("/_emdash/api/menus/{name}", { params: { path } });
	const menuResult = await createIfAbsent({
		probe,
		write: () =>
			client.POST(
				"/_emdash/api/menus",
				withSchemaIdempotency({ body: mapMenuCreate(op.menu) as never }, op, idempotency) as never,
			),
		probeExists: async () => {
			const again = await probe();
			return !isNotFound(again) && isSuccess(again);
		},
	});

	// Fresh create: items are empty — POST the tree without a replace probe race.
	if ("wrote" in menuResult && menuResult.wrote) {
		await createMenuItemsTree(client, op.menu.name, op.menu.items, idempotency, op);
		return { alreadyHeld: false, wrote: true };
	}

	// Present: reconcile label (updateIfChanged) then items — never items-only alreadyHeld.
	const labelResult = await updateIfChanged({
		probe,
		missingMessage: `Menu ${op.menu.name} missing for createMenu reconcile`,
		isHeld: (live) => unwrapMenu(live).label === op.menu.label,
		write: () =>
			client.PUT(
				"/_emdash/api/menus/{name}",
				withSchemaIdempotency(
					{ params: { path }, body: mapMenuUpdate({ label: op.menu.label }) as never },
					op,
					idempotency,
				) as never,
			),
		writeFailedMessage: `Failed to update menu ${op.menu.name}`,
	});
	const itemsResult = await replaceMenuItemsBody(ctx, op.menu.name, op.menu.items, op);
	const labelHeld = "alreadyHeld" in labelResult && labelResult.alreadyHeld;
	const itemsHeld = "alreadyHeld" in itemsResult && itemsResult.alreadyHeld;
	if (labelHeld && itemsHeld) {
		return { alreadyHeld: true, wrote: false };
	}
	return { alreadyHeld: false, wrote: true };
};

const updateMenu: OpHandler<Extract<MigrationOp, { op: "updateMenu" }>> = async (op, ctx) => {
	const path = { name: op.menuName };
	const probe = () =>
		ctx.client.GET("/_emdash/api/menus/{name}", {
			params: { path },
		});
	return updateIfChanged({
		probe,
		missingMessage: `Menu ${op.menuName} missing for update`,
		isHeld: (live) => {
			const menu = unwrapMenu(live);
			return menu.label === op.patch.label;
		},
		write: () =>
			ctx.client.PUT(
				"/_emdash/api/menus/{name}",
				withSchemaIdempotency(
					{ params: { path }, body: mapMenuUpdate(op.patch) as never },
					op,
					ctx.idempotency,
				) as never,
			),
		writeFailedMessage: `Failed to update menu ${op.menuName}`,
	});
};

const replaceMenuItems: OpHandler<Extract<MigrationOp, { op: "replaceMenuItems" }>> = async (
	op,
	ctx,
) => replaceMenuItemsBody(ctx, op.menuName, op.items, op);

const deleteMenu: OpHandler<Extract<MigrationOp, { op: "deleteMenu" }>> = async (op, ctx) => {
	const path = { name: op.menuName };
	const probe = () =>
		ctx.client.GET("/_emdash/api/menus/{name}", {
			params: { path },
		});
	return deleteIfPresent({
		probe,
		probeFailedMessage: `Failed to probe menu ${op.menuName} before delete`,
		write: () =>
			ctx.client.DELETE(
				"/_emdash/api/menus/{name}",
				withSchemaIdempotency({ params: { path } }, op, ctx.idempotency) as never,
			),
		writeFailedMessage: `Failed to delete menu ${op.menuName}`,
	});
};

type OpName = MigrationOp["op"];

type HandlerTable = {
	[K in OpName]: OpHandler<Extract<MigrationOp, { op: K }>>;
};

/** Exhaustive op → handler table (internal seam of IdempotentSchemaWriter). */
export const opHandlers: HandlerTable = {
	createRelation,
	createCollection,
	updateCollection,
	createField,
	updateField,
	retypeField,
	reorderCollections,
	reorderFields,
	createBlockType,
	compatibleUpdateBlockType,
	createBlockTypeVersion,
	activateBlockTypeVersion,
	deleteField,
	deleteCollection,
	createMenu,
	updateMenu,
	replaceMenuItems,
	deleteMenu,
	deleteBlockType: async (op) => unsupported(op.op),
	deleteRelation: async (op) => unsupported(op.op),
	updateRelation: async (op) => unsupported(op.op),
};
