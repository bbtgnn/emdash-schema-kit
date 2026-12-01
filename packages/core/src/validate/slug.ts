import { isReservedCollectionSlug, isReservedFieldSlug, isValidSlug } from "../dsl/constants.js";
import type { ValidationError } from "./messages.js";

export function validateSlugValue(
	value: string,
	path: string,
	kind: "collection" | "field" | "blockType" | "relation",
): ValidationError | undefined {
	if (!isValidSlug(value)) {
		return {
			path,
			code: "INVALID_SLUG",
			message: `${kind} slug "${value}" must match /^[a-z][a-z0-9_]{0,62}$/ (max 63 chars)`,
		};
	}
	if (kind === "field" && isReservedFieldSlug(value)) {
		return {
			path,
			code: "RESERVED_FIELD_SLUG",
			message: `field slug "${value}" is reserved by EmDash`,
		};
	}
	if (kind === "collection" && isReservedCollectionSlug(value)) {
		return {
			path,
			code: "RESERVED_COLLECTION_SLUG",
			message: `collection slug "${value}" is reserved by EmDash`,
		};
	}
	return undefined;
}
