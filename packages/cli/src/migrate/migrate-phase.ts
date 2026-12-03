import type { MigrationDocument } from "@bbtgnn/emdash-schema-kit-core";

export type MigrationPhase = "pre" | "post";

export type SelectPendingForPhaseResult =
	| { ok: true; selected: MigrationDocument[] }
	| {
			ok: false;
			code: "post-blocked-by-pre";
			message: string;
			blockingMigrationId: string;
	  };

export function classifyMigrationPhase(doc: MigrationDocument): MigrationPhase {
	if (doc.destructive || doc.ops.some((op) => op.class === "destructive")) {
		return "post";
	}
	return "pre";
}

export function selectPendingForPhase(
	pending: readonly MigrationDocument[],
	phase: MigrationPhase,
): SelectPendingForPhaseResult {
	if (phase === "pre") {
		const selected: MigrationDocument[] = [];
		for (const doc of pending) {
			if (classifyMigrationPhase(doc) === "post") {
				break;
			}
			selected.push(doc);
		}
		return { ok: true, selected };
	}

	const selected: MigrationDocument[] = [];
	for (const [index, doc] of pending.entries()) {
		if (classifyMigrationPhase(doc) === "pre") {
			const blocksLaterPost = pending
				.slice(index + 1)
				.some((later) => classifyMigrationPhase(later) === "post");
			if (blocksLaterPost) {
				return {
					ok: false,
					code: "post-blocked-by-pre",
					message: `Cannot apply --phase post: pending pre migration "${doc.id}" must run first (run --phase pre first)`,
					blockingMigrationId: doc.id,
				};
			}
			break;
		}
		selected.push(doc);
	}
	return { ok: true, selected };
}
