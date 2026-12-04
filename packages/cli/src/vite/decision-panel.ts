import type { GeneratePending } from "../generate/migration-planner.js";
import type { SchemaKitAnswerPayload } from "./overlay-answers.js";

export type DecisionPanelRename = {
	kind: "field" | "collection";
	hintKey: string;
	from: string;
	to: string;
	collectionSlug?: string;
};

export type DecisionPanelDestructive = {
	op: "deleteField" | "deleteCollection" | "deleteMenu";
	collection?: string;
	field?: string;
	menu?: string;
	maxNonEmptyValues: number;
};

export type DecisionPanelModel = {
	renames: DecisionPanelRename[];
	destructive: DecisionPanelDestructive[];
};

export type DecisionPanelAcceptedRename = {
	kind: "field" | "collection";
	hintKey: string;
	to: string;
};

export type DecisionPanelAnswers = {
	acceptedRenames?: DecisionPanelAcceptedRename[];
	destructive?: DecisionPanelDestructive[];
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

	const destructive: DecisionPanelDestructive[] = (pending.destructive ?? []).map((target) => ({
		op: target.op,
		...(target.collection !== undefined ? { collection: target.collection } : {}),
		...(target.field !== undefined ? { field: target.field } : {}),
		...(target.menu !== undefined ? { menu: target.menu } : {}),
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
