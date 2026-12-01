import type { BackfillReport } from "./types.js";

export type BackfillCheckpoint = {
	migrationId: string;
	stepIndex: number;
	stepId: string;
	/** Locale currently in progress (or next to start). */
	locale: string;
	/** Cursor for the *next* listContent page; omit/undefined = start of locale. */
	cursor?: string;
	/** Locales fully completed (in resolveLocales order). */
	completedLocales: string[];
	/** Translation groups already written for reference steps. */
	writtenGroups: string[];
	/** Partial counters merged into final report. */
	counters: Pick<
		BackfillReport,
		"visited" | "updated" | "published" | "skippedNoop" | "conflictsRetried"
	>;
	preservedDrafts: BackfillReport["preservedDrafts"];
	updatedAt: string;
};

export type BackfillCheckpointStore = {
	load(migrationId: string, stepIndex: number): Promise<BackfillCheckpoint | null>;
	save(checkpoint: BackfillCheckpoint): Promise<void>;
	clear(migrationId: string, stepIndex: number): Promise<void>;
};

function checkpointKey(migrationId: string, stepIndex: number): string {
	return `${migrationId}::${stepIndex}`;
}

/** In-memory checkpoint store for unit tests and local non-plugin runs. */
export class MemoryBackfillCheckpointStore implements BackfillCheckpointStore {
	#store = new Map<string, BackfillCheckpoint>();

	async load(migrationId: string, stepIndex: number): Promise<BackfillCheckpoint | null> {
		return this.#store.get(checkpointKey(migrationId, stepIndex)) ?? null;
	}

	async save(checkpoint: BackfillCheckpoint): Promise<void> {
		this.#store.set(checkpointKey(checkpoint.migrationId, checkpoint.stepIndex), {
			...checkpoint,
			completedLocales: [...checkpoint.completedLocales],
			writtenGroups: [...checkpoint.writtenGroups],
			counters: { ...checkpoint.counters },
			preservedDrafts: checkpoint.preservedDrafts.map((d) => ({ ...d })),
		});
	}

	async clear(migrationId: string, stepIndex: number): Promise<void> {
		this.#store.delete(checkpointKey(migrationId, stepIndex));
	}
}
