import type { MenuItemDefinition, MenuItemDefinitionInput } from "./types.js";

export function defineMenuItem<const T extends MenuItemDefinitionInput>(
	input: T,
): T & MenuItemDefinition {
	return input;
}
