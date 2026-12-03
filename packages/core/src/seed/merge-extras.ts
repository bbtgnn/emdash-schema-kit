import type { SeedExtras, SeedJson } from "../dsl/types.js";

const EXTRAS_KEYS = [
	"taxonomies",
	"redirects",
	"widgetAreas",
	"sections",
	"bylines",
	"meta",
	"settings",
	"content",
	"defaultLocale",
] as const satisfies ReadonlyArray<keyof SeedExtras>;

/**
 * Merge D-05/D-06 remainder passthrough extras into a structure seed.
 * Never copies extras into a snapshot — seed-only.
 * Menus belong in defineMenu (D-09); extras.menus is rejected.
 */
export function mergeExtras(seed: SeedJson, extras?: SeedExtras): SeedJson {
	if (!extras) return seed;
	if (extras.menus !== undefined) {
		throw new Error(
			"extras.menus is not supported — move menus into defineMenu / defineSchema({ menus }) (D-09)",
		);
	}
	const out: SeedJson = { ...seed };
	for (const key of EXTRAS_KEYS) {
		const value = extras[key];
		if (value !== undefined) {
			(out as Record<string, unknown>)[key] = value;
		}
	}
	return out;
}
