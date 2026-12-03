import type { MenuDefinition, MenuDefinitionInput } from "./types.js";

export function defineMenu<const T extends MenuDefinitionInput>(input: T): T & MenuDefinition {
	return input;
}
