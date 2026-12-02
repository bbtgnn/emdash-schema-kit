/**
 * OpBodyMapper — pure MigrationOp / normalized-schema → REST body mapping and
 * live-vs-desired equivalence. No I/O; OpWritePolicy / handlers own probes/writes.
 */
import type { MigrationOp } from "@bbtgnn/emdash-schema-kit-core";

type CreateCollectionOp = Extract<MigrationOp, { op: "createCollection" }>;
type CreateFieldOp = Extract<MigrationOp, { op: "createField" }>;
type CreateBlockTypeOp = Extract<MigrationOp, { op: "createBlockType" }>;
type UpdateCollectionOp = Extract<MigrationOp, { op: "updateCollection" }>;
type UpdateFieldOp = Extract<MigrationOp, { op: "updateField" }>;

type NormalizedCollection = CreateCollectionOp["collection"];
type NormalizedField = CreateFieldOp["field"];
type NormalizedBlockType = CreateBlockTypeOp["blockType"];

function omitNulls(value: unknown): unknown {
	if (Array.isArray(value)) return value.map(omitNulls);
	if (value !== null && typeof value === "object") {
		const out: Record<string, unknown> = {};
		for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
			if (child === null) continue;
			out[key] = omitNulls(child);
		}
		return out;
	}
	return value;
}

function supportsHasSeo(supports: string[] | undefined): boolean {
	return (supports ?? []).includes("seo");
}

/** Create-collection POST body (seo → hasSeo; nested fields applied separately). */
export function mapCollectionCreate(collection: NormalizedCollection): Record<string, unknown> {
	const supports = collection.supports.filter((token: string) => token !== "seo");
	return omitNulls({
		slug: collection.slug,
		label: collection.label,
		labelSingular: collection.labelSingular,
		description: collection.description,
		icon: collection.icon,
		admin: collection.admin,
		supports: supports.length > 0 ? supports : undefined,
		urlPattern: collection.urlPattern,
		routable: collection.routable,
		hasSeo: supportsHasSeo(collection.supports),
		hidden: collection.hidden,
		sortOrder: collection.sortOrder,
		editLocking: collection.editLocking,
		group: collection.group,
	}) as Record<string, unknown>;
}

/** Update-collection PUT body from a patch. */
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
	return omitNulls(body) as Record<string, unknown>;
}

/** Field create/update body from a normalized field or patch. */
export function mapField(
	field: NormalizedField | UpdateFieldOp["patch"] | { slug?: string },
): Record<string, unknown> {
	const record = field as Record<string, unknown>;
	return omitNulls({
		slug: typeof record.slug === "string" ? record.slug : undefined,
		label: record.label,
		type: record.type,
		required: record.required,
		unique: record.unique,
		defaultValue: record.defaultValue,
		validation: record.validation,
		widget: record.widget,
		options: record.options,
		sortOrder: record.sortOrder,
		searchable: record.searchable,
		indexed: record.indexed,
		translatable: record.translatable,
	}) as Record<string, unknown>;
}

/** Create-block-type POST body (active version fields only). */
export function mapBlockCreate(blockType: NormalizedBlockType): Record<string, unknown> {
	const version =
		blockType.versions.find((v: { version: number }) => v.version === blockType.currentVersion) ??
		blockType.versions[0];
	return omitNulls({
		slug: blockType.slug,
		label: blockType.label,
		description: blockType.description,
		icon: blockType.icon,
		category: blockType.category,
		fields: (version?.fields ?? []).map((f: NormalizedField) => mapField(f)),
	}) as Record<string, unknown>;
}

/** Drop nulls from an already-built partial (e.g. block meta patch). */
export function mapOmitNulls(value: Record<string, unknown>): Record<string, unknown> {
	return omitNulls(value) as Record<string, unknown>;
}

/** Compare field shapes for alreadyHeld — ignore kit defaults omitted by live API. */
export function fieldShapeForCompare(field: Record<string, unknown>): Record<string, unknown> {
	return omitNulls({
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
