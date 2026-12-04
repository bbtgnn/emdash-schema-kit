import type { ApprovedImpactInput } from "../generate/confirm-destructive.js";
import type { GeneratePending } from "../generate/migration-planner.js";
import type { SchemaKitAnswerPayload } from "./overlay-answers.js";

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

export function pendingToDecisionPanel(
	pending: GeneratePending | undefined,
): DecisionPanelModel | null {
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

export function decisionAnswersToPayload(answers: DecisionPanelAnswers): SchemaKitAnswerPayload {
	const fields: Record<string, string> = {};
	const collections: Record<string, string> = {};
	for (const rename of answers.acceptedRenames ?? []) {
		if (rename.kind === "field") {
			fields[rename.hintKey] = rename.to;
		} else {
			collections[rename.hintKey] = rename.to;
		}
	}

	const hasFields = Object.keys(fields).length > 0;
	const hasCollections = Object.keys(collections).length > 0;
	const approvedImpact = answers.destructive ?? [];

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
