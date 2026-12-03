import type {
	NormalizedBlockType,
	NormalizedCollection,
	NormalizedField,
	NormalizedMenu,
	NormalizedMenuItem,
	NormalizedRelation,
	SeedExtras,
	SeedJson,
	SnapshotDocument,
} from "../dsl/types.js";
import { omitNullAbsences } from "../iso/emdash-absence.js";
import { mergeExtras } from "./merge-extras.js";

/**
 * Snapshot → seed mapping. EmDashAbsence (`omitNullAbsences`) turns snapshot
 * null optionals into absent keys. Empty `blockTypes` / `relations` / `menus`
 * arrays are also omitted here (optional seed roots — not part of EmDashAbsence).
 */

function emitField(field: NormalizedField): Record<string, unknown> {
	return omitNullAbsences({
		slug: field.slug,
		label: field.label,
		type: field.type,
		required: field.required,
		unique: field.unique,
		searchable: field.searchable,
		indexed: field.indexed,
		translatable: field.translatable,
		sortOrder: field.sortOrder,
		defaultValue: field.defaultValue,
		validation: field.validation,
		options: field.options,
		widget: field.widget,
	}) as Record<string, unknown>;
}

function emitCollection(collection: NormalizedCollection): Record<string, unknown> {
	return omitNullAbsences({
		slug: collection.slug,
		label: collection.label,
		labelSingular: collection.labelSingular,
		description: collection.description,
		icon: collection.icon,
		supports: collection.supports,
		routable: collection.routable,
		urlPattern: collection.urlPattern,
		hidden: collection.hidden,
		group: collection.group,
		sortOrder: collection.sortOrder,
		titleField: collection.titleField,
		dateField: collection.dateField,
		commentsEnabled: collection.commentsEnabled,
		editLocking: collection.editLocking,
		admin: collection.admin,
		fields: collection.fields.map(emitField),
	}) as Record<string, unknown>;
}

function emitBlockType(blockType: NormalizedBlockType): Record<string, unknown> {
	return omitNullAbsences({
		slug: blockType.slug,
		label: blockType.label,
		description: blockType.description,
		icon: blockType.icon,
		category: blockType.category,
		currentVersion: blockType.currentVersion,
		versions: blockType.versions.map((version) => ({
			version: version.version,
			fields: version.fields.map(emitField),
		})),
	}) as Record<string, unknown>;
}

function emitRelation(relation: NormalizedRelation): Record<string, unknown> {
	return omitNullAbsences({
		slug: relation.slug,
		parentCollection: relation.parentCollection,
		childCollection: relation.childCollection,
		parentLabel: relation.parentLabel,
		parentLabelSingular: relation.parentLabelSingular,
		childLabel: relation.childLabel,
		childLabelSingular: relation.childLabelSingular,
		maxChildrenPerParent: relation.maxChildrenPerParent,
		maxParentsPerChild: relation.maxParentsPerChild,
	}) as Record<string, unknown>;
}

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

/**
 * Map a kit snapshot → EmDash seed v1 structure, then merge optional extras.
 */
export function emitSeed(snapshot: SnapshotDocument, extras?: SeedExtras): SeedJson {
	const seed: SeedJson = {
		$schema: "https://emdashcms.com/seed.schema.json",
		version: "1",
		collections: snapshot.collections.map(emitCollection),
	};

	if (snapshot.blockTypes.length > 0) {
		seed.blockTypes = snapshot.blockTypes.map(emitBlockType);
	}
	if (snapshot.relations.length > 0) {
		seed.relations = snapshot.relations.map(emitRelation);
	}
	const menus = snapshot.menus ?? [];
	if (menus.length > 0) {
		seed.menus = menus.map(emitMenu);
	}

	return mergeExtras(seed, extras);
}
