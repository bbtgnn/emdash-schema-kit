import type { NormalizedBlockType, NormalizedBlockVersion, NormalizedField } from "../dsl/types.js";
import { serializeCanonical } from "../snapshot/serialize.js";

export type BlockVersionDiff = {
	added: NormalizedBlockVersion[];
	removed: NormalizedBlockVersion[];
	amendedActive: { before: NormalizedBlockVersion; after: NormalizedBlockVersion } | null;
	amendedInactive: { before: NormalizedBlockVersion; after: NormalizedBlockVersion }[];
	currentChanged: boolean;
};

function fieldsEqual(a: NormalizedField[], b: NormalizedField[]): boolean {
	return serializeCanonical(a) === serializeCanonical(b);
}

function versionMap(versions: NormalizedBlockVersion[]): Map<number, NormalizedBlockVersion> {
	return new Map(versions.map((v) => [v.version, v]));
}

export function diffBlockVersions(
	before: NormalizedBlockType,
	after: NormalizedBlockType,
): BlockVersionDiff {
	const beforeMap = versionMap(before.versions);
	const afterMap = versionMap(after.versions);
	const added: NormalizedBlockVersion[] = [];
	const removed: NormalizedBlockVersion[] = [];
	let amendedActive: BlockVersionDiff["amendedActive"] = null;
	const amendedInactive: BlockVersionDiff["amendedInactive"] = [];

	for (const [num, afterVer] of afterMap) {
		const beforeVer = beforeMap.get(num);
		if (!beforeVer) {
			added.push(afterVer);
			continue;
		}
		if (fieldsEqual(beforeVer.fields, afterVer.fields)) continue;
		const pair = { before: beforeVer, after: afterVer };
		if (num === before.currentVersion) {
			amendedActive = pair;
		} else {
			amendedInactive.push(pair);
		}
	}

	for (const [num, beforeVer] of beforeMap) {
		if (!afterMap.has(num)) {
			removed.push(beforeVer);
		}
	}

	return {
		added,
		removed,
		amendedActive,
		amendedInactive,
		currentChanged: before.currentVersion !== after.currentVersion,
	};
}

function isNumber(value: unknown): value is number {
	return typeof value === "number" && Number.isFinite(value);
}

function optionsWiden(
	before: Record<string, unknown> | null,
	after: Record<string, unknown> | null,
): boolean | null {
	if (serializeCanonical(before) === serializeCanonical(after)) return true;
	if (before === null && after !== null) return true;
	if (before !== null && after === null) return false;
	if (before === null || after === null) return true;

	const beforeKeys = Object.keys(before).sort();
	const afterKeys = Object.keys(after).sort();
	for (const key of beforeKeys) {
		if (!afterKeys.includes(key)) return false;
	}

	for (const key of afterKeys) {
		const b = before[key];
		const a = after[key];
		if (!(key in before)) continue;
		if (serializeCanonical(b) === serializeCanonical(a)) continue;
		if (Array.isArray(b) && Array.isArray(a)) {
			const beforeSet = new Set(b.map((x) => serializeCanonical(x)));
			const afterSet = new Set(a.map((x) => serializeCanonical(x)));
			for (const item of beforeSet) {
				if (!afterSet.has(item)) return false;
			}
			continue;
		}
		return null;
	}
	return true;
}

/** Unknown validation key change → treat as breaking (null). */
function validationLoosens(
	before: Record<string, unknown> | null,
	after: Record<string, unknown> | null,
): boolean | null {
	if (serializeCanonical(before) === serializeCanonical(after)) return true;
	if (before === null && after === null) return true;
	if (before === null && after !== null) return null;
	if (before !== null && after === null) return true;

	const b = before ?? {};
	const a = after ?? {};
	const keys = new Set([...Object.keys(b), ...Object.keys(a)]);

	for (const key of keys) {
		const bv = b[key];
		const av = a[key];
		if (serializeCanonical(bv) === serializeCanonical(av)) continue;

		if (key === "max" || key === "maxLength" || key === "maxItems") {
			if (!isNumber(bv) || !isNumber(av)) return null;
			if (av < bv) return false;
			continue;
		}
		if (key === "min" || key === "minLength" || key === "minItems") {
			if (!isNumber(bv) || !isNumber(av)) return null;
			if (av > bv) return false;
			continue;
		}
		if (key === "options" || key === "enum" || key === "choices") {
			const beforeOpts =
				bv && typeof bv === "object" && !Array.isArray(bv)
					? (bv as Record<string, unknown>)
					: Array.isArray(bv)
						? { values: bv }
						: null;
			const afterOpts =
				av && typeof av === "object" && !Array.isArray(av)
					? (av as Record<string, unknown>)
					: Array.isArray(av)
						? { values: av }
						: null;
			const widen = optionsWiden(beforeOpts, afterOpts);
			if (widen === false) return false;
			if (widen === null) return null;
			continue;
		}
		if (!(key in b) && key in a) return null;
		if (key in b && !(key in a)) continue;
		return null;
	}
	return true;
}

function isCompatibleFieldChange(before: NormalizedField, after: NormalizedField): boolean {
	if (before.type !== after.type) return false;
	if (before.required !== after.required && after.required) return false;
	if (before.unique !== after.unique && after.unique) return false;
	if (before.searchable !== after.searchable) return false;
	if (before.indexed !== after.indexed) return false;
	if (before.translatable !== after.translatable) return false;

	const validationOk = validationLoosens(before.validation, after.validation);
	if (validationOk !== true) return false;

	const optionsOk = optionsWiden(before.options, after.options);
	if (optionsOk !== true) return false;

	// label / widget / defaultValue / sortOrder / required true→false / unique true→false are OK
	return true;
}

/**
 * EmDash-aligned compatible vs breaking field rules for block versions.
 * Conservative: unknown validation/options deltas are breaking.
 */
export function isCompatibleBlockFields(
	beforeFields: NormalizedField[],
	afterFields: NormalizedField[],
): boolean {
	const beforeMap = new Map(beforeFields.map((f) => [f.slug, f]));
	const afterMap = new Map(afterFields.map((f) => [f.slug, f]));

	for (const slug of beforeMap.keys()) {
		if (!afterMap.has(slug)) return false;
	}

	for (const [slug, afterField] of afterMap) {
		const beforeField = beforeMap.get(slug);
		if (!beforeField) {
			if (afterField.required) return false;
			continue;
		}
		if (!isCompatibleFieldChange(beforeField, afterField)) return false;
	}

	return true;
}

export function maxVersionNumber(versions: NormalizedBlockVersion[]): number {
	return versions.reduce((max, v) => Math.max(v.version, max), 0);
}
