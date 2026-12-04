import { access, mkdir, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ApprovedImpactInput } from "../generate/confirm-destructive.js";
import type { GenerateHints } from "../generate/hints.js";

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
	hints?: string;
	approvedImpact?: string;
	yesDestructive?: boolean;
};

export function overlayDir(root: string): string {
	return join(root, ".schema-kit", "overlay");
}

export function overlayHintsPath(root: string): string {
	return join(overlayDir(root), "hints.json");
}

export function overlayApprovedImpactPath(root: string): string {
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

/**
 * Persist the full answer set for the next generate under `.schema-kit/overlay/`.
 * Omitted payload keys remove the matching file so a partial submit cannot re-apply stale sides.
 */
export async function writeOverlayAnswers(
	root: string,
	payload: SchemaKitAnswerPayload,
): Promise<void> {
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
}

/**
 * Resolve durable overlay files into `runGenerate` path-string inputs.
 * Presence of `approved-impact.json` implies `yesDestructive: true`.
 */
export async function resolveOverlayGenerateInputs(root: string): Promise<OverlayGenerateInputs> {
	const hintsPath = overlayHintsPath(root);
	const impactPath = overlayApprovedImpactPath(root);
	const hasHints = await pathExists(hintsPath);
	const hasImpact = await pathExists(impactPath);

	return {
		...(hasHints ? { hints: hintsPath } : {}),
		...(hasImpact ? { approvedImpact: impactPath, yesDestructive: true } : {}),
	};
}
