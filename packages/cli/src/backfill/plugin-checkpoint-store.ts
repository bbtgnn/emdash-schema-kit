import type { PluginClient } from "../plugin/plugin-client.js";
import type { BackfillCheckpoint, BackfillCheckpointStore } from "./checkpoint.js";

/**
 * Plugin-backed checkpoint store. Put/clear require a live migrate fence token.
 * Pass `environment` to scope checkpoints per `--env` label.
 */
export function createPluginBackfillCheckpointStore(
	plugin: PluginClient,
	fenceToken: number,
	environment?: string,
): BackfillCheckpointStore {
	const scope = environment !== undefined ? { environment } : {};
	return {
		async load(migrationId, stepIndex) {
			const res = await plugin.ledgerGetBackfillCheckpoint({ migrationId, stepIndex, ...scope });
			if (!res.ok) {
				throw new Error(`Failed to load backfill checkpoint: ${res.error.message}`);
			}
			return res.checkpoint;
		},
		async save(checkpoint: BackfillCheckpoint) {
			const res = await plugin.ledgerPutBackfillCheckpoint({ fenceToken, checkpoint, ...scope });
			if (!res.ok) {
				throw new Error(`Failed to save backfill checkpoint: ${res.error.message}`);
			}
		},
		async clear(migrationId, stepIndex) {
			const res = await plugin.ledgerClearBackfillCheckpoint({
				fenceToken,
				migrationId,
				stepIndex,
				...scope,
			});
			if (!res.ok) {
				throw new Error(`Failed to clear backfill checkpoint: ${res.error.message}`);
			}
		},
	};
}
