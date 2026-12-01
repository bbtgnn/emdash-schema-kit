import type { BackfillStep } from "@bbtgnn/emdash-schema-kit-core";
import type { ContentEntry } from "../content/get-content.js";
import type { ContentPatch } from "./types.js";

function readReferenceIds(entry: ContentEntry, field: string): string[] {
	const page = entry.references?.[field];
	if (!page) return [];
	return page.children.map((c) => c.id);
}

function applyMap(value: unknown, map: NonNullable<BackfillStep["map"]>): unknown {
	const asString = value === null || value === undefined ? "" : String(value);
	switch (map) {
		case "trim":
			return asString.trim();
		case "lowercase":
			return asString.toLowerCase();
		case "uppercase":
			return asString.toUpperCase();
		case "string":
			return asString;
		default: {
			const _exhaustive: never = map;
			return _exhaustive;
		}
	}
}

function sameValue(a: unknown, b: unknown): boolean {
	return JSON.stringify(a) === JSON.stringify(b);
}

function sameStringArrays(a: string[], b: string[]): boolean {
	if (a.length !== b.length) return false;
	return a.every((v, i) => v === b[i]);
}

/**
 * Pure transform over entry data (+ optional references) for copy/set/map steps.
 * Returns null when the patch would be a no-op.
 */
export function applyTransform(step: BackfillStep, entry: ContentEntry): ContentPatch | null {
	if (step.kind === "custom") {
		throw new Error('applyTransform does not handle kind:"custom"; use mapEntry module');
	}
	if (step.kind === "migrateBlocks") {
		throw new Error('applyTransform does not handle kind:"migrateBlocks"; use runner branch');
	}

	const toField = step.toField;
	if (!toField) {
		throw new Error(`Backfill step ${step.id} missing toField`);
	}

	if (step.reference) {
		let nextIds: string[];
		if (step.kind === "copy") {
			if (!step.fromField) {
				throw new Error(`Backfill step ${step.id} copy requires fromField`);
			}
			nextIds = readReferenceIds(entry, step.fromField);
		} else if (step.kind === "set") {
			if (!Array.isArray(step.value) || !step.value.every((v) => typeof v === "string")) {
				throw new Error(`Backfill step ${step.id} reference set requires string[] value`);
			}
			nextIds = step.value as string[];
		} else {
			// map on references is not meaningful for MVP
			throw new Error(`Backfill step ${step.id} kind:"map" cannot target references`);
		}

		const current = readReferenceIds(entry, toField);
		if (sameStringArrays(current, nextIds)) return null;
		return { references: { [toField]: nextIds } };
	}

	let nextValue: unknown;
	if (step.kind === "copy") {
		if (!step.fromField) {
			throw new Error(`Backfill step ${step.id} copy requires fromField`);
		}
		nextValue = entry.data[step.fromField];
	} else if (step.kind === "set") {
		nextValue = step.value;
	} else {
		if (!step.map) {
			throw new Error(`Backfill step ${step.id} map requires map`);
		}
		const sourceField = step.fromField ?? toField;
		nextValue = applyMap(entry.data[sourceField], step.map);
	}

	const current = entry.data[toField];
	if (sameValue(current, nextValue)) return null;
	return { data: { [toField]: nextValue } };
}
