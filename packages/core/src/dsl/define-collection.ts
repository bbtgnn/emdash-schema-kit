import type { CollectionDefinition, CollectionDefinitionInput } from "./types.js";

export function defineCollection<const T extends CollectionDefinitionInput>(
	input: T,
): T & CollectionDefinition {
	return input;
}
