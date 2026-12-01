import {
	BLOCK_FORBIDDEN_FIELD_TYPES,
	isIndexableFieldType,
	SUPPORT_TOKENS,
	SYSTEM_DATE_FIELD_TOKENS,
} from "../dsl/constants.js";
import type { NormalizedField, SupportToken } from "../dsl/types.js";
import { error, type ValidationError } from "./messages.js";

const SUPPORT_SET = new Set<string>(SUPPORT_TOKENS);
const SYSTEM_DATE_SET = new Set<string>(SYSTEM_DATE_FIELD_TOKENS);
const BLOCK_FORBIDDEN = new Set<string>(BLOCK_FORBIDDEN_FIELD_TYPES);

export function validateIndexed(field: NormalizedField, path: string): ValidationError | undefined {
	if (!field.indexed) return undefined;
	if (!isIndexableFieldType(field.type)) {
		return error(
			path,
			"INDEXED_NOT_ALLOWED",
			`indexed: true is not allowed on field type "${field.type}"`,
		);
	}
	if (field.type === "reference") {
		const validation = field.validation ?? {};
		const bound =
			typeof validation.targetCollection === "string" || typeof validation.relation === "string";
		if (bound) {
			return error(
				path,
				"INDEXED_BOUND_REFERENCE",
				`indexed: true is not allowed on a reference field bound to a relation or targetCollection`,
			);
		}
	}
	return undefined;
}

export function validateReferenceXor(field: NormalizedField, path: string): ValidationError[] {
	if (field.type !== "reference") return [];
	const validation = field.validation ?? {};
	const hasTarget = typeof validation.targetCollection === "string";
	const hasRelation = typeof validation.relation === "string";
	const errors: ValidationError[] = [];

	if (hasTarget === hasRelation) {
		errors.push(
			error(
				`${path}.validation`,
				"REFERENCE_XOR",
				`reference field must set exactly one of targetCollection or relation`,
			),
		);
	}

	if (validation.relationSide !== undefined && validation.relationSide !== null) {
		const side = validation.relationSide;
		if (side !== "parent" && side !== "child") {
			errors.push(
				error(
					`${path}.validation.relationSide`,
					"INVALID_RELATION_SIDE",
					`relationSide must be "parent" or "child"`,
				),
			);
		}
		if (!hasRelation) {
			errors.push(
				error(
					`${path}.validation.relationSide`,
					"RELATION_SIDE_WITHOUT_RELATION",
					`relationSide requires validation.relation`,
				),
			);
		}
	}

	return errors;
}

export function validateBlocksField(
	field: NormalizedField,
	path: string,
	knownBlockTypes: ReadonlySet<string>,
): ValidationError[] {
	if (field.type !== "blocks") return [];
	const errors: ValidationError[] = [];
	if (field.required) {
		errors.push(error(path, "BLOCKS_REQUIRED", `blocks fields cannot set required: true`));
	}
	if (field.unique) {
		errors.push(error(path, "BLOCKS_UNIQUE", `blocks fields cannot set unique: true`));
	}
	if (field.searchable) {
		errors.push(error(path, "BLOCKS_SEARCHABLE", `blocks fields cannot set searchable: true`));
	}
	if (field.indexed) {
		errors.push(error(path, "BLOCKS_INDEXED", `blocks fields cannot set indexed: true`));
	}
	if (field.widget !== null) {
		errors.push(error(path, "BLOCKS_WIDGET", `blocks fields cannot set a custom widget`));
	}

	const validation = field.validation ?? {};
	const maxItems = validation.maxItems;
	if (typeof maxItems === "number" && maxItems > 100) {
		errors.push(
			error(
				`${path}.validation.maxItems`,
				"BLOCKS_MAX_ITEMS",
				`blocks maxItems cannot exceed 100 (got ${maxItems})`,
			),
		);
	}

	const allowedTypes = validation.allowedTypes;
	if (Array.isArray(allowedTypes)) {
		for (const typeSlug of allowedTypes) {
			if (typeof typeSlug !== "string") continue;
			if (!knownBlockTypes.has(typeSlug)) {
				errors.push(
					error(
						`${path}.validation.allowedTypes`,
						"UNKNOWN_BLOCK_TYPE",
						`allowedTypes references unknown block type "${typeSlug}"`,
					),
				);
			}
		}
	}

	return errors;
}

/**
 * EmDash block definitions forbid nested reference/json/slug/blocks, custom
 * widgets, physical indexes, uniqueness, and per-subfield localization
 * (`translatable: true`). See guides/blocks “Supported nested fields”.
 */
export function validateBlockVersionField(field: NormalizedField, path: string): ValidationError[] {
	const errors: ValidationError[] = [];
	if (BLOCK_FORBIDDEN.has(field.type)) {
		errors.push(
			error(
				path,
				"BLOCK_FORBIDDEN_FIELD_TYPE",
				`block version fields cannot use type "${field.type}"`,
			),
		);
	}
	if (field.unique) {
		errors.push(
			error(path, "BLOCK_VERSION_UNIQUE", `block version fields cannot set unique: true`),
		);
	}
	if (field.indexed) {
		errors.push(
			error(path, "BLOCK_VERSION_INDEXED", `block version fields cannot set indexed: true`),
		);
	}
	if (field.widget !== null) {
		errors.push(
			error(path, "BLOCK_VERSION_WIDGET", `block version fields cannot set a custom widget`),
		);
	}
	if (field.translatable) {
		errors.push(
			error(
				path,
				"BLOCK_VERSION_TRANSLATABLE",
				`block version fields cannot set translatable: true (per-subfield localization is unsupported)`,
			),
		);
	}
	return errors;
}

export function validateSupportTokens(supports: SupportToken[], path: string): ValidationError[] {
	const errors: ValidationError[] = [];
	for (const token of supports) {
		if (!SUPPORT_SET.has(token)) {
			errors.push(error(path, "UNKNOWN_SUPPORT", `unknown support token "${token}"`));
		}
	}
	return errors;
}

export function isAllowedDateField(dateField: string, fieldSlugs: ReadonlySet<string>): boolean {
	return SYSTEM_DATE_SET.has(dateField) || fieldSlugs.has(dateField);
}
