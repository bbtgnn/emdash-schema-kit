import type { NormalizedSchema } from "../dsl/types.js";
import { compareBlockFieldVersions } from "./block-compat.js";
import {
	isAllowedDateField,
	validateBlocksField,
	validateBlockVersionField,
	validateIndexed,
	validateReferenceXor,
	validateSupportTokens,
} from "./field-rules.js";
import { error, type ValidationError } from "./messages.js";
import { validateSlugValue } from "./slug.js";

export type ValidateSchemaResult = { ok: true } | { ok: false; errors: ValidationError[] };

function pushIf(errors: ValidationError[], err: ValidationError | undefined): void {
	if (err) errors.push(err);
}

export function validateSchema(normalized: NormalizedSchema): ValidateSchemaResult {
	const errors: ValidationError[] = [];
	const collectionSlugs = new Set<string>();
	const blockTypeSlugs = new Set<string>();
	const relationSlugs = new Set<string>();

	for (const blockType of normalized.blockTypes) {
		const path = `blockTypes.${blockType.slug}`;
		pushIf(errors, validateSlugValue(blockType.slug, path, "blockType"));
		if (blockTypeSlugs.has(blockType.slug)) {
			errors.push(error(path, "DUPLICATE_BLOCK_TYPE_SLUG", `duplicate block type slug`));
		}
		blockTypeSlugs.add(blockType.slug);

		const versions = [...blockType.versions].sort((a, b) => a.version - b.version);
		const versionNumbers = versions.map((v) => v.version);
		for (let i = 0; i < versionNumbers.length; i++) {
			const expected = i + 1;
			if (versionNumbers[i] !== expected) {
				errors.push(
					error(
						`${path}.versions`,
						"BLOCK_VERSIONS_NOT_CONTIGUOUS",
						`block type versions must be contiguous integers starting at 1`,
					),
				);
				break;
			}
		}
		if (!versionNumbers.includes(blockType.currentVersion)) {
			errors.push(
				error(
					`${path}.currentVersion`,
					"BLOCK_CURRENT_VERSION_MISSING",
					`currentVersion ${blockType.currentVersion} is not in versions`,
				),
			);
		}

		// EmDash edits the active version in place when the new fields are
		// compatible with it, so a separate version N+1 can only exist on the
		// server if it is breaking relative to N.
		for (let i = 1; i < versions.length; i++) {
			const previous = versions[i - 1];
			const next = versions[i];
			if (previous === undefined || next === undefined) continue;
			if (next.version !== previous.version + 1) continue;
			if (compareBlockFieldVersions(previous.fields, next.fields).compatible) {
				errors.push(
					error(
						`${path}.versions[${next.version}]`,
						"BLOCK_VERSION_COMPATIBLE",
						`version ${next.version} is compatible with version ${previous.version}: EmDash edits the current version in place for compatible changes and only creates a new version for a breaking one (required field added, field removed, type changed, constraint added or tightened, allowed values removed). Amend version ${previous.version} in place instead of adding version ${next.version}.`,
					),
				);
			}
		}

		for (const version of versions) {
			const fieldSlugs = new Set<string>();
			for (const field of version.fields) {
				const fieldPath = `${path}.versions[${version.version}].fields.${field.slug}`;
				pushIf(errors, validateSlugValue(field.slug, fieldPath, "field"));
				if (fieldSlugs.has(field.slug)) {
					errors.push(error(fieldPath, "DUPLICATE_FIELD_SLUG", `duplicate field slug`));
				}
				fieldSlugs.add(field.slug);
				// Indexed is always illegal on block version fields — do not
				// run validateIndexed (which would allow scalars).
				errors.push(...validateBlockVersionField(field, fieldPath));
			}
		}
	}

	for (const collection of normalized.collections) {
		const path = `collections.${collection.slug}`;
		pushIf(errors, validateSlugValue(collection.slug, path, "collection"));
		if (collectionSlugs.has(collection.slug)) {
			errors.push(error(path, "DUPLICATE_COLLECTION_SLUG", `duplicate collection slug`));
		}
		collectionSlugs.add(collection.slug);

		errors.push(...validateSupportTokens(collection.supports, `${path}.supports`));

		const fieldSlugs = new Set<string>();
		for (const field of collection.fields) {
			const fieldPath = `${path}.fields.${field.slug}`;
			pushIf(errors, validateSlugValue(field.slug, fieldPath, "field"));
			if (fieldSlugs.has(field.slug)) {
				errors.push(error(fieldPath, "DUPLICATE_FIELD_SLUG", `duplicate field slug`));
			}
			fieldSlugs.add(field.slug);

			pushIf(errors, validateIndexed(field, fieldPath));
			errors.push(...validateReferenceXor(field, fieldPath));
			errors.push(...validateBlocksField(field, fieldPath, blockTypeSlugs));
		}

		if (collection.titleField !== null && !fieldSlugs.has(collection.titleField)) {
			errors.push(
				error(
					`${path}.titleField`,
					"UNKNOWN_TITLE_FIELD",
					`titleField "${collection.titleField}" does not match a field slug`,
				),
			);
		}

		if (collection.dateField !== null && !isAllowedDateField(collection.dateField, fieldSlugs)) {
			errors.push(
				error(
					`${path}.dateField`,
					"UNKNOWN_DATE_FIELD",
					`dateField "${collection.dateField}" must be a field slug or publishedAt/createdAt/updatedAt`,
				),
			);
		}

		if (collection.admin !== null) {
			if (collection.admin.listColumns.length > 4) {
				errors.push(
					error(
						`${path}.admin.listColumns`,
						"LIST_COLUMNS_TOO_MANY",
						`admin.listColumns may list at most 4 field slugs`,
					),
				);
			}
			for (const column of collection.admin.listColumns) {
				if (!fieldSlugs.has(column)) {
					errors.push(
						error(
							`${path}.admin.listColumns`,
							"UNKNOWN_LIST_COLUMN",
							`admin.listColumns references unknown field "${column}"`,
						),
					);
				}
			}
		}
	}

	// Second pass: reference targets and relations need full collection set
	for (const collection of normalized.collections) {
		for (const field of collection.fields) {
			if (field.type !== "reference") continue;
			const fieldPath = `collections.${collection.slug}.fields.${field.slug}`;
			const validation = field.validation ?? {};
			const target = validation.targetCollection;
			if (typeof target === "string" && !collectionSlugs.has(target)) {
				errors.push(
					error(
						`${fieldPath}.validation.targetCollection`,
						"UNKNOWN_TARGET_COLLECTION",
						`targetCollection "${target}" is not a defined collection`,
					),
				);
			}
			const relation = validation.relation;
			if (typeof relation === "string") {
				const known = normalized.relations.some((r) => r.slug === relation);
				if (!known) {
					errors.push(
						error(
							`${fieldPath}.validation.relation`,
							"UNKNOWN_RELATION",
							`relation "${relation}" is not a defined relation`,
						),
					);
				}
			}
		}
	}

	for (const relation of normalized.relations) {
		const path = `relations.${relation.slug}`;
		pushIf(errors, validateSlugValue(relation.slug, path, "relation"));
		if (relationSlugs.has(relation.slug)) {
			errors.push(error(path, "DUPLICATE_RELATION_SLUG", `duplicate relation slug`));
		}
		relationSlugs.add(relation.slug);

		if (!collectionSlugs.has(relation.parentCollection)) {
			errors.push(
				error(
					`${path}.parentCollection`,
					"UNKNOWN_RELATION_END",
					`parentCollection "${relation.parentCollection}" is not a defined collection`,
				),
			);
		}
		if (!collectionSlugs.has(relation.childCollection)) {
			errors.push(
				error(
					`${path}.childCollection`,
					"UNKNOWN_RELATION_END",
					`childCollection "${relation.childCollection}" is not a defined collection`,
				),
			);
		}
	}

	if (errors.length > 0) {
		return { ok: false, errors };
	}
	return { ok: true };
}

export function assertValidSchema(normalized: NormalizedSchema): void {
	const result = validateSchema(normalized);
	if (!result.ok) {
		const summary = result.errors.map((e) => `${e.code} at ${e.path}: ${e.message}`).join("; ");
		throw new Error(`Invalid schema: ${summary}`);
	}
}
