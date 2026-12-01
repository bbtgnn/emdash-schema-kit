import type { FieldDefinition, FieldDefinitionInput } from "./types.js";

/**
 * Capture a field definition.
 *
 * Note (M0): `required` / `unique` / `translatable` are create-time values.
 * EmDash REST does not accept in-place flips of required/unique, or
 * translatable true→false. Optional `defaultValue` does not backfill existing rows.
 */
export function defineField<const T extends FieldDefinitionInput>(input: T): T & FieldDefinition {
	return input;
}
