/**
 * OpBodyMapper — pure MigrationOp / normalized-schema → REST body mapping and
 * live-vs-desired equivalence. No I/O; OpWritePolicy / handlers own probes/writes.
 * EmDashAbsence (`omitNullAbsences`) turns normalized null optionals into absent keys.
 */
import type { MigrationOp, NormalizedMenuItem } from "@bbtgnn/emdash-schema-kit-core";
import { liveSchemaToNormalized } from "@bbtgnn/emdash-schema-kit-core";
import { omitNullAbsences, serializeCanonical } from "@bbtgnn/emdash-schema-kit-core/iso";

type CreateCollectionOp = Extract<MigrationOp, { op: "createCollection" }>;
type CreateFieldOp = Extract<MigrationOp, { op: "createField" }>;
type CreateBlockTypeOp = Extract<MigrationOp, { op: "createBlockType" }>;
type UpdateCollectionOp = Extract<MigrationOp, { op: "updateCollection" }>;
type UpdateFieldOp = Extract<MigrationOp, { op: "updateField" }>;

type NormalizedCollection = CreateCollectionOp["collection"];
type NormalizedField = CreateFieldOp["field"];
type NormalizedBlockType = CreateBlockTypeOp["blockType"];

function supportsHasSeo(supports: string[] | undefined): boolean {
	return (supports ?? []).includes("seo");
}

/**
 * Create-collection POST body (seo → hasSeo; nested fields applied separately).
 * `supports` is always sent explicitly (even `[]`): EmDash defaults an absent value to
 * ["drafts","revisions"] (registry.createCollection `input.supports ?? [...]`), while an
 * empty array is honoured as-is.
 */
export function mapCollectionCreate(collection: NormalizedCollection): Record<string, unknown> {
	const supports = collection.supports.filter((token: string) => token !== "seo");
	return omitNullAbsences({
		slug: collection.slug,
		label: collection.label,
		labelSingular: collection.labelSingular,
		description: collection.description,
		icon: collection.icon,
		admin: collection.admin,
		supports,
		urlPattern: collection.urlPattern,
		routable: collection.routable,
		hasSeo: supportsHasSeo(collection.supports),
		hidden: collection.hidden,
		sortOrder: collection.sortOrder,
		editLocking: collection.editLocking,
		group: collection.group,
	}) as Record<string, unknown>;
}

/**
 * Collection properties EmDash 1.6.0 accepts only on update (CreateCollectionBody lacks
 * them; zod strips unknown keys). Only non-null / non-default values are returned:
 * titleField, dateField, commentsEnabled === true. Empty object ⇒ no follow-up needed.
 */
export function mapCollectionCreateFollowUp(
	collection: NormalizedCollection,
): UpdateCollectionOp["patch"] {
	const patch: UpdateCollectionOp["patch"] = {};
	if (collection.titleField !== null && collection.titleField !== undefined) {
		patch.titleField = collection.titleField;
	}
	if (collection.dateField !== null && collection.dateField !== undefined) {
		patch.dateField = collection.dateField;
	}
	if (collection.commentsEnabled === true) patch.commentsEnabled = true;
	return patch;
}

/**
 * Update-collection PUT body from a patch. Normalized `null` means "clear":
 * - titleField/dateField/urlPattern/sortOrder/group: sent as `null` (server `.nullish()`).
 * - commentsEnabled: `false` (kit null == default off).
 * - icon: `""` (server maps falsy icon → NULL).
 * Other nulls (description, labelSingular, admin, …) have no server clear path and are
 * dropped; see `collectionUpdateExpectation` for the matching live comparison.
 */
export function mapCollectionUpdate(patch: UpdateCollectionOp["patch"]): Record<string, unknown> {
	const body: Record<string, unknown> = {};
	if (patch.label !== undefined) body.label = patch.label;
	if (patch.labelSingular !== undefined) body.labelSingular = patch.labelSingular;
	if (patch.description !== undefined) body.description = patch.description;
	if (patch.icon !== undefined) body.icon = patch.icon;
	if (patch.admin !== undefined) body.admin = patch.admin;
	if (patch.supports !== undefined) {
		body.supports = patch.supports.filter((token: string) => token !== "seo");
		body.hasSeo = supportsHasSeo(patch.supports);
	}
	if (patch.urlPattern !== undefined) body.urlPattern = patch.urlPattern;
	if (patch.routable !== undefined) body.routable = patch.routable;
	if (patch.hidden !== undefined) body.hidden = patch.hidden;
	if (patch.sortOrder !== undefined) body.sortOrder = patch.sortOrder;
	if (patch.group !== undefined) body.group = patch.group;
	if (patch.editLocking !== undefined) body.editLocking = patch.editLocking;
	if (patch.titleField !== undefined) body.titleField = patch.titleField;
	if (patch.dateField !== undefined) body.dateField = patch.dateField;
	if (patch.commentsEnabled !== undefined) body.commentsEnabled = patch.commentsEnabled;
	const out = omitNullAbsences(body) as Record<string, unknown>;
	for (const key of COLLECTION_NULL_CLEARABLE) {
		if (body[key] === null) out[key] = null;
	}
	if (body.commentsEnabled === null) out.commentsEnabled = false;
	if (body.icon === null) out.icon = "";
	return out;
}

/** Collection keys whose UpdateCollectionBody schema is `.nullish()` (null clears). */
const COLLECTION_NULL_CLEARABLE = [
	"urlPattern",
	"sortOrder",
	"group",
	"titleField",
	"dateField",
] as const;

/**
 * Live-comparison shape for an update body: the wire `icon: ""` clear reads back as
 * `null`, so map it before `liveValueMatches` (otherwise a clear is re-PUT every run).
 */
export function collectionUpdateExpectation(
	body: Record<string, unknown>,
): Record<string, unknown> {
	return body.icon === "" ? { ...body, icon: null } : body;
}

/**
 * Preserve opaque JSON verbatim: `defaultValue` (zod `unknown`) and collection-field
 * `options` (record of unknown) may legitimately contain nulls that
 * `omitNullAbsences` would strip. Only a top-level null/undefined is an absence.
 */
function opaqueValue(value: unknown): unknown {
	return value === null ? undefined : value;
}

/** Field create body from a normalized field. */
export function mapField(
	field: NormalizedField | UpdateFieldOp["patch"] | { slug?: string },
): Record<string, unknown> {
	const record = field as Record<string, unknown>;
	const body = omitNullAbsences({
		slug: typeof record.slug === "string" ? record.slug : undefined,
		label: record.label,
		type: record.type,
		required: record.required,
		unique: record.unique,
		validation: record.validation,
		widget: record.widget,
		sortOrder: record.sortOrder,
		searchable: record.searchable,
		indexed: record.indexed,
		translatable: record.translatable,
	}) as Record<string, unknown>;
	const defaultValue = opaqueValue(record.defaultValue);
	if (defaultValue !== undefined) body.defaultValue = defaultValue;
	const options = opaqueValue(record.options);
	if (options !== undefined) body.options = options;
	return body;
}

/**
 * Field update PUT body from a patch. As `mapField`, plus clears the server can express:
 * `validation: null` (UpdateFieldBody.validation is nullable) and `defaultValue: null`
 * (zod `unknown`, stored as JSON null). `widget`/`options` null cannot be cleared —
 * UpdateFieldBody types them non-nullable — so they stay absent.
 */
export function mapFieldUpdate(patch: UpdateFieldOp["patch"]): Record<string, unknown> {
	const body = mapField(patch);
	if (patch.validation === null) body.validation = null;
	if (patch.defaultValue === null) body.defaultValue = null;
	return body;
}

/**
 * Block-version field body. EmDash `additionalProperties: false` — only slug/label/type
 * plus optional required/defaultValue/validation/options (no collection-only flags).
 */
export function mapBlockField(field: NormalizedField): Record<string, unknown> {
	const record = field as Record<string, unknown>;
	const body = omitNullAbsences({
		slug: typeof record.slug === "string" ? record.slug : undefined,
		label: record.label,
		type: record.type,
		required: record.required,
		validation: record.validation,
		options: record.options,
	}) as Record<string, unknown>;
	const defaultValue = opaqueValue(record.defaultValue);
	if (defaultValue !== undefined) body.defaultValue = defaultValue;
	return body;
}

/** Normalized block versions ordered ascending (creation order). */
export function sortedBlockVersions(
	blockType: NormalizedBlockType,
): NormalizedBlockType["versions"] {
	return [...blockType.versions].sort(
		(a: { version: number }, b: { version: number }) => a.version - b.version,
	);
}

/**
 * Create-block-type POST body. EmDash always creates the block as version 1 with the
 * posted fields, so this carries the FIRST (lowest) version's fields; later versions
 * and the active pointer are applied by follow-up createBlockTypeVersion /
 * activateBlockTypeVersion ops.
 */
export function mapBlockCreate(blockType: NormalizedBlockType): Record<string, unknown> {
	const first = sortedBlockVersions(blockType)[0];
	const body = omitNullAbsences({
		slug: blockType.slug,
		label: blockType.label,
		description: blockType.description,
		icon: blockType.icon,
		category: blockType.category,
	}) as Record<string, unknown>;
	body.fields = (first?.fields ?? []).map((f: NormalizedField) => mapBlockField(f));
	return body;
}

/** Compare field shapes for alreadyHeld — ignore kit defaults omitted by live API. */
export function fieldShapeForCompare(field: Record<string, unknown>): Record<string, unknown> {
	return omitNullAbsences({
		slug: field.slug,
		label: field.label,
		type: field.type,
		required: field.required === true ? true : undefined,
		defaultValue: field.defaultValue,
		validation: field.validation,
		options: field.options,
	}) as Record<string, unknown>;
}

/** Deep partial match: every key in `expected` matches `live` (undefined expected = skip). */
export function liveValueMatches(live: unknown, expected: unknown): boolean {
	if (expected === undefined) return true;
	if (expected === null) return live === null || live === undefined;
	if (Array.isArray(expected)) {
		if (!Array.isArray(live)) return false;
		if (expected.length !== live.length) return false;
		return expected.every((item, i) => liveValueMatches(live[i], item));
	}
	if (typeof expected === "object") {
		if (!live || typeof live !== "object") return false;
		const liveRec = live as Record<string, unknown>;
		for (const [key, value] of Object.entries(expected as Record<string, unknown>)) {
			if (!liveValueMatches(liveRec[key], value)) return false;
		}
		return true;
	}
	return live === expected;
}

/** Whether live field lists match expected normalized fields (order-independent by slug). */
export function fieldsEquivalent(
	liveFields: unknown[] | undefined,
	expected: NormalizedField[],
): boolean {
	const desired = expected
		.map((f) => fieldShapeForCompare(mapField(f)))
		.sort((a, b) => String(a.slug).localeCompare(String(b.slug)));
	const live = (liveFields ?? [])
		.filter((f): f is Record<string, unknown> => !!f && typeof f === "object")
		.map((f) => fieldShapeForCompare(f))
		.sort((a, b) => String(a.slug).localeCompare(String(b.slug)));
	return liveValueMatches(live, desired) && live.length === desired.length;
}

export function mapMenuCreate(menu: { name: string; label: string }): Record<string, unknown> {
	return { name: menu.name, label: menu.label };
}

export function mapMenuUpdate(patch: { label: string }): Record<string, unknown> {
	return { label: patch.label };
}

export function mapMenuItemCreate(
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

/** Compare live flat menu items (with parentId) to desired nested tree. */
export function menuItemsEquivalent(
	liveMenu: { name: string; label?: string; items?: unknown[] },
	desired: NormalizedMenuItem[],
): boolean {
	const normalized = liveSchemaToNormalized({
		collections: [],
		menus: [
			{
				name: liveMenu.name,
				label: liveMenu.label ?? liveMenu.name,
				items: Array.isArray(liveMenu.items)
					? (liveMenu.items as import("@bbtgnn/emdash-schema-kit-core").LiveMenuItem[])
					: [],
			},
		],
	});
	return serializeCanonical(normalized.menus?.[0]?.items ?? []) === serializeCanonical(desired);
}
