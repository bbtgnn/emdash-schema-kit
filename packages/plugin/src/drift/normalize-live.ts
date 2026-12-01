/**
 * Thin collections-scoped live → comparable body adapter.
 * Duplicates the M1 `liveSchemaToNormalized` collection mapping so the
 * sandboxed bundle does not import `@bbtgnn/emdash-schema-kit-core` (Node crypto /
 * external package resolution break plugin-test / workerd).
 */

import { checksumOfCanonicalJson, serializeCanonical } from "./canonical.js";

export type ComparableField = {
	slug: string;
	label: string;
	type: string;
	required: boolean;
	unique: boolean;
	searchable: boolean;
	indexed: boolean;
	translatable: boolean;
	sortOrder: number;
	defaultValue: unknown;
	validation: unknown;
	options: unknown;
	widget: string | null;
};

export type ComparableCollection = {
	slug: string;
	label: string;
	labelSingular: string | null;
	description: string | null;
	icon: string | null;
	supports: string[];
	routable: boolean;
	urlPattern: string | null;
	hidden: boolean;
	group: string | null;
	sortOrder: number | null;
	titleField: string | null;
	dateField: string | null;
	commentsEnabled: boolean | null;
	editLocking: boolean;
	admin: { listColumns: string[]; quickCreate: boolean } | null;
	fields: ComparableField[];
};

export type ComparableSchema = {
	collections: ComparableCollection[];
	blockTypes: unknown[];
	relations: unknown[];
};

function nullableString(value: unknown): string | null {
	if (value === undefined || value === null) return null;
	return typeof value === "string" ? value : null;
}

function nullableNumber(value: unknown): number | null {
	if (value === undefined || value === null) return null;
	return typeof value === "number" ? value : null;
}

function mapSupports(live: Record<string, unknown>): string[] {
	const supports = Array.isArray(live.supports)
		? live.supports.filter((t): t is string => typeof t === "string")
		: [];
	const hasSeo = live.hasSeo;
	if (typeof hasSeo !== "boolean") return supports;
	const withoutSeo = supports.filter((token) => token !== "seo");
	if (hasSeo) {
		return supports.includes("seo") ? supports : [...withoutSeo, "seo"];
	}
	return withoutSeo;
}

function mapAdmin(live: Record<string, unknown>): ComparableCollection["admin"] {
	const admin = live.admin;
	if (admin === undefined || admin === null) return null;
	if (typeof admin !== "object") return null;
	const record = admin as Record<string, unknown>;
	return {
		listColumns: Array.isArray(record.listColumns)
			? record.listColumns.filter((c): c is string => typeof c === "string")
			: [],
		quickCreate: typeof record.quickCreate === "boolean" ? record.quickCreate : true,
	};
}

function mapField(live: Record<string, unknown>): ComparableField {
	const sortOrder = typeof live.sortOrder === "number" ? live.sortOrder : 0;
	return {
		slug: String(live.slug),
		label: String(live.label),
		type: String(live.type),
		required: Boolean(live.required),
		unique: Boolean(live.unique),
		searchable: Boolean(live.searchable),
		indexed: Boolean(live.indexed),
		translatable: live.translatable === undefined ? true : Boolean(live.translatable),
		sortOrder,
		defaultValue: live.defaultValue === undefined ? null : live.defaultValue,
		validation: live.validation === undefined || live.validation === null ? null : live.validation,
		options: live.options === undefined || live.options === null ? null : live.options,
		widget: nullableString(live.widget),
	};
}

function mapCommentsEnabled(live: Record<string, unknown>): boolean | null {
	const value = live.commentsEnabled;
	if (value === undefined || value === null || value === false) return null;
	return Boolean(value);
}

function mapCollection(live: Record<string, unknown>): ComparableCollection {
	const fields = Array.isArray(live.fields)
		? live.fields.map((f) => mapField(f as Record<string, unknown>))
		: [];
	fields.sort((a, b) => {
		if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
		return a.slug.localeCompare(b.slug);
	});
	return {
		slug: String(live.slug),
		label: String(live.label),
		labelSingular: nullableString(live.labelSingular),
		description: nullableString(live.description),
		icon: nullableString(live.icon),
		supports: mapSupports(live),
		routable: live.routable === undefined ? true : Boolean(live.routable),
		urlPattern: nullableString(live.urlPattern),
		hidden: Boolean(live.hidden),
		group: nullableString(live.group),
		sortOrder: nullableNumber(live.sortOrder),
		titleField: nullableString(live.titleField),
		dateField: nullableString(live.dateField),
		commentsEnabled: mapCommentsEnabled(live),
		editLocking: live.editLocking === undefined ? true : Boolean(live.editLocking),
		admin: mapAdmin(live),
		fields,
	};
}

/** Align with core `buildSnapshot` body fields (`formatVersion`, not `version`). */
function snapshotBody(schema: ComparableSchema) {
	return {
		format: "emdash-schema-kit.snapshot",
		formatVersion: 1,
		collections: schema.collections,
		blockTypes: schema.blockTypes,
		relations: schema.relations,
	};
}

export function liveCollectionsToComparable(
	collections: Array<Record<string, unknown>>,
): ComparableSchema {
	const mapped = collections.map(mapCollection).sort((a, b) => a.slug.localeCompare(b.slug));
	return {
		collections: mapped,
		blockTypes: [],
		relations: [],
	};
}

export function schemasEqual(a: ComparableSchema, b: ComparableSchema): boolean {
	return serializeCanonical(snapshotBody(a)) === serializeCanonical(snapshotBody(b));
}

export async function checksumOfSchema(schema: ComparableSchema): Promise<string> {
	return checksumOfCanonicalJson(serializeCanonical(snapshotBody(schema)));
}

export function asComparableSchema(input: unknown): ComparableSchema | null {
	if (!input || typeof input !== "object") return null;
	const record = input as Record<string, unknown>;
	if (!Array.isArray(record.collections)) return null;
	return {
		collections: record.collections as ComparableCollection[],
		blockTypes: Array.isArray(record.blockTypes) ? record.blockTypes : [],
		relations: Array.isArray(record.relations) ? record.relations : [],
	};
}
