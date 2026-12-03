import type {
	BlockTypeDefinition,
	CollectionDefinition,
	FieldDefinition,
	MenuDefinition,
	MenuItemDefinition,
	NormalizedBlockType,
	NormalizedCollection,
	NormalizedField,
	NormalizedMenu,
	NormalizedMenuItem,
	NormalizedRelation,
	NormalizedSchema,
	RelationDefinition,
	SchemaDefinitions,
	SupportToken,
} from "../dsl/types.js";

/**
 * Optional object props are written as `null` when absent so omission vs
 * default cannot drift in the snapshot (plan §3.2 / §5).
 */
function normalizeValidation(
	field: FieldDefinition,
	collectionSlug: string,
	relations: Map<string, RelationDefinition>,
): NormalizedField["validation"] {
	if (field.validation === undefined) return null;
	if (field.type === "reference") {
		const validation = { ...field.validation };
		// EmDash always resolves and returns `relationSide` for a relation-bound
		// field (the end matching this collection; `parent` for self-relations),
		// so fill the same default here to keep live ≡ snapshot.
		const relation =
			typeof validation.relation === "string" ? relations.get(validation.relation) : undefined;
		if (relation !== undefined && validation.relationSide === undefined) {
			validation.relationSide =
				relation.parentCollection === collectionSlug
					? "parent"
					: relation.childCollection === collectionSlug
						? "child"
						: undefined;
			if (validation.relationSide === undefined) delete validation.relationSide;
		}
		if (typeof validation.targetCollection === "string" && validation.multiple === undefined) {
			validation.multiple = false;
		}
		return validation;
	}
	if (field.type === "blocks") {
		// Match EmDash GET defaults so live ≡ snapshot after create (retiredTypes
		// is server-managed; authors should not set it, but live always returns it).
		const validation = { ...field.validation };
		if (validation.retiredTypes === undefined) validation.retiredTypes = [];
		if (validation.minItems === undefined) validation.minItems = 0;
		return validation;
	}
	return field.validation;
}

type ReferenceContext = { collectionSlug: string; relations: Map<string, RelationDefinition> };
const NO_REFERENCE_CONTEXT: ReferenceContext = { collectionSlug: "", relations: new Map() };

function normalizeField(
	field: FieldDefinition,
	sortOrder: number,
	context: ReferenceContext = NO_REFERENCE_CONTEXT,
): NormalizedField {
	return {
		slug: field.slug,
		label: field.label,
		type: field.type,
		required: field.required ?? false,
		unique: field.unique ?? false,
		searchable: field.searchable ?? false,
		indexed: field.indexed ?? false,
		translatable: field.translatable ?? true,
		sortOrder,
		defaultValue: field.defaultValue === undefined ? null : field.defaultValue,
		validation: normalizeValidation(field, context.collectionSlug, context.relations),
		options: field.options === undefined ? null : field.options,
		widget: field.widget === undefined ? null : field.widget,
	};
}

function normalizeFields(fields: FieldDefinition[], context: ReferenceContext): NormalizedField[] {
	return fields.map((field, index) => normalizeField(field, index, context));
}

function normalizeCollection(
	collection: CollectionDefinition,
	relations: Map<string, RelationDefinition>,
): NormalizedCollection {
	const supports = (collection.supports ?? []) as SupportToken[];
	let admin: NormalizedCollection["admin"] = null;
	if (collection.admin !== undefined) {
		admin = {
			listColumns: collection.admin.listColumns ?? [],
			quickCreate: collection.admin.quickCreate ?? true,
		};
	}

	return {
		slug: collection.slug,
		label: collection.label,
		labelSingular: collection.labelSingular === undefined ? null : collection.labelSingular,
		description: collection.description === undefined ? null : collection.description,
		icon: collection.icon === undefined ? null : collection.icon,
		supports,
		routable: collection.routable ?? true,
		urlPattern: collection.urlPattern === undefined ? null : collection.urlPattern,
		hidden: collection.hidden ?? false,
		group: collection.group === undefined ? null : collection.group,
		sortOrder: collection.sortOrder === undefined ? null : collection.sortOrder,
		titleField: collection.titleField === undefined ? null : collection.titleField,
		dateField: collection.dateField === undefined ? null : collection.dateField,
		// Contract: EmDash default/off is `false` and GET always returns false when
		// comments are off. Kit snapshot uses `null` for absent/default-off so
		// author omission and explicit `false` are equivalent; only `true` is
		// distinct. liveSchemaToNormalized maps live false → null to match.
		commentsEnabled:
			collection.commentsEnabled === undefined || collection.commentsEnabled === false
				? null
				: true,
		editLocking: collection.editLocking ?? true,
		admin,
		fields: normalizeFields(collection.fields, { collectionSlug: collection.slug, relations }),
	};
}

/**
 * Block version fields: EmDash forbids per-subfield localization, so omitted
 * `translatable` defaults to `false` (collection fields still default `true`).
 */
function normalizeBlockVersionField(field: FieldDefinition, sortOrder: number): NormalizedField {
	return {
		...normalizeField(field, sortOrder),
		translatable: field.translatable ?? false,
	};
}

function normalizeBlockType(blockType: BlockTypeDefinition): NormalizedBlockType {
	return {
		slug: blockType.slug,
		label: blockType.label,
		description: blockType.description === undefined ? null : blockType.description,
		icon: blockType.icon === undefined ? null : blockType.icon,
		category: blockType.category === undefined ? null : blockType.category,
		currentVersion: blockType.currentVersion,
		versions: blockType.versions.map((version) => ({
			version: version.version,
			fields: version.fields.map((field, index) => normalizeBlockVersionField(field, index)),
		})),
	};
}

function normalizeRelation(relation: RelationDefinition): NormalizedRelation {
	return {
		slug: relation.slug,
		parentCollection: relation.parentCollection,
		childCollection: relation.childCollection,
		parentLabel: relation.parentLabel,
		parentLabelSingular:
			relation.parentLabelSingular === undefined ? null : relation.parentLabelSingular,
		childLabel: relation.childLabel,
		childLabelSingular:
			relation.childLabelSingular === undefined ? null : relation.childLabelSingular,
		maxChildrenPerParent:
			relation.maxChildrenPerParent === undefined ? null : relation.maxChildrenPerParent,
		maxParentsPerChild:
			relation.maxParentsPerChild === undefined ? null : relation.maxParentsPerChild,
	};
}

function normalizeMenuItem(item: MenuItemDefinition): NormalizedMenuItem {
	return {
		type: item.type,
		label: item.label,
		url: item.url === undefined ? null : item.url,
		ref: item.ref === undefined ? null : item.ref,
		collection: item.collection === undefined ? null : item.collection,
		target: item.target === undefined ? null : item.target,
		titleAttr: item.titleAttr === undefined ? null : item.titleAttr,
		cssClasses: item.cssClasses === undefined ? null : item.cssClasses,
		children: (item.children ?? []).map(normalizeMenuItem),
	};
}

function normalizeMenu(menu: MenuDefinition): NormalizedMenu {
	return {
		name: menu.name,
		label: menu.label,
		items: (menu.items ?? []).map(normalizeMenuItem),
	};
}

/**
 * Resolve EmDash defaults and assign stable field `sortOrder` from
 * declaration order. Does not reorder collections/blockTypes/relations/menus —
 * snapshot build sorts those by slug/name.
 */
export function normalizeSchema(defs: SchemaDefinitions): NormalizedSchema {
	const relations = new Map((defs.relations ?? []).map((r) => [r.slug, r]));
	return {
		collections: defs.collections.map((c) => normalizeCollection(c, relations)),
		blockTypes: (defs.blockTypes ?? []).map(normalizeBlockType),
		relations: (defs.relations ?? []).map(normalizeRelation),
		menus: (defs.menus ?? []).map(normalizeMenu),
	};
}
