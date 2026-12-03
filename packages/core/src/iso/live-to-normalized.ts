import type {
	FieldType,
	LiveBlockType,
	LiveCollection,
	LiveField,
	LiveMenu,
	LiveMenuItem,
	LiveSchemaPayload,
	MenuItemType,
	NormalizedBlockType,
	NormalizedCollection,
	NormalizedCollectionAdmin,
	NormalizedField,
	NormalizedMenu,
	NormalizedMenuItem,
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

/** Mirrors EmDash `createFieldRelation`: `${collection}_${field}` capped at 63 chars. */
const RELATION_SLUG_MAX = 63;
const RELATION_SLUG_MAX_ATTEMPTS = 5;

function autoRelationSlugs(collectionSlug: string, fieldSlug: string): Set<string> {
	const base = `${collectionSlug}_${fieldSlug}`.slice(0, RELATION_SLUG_MAX);
	const slugs = new Set<string>([base]);
	for (let attempt = 1; attempt < RELATION_SLUG_MAX_ATTEMPTS; attempt++) {
		const suffix = `_${attempt + 1}`;
		slugs.add(`${base.slice(0, RELATION_SLUG_MAX - suffix.length)}${suffix}`);
	}
	return slugs;
}

/**
 * EmDash 1.6 `POST .../fields` for a reference field with `targetCollection`
 * creates a relation behind the scenes and stores `relation` (auto-named
 * `${collection}_${field}`, `_2`..`_5` on collision), `relationSide: "parent"`
 * next to the author's `targetCollection`. A field bound to a user relation
 * gets `relation` + resolved `relationSide` + a derived `targetCollection`
 * (the other end). Map both back to the shape the definition normalizes to:
 *
 * - (a) auto-generated relation → `{ targetCollection, multiple }`
 * - (b) named relation → `{ relation, relationSide }` (derived target dropped)
 */
function mapReferenceValidation(
	collectionSlug: string,
	fieldSlug: string,
	validation: Record<string, unknown>,
): Record<string, unknown> {
	const { relation, relationSide, targetCollection, ...rest } = validation;
	const hasRelation = typeof relation === "string" && relation.length > 0;
	const hasTarget = typeof targetCollection === "string";

	if (!hasRelation) {
		return validation;
	}

	const autoNamed =
		hasTarget &&
		(relationSide === undefined || relationSide === "parent") &&
		autoRelationSlugs(collectionSlug, fieldSlug).has(relation);
	if (autoNamed) {
		return {
			...rest,
			targetCollection,
			multiple: rest.multiple === undefined ? false : rest.multiple,
		};
	}

	const bound: Record<string, unknown> = { ...rest, relation };
	if (relationSide !== undefined) bound.relationSide = relationSide;
	return bound;
}

function mapField(
	live: LiveField,
	options?: { defaultTranslatable?: boolean; collectionSlug?: string },
): NormalizedField {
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
		validation: mapValidation(live, options?.collectionSlug),
		options:
			live.options === undefined || live.options === null
				? null
				: (live.options as NormalizedField["options"]),
		widget: nullableString(live.widget),
	};
}

function mapValidation(live: LiveField, collectionSlug?: string): NormalizedField["validation"] {
	if (live.validation === undefined || live.validation === null) return null;
	if (
		live.type === "reference" &&
		collectionSlug !== undefined &&
		typeof live.validation === "object"
	) {
		return mapReferenceValidation(
			collectionSlug,
			live.slug,
			live.validation as Record<string, unknown>,
		);
	}
	return live.validation as NormalizedField["validation"];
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
	const fields = Array.isArray(live.fields)
		? live.fields.map((field) => mapField(field, { collectionSlug: live.slug }))
		: [];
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
							sortOrder: typeof liveField.sortOrder === "number" ? liveField.sortOrder : index,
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

const MENU_ITEM_TYPES = new Set<MenuItemType>(["custom", "page", "post", "taxonomy", "collection"]);

function mapMenuItemType(type: string): MenuItemType {
	return MENU_ITEM_TYPES.has(type as MenuItemType) ? (type as MenuItemType) : "custom";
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

function nestMenuItems(items: LiveMenuItem[]): NormalizedMenuItem[] {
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

function pickMenuRows(menus: LiveMenu[], defaultLocale?: string): LiveMenu[] {
	const byName = new Map<string, LiveMenu[]>();
	for (const menu of menus) {
		const list = byName.get(menu.name) ?? [];
		list.push(menu);
		byName.set(menu.name, list);
	}
	const picked: LiveMenu[] = [];
	for (const [, rows] of byName) {
		const first = rows[0];
		if (first === undefined) continue;
		if (rows.length === 1) {
			picked.push(first);
			continue;
		}
		const preferred =
			(defaultLocale ? rows.find((row) => row.locale === defaultLocale) : undefined) ?? first;
		picked.push(preferred);
	}
	return picked;
}

function mapMenu(live: LiveMenu): NormalizedMenu {
	return {
		name: live.name,
		label: live.label,
		items: nestMenuItems(Array.isArray(live.items) ? live.items : []),
	};
}

/**
 * REST / plugin schema payload → NormalizedSchema for compare / drift.
 * Strips runtime-only fields (`id`, `createdAt`, `hasSeo`, fingerprints, …).
 * Does not invent relations (no public GET — plan §7.5).
 * Menus: flat live items (`parentId` + `sortOrder`) → nested `children` trees.
 */
export function liveSchemaToNormalized(live: LiveSchemaPayload): NormalizedSchema {
	const collections = [...(live.collections ?? [])]
		.map(mapCollection)
		.sort((a, b) => a.slug.localeCompare(b.slug));

	const blockTypes = [...(live.blockTypes ?? [])]
		.map(mapBlockType)
		.sort((a, b) => a.slug.localeCompare(b.slug));

	const menus = pickMenuRows(live.menus ?? [], live.defaultLocale)
		.map(mapMenu)
		.sort((a, b) => a.name.localeCompare(b.name));

	return {
		collections,
		blockTypes,
		relations: [],
		menus,
	};
}
