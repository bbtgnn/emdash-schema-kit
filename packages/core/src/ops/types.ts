import type {
	FieldType,
	NormalizedBlockType,
	NormalizedCollection,
	NormalizedField,
	NormalizedMenu,
	NormalizedMenuItem,
	NormalizedRelation,
} from "../dsl/types.js";

export type OpClass = "safe" | "destructive" | "needs-data-migration" | "unsupported";

export type MigrationOp =
	| { op: "createCollection"; class: OpClass; collection: NormalizedCollection }
	| { op: "deleteCollection"; class: OpClass; collectionSlug: string }
	| {
			op: "updateCollection";
			class: OpClass;
			collectionSlug: string;
			patch: Partial<NormalizedCollection>;
	  }
	| {
			op: "reorderCollections";
			class: OpClass;
			order: { slug: string; sortOrder: number | null }[];
	  }
	| {
			op: "createField";
			class: OpClass;
			collectionSlug: string;
			field: NormalizedField;
			hints?: { optionalDefaultNeedsBackfill?: boolean };
	  }
	| { op: "deleteField"; class: OpClass; collectionSlug: string; fieldSlug: string }
	| {
			op: "updateField";
			class: OpClass;
			collectionSlug: string;
			fieldSlug: string;
			patch: Partial<NormalizedField>;
	  }
	| {
			op: "retypeField";
			class: OpClass;
			collectionSlug: string;
			fieldSlug: string;
			fromType: FieldType;
			toType: FieldType;
	  }
	| {
			op: "reorderFields";
			class: OpClass;
			collectionSlug: string;
			order: { slug: string; sortOrder: number }[];
	  }
	| { op: "createBlockType"; class: OpClass; blockType: NormalizedBlockType }
	| { op: "deleteBlockType"; class: OpClass; blockTypeSlug: string }
	| {
			op: "compatibleUpdateBlockType";
			class: OpClass;
			blockTypeSlug: string;
			patch: Partial<NormalizedBlockType>;
	  }
	| {
			op: "createBlockTypeVersion";
			class: OpClass;
			blockTypeSlug: string;
			/** Contiguous next version (must equal max(existing)+1). */
			version: number;
			fields: NormalizedField[];
	  }
	| {
			op: "activateBlockTypeVersion";
			class: OpClass;
			blockTypeSlug: string;
			version: number;
	  }
	| { op: "createRelation"; class: OpClass; relation: NormalizedRelation }
	| { op: "deleteRelation"; class: OpClass; relationSlug: string }
	| {
			op: "updateRelation";
			class: OpClass;
			relationSlug: string;
			patch: Partial<NormalizedRelation>;
	  }
	| { op: "createMenu"; class: OpClass; menu: NormalizedMenu }
	| {
			op: "updateMenu";
			class: OpClass;
			menuName: string;
			patch: { label: string };
	  }
	| {
			op: "replaceMenuItems";
			class: OpClass;
			menuName: string;
			items: NormalizedMenuItem[];
	  }
	| { op: "deleteMenu"; class: OpClass; menuName: string };

export type ClassifiedOp = MigrationOp;

export type UnsupportedChange = {
	reason: string;
	guidance: string;
	changeSummary: string;
};

export type RenameCandidate =
	| {
			kind: "field";
			collectionSlug: string;
			deletedSlug: string;
			createdSlug: string;
	  }
	| {
			kind: "collection";
			deletedSlug: string;
			createdSlug: string;
	  };

export type RenameHints = {
	fields?: Record<string, string>;
	collections?: Record<string, string>;
};

export type DeferredContractNote = {
	kind: "field" | "collection";
	target: { collection?: string; slug: string };
	message: string;
};

/** Soft note when activate runs; content migrateBlocks is not auto-emitted (B1). */
export type DeferredMigrateBlocksNote = {
	blockTypeSlug: string;
	message: string;
};

/** One approval.impact row — target shape is discriminated by `op`. */
export type MigrationApprovalImpact =
	| {
			opIndex: number;
			op: "deleteField";
			target: { collection: string; field: string };
			maxNonEmptyValues: number;
	  }
	| {
			opIndex: number;
			op: "deleteCollection";
			target: { collection: string };
			maxNonEmptyValues: number;
	  }
	| {
			opIndex: number;
			op: "deleteMenu";
			target: { menu: string };
			maxNonEmptyValues: number;
	  };

export type MigrationApproval = {
	confirmedAt: string;
	confirmedBy: string;
	impact: MigrationApprovalImpact[];
};

export type BackfillStep = {
	id: string;
	collection: string;
	/** Simple automated kinds. Complex work uses kind:"custom" + playbook. */
	kind: "copy" | "set" | "map" | "custom" | "migrateBlocks";
	/** Field ops (data.*). For copy/map. */
	fromField?: string;
	toField?: string;
	/** kind:"set" — constant JSON value written to toField */
	value?: unknown;
	/** kind:"map" — named built-in transform */
	map?: "trim" | "lowercase" | "uppercase" | "string";
	/** When true, treat write as references:{ [toField]: ... } once per translation group */
	reference?: boolean;
	/**
	 * kind:"migrateBlocks" — optional filter: entries that reference this block type
	 * in a blocks field. Runner still owns locales / _rev / P-04 / conflict retry.
	 */
	blockTypeSlug?: string;
	/** kind:"custom" — relative path to a JS/TS module exporting mapEntry (or run) */
	module?: string;
	/**
	 * Optional escape hatch: custom module owns locale/entry enumeration.
	 * Default false — runner owns enumeration and prefers mapEntry.
	 */
	handlesEnumeration?: boolean;
};

export type DataPrecondition = {
	id: string;
	collection: string;
	/** Assert every entry (all locales) satisfies predicate before needs-data schema ops. */
	assert: "fieldNonEmpty" | "fieldUnique" | "fieldsEqualAcrossLocales";
	field: string;
	/** Optional second field for equality / rename readiness */
	otherField?: string;
};

export type MigrationBody = {
	format: "emdash-schema-kit.migration";
	formatVersion: 1;
	id: string;
	fromSnapshot: string;
	toSnapshot: string;
	destructive: boolean;
	approval?: MigrationApproval;
	ops: MigrationOp[];
	deferredContract?: DeferredContractNote[];
	/**
	 * Soft notes for activateBlockTypeVersion plans — content migrateBlocks is operator-opt-in.
	 * Included in checksum when present (same pattern as deferredContract).
	 */
	deferredMigrateBlocks?: DeferredMigrateBlocksNote[];
	/** Prerequisite expand migration ids (contract/delete after rename expand). Included in checksum. */
	expandsFrom?: string[];
	backfills?: BackfillStep[];
	dataPreconditions?: DataPrecondition[];
	/**
	 * Work-in-progress migration marker. Omit when false/absent so non-WIP checksums stay identical.
	 * When true, included in checksum. At most one WIP migration may exist in a kit.
	 */
	wip?: boolean;
};

export type MigrationDocument = MigrationBody & {
	checksum: string;
};
