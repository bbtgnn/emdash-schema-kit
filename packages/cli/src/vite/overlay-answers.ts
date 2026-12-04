import { access, mkdir, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ApprovedImpactInput } from "../generate/confirm-destructive.js";
import { type GenerateHints, parseHints } from "../generate/hints.js";
import { parseApprovedImpact } from "../generate/parse-approved-impact.js";

export const SCHEMA_KIT_ANSWER_EVENT = "schema-kit:answer" as const;

/** Subset of CLI `--hints` JSON the overlay collects (rename maps). */
export type SchemaKitAnswerHints = Pick<GenerateHints, "fields" | "collections">;

/**
 * Client → server payload on {@link SCHEMA_KIT_ANSWER_EVENT}.
 * Mirrors durable CLI inputs: `--hints` object and/or `--approved-impact` rows.
 */
export type SchemaKitAnswerPayload = {
	hints?: SchemaKitAnswerHints;
	approvedImpact?: ApprovedImpactInput[];
};

export type OverlayGenerateInputs = {
	hints?: GenerateHints;
	approvedImpact?: ApprovedImpactInput[];
	yesDestructive?: boolean;
};

function overlayDir(root: string): string {
	return join(root, ".schema-kit", "overlay");
}

function overlayHintsPath(root: string): string {
	return join(overlayDir(root), "hints.json");
}

function overlayApprovedImpactPath(root: string): string {
	return join(overlayDir(root), "approved-impact.json");
}

async function pathExists(path: string): Promise<boolean> {
	try {
		await access(path);
		return true;
	} catch {
		return false;
	}
}

async function removeIfPresent(path: string): Promise<void> {
	if (await pathExists(path)) {
		await unlink(path);
	}
}

function inputsFromPayload(payload: SchemaKitAnswerPayload): OverlayGenerateInputs {
	return {
		...(payload.hints !== undefined ? { hints: payload.hints } : {}),
		...(payload.approvedImpact !== undefined
			? { approvedImpact: payload.approvedImpact, yesDestructive: true }
			: {}),
	};
}

/**
 * Persist the full answer set for the next generate under `.schema-kit/overlay/`.
 * Omitted payload keys remove the matching file so a partial submit cannot re-apply stale sides.
 * Returns in-memory generate inputs from the payload (no re-read).
 */
export async function writeOverlayAnswers(
	root: string,
	payload: SchemaKitAnswerPayload,
): Promise<OverlayGenerateInputs> {
	const dir = overlayDir(root);
	await mkdir(dir, { recursive: true });

	const hintsPath = overlayHintsPath(root);
	const impactPath = overlayApprovedImpactPath(root);

	if (payload.hints !== undefined) {
		await writeFile(hintsPath, `${JSON.stringify(payload.hints, null, 2)}\n`, "utf8");
	} else {
		await removeIfPresent(hintsPath);
	}

	if (payload.approvedImpact !== undefined) {
		await writeFile(impactPath, `${JSON.stringify(payload.approvedImpact, null, 2)}\n`, "utf8");
	} else {
		await removeIfPresent(impactPath);
	}

	return inputsFromPayload(payload);
}

/**
 * Resolve durable overlay files into parsed `runGenerate` object inputs.
 * Presence of `approved-impact.json` implies `yesDestructive: true`.
 */
export async function resolveOverlayGenerateInputs(root: string): Promise<OverlayGenerateInputs> {
	const hintsPath = overlayHintsPath(root);
	const impactPath = overlayApprovedImpactPath(root);
	const hasHints = await pathExists(hintsPath);
	const hasImpact = await pathExists(impactPath);

	return {
		...(hasHints ? { hints: await parseHints(hintsPath, root) } : {}),
		...(hasImpact
			? {
					approvedImpact: await parseApprovedImpact(impactPath, root),
					yesDestructive: true,
				}
			: {}),
	};
}
