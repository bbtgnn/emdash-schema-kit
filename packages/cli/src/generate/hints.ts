import { readFile } from "node:fs/promises";
import type { BackfillStep, DataPrecondition, RenameHints } from "@bbtgnn/emdash-schema-kit-core";

export type GenerateHints = RenameHints & {
	backfills?: BackfillStep[];
	dataPreconditions?: DataPrecondition[];
	/** `collection.field` → replacement slug for needs-data expand rewrite */
	replacements?: Record<string, string>;
};

function isObject(value: unknown): value is Record<string, unknown> {
	return !!value && typeof value === "object" && !Array.isArray(value);
}

export async function parseHints(raw: string, cwd: string): Promise<GenerateHints> {
	const trimmed = raw.trim();
	let json: string;
	if (trimmed.startsWith("{")) {
		json = trimmed;
	} else {
		const path = trimmed.startsWith("/") ? trimmed : `${cwd}/${trimmed}`;
		json = await readFile(path, "utf8");
	}
	const parsed = JSON.parse(json) as unknown;
	if (!isObject(parsed)) {
		throw new Error(
			"Invalid --hints payload: expected JSON object with fields/collections/backfills maps.",
		);
	}
	const hints: GenerateHints = {
		...(isObject(parsed.fields) ? { fields: parsed.fields as Record<string, string> } : {}),
		...(isObject(parsed.collections)
			? { collections: parsed.collections as Record<string, string> }
			: {}),
		...(Array.isArray(parsed.backfills) ? { backfills: parsed.backfills as BackfillStep[] } : {}),
		...(Array.isArray(parsed.dataPreconditions)
			? { dataPreconditions: parsed.dataPreconditions as DataPrecondition[] }
			: {}),
		...(isObject(parsed.replacements)
			? { replacements: parsed.replacements as Record<string, string> }
			: {}),
	};
	return hints;
}
