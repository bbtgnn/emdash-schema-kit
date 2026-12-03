import type { DiffChange } from "../diff/types.js";
import type { FieldType, NormalizedBlockType, NormalizedCollection } from "../dsl/types.js";
import type { ClassifiedOp, OpClass, UnsupportedChange } from "../ops/types.js";
import {
	diffBlockVersions,
	isCompatibleBlockFields,
	maxVersionNumber,
} from "./block-version-delta.js";
import { GUIDANCE } from "./messages.js";

const BLOCK_META_KEYS = ["label", "description", "icon", "category"] as const;

const STRING_FAMILY: FieldType[] = ["string", "text", "slug"];

function isStringFamilyRetype(from: FieldType, to: FieldType): boolean {
	return STRING_FAMILY.includes(from) && STRING_FAMILY.includes(to) && from !== to;
}

function referenceTargetChanged(
	before: Record<string, unknown> | null,
	after: Record<string, unknown> | null,
): boolean {
	const b = before && typeof before.targetCollection === "string" ? before.targetCollection : null;
	const a = after && typeof after.targetCollection === "string" ? after.targetCollection : null;
	return b !== a;
}

function classifyFieldUpdate(change: Extract<DiffChange, { kind: "fieldUpdated" }>): {
	ops: ClassifiedOp[];
	unsupported?: UnsupportedChange;
} {
	const ops: ClassifiedOp[] = [];
	const { collectionSlug, fieldSlug, before, after, changedKeys } = change;

	if (
		before.type === "reference" &&
		(changedKeys.includes("validation") || changedKeys.includes("type")) &&
		referenceTargetChanged(before.validation, after.validation)
	) {
		return {
			ops: [],
			unsupported: {
				reason: "reference-target-change",
				guidance: GUIDANCE.unsupportedReferenceTarget,
				changeSummary: `${collectionSlug}.${fieldSlug} reference target changed`,
			},
		};
	}

	if (changedKeys.includes("type")) {
		if (isStringFamilyRetype(before.type, after.type)) {
			ops.push({
				op: "retypeField",
				class: "safe",
				collectionSlug,
				fieldSlug,
				fromType: before.type,
				toType: after.type,
			});
		} else {
			return {
				ops: [],
				unsupported: {
					reason: "unsupported-retype",
					guidance: GUIDANCE.unsupportedRetype,
					changeSummary: `${collectionSlug}.${fieldSlug} ${before.type}→${after.type}`,
				},
			};
		}
	}

	const needsDataKeys: OpClass = "needs-data-migration";
	const patchKeys = changedKeys.filter((k) => k !== "type");
	for (const key of patchKeys) {
		if (key === "required" && before.required !== after.required) {
			ops.push({
				op: "updateField",
				class: needsDataKeys,
				collectionSlug,
				fieldSlug,
				patch: { required: after.required },
			});
			continue;
		}
		if (key === "unique" && before.unique !== after.unique) {
			ops.push({
				op: "updateField",
				class: needsDataKeys,
				collectionSlug,
				fieldSlug,
				patch: { unique: after.unique },
			});
			continue;
		}
		if (key === "translatable" && before.translatable !== after.translatable) {
			if (before.translatable && !after.translatable) {
				ops.push({
					op: "updateField",
					class: needsDataKeys,
					collectionSlug,
					fieldSlug,
					patch: { translatable: after.translatable },
				});
			} else {
				ops.push({
					op: "updateField",
					class: "safe",
					collectionSlug,
					fieldSlug,
					patch: { translatable: after.translatable },
				});
			}
			continue;
		}
		if (key === "sortOrder") continue;
		const patch: Partial<typeof after> = { [key]: after[key as keyof typeof after] };
		ops.push({
			op: "updateField",
			class: "safe",
			collectionSlug,
			fieldSlug,
			patch,
		});
	}

	return { ops };
}

function classifyBlockUpdate(change: Extract<DiffChange, { kind: "blockTypeUpdated" }>): {
	ops: ClassifiedOp[];
	unsupported?: UnsupportedChange;
} {
	const { blockTypeSlug, before, after } = change;
	const versionDiff = diffBlockVersions(before, after);
	const ops: ClassifiedOp[] = [];

	const metaPatch: Partial<NormalizedBlockType> = {};
	for (const key of BLOCK_META_KEYS) {
		if (before[key] !== after[key]) {
			(metaPatch as Record<string, unknown>)[key] = after[key];
		}
	}

	const unsupported = (
		reason: string,
		summary: string,
	): {
		ops: ClassifiedOp[];
		unsupported: UnsupportedChange;
	} => ({
		ops: [],
		unsupported: {
			reason,
			guidance: GUIDANCE.unsupportedBlockBreaking,
			changeSummary: summary,
		},
	});

	if (versionDiff.removed.length > 0) {
		return unsupported(
			"block-version-shape",
			`blockType ${blockTypeSlug} version removed or renumbered`,
		);
	}

	if (versionDiff.amendedInactive.length > 0) {
		return unsupported(
			"block-retained-amend",
			`blockType ${blockTypeSlug} retained (non-active) version fields amended`,
		);
	}

	if (versionDiff.added.length > 1) {
		return unsupported(
			"block-version-shape",
			`blockType ${blockTypeSlug} adds multiple versions in one diff`,
		);
	}

	if (versionDiff.added.length === 1) {
		if (versionDiff.amendedActive) {
			return unsupported(
				"block-version-shape",
				`blockType ${blockTypeSlug} amends active version while adding a new version`,
			);
		}
		const newVersion = versionDiff.added[0];
		if (newVersion === undefined) {
			return unsupported("block-version-shape", `blockType ${blockTypeSlug} missing new version`);
		}
		const expected = maxVersionNumber(before.versions) + 1;
		if (newVersion.version !== expected) {
			return unsupported(
				"block-version-shape",
				`blockType ${blockTypeSlug} new version ${newVersion.version} is not contiguous (expected ${expected})`,
			);
		}
		if (!after.versions.some((v) => v.version === after.currentVersion)) {
			return unsupported(
				"block-version-shape",
				`blockType ${blockTypeSlug} currentVersion ${after.currentVersion} missing from versions`,
			);
		}

		ops.push({
			op: "createBlockTypeVersion",
			class: "safe",
			blockTypeSlug,
			version: newVersion.version,
			fields: newVersion.fields,
		});

		if (versionDiff.currentChanged) {
			if (after.currentVersion !== newVersion.version) {
				const fromHad = before.versions.some((v) => v.version === after.currentVersion);
				if (!fromHad) {
					return unsupported(
						"block-version-shape",
						`blockType ${blockTypeSlug} currentVersion ${after.currentVersion} is not an existing or newly added version`,
					);
				}
				ops.push({
					op: "activateBlockTypeVersion",
					class: "safe",
					blockTypeSlug,
					version: after.currentVersion,
				});
			} else {
				ops.push({
					op: "activateBlockTypeVersion",
					class: "safe",
					blockTypeSlug,
					version: newVersion.version,
				});
			}
		}

		if (Object.keys(metaPatch).length > 0) {
			ops.push({
				op: "compatibleUpdateBlockType",
				class: "safe",
				blockTypeSlug,
				patch: metaPatch,
			});
		}
		return { ops };
	}

	// No new versions
	// Decision table §3: compatible active-field amend and currentVersion flip are
	// separate rows — never emit both. Apply activates before remaining ops, so a
	// combined plan would silently amend the *new* active version instead of the old.
	if (versionDiff.amendedActive && versionDiff.currentChanged) {
		return unsupported(
			"block-amend-and-activate",
			`blockType ${blockTypeSlug} amends active version fields and flips currentVersion in one diff; split into separate migrations`,
		);
	}

	if (versionDiff.amendedActive) {
		const compatible = isCompatibleBlockFields(
			versionDiff.amendedActive.before.fields,
			versionDiff.amendedActive.after.fields,
		);
		if (!compatible) {
			return unsupported(
				"block-breaking-inplace",
				`blockType ${blockTypeSlug} active version fields changed incompatibly without a new version`,
			);
		}
		const patch: Partial<NormalizedBlockType> = {
			...metaPatch,
			versions: after.versions,
		};
		ops.push({
			op: "compatibleUpdateBlockType",
			class: "safe",
			blockTypeSlug,
			patch,
		});
	} else if (Object.keys(metaPatch).length > 0) {
		ops.push({
			op: "compatibleUpdateBlockType",
			class: "safe",
			blockTypeSlug,
			patch: metaPatch,
		});
	}

	if (versionDiff.currentChanged) {
		const targetExistsInFrom = before.versions.some((v) => v.version === after.currentVersion);
		const targetExistsInAfter = after.versions.some((v) => v.version === after.currentVersion);
		if (!targetExistsInAfter) {
			return unsupported(
				"block-version-shape",
				`blockType ${blockTypeSlug} currentVersion ${after.currentVersion} missing from versions`,
			);
		}
		if (!targetExistsInFrom) {
			return unsupported(
				"block-version-shape",
				`blockType ${blockTypeSlug} currentVersion ${after.currentVersion} is not an existing version`,
			);
		}
		ops.push({
			op: "activateBlockTypeVersion",
			class: "safe",
			blockTypeSlug,
			version: after.currentVersion,
		});
	}

	return { ops };
}

export type ClassifyResult = {
	ops: ClassifiedOp[];
	unsupported?: UnsupportedChange;
};

export function classifyChange(change: DiffChange): ClassifyResult {
	switch (change.kind) {
		case "collectionCreated":
			return {
				ops: [{ op: "createCollection", class: "safe", collection: change.collection }],
			};
		case "collectionDeleted":
			return {
				ops: [
					{ op: "deleteCollection", class: "destructive", collectionSlug: change.collectionSlug },
				],
			};
		case "collectionUpdated": {
			const patch: Partial<NormalizedCollection> = {};
			for (const key of change.changedKeys) {
				(patch as Record<string, unknown>)[key] = change.after[key as keyof NormalizedCollection];
			}
			if (Object.keys(patch).length === 0) return { ops: [] };
			return {
				ops: [
					{
						op: "updateCollection",
						class: "safe",
						collectionSlug: change.collectionSlug,
						patch,
					},
				],
			};
		}
		case "collectionsReordered":
			return {
				ops: [
					{
						op: "reorderCollections",
						class: "safe",
						// Server semantics: listed collections get their index, collections left
						// out are cleared to null — so null-sortOrder targets are simply omitted.
						order: change.after
							.filter((c) => c.sortOrder !== null)
							.map((c) => ({ slug: c.slug, sortOrder: c.sortOrder })),
					},
				],
			};
		case "fieldCreated": {
			const field = change.field;
			const hints =
				!field.required && field.defaultValue != null
					? { optionalDefaultNeedsBackfill: true as const }
					: undefined;
			return {
				ops: [
					{
						op: "createField",
						class: "safe",
						collectionSlug: change.collectionSlug,
						field,
						...(hints ? { hints } : {}),
					},
				],
			};
		}
		case "fieldDeleted":
			return {
				ops: [
					{
						op: "deleteField",
						class: "destructive",
						collectionSlug: change.collectionSlug,
						fieldSlug: change.fieldSlug,
					},
				],
			};
		case "fieldUpdated":
			return classifyFieldUpdate(change);
		case "fieldsReordered":
			return {
				ops: [
					{
						op: "reorderFields",
						class: "safe",
						collectionSlug: change.collectionSlug,
						order: change.after.map((f) => ({ slug: f.slug, sortOrder: f.sortOrder })),
					},
				],
			};
		case "blockTypeCreated":
			return {
				ops: [{ op: "createBlockType", class: "safe", blockType: change.blockType }],
			};
		case "blockTypeDeleted":
			return {
				ops: [{ op: "deleteBlockType", class: "unsupported", blockTypeSlug: change.blockTypeSlug }],
			};
		case "blockTypeUpdated":
			return classifyBlockUpdate(change);
		case "relationCreated":
			return {
				ops: [{ op: "createRelation", class: "safe", relation: change.relation }],
			};
		case "relationDeleted":
			return {
				ops: [],
				unsupported: {
					reason: "relation-delete",
					guidance: GUIDANCE.unsupportedRelationEdit,
					changeSummary: `relation ${change.relationSlug} deleted`,
				},
			};
		case "relationUpdated":
			return {
				ops: [],
				unsupported: {
					reason: "relation-edit",
					guidance: GUIDANCE.unsupportedRelationEdit,
					changeSummary: `relation ${change.relationSlug} updated`,
				},
			};
		case "menuCreated":
			return {
				ops: [{ op: "createMenu", class: "safe", menu: change.menu }],
			};
		case "menuDeleted":
			return {
				ops: [{ op: "deleteMenu", class: "destructive", menuName: change.menuName }],
			};
		case "menuUpdated":
			return {
				ops: [
					{
						op: "updateMenu",
						class: "safe",
						menuName: change.menuName,
						patch: { label: change.after.label },
					},
				],
			};
		case "menuItemsChanged":
			return {
				ops: [
					{
						op: "replaceMenuItems",
						class: "safe",
						menuName: change.menuName,
						items: change.after,
					},
				],
			};
		default: {
			const _exhaustive: never = change;
			return _exhaustive;
		}
	}
}

export function classifyChanges(changes: DiffChange[]): {
	ops: ClassifiedOp[];
	unsupported: UnsupportedChange[];
} {
	const ops: ClassifiedOp[] = [];
	const unsupported: UnsupportedChange[] = [];
	for (const change of changes) {
		const result = classifyChange(change);
		ops.push(...result.ops);
		if (result.unsupported) unsupported.push(result.unsupported);
	}
	return { ops, unsupported };
}
