import type {
	FieldType,
	LiveBlockType,
	LiveCollection,
	LiveField,
	LiveSchemaPayload,
	NormalizedBlockType,
	NormalizedCollection,
	NormalizedCollectionAdmin,
	NormalizedField,
	NormalizedSchema,
	SupportToken,
} from "../dsl/types.js";

function asSupportTokens(supports: unknown): SupportToken[] {
	if (!Array.isArray(supports)) return [];
	return supports.filter(
		(token): token is SupportToken => typeof token === "string",
	) as SupportToken[];
}

/**
 * Map live `hasSeo` ↔ kit `supports` containing `"seo"`.
 * Prefer explicit hasSeo when present; otherwise keep supports as returned.
 */
function mapSupports(live: LiveCollection): SupportToken[] {
	const supports = asSupportTokens(live.supports);
	const hasSeo = live.hasSeo;
	if (typeof hasSeo !== "boolean") return supports;

	const withoutSeo = supports.filter((token) => token !== "seo");
	if (hasSeo) {
		return supports.includes("seo") ? supports : [...withoutSeo, "seo"];
	}
	return withoutSeo;
}

function mapAdmin(live: LiveCollection): NormalizedCollectionAdmin | null {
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

function nullableString(value: unknown): string | null {
	if (value === undefined || value === null) return null;
	return typeof value === "string" ? value : null;
}

function nullableNumber(value: unknown): number | null {
	if (value === undefined || value === null) return null;
	return typeof value === "number" ? value : null;
}

function mapField(live: LiveField, options?: { defaultTranslatable?: boolean }): NormalizedField {
	const sortOrder = typeof live.sortOrder === "number" ? live.sortOrder : 0;
	const defaultTranslatable = options?.defaultTranslatable ?? true;
	return {
		slug: live.slug,
		label: live.label,
		type: live.type as FieldType,
		required: Boolean(live.required),
		unique: Boolean(live.unique),
		searchable: Boolean(live.searchable),
		indexed: Boolean(live.indexed),
		translatable:
			live.translatable === undefined ? defaultTranslatable : Boolean(live.translatable),
		sortOrder,
		defaultValue: live.defaultValue === undefined ? null : live.defaultValue,
		validation:
			live.validation === undefined || live.validation === null
				? null
				: (live.validation as NormalizedField["validation"]),
		options:
			live.options === undefined || live.options === null
				? null
				: (live.options as NormalizedField["options"]),
		widget: nullableString(live.widget),
	};
}

function sortFields(fields: NormalizedField[]): NormalizedField[] {
	return [...fields].sort((a, b) => {
		if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
		return a.slug.localeCompare(b.slug);
	});
}

/**
 * commentsEnabled contract (shared with normalize-schema):
 * Kit uses `null` for absent/default-off; EmDash GET returns `false` for that
 * state. Map live false/null/undefined → null; preserve true. Live extras
 * (`commentsModeration`, …) are dropped.
 */
function mapCommentsEnabled(live: LiveCollection): boolean | null {
	const value = live.commentsEnabled;
	if (value === undefined || value === null || value === false) return null;
	return Boolean(value);
}

function mapCollection(live: LiveCollection): NormalizedCollection {
	const fields = Array.isArray(live.fields) ? live.fields.map((field) => mapField(field)) : [];
	return {
		slug: live.slug,
		label: live.label,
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
		fields: sortFields(fields),
	};
}

function mapBlockType(live: LiveBlockType): NormalizedBlockType {
	const versionsRaw = Array.isArray(live.versions) ? live.versions : [];
	const versions = versionsRaw
		.map((version) => {
			const record = version as Record<string, unknown>;
			const fieldsRaw = Array.isArray(record.fields) ? record.fields : [];
			// Block fields forbid localization — coerce to false even when EmDash echoes true.
			// EmDash omits sortOrder on block fields; use declaration index like normalizeSchema.
			return {
				version: typeof record.version === "number" ? record.version : 0,
				fields: sortFields(
					fieldsRaw.map((field, index) => {
						const liveField = field as LiveField;
						return {
							...mapField(liveField, { defaultTranslatable: false }),
							translatable: false,
							sortOrder:
								typeof liveField.sortOrder === "number" ? liveField.sortOrder : index,
						};
					}),
				),
			};
		})
		.sort((a, b) => a.version - b.version);

	return {
		slug: live.slug,
		label: live.label,
		description: nullableString(live.description),
		icon: nullableString(live.icon),
		category: nullableString(live.category),
		currentVersion:
			typeof live.currentVersion === "number" ? live.currentVersion : (versions[0]?.version ?? 1),
		versions,
	};
}

/**
 * REST / plugin schema payload → NormalizedSchema for compare / drift.
 * Strips runtime-only fields (`id`, `createdAt`, `hasSeo`, fingerprints, …).
 * Does not invent relations (no public GET — plan §7.5).
 */
export function liveSchemaToNormalized(live: LiveSchemaPayload): NormalizedSchema {
	const collections = [...(live.collections ?? [])]
		.map(mapCollection)
		.sort((a, b) => a.slug.localeCompare(b.slug));

	const blockTypes = [...(live.blockTypes ?? [])]
		.map(mapBlockType)
		.sort((a, b) => a.slug.localeCompare(b.slug));

	return {
		collections,
		blockTypes,
		relations: [],
	};
}
