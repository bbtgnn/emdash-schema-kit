import type {
	CollectionDefinition,
	FieldDefinition,
	FieldType,
	SchemaDefinitions,
} from "./types.js";

type FieldValueType<T extends FieldType> = T extends
	| "string"
	| "text"
	| "url"
	| "slug"
	| "select"
	| "portableText"
	| "image"
	| "file"
	? string
	: T extends "number" | "integer"
		? number
		: T extends "boolean"
			? boolean
			: T extends "datetime"
				? string
				: T extends "multiSelect"
					? string[]
					: T extends "json" | "repeater" | "blocks"
						? unknown
						: T extends "reference"
							? string | string[]
							: unknown;

type InferField<F extends FieldDefinition> = F["required"] extends true
	? FieldValueType<F["type"]>
	: FieldValueType<F["type"]> | undefined;

type InferFields<Fields extends readonly FieldDefinition[]> = {
	[F in Fields[number] as F["slug"]]: InferField<F>;
};

/** Entry `data` shape inferred from a collection definition. */
export type InferEntryData<C extends CollectionDefinition> = InferFields<C["fields"]>;

/** Map of collection slug → entry data shape from a schema definition. */
export type InferSchemaEntries<S extends SchemaDefinitions> = {
	[C in S["collections"][number] as C["slug"]]: InferEntryData<C>;
};
