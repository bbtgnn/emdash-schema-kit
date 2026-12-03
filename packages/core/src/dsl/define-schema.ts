import type { SchemaDefinitions, SchemaDefinitionsInput } from "./types.js";

export function defineSchema<const T extends SchemaDefinitionsInput>(
	input: T,
): SchemaDefinitions & T {
	return {
		...input,
		blockTypes: input.blockTypes ?? [],
		relations: input.relations ?? [],
		menus: input.menus ?? [],
	};
}
