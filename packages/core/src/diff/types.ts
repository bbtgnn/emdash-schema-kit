import type {
	NormalizedBlockType,
	NormalizedCollection,
	NormalizedField,
	NormalizedMenu,
	NormalizedMenuItem,
	NormalizedRelation,
} from "../dsl/types.js";

export type DiffChange =
	| { kind: "collectionCreated"; collection: NormalizedCollection }
	| { kind: "collectionDeleted"; collectionSlug: string; collection: NormalizedCollection }
	| {
			kind: "collectionUpdated";
			collectionSlug: string;
			before: NormalizedCollection;
			after: NormalizedCollection;
			changedKeys: string[];
	  }
	| { kind: "collectionsReordered"; before: NormalizedCollection[]; after: NormalizedCollection[] }
	| { kind: "fieldCreated"; collectionSlug: string; field: NormalizedField }
	| { kind: "fieldDeleted"; collectionSlug: string; fieldSlug: string; field: NormalizedField }
	| {
			kind: "fieldUpdated";
			collectionSlug: string;
			fieldSlug: string;
			before: NormalizedField;
			after: NormalizedField;
			changedKeys: string[];
	  }
	| {
			kind: "fieldsReordered";
			collectionSlug: string;
			before: NormalizedField[];
			after: NormalizedField[];
	  }
	| { kind: "blockTypeCreated"; blockType: NormalizedBlockType }
	| { kind: "blockTypeDeleted"; blockTypeSlug: string; blockType: NormalizedBlockType }
	| {
			kind: "blockTypeUpdated";
			blockTypeSlug: string;
			before: NormalizedBlockType;
			after: NormalizedBlockType;
			changedKeys: string[];
	  }
	| { kind: "relationCreated"; relation: NormalizedRelation }
	| { kind: "relationDeleted"; relationSlug: string; relation: NormalizedRelation }
	| {
			kind: "relationUpdated";
			relationSlug: string;
			before: NormalizedRelation;
			after: NormalizedRelation;
			changedKeys: string[];
	  }
	| { kind: "menuCreated"; menu: NormalizedMenu }
	| { kind: "menuDeleted"; menuName: string; menu: NormalizedMenu }
	| {
			kind: "menuUpdated";
			menuName: string;
			before: NormalizedMenu;
			after: NormalizedMenu;
			changedKeys: string[];
	  }
	| {
			kind: "menuItemsChanged";
			menuName: string;
			before: NormalizedMenuItem[];
			after: NormalizedMenuItem[];
	  };

export type DiffResult = {
	changes: DiffChange[];
};
