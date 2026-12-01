/** All 17 EmDash field types. */
export const FIELD_TYPES = [
	"string",
	"text",
	"url",
	"number",
	"integer",
	"boolean",
	"datetime",
	"select",
	"multiSelect",
	"portableText",
	"image",
	"file",
	"reference",
	"json",
	"slug",
	"repeater",
	"blocks",
] as const;

/** Types allowed with `indexed: true`. */
export const INDEXABLE_FIELD_TYPES = [
	"string",
	"url",
	"number",
	"integer",
	"boolean",
	"datetime",
	"select",
	"reference",
	"slug",
] as const;

/**
 * EmDash reserved field slugs — cannot be used for custom fields.
 * @see https://docs.emdashcms.com/reference/field-types/#reserved-field-slugs
 */
export const RESERVED_FIELD_SLUGS: ReadonlySet<string> = new Set([
	"id",
	"slug",
	"status",
	"author_id",
	"primary_byline_id",
	"created_at",
	"updated_at",
	"published_at",
	"scheduled_at",
	"deleted_at",
	"version",
	"live_revision_id",
	"draft_revision_id",
	"terms",
	"bylines",
	"byline",
]);

/**
 * Reserved collection slugs EmDash rejects for routes/entry data.
 * Start minimal; extend when createCollection / seed validate returns more.
 */
export const RESERVED_COLLECTION_SLUGS: ReadonlySet<string> = new Set(["media"]);

/** Collection support tokens (legacy `scheduling` accepted as no-op). */
export const SUPPORT_TOKENS = [
	"drafts",
	"revisions",
	"preview",
	"no-scheduling",
	"scheduling",
	"search",
	"seo",
] as const;

/** System dateField tokens allowed without a matching field slug. */
export const SYSTEM_DATE_FIELD_TOKENS = ["publishedAt", "createdAt", "updatedAt"] as const;

/** Field types forbidden inside block version definitions. */
export const BLOCK_FORBIDDEN_FIELD_TYPES = ["reference", "json", "slug", "blocks"] as const;

const SLUG_PATTERN = /^[a-z][a-z0-9_]{0,62}$/;

/** EmDash slug: lowercase letter start, then letters/digits/underscore, ≤63. */
export function isValidSlug(value: string): boolean {
	return SLUG_PATTERN.test(value);
}

export function isReservedFieldSlug(value: string): boolean {
	return RESERVED_FIELD_SLUGS.has(value);
}

export function isReservedCollectionSlug(value: string): boolean {
	return RESERVED_COLLECTION_SLUGS.has(value);
}

export function isIndexableFieldType(type: string): boolean {
	return (INDEXABLE_FIELD_TYPES as readonly string[]).includes(type);
}
