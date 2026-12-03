import type { FIELD_TYPES, SUPPORT_TOKENS } from "./constants.js";

export type FieldType = (typeof FIELD_TYPES)[number];
export type SupportToken = (typeof SUPPORT_TOKENS)[number];

export type FieldValidation = Record<string, unknown>;
export type FieldOptions = Record<string, unknown>;

export type FieldDefinitionInput = {
	slug: string;
	label: string;
	type: FieldType;
	required?: boolean;
	unique?: boolean;
	defaultValue?: unknown;
	validation?: FieldValidation | null;
	options?: FieldOptions | null;
	widget?: string | null;
	searchable?: boolean;
	indexed?: boolean;
	translatable?: boolean;
};

export type FieldDefinition = FieldDefinitionInput;

export type CollectionAdminInput = {
	listColumns?: string[];
	quickCreate?: boolean;
};

export type CollectionDefinitionInput = {
	slug: string;
	label: string;
	labelSingular?: string;
	description?: string;
	icon?: string;
	supports?: SupportToken[];
	routable?: boolean;
	urlPattern?: string;
	hidden?: boolean;
	group?: string;
	sortOrder?: number;
	titleField?: string;
	dateField?: string;
	commentsEnabled?: boolean;
	editLocking?: boolean;
	admin?: CollectionAdminInput;
	fields: FieldDefinition[];
};

export type CollectionDefinition = CollectionDefinitionInput;

export type BlockVersionDefinition = {
	version: number;
	fields: FieldDefinition[];
};

export type BlockTypeDefinitionInput = {
	slug: string;
	label: string;
	description?: string;
	icon?: string;
	category?: string;
	currentVersion: number;
	versions: BlockVersionDefinition[];
};

export type BlockTypeDefinition = BlockTypeDefinitionInput;

export type RelationDefinitionInput = {
	slug: string;
	parentCollection: string;
	childCollection: string;
	parentLabel: string;
	parentLabelSingular?: string;
	childLabel: string;
	childLabelSingular?: string;
	maxChildrenPerParent?: number | null;
	maxParentsPerChild?: number | null;
};

export type RelationDefinition = RelationDefinitionInput;

export type MenuItemType = "custom" | "page" | "post" | "taxonomy" | "collection";

export type MenuItemDefinitionInput = {
	type: MenuItemType;
	label: string;
	url?: string;
	ref?: string;
	collection?: string;
	target?: string;
	titleAttr?: string;
	cssClasses?: string;
	children?: MenuItemDefinition[];
};

export type MenuItemDefinition = MenuItemDefinitionInput;

export type MenuDefinitionInput = {
	name: string;
	label: string;
	items?: MenuItemDefinition[];
};

export type MenuDefinition = MenuDefinitionInput;

export type SchemaDefinitionsInput = {
	collections: CollectionDefinition[];
	blockTypes?: BlockTypeDefinition[];
	relations?: RelationDefinition[];
	menus?: MenuDefinition[];
};

export type SchemaDefinitions = {
	collections: CollectionDefinition[];
	blockTypes: BlockTypeDefinition[];
	relations: RelationDefinition[];
	menus: MenuDefinition[];
};

/** Optional seed-only extras (D-05/D-06 remainder); never enter the snapshot. */
export type SeedExtras = {
	taxonomies?: unknown[];
	/** @deprecated Rejected — use defineMenu (D-09). Present → hard-error. */
	menus?: unknown[];
	redirects?: unknown[];
	widgetAreas?: unknown[];
	sections?: unknown[];
	bylines?: unknown[];
	meta?: Record<string, unknown>;
	settings?: Record<string, unknown>;
	content?: Record<string, unknown>;
	defaultLocale?: string;
};

export type SeedJson = {
	version: "1";
	$schema?: string;
	collections?: unknown[];
	blockTypes?: unknown[];
	relations?: unknown[];
} & SeedExtras;

/** Fully defaulted desired model (snapshot body without envelope). */
export type NormalizedField = {
	slug: string;
	label: string;
	type: FieldType;
	required: boolean;
	unique: boolean;
	searchable: boolean;
	indexed: boolean;
	translatable: boolean;
	sortOrder: number;
	defaultValue: unknown | null;
	validation: FieldValidation | null;
	options: FieldOptions | null;
	widget: string | null;
};

export type NormalizedCollectionAdmin = {
	listColumns: string[];
	quickCreate: boolean;
};

export type NormalizedCollection = {
	slug: string;
	label: string;
	labelSingular: string | null;
	description: string | null;
	icon: string | null;
	supports: SupportToken[];
	routable: boolean;
	urlPattern: string | null;
	hidden: boolean;
	group: string | null;
	sortOrder: number | null;
	titleField: string | null;
	dateField: string | null;
	commentsEnabled: boolean | null;
	editLocking: boolean;
	admin: NormalizedCollectionAdmin | null;
	fields: NormalizedField[];
};

export type NormalizedBlockVersion = {
	version: number;
	fields: NormalizedField[];
};

export type NormalizedBlockType = {
	slug: string;
	label: string;
	description: string | null;
	icon: string | null;
	category: string | null;
	currentVersion: number;
	versions: NormalizedBlockVersion[];
};

export type NormalizedRelation = {
	slug: string;
	parentCollection: string;
	childCollection: string;
	parentLabel: string;
	parentLabelSingular: string | null;
	childLabel: string;
	childLabelSingular: string | null;
	maxChildrenPerParent: number | null;
	maxParentsPerChild: number | null;
};

export type NormalizedMenuItem = {
	type: MenuItemType;
	label: string;
	url: string | null;
	ref: string | null;
	collection: string | null;
	target: string | null;
	titleAttr: string | null;
	cssClasses: string | null;
	children: NormalizedMenuItem[];
};

export type NormalizedMenu = {
	name: string;
	label: string;
	items: NormalizedMenuItem[];
};

export type NormalizedSchema = {
	collections: NormalizedCollection[];
	blockTypes: NormalizedBlockType[];
	relations: NormalizedRelation[];
	/** Present on kit-built snapshots; omitted on older fixtures — treat missing as []. */
	menus?: NormalizedMenu[];
};

export type SnapshotDocument = NormalizedSchema & {
	format: "emdash-schema-kit.snapshot";
	formatVersion: 1;
	checksum: string;
};

export type LiveField = Record<string, unknown> & {
	slug: string;
	label: string;
	type: string;
};

export type LiveCollection = Record<string, unknown> & {
	slug: string;
	label: string;
	fields: LiveField[];
};

export type LiveBlockType = Record<string, unknown> & {
	slug: string;
	label: string;
};

export type LiveMenuItem = Record<string, unknown> & {
	id: string;
	parentId?: string | null;
	sortOrder?: number;
	type: string;
	label: string;
	customUrl?: string | null;
	referenceId?: string | null;
	referenceCollection?: string | null;
	target?: string | null;
	titleAttr?: string | null;
	cssClasses?: string | null;
};

export type LiveMenu = Record<string, unknown> & {
	name: string;
	label: string;
	locale?: string;
	items?: LiveMenuItem[];
};

export type LiveSchemaPayload = {
	collections: LiveCollection[];
	blockTypes?: LiveBlockType[];
	menus?: LiveMenu[];
	/** Prefer this locale when multiple live menu rows share a name. */
	defaultLocale?: string;
};
