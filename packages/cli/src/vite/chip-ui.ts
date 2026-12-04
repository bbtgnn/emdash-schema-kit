import type { ApprovedImpactInput } from "../generate/confirm-destructive.js";
import type { GeneratePending } from "../generate/migration-planner.js";
import type { SchemaKitAnswerPayload } from "./overlay-answers.js";
import type { SchemaKitStatusEvent } from "./wip-dev-loop.js";

export type DecisionPanelRename = {
	kind: "field" | "collection";
	hintKey: string;
	from: string;
	to: string;
	collectionSlug?: string;
};

export type DecisionPanelModel = {
	renames: DecisionPanelRename[];
	destructive: ApprovedImpactInput[];
};

export type DecisionPanelAcceptedRename = {
	kind: "field" | "collection";
	hintKey: string;
	to: string;
};

export type DecisionPanelAnswers = {
	acceptedRenames?: DecisionPanelAcceptedRename[];
	destructive?: ApprovedImpactInput[];
};

export type ChipUiAnswerFields = {
	acceptedRenames: DecisionPanelAcceptedRename[];
	maxNonEmptyRaw: Array<{ index: number; value: string }>;
};

export type ChipUiView = {
	lines: { generate: string; migrate: string };
	panelModel: DecisionPanelModel | null;
	interactive: boolean;
};

export const idleChipUiView: ChipUiView = {
	lines: { generate: "generate: —", migrate: "migrate: —" },
	panelModel: null,
	interactive: false,
};

function formatStatusLine(event: SchemaKitStatusEvent): string {
	const detail =
		event.migrationId ??
		event.reason ??
		(event.appliedMigrationIds?.length ? event.appliedMigrationIds.join(", ") : undefined);
	return detail ? `${event.phase}: ${event.status} (${detail})` : `${event.phase}: ${event.status}`;
}

function pendingToDecisionPanel(pending: GeneratePending | undefined): DecisionPanelModel | null {
	if (pending === undefined) return null;

	const renames: DecisionPanelRename[] = (pending.renames ?? []).map((candidate) => {
		if (candidate.kind === "field") {
			return {
				kind: "field",
				hintKey: `${candidate.collectionSlug}.${candidate.deletedSlug}`,
				from: candidate.deletedSlug,
				to: candidate.createdSlug,
				collectionSlug: candidate.collectionSlug,
			};
		}
		return {
			kind: "collection",
			hintKey: candidate.deletedSlug,
			from: candidate.deletedSlug,
			to: candidate.createdSlug,
		};
	});

	const destructive: ApprovedImpactInput[] = (pending.destructive ?? []).map((target) => ({
		...target,
		maxNonEmptyValues: 0,
	}));

	if (renames.length === 0 && destructive.length === 0) return null;
	return { renames, destructive };
}

export function applyChipUiStatus(prev: ChipUiView, event: SchemaKitStatusEvent): ChipUiView {
	const line = formatStatusLine(event);
	const panelModel = pendingToDecisionPanel(event.pending);
	const lines =
		event.phase === "generate"
			? { generate: line, migrate: prev.lines.migrate }
			: { generate: prev.lines.generate, migrate: line };
	return { lines, panelModel, interactive: panelModel !== null };
}

export function collectChipUiAnswers(
	model: DecisionPanelModel,
	fields: ChipUiAnswerFields,
): DecisionPanelAnswers {
	const destructive = model.destructive.map((target, index) => {
		const raw = fields.maxNonEmptyRaw.find((entry) => entry.index === index)?.value ?? "0";
		const parsed = Number.parseInt(raw, 10);
		return {
			...target,
			maxNonEmptyValues: Number.isFinite(parsed) && parsed >= 0 ? parsed : 0,
		};
	});

	return {
		...(fields.acceptedRenames.length > 0 ? { acceptedRenames: fields.acceptedRenames } : {}),
		...(destructive.length > 0 ? { destructive } : {}),
	};
}

export function submitChipUiAnswers(formAnswers: DecisionPanelAnswers): SchemaKitAnswerPayload {
	const fields: Record<string, string> = {};
	const collections: Record<string, string> = {};
	for (const rename of formAnswers.acceptedRenames ?? []) {
		if (rename.kind === "field") {
			fields[rename.hintKey] = rename.to;
		} else {
			collections[rename.hintKey] = rename.to;
		}
	}

	const hasFields = Object.keys(fields).length > 0;
	const hasCollections = Object.keys(collections).length > 0;
	const approvedImpact = formAnswers.destructive ?? [];

	return {
		...(hasFields || hasCollections
			? {
					hints: {
						...(hasFields ? { fields } : {}),
						...(hasCollections ? { collections } : {}),
					},
				}
			: {}),
		...(approvedImpact.length > 0 ? { approvedImpact } : {}),
	};
}
