import type { BlockTypeDefinition, BlockTypeDefinitionInput } from "./types.js";

export function defineBlockType<const T extends BlockTypeDefinitionInput>(
	input: T,
): T & BlockTypeDefinition {
	return input;
}
