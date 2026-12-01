import type {
	NormalizedBlockType,
	NormalizedCollection,
	NormalizedField,
	NormalizedRelation,
	SeedExtras,
	SeedJson,
	SnapshotDocument,
} from "../dsl/types.js";
import { mergeExtras } from "./merge-extras.js";

/**
 * Null-omission rule (seed vs snapshot):
 * Snapshot writes optional absences as `null` for checksum stability.
 * EmDash seed expects those keys to be **absent**, not JSON `null`.
 * `emitSeed` therefore deep-omits `null` values. Empty `blockTypes` /
 * `relations` arrays are also omitted (optional seed roots).
 */

function omitNulls(value: unknown): unknown {
	if (Array.isArray(value)) {
		return value.map(omitNulls);
	}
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

function emitField(field: NormalizedField): Record<string, unknown> {
	return omitNulls({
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
	return omitNulls({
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
	return omitNulls({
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
	return omitNulls({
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

	return mergeExtras(seed, extras);
}
