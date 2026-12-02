import type { PluginContext } from "emdash/plugin";
import {
	type LiveCollection,
	liveSchemaToNormalized,
	type NormalizedSchema,
	schemasEqualCanonical,
} from "../../core/src/iso/index.js";
import { asNormalizedSchema, checksumOfSchema } from "./drift/normalize-live.js";
import { fail } from "./errors.js";
import type { RouteResult } from "./types.js";

type SchemaCollection = {
	slug: string;
	label: string;
	labelSingular: string | null;
	description: string | null;
	supports: string[];
	hasSeo: boolean;
	titleField: string | null;
	dateField: string | null;
	urlPattern: string | null;
	routable: boolean;
	hidden: boolean;
	fields: Array<{
		slug: string;
		label: string;
		type: string;
		required: boolean;
		unique: boolean;
		default?: unknown;
		validation?: unknown;
		widget?: string;
		options?: unknown;
		searchable: boolean;
		indexed: boolean;
		translatable: boolean;
		sortOrder: number;
	}>;
};

function collectionToLiveRecord(col: SchemaCollection): Record<string, unknown> {
	return {
		slug: col.slug,
		label: col.label,
		labelSingular: col.labelSingular,
		description: col.description,
		supports: col.supports,
		hasSeo: col.hasSeo,
		titleField: col.titleField,
		dateField: col.dateField,
		urlPattern: col.urlPattern,
		routable: col.routable,
		hidden: col.hidden,
		fields: col.fields.map((field) => ({
			slug: field.slug,
			label: field.label,
			type: field.type,
			required: field.required,
			unique: field.unique,
			searchable: field.searchable,
			indexed: field.indexed,
			translatable: field.translatable,
			sortOrder: field.sortOrder,
			defaultValue: field.default ?? null,
			validation: field.validation ?? null,
			options: field.options ?? null,
			widget: field.widget ?? null,
		})),
	};
}

export async function loadLiveComparable(
	ctx: PluginContext,
): Promise<RouteResult<{ normalized: NormalizedSchema; checksum: string }>> {
	if (!ctx.schema) {
		return fail("SCHEMA_UNAVAILABLE", "schema:read capability required for drift");
	}
	const collections = (await ctx.schema.listCollections()) as SchemaCollection[];
	// Collections-scoped live → normalized (block types empty — ctx.schema limit).
	const normalized = liveSchemaToNormalized({
		collections: collections.map(collectionToLiveRecord) as LiveCollection[],
	});
	const checksum = await checksumOfSchema(normalized);
	return { ok: true, normalized, checksum };
}

export async function reportDrift(
	ctx: PluginContext,
	input: { snapshot?: unknown; checksum?: string },
): Promise<
	RouteResult<{
		equal: boolean;
		liveChecksum: string;
		submittedChecksum: string | null;
		liveNormalized: NormalizedSchema;
		scope: "collections";
		details: { liveCollectionSlugs: string[]; note: string };
	}>
> {
	if (input.snapshot === undefined && input.checksum === undefined) {
		return fail("DRIFT_INPUT_REQUIRED", "Provide snapshot and/or checksum");
	}

	const live = await loadLiveComparable(ctx);
	if (!live.ok) return live;

	let submittedChecksum: string | null = null;
	let equal = false;

	if (input.snapshot !== undefined) {
		const normalized = asNormalizedSchema(input.snapshot);
		if (!normalized) {
			return fail(
				"VALIDATION_ERROR",
				"snapshot must include a collections array (snapshot or normalized body)",
			);
		}
		submittedChecksum = await checksumOfSchema(normalized);
		equal = schemasEqualCanonical(live.normalized, normalized);
	} else if (typeof input.checksum === "string") {
		submittedChecksum = input.checksum;
		equal = live.checksum === input.checksum;
	}

	return {
		ok: true,
		equal,
		liveChecksum: live.checksum,
		submittedChecksum,
		liveNormalized: live.normalized,
		scope: "collections",
		details: {
			liveCollectionSlugs: live.normalized.collections.map((c) => c.slug),
			note: "M3 drift compares collections only; block types are not exposed on ctx.schema. Uses core/iso slice + WebCrypto checksum.",
		},
	};
}
