import type { NormalizedBlockType, NormalizedBlockVersion, NormalizedField } from "../dsl/types.js";
import { serializeCanonical } from "../iso/serialize.js";
import { compareBlockFieldVersions } from "../validate/block-compat.js";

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

/**
 * Compatible-vs-breaking for block version fields: a port of EmDash's
 * `compareBlockFields`, so the kit classifies an in-place amend exactly as the
 * server will.
 */
export function isCompatibleBlockFields(
	beforeFields: NormalizedField[],
	afterFields: NormalizedField[],
): boolean {
	return compareBlockFieldVersions(beforeFields, afterFields).compatible;
}

export function maxVersionNumber(versions: NormalizedBlockVersion[]): number {
	return versions.reduce((max, v) => Math.max(v.version, max), 0);
}
