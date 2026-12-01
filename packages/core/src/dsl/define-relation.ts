import type { RelationDefinition, RelationDefinitionInput } from "./types.js";

/** Seed-emission relation (D-04); not REST-CRUD. */
export function defineRelation<const T extends RelationDefinitionInput>(
	input: T,
): T & RelationDefinition {
	return input;
}
