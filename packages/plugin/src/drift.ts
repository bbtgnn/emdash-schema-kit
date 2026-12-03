import type { PluginContext } from "emdash/plugin";
import {
	COLLECTIONS_DRIFT_SCOPE,
	type LiveCollection,
	liveSchemaToNormalized,
	type NormalizedCollection,
	type NormalizedSchema,
	projectToScope,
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

/**
 * Collection-level properties `ctx.schema` (CollectionSchemaInfo) does not expose.
 * `liveSchemaToNormalized` fills these with defaults on the live side, so they carry no
 * signal and must be dropped from BOTH sides before comparing. Every other
 * NormalizedCollection key (and every NormalizedField key — FieldSchemaInfo exposes all of
 * them) is observable. Typed so a renamed/removed key fails to compile.
 */
const UNOBSERVABLE_COLLECTION_KEYS = [
	"icon",
	"group",
	"sortOrder",
	"commentsEnabled",
	"editLocking",
	"admin",
] as const satisfies ReadonlyArray<keyof NormalizedCollection>;

type ObservableCollection = Omit<
	NormalizedCollection,
	(typeof UNOBSERVABLE_COLLECTION_KEYS)[number]
>;

function projectCollection(collection: NormalizedCollection): ObservableCollection {
	const projected: Record<string, unknown> = { ...collection };
	for (const key of UNOBSERVABLE_COLLECTION_KEYS) delete projected[key];
	return projected as ObservableCollection;
}

/**
 * Strip collection props ctx.schema omits. Resource-kind scope is owned by
 * `projectToScope(..., COLLECTIONS_DRIFT_SCOPE)` before this runs.
 */
function projectObservable(schema: NormalizedSchema): NormalizedSchema {
	return {
		// Cast: unobservable keys are absent, so both sides serialize identically.
		collections: schema.collections.map(projectCollection) as unknown as NormalizedCollection[],
		blockTypes: schema.blockTypes,
		relations: schema.relations,
		menus: schema.menus ?? [],
	};
}

export async function loadLiveComparable(ctx: PluginContext): Promise<
	RouteResult<{
		/** Full live normalization (defaults filled for unobservable props). */
		normalized: NormalizedSchema;
		/** Observable projection used for comparison. */
		observable: NormalizedSchema;
		/** Checksum of the observable projection. */
		checksum: string;
	}>
> {
	if (!ctx.schema) {
		return fail("SCHEMA_UNAVAILABLE", "schema:read capability required for drift");
	}
	const collections = (await ctx.schema.listCollections()) as SchemaCollection[];
	// Live payload → full normalize → COLLECTIONS_DRIFT_SCOPE (menus/block types out by design).
	const normalized = projectToScope(
		liveSchemaToNormalized({
			collections: collections.map(collectionToLiveRecord) as LiveCollection[],
		}),
		COLLECTIONS_DRIFT_SCOPE,
	);
	const observable = projectObservable(normalized);
	const checksum = await checksumOfSchema(observable);
	return { ok: true, normalized, observable, checksum };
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
		const parsed = asNormalizedSchema(input.snapshot);
		if (!parsed) {
			return fail(
				"VALIDATION_ERROR",
				"snapshot must include a collections array (snapshot or normalized body)",
			);
		}
		const submittedObservable = projectObservable(projectToScope(parsed, COLLECTIONS_DRIFT_SCOPE));
		submittedChecksum = await checksumOfSchema(submittedObservable);
		equal = schemasEqualCanonical(live.observable, submittedObservable);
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
			note: "DriftObservation uses COLLECTIONS_DRIFT_SCOPE (menus/block types/relations out); then strips collection props ctx.schema omits (icon, group, sortOrder, admin, editLocking, commentsEnabled). Checksums are over that projection. CLI REST observation uses REST_LIVE_DRIFT_SCOPE (menus in) — scopes differ by design. Uses core/iso DriftObservation + WebCrypto checksum.",
		},
	};
}
