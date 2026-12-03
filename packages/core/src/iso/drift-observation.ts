import type { NormalizedSchema } from "../dsl/types.js";

export type DriftScope = {
	readonly collections: boolean;
	readonly blockTypes: boolean;
	readonly relations: boolean;
	readonly menus: boolean;
};

/** Plugin drift: ctx.schema exposes collections only. */
export const COLLECTIONS_DRIFT_SCOPE: DriftScope = {
	collections: true,
	blockTypes: false,
	relations: false,
	menus: false,
};

/**
 * CLI REST live fetch: collections + block types + menus.
 * Relations stay out — no public relation GET (D-04).
 */
export const REST_LIVE_DRIFT_SCOPE: DriftScope = {
	collections: true,
	blockTypes: true,
	relations: false,
	menus: true,
};

export type DriftObservation = {
	readonly scope: DriftScope;
	readonly normalized: NormalizedSchema;
};

/** Zero out-of-scope resource facets; keep in-scope facets unchanged. */
export function projectToScope(schema: NormalizedSchema, scope: DriftScope): NormalizedSchema {
	return {
		collections: scope.collections ? schema.collections : [],
		blockTypes: scope.blockTypes ? schema.blockTypes : [],
		relations: scope.relations ? schema.relations : [],
		menus: scope.menus ? (schema.menus ?? []) : [],
	};
}
