import type {
	DeferredContractNote,
	MigrationBody,
	MigrationOp,
} from "@bbtgnn/emdash-schema-kit-core";

export type ExpandPrereqMigration = Pick<
	MigrationBody,
	"id" | "ops" | "deferredContract" | "expandsFrom"
>;

export function noteMatchesDelete(note: DeferredContractNote, op: MigrationOp): boolean {
	if (op.op === "deleteField") {
		return (
			note.kind === "field" &&
			note.target.slug === op.fieldSlug &&
			(note.target.collection === undefined || note.target.collection === op.collectionSlug)
		);
	}
	if (op.op === "deleteCollection") {
		return note.kind === "collection" && note.target.slug === op.collectionSlug;
	}
	return false;
}

function deleteTargets(ops: MigrationOp[]): MigrationOp[] {
	return ops.filter((op) => op.op === "deleteField" || op.op === "deleteCollection");
}

/**
 * Collect expand migration ids whose deferredContract targets match deletes in `ops`.
 * Used at generate-time for `expandsFrom` and as the M6 heuristic fallback.
 *
 * Heuristic also treats an earlier migration as a prereq when it both:
 * - carries a matching deferredContract note, and/or
 * - introduced a rename replacement via createField/createCollection referenced by that note's message.
 */
export function findExpandPrerequisitesForDeletes(
	ops: MigrationOp[],
	earlierMigrations: ExpandPrereqMigration[],
): string[] {
	const deletes = deleteTargets(ops);
	if (deletes.length === 0) return [];

	const prereqs = new Set<string>();
	for (const op of deletes) {
		for (const earlier of earlierMigrations) {
			const notes = earlier.deferredContract ?? [];
			for (const note of notes) {
				if (!noteMatchesDelete(note, op)) continue;
				prereqs.add(earlier.id);

				// Optional enrichment: if message names a replacement slug, confirm a create* exists.
				const replacement = replacementSlugFromNote(note);
				if (!replacement) continue;
				const introduced = earlier.ops.some((candidate) => {
					if (candidate.op === "createField") {
						return (
							candidate.field.slug === replacement &&
							(op.op !== "deleteField" || candidate.collectionSlug === op.collectionSlug)
						);
					}
					if (candidate.op === "createCollection") {
						return candidate.collection.slug === replacement;
					}
					return false;
				});
				if (introduced) {
					prereqs.add(earlier.id);
				}
			}
		}
	}
	return [...prereqs].sort();
}

function replacementSlugFromNote(note: DeferredContractNote): string | null {
	// Messages from resolveRenameCandidates: "… from old to new, …" / "After backfill, delete…"
	const fromTo = note.message.match(/\bto\s+([a-z0-9_]+)\b/i);
	return fromTo?.[1] ?? null;
}

/**
 * Resolve expand prerequisites for P-03 check #3.
 * - Explicit `expandsFrom` wins
 * - Else heuristic via earlier `deferredContract` notes
 * - Else `"n/a"` for pure deletes (no replacement)
 */
export function resolveExpandPrerequisites(
	migration: ExpandPrereqMigration,
	localMigrations: ExpandPrereqMigration[],
): string[] | "n/a" {
	if (migration.expandsFrom && migration.expandsFrom.length > 0) {
		return [...migration.expandsFrom];
	}

	const earlier = localMigrations.filter((m) => m.id < migration.id);
	const found = findExpandPrerequisitesForDeletes(migration.ops, earlier);
	if (found.length === 0) {
		return "n/a";
	}
	return found;
}

export type OutstandingDeferredContract = {
	/** Id of the expand migration that recorded the note. */
	migrationId: string;
	note: DeferredContractNote;
};

/**
 * Deferred contracts no later migration has fulfilled: the note's expand migration is listed in a
 * later migration's `expandsFrom` AND that migration deletes the noted field/collection.
 * `migrations` must be in id order.
 */
export function findOutstandingDeferredContracts(
	migrations: ExpandPrereqMigration[],
): OutstandingDeferredContract[] {
	const outstanding: OutstandingDeferredContract[] = [];
	migrations.forEach((expand, index) => {
		for (const note of expand.deferredContract ?? []) {
			const contracted = migrations
				.slice(index + 1)
				.some(
					(later) =>
						later.expandsFrom?.includes(expand.id) === true &&
						later.ops.some((op) => noteMatchesDelete(note, op)),
				);
			if (!contracted) outstanding.push({ migrationId: expand.id, note });
		}
	});
	return outstanding;
}

/** Human-readable label, e.g. `posts.old_name` (field) or `old_collection` (collection). */
export function describeDeferredTarget(note: DeferredContractNote): string {
	return note.kind === "field" && note.target.collection !== undefined
		? `${note.target.collection}.${note.target.slug}`
		: note.target.slug;
}
