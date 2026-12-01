import type { DiffChange } from "../diff/types.js";
import type {
	ClassifiedOp,
	DeferredContractNote,
	RenameCandidate,
	RenameHints,
} from "../ops/types.js";
import { GUIDANCE } from "./messages.js";

export function detectRenameCandidates(changes: DiffChange[]): RenameCandidate[] {
	const candidates: RenameCandidate[] = [];

	const deletedFields = changes.filter((c) => c.kind === "fieldDeleted");
	const createdFields = changes.filter((c) => c.kind === "fieldCreated");
	const byCollection = new Map<
		string,
		{ deleted: typeof deletedFields; created: typeof createdFields }
	>();

	for (const d of deletedFields) {
		const entry = byCollection.get(d.collectionSlug) ?? { deleted: [], created: [] };
		entry.deleted.push(d);
		byCollection.set(d.collectionSlug, entry);
	}
	for (const c of createdFields) {
		const entry = byCollection.get(c.collectionSlug) ?? { deleted: [], created: [] };
		entry.created.push(c);
		byCollection.set(c.collectionSlug, entry);
	}

	for (const [collectionSlug, { deleted, created }] of byCollection) {
		if (deleted.length === 1 && created.length === 1) {
			const del = deleted[0];
			const add = created[0];
			if (del && add) {
				candidates.push({
					kind: "field",
					collectionSlug,
					deletedSlug: del.fieldSlug,
					createdSlug: add.field.slug,
				});
			}
		}
	}

	const deletedColls = changes.filter((c) => c.kind === "collectionDeleted");
	const createdColls = changes.filter((c) => c.kind === "collectionCreated");
	if (deletedColls.length === 1 && createdColls.length === 1) {
		const del = deletedColls[0];
		const add = createdColls[0];
		if (del && add) {
			candidates.push({
				kind: "collection",
				deletedSlug: del.collectionSlug,
				createdSlug: add.collection.slug,
			});
		}
	}

	return candidates;
}

export type AmbiguousRenameScope =
	| { kind: "field"; collectionSlug: string }
	| { kind: "collection" };

/** Same-scope delete+create counts that are not exactly 1:1 — do not infer renames. */
export function detectAmbiguousRenameScopes(changes: DiffChange[]): AmbiguousRenameScope[] {
	const scopes: AmbiguousRenameScope[] = [];

	const deletedFields = changes.filter((c) => c.kind === "fieldDeleted");
	const createdFields = changes.filter((c) => c.kind === "fieldCreated");
	const byCollection = new Map<string, { deleted: number; created: number }>();

	for (const d of deletedFields) {
		const entry = byCollection.get(d.collectionSlug) ?? { deleted: 0, created: 0 };
		entry.deleted += 1;
		byCollection.set(d.collectionSlug, entry);
	}
	for (const c of createdFields) {
		const entry = byCollection.get(c.collectionSlug) ?? { deleted: 0, created: 0 };
		entry.created += 1;
		byCollection.set(c.collectionSlug, entry);
	}

	for (const [collectionSlug, { deleted, created }] of byCollection) {
		if (deleted > 0 && created > 0 && !(deleted === 1 && created === 1)) {
			scopes.push({ kind: "field", collectionSlug });
		}
	}

	const deletedColls = changes.filter((c) => c.kind === "collectionDeleted").length;
	const createdColls = changes.filter((c) => c.kind === "collectionCreated").length;
	if (deletedColls > 0 && createdColls > 0 && !(deletedColls === 1 && createdColls === 1)) {
		scopes.push({ kind: "collection" });
	}

	return scopes;
}

function fieldHintKey(collectionSlug: string, deletedSlug: string): string {
	return `${collectionSlug}.${deletedSlug}`;
}

export function resolveRenameCandidates(input: {
	ops: ClassifiedOp[];
	candidates: RenameCandidate[];
	hints?: RenameHints;
}): {
	ops: ClassifiedOp[];
	deferredContract: DeferredContractNote[];
	unresolved: RenameCandidate[];
} {
	const hints = input.hints ?? {};
	const unresolved: RenameCandidate[] = [];
	const deferredContract: DeferredContractNote[] = [];
	let ops = [...input.ops];

	for (const candidate of input.candidates) {
		if (candidate.kind === "field") {
			const key = fieldHintKey(candidate.collectionSlug, candidate.deletedSlug);
			const targetSlug = hints.fields?.[key];
			if (!targetSlug || targetSlug !== candidate.createdSlug) {
				unresolved.push(candidate);
				continue;
			}
			ops = ops.filter(
				(o) =>
					!(
						o.op === "deleteField" &&
						o.collectionSlug === candidate.collectionSlug &&
						o.fieldSlug === candidate.deletedSlug
					),
			);
			deferredContract.push({
				kind: "field",
				target: { collection: candidate.collectionSlug, slug: candidate.deletedSlug },
				message: `After backfill from ${candidate.deletedSlug} to ${candidate.createdSlug}, delete field ${candidate.deletedSlug} in a follow-up migration.`,
			});
		} else {
			const targetSlug = hints.collections?.[candidate.deletedSlug];
			if (!targetSlug || targetSlug !== candidate.createdSlug) {
				unresolved.push(candidate);
				continue;
			}
			ops = ops.filter(
				(o) => !(o.op === "deleteCollection" && o.collectionSlug === candidate.deletedSlug),
			);
			deferredContract.push({
				kind: "collection",
				target: { slug: candidate.deletedSlug },
				message: `After backfill, delete collection ${candidate.deletedSlug} in a follow-up migration.`,
			});
		}
	}

	return { ops, deferredContract, unresolved };
}

export function renameCandidateGuidance(): string {
	return GUIDANCE.renameUseHints;
}
